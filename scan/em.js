// Stage 2 full-wave RF & antenna checks via isolated openEMS container (GPL-3.0 boundary).
// No openEMS or CSXCAD code is linked or imported here: communication is strictly via JSON spec,
// Touchstone (.s1p / .s2p), and result.json files written by an external executable or container.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { readCopper } from '../viewer/src/kicad-copper.js';
import { readBoard } from '../viewer/src/kicad.js';
import { readTouchstone } from '../viewer/src/lines/touchstone.js';
import { drawnCopper, readStackup } from '../viewer/src/stackup.js';
import { Parts, isGround, markedPads } from './parts.js';
import { antennasOf, pathOf } from './radio.js';

const SPEC_SCHEMA = 'labwired.openems.spec/v1';
const MOST_SAID = 64_000;
const LOSS_DEFAULT = 0.02;
const BOARD_MARGIN_MM = 2;
const DOCKER_SCRIPT = new URL('openems/run-openems.sh', import.meta.url).pathname;

const round = (v, digits = 3) => Number(v.toPrecision(digits));
const safeName = (name) => String(name || 'antenna').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[._]+|[._]+$/g, '') || 'antenna';
const clampMag = (m) => Math.max(m, 1e-12);

/** Stack-up from settings if stated, otherwise from the board file; null if neither states all gaps and er */
function resolvedStack(fileStack, said) {
  if (said) {
    if (!Array.isArray(said.gaps_mm) || said.gaps_mm.length !== fileStack.layers.length - 1) return null;
    if (!Array.isArray(said.er) || said.er.length !== said.gaps_mm.length) return null;
    return {
      name: `the stack-up in the settings (${said.source})`,
      layers: fileStack.layers,
      gaps: said.gaps_mm.map((thickness, i) => ({ thickness, er: said.er[i], loss: said.loss?.[i] ?? LOSS_DEFAULT })),
      stated: true,
    };
  }
  if (!fileStack?.stated) return null;
  return {
    name: 'the stack-up in the board file',
    layers: fileStack.layers,
    gaps: fileStack.gaps.map((g) => ({ ...g, loss: g.loss ?? LOSS_DEFAULT })),
    stated: true,
  };
}

/** Layer z-coordinates (bottom copper at z = 0, top/front copper at highest z) */
function layerElevations(stack) {
  const n = stack.layers.length;
  const zs = new Array(n).fill(0);
  for (let i = n - 2; i >= 0; i--) zs[i] = Number((zs[i + 1] + stack.gaps[i].thickness).toFixed(6));
  return zs;
}

const polyCenter = (poly) => [
  poly.reduce((s, p) => s + p[0], 0) / poly.length,
  poly.reduce((s, p) => s + p[1], 0) / poly.length,
];

/**
 * Build a validated-shape openEMS JSON spec for an antenna feed path on a stated stack-up.
 * Returns null if the stack-up is unstated or the feed pad cannot be located.
 */
export function buildEmSpec({ antenna, path = [], board, copper, drawn = [], stack, ghz = [2.4, 2.48], ohms = 50, name } = {}) {
  if (!stack?.stated || !stack.layers?.length || !stack.gaps?.length) return null;
  if (stack.gaps.length !== stack.layers.length - 1) return null;
  if (stack.gaps.some((g) => !(g.thickness > 0) || !(g.er >= 1))) return null;
  if (!Array.isArray(ghz) || ghz.length !== 2 || !(ghz[0] > 0) || !(ghz[1] >= ghz[0])) return null;

  const zs = layerElevations(stack);
  const layerName = (i) => stack.layers[i]?.name ?? `L${i}`;
  const pathSet = new Set(path);
  const copperItems = [];
  const xs = [];
  const ys = [];
  const trackPt = ([x, y]) => {
    const ye = -y; // KiCad is Y-down; convert to right-handed Y-up mm
    xs.push(x);
    ys.push(ye);
    return [Number(x.toFixed(4)), Number(ye.toFixed(4))];
  };

  let feedCenter = null;
  let feedLayer = 0;

  for (const net of copper?.nets ?? []) {
    const includeNet = isGround(net.name) || pathSet.has(net.name);
    if (!includeNet) continue;

    for (const fill of net.fills ?? []) {
      if (fill.polygon?.length < 3 || fill.layer < 0 || fill.layer >= zs.length) continue;
      copperItems.push({
        kind: 'polygon',
        name: `${net.name}_fill`,
        layer: layerName(fill.layer),
        net: net.name,
        points_mm: fill.polygon.map(trackPt),
        z_mm: zs[fill.layer],
        thickness_mm: 0.0,
        priority: 10,
      });
    }

    for (const t of net.tracks ?? []) {
      if (t.layer < 0 || t.layer >= zs.length) continue;
      if (Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]) <= 1e-6) continue;
      copperItems.push({
        kind: 'trace',
        name: `${net.name}_track`,
        layer: layerName(t.layer),
        net: net.name,
        start_mm: trackPt(t.a),
        end_mm: trackPt(t.b),
        width_mm: Math.max(t.width ?? 0.2, 0.05),
        z_mm: zs[t.layer],
        thickness_mm: 0.0,
        priority: 10,
      });
    }

    for (const pad of net.pads ?? []) {
      const layer = pad.layers?.[0];
      if (layer === undefined || layer < 0 || layer >= zs.length) continue;
      for (const poly of pad.polygons ?? []) {
        if (poly.length < 3) continue;
        const pts = poly.map(trackPt);
        copperItems.push({
          kind: 'polygon',
          name: `${pad.ref}_pad_${pad.number}`,
          layer: layerName(layer),
          net: net.name,
          points_mm: pts,
          z_mm: zs[layer],
          thickness_mm: 0.0,
          priority: 12,
        });
        if (pad.ref === antenna && pathSet.has(net.name) && !feedCenter) {
          feedCenter = polyCenter(pts);
          feedLayer = layer;
        }
      }
    }
  }

  for (const d of drawn ?? []) {
    if (d.ref !== antenna && !pathSet.has(d.net)) continue;
    if (d.layer < 0 || d.layer >= zs.length || !d.points?.length) continue;
    if (d.closed && d.points.length >= 3) {
      copperItems.push({
        kind: 'polygon',
        name: `${d.ref || 'drawn'}_poly`,
        layer: layerName(d.layer),
        net: d.net ?? null,
        points_mm: d.points.map(trackPt),
        z_mm: zs[d.layer],
        thickness_mm: 0.0,
        priority: 10,
      });
    } else {
      for (let i = 1; i < d.points.length; i++) {
        const a = d.points[i - 1];
        const b = d.points[i];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-6) continue;
        copperItems.push({
          kind: 'trace',
          name: `${d.ref || 'drawn'}_seg_${i}`,
          layer: layerName(d.layer),
          net: d.net ?? null,
          start_mm: trackPt(a),
          end_mm: trackPt(b),
          width_mm: Math.max(d.width ?? 0.2, 0.05),
          z_mm: zs[d.layer],
          thickness_mm: 0.0,
          priority: 10,
        });
      }
    }
  }

  if (!feedCenter) {
    const part = board?.parts?.find((p) => p.ref === antenna);
    if (!part) return null;
    const pad = part.pads?.find((p) => pathSet.has(p.net)) ?? part.pads?.find((p) => p.net && !isGround(p.net));
    const at = pad?.at ? [part.at[0] + pad.at[0], part.at[1] + pad.at[1]] : part.at;
    feedCenter = trackPt([at[0], at[1]]);
    feedLayer = 0;
  }

  if (!copperItems.length || !xs.length || !ys.length) return null;

  const bounds = [
    Number((Math.min(...xs) - BOARD_MARGIN_MM).toFixed(4)),
    Number((Math.min(...ys) - BOARD_MARGIN_MM).toFixed(4)),
    Number((Math.max(...xs) + BOARD_MARGIN_MM).toFixed(4)),
    Number((Math.max(...ys) + BOARD_MARGIN_MM).toFixed(4)),
  ];

  const dielectrics = stack.gaps.map((g, i) => ({
    name: `diel_${i + 1}`,
    z_min_mm: zs[i + 1],
    z_max_mm: zs[i],
    er: Number(g.er),
    loss_tangent: Number(g.loss ?? LOSS_DEFAULT),
    xy_bounds_mm: bounds,
  }));

  const refLayer = feedLayer < zs.length - 1 ? feedLayer + 1 : Math.max(0, feedLayer - 1);
  const zA = zs[refLayer];
  const zB = zs[feedLayer];
  const fStart = ghz[0] * 1e9;
  const fStop = ghz[1] === ghz[0] ? (ghz[0] + 0.1) * 1e9 : ghz[1] * 1e9;

  return {
    schema: SPEC_SCHEMA,
    name: name ?? antenna,
    description: `Full-wave openEMS port spec for ${antenna} (${ghz[0]}-${ghz[1]} GHz)`,
    units: 'mm',
    reference_ohms: ohms,
    frequency: { f_start_hz: fStart, f_stop_hz: fStop, points: 201 },
    boundary: ['PML_8', 'PML_8', 'PML_8', 'PML_8', 'PML_8', 'PML_8'],
    stackup: {
      layers: stack.layers.map((l, i) => ({ name: l.name, z_mm: zs[i], thickness_mm: l.thickness })),
      dielectrics,
    },
    copper: copperItems,
    ports: [
      {
        number: 1,
        kind: 'lumped',
        ohms,
        start_mm: [Number((feedCenter[0] - 0.15).toFixed(4)), Number((feedCenter[1] - 0.15).toFixed(4)), Math.min(zA, zB)],
        stop_mm: [Number((feedCenter[0] + 0.15).toFixed(4)), Number((feedCenter[1] + 0.15).toFixed(4)), Math.max(zA, zB)],
        exc_dir: 'z',
        prop_dir: null,
        excite: 1.0,
      },
    ],
    mesh: { max_cell_mm: null, edge_cell_mm: null, ratio: 1.35, max_cells: 400_000, air_margin_mm: 12.0 },
    simulation: { max_timesteps: 80_000, end_criteria: 1e-4 },
  };
}

/** Run an external openEMS executable/wrapper with a hard timeout */
function runProgram(program, args, seconds) {
  return new Promise((done) => {
    let stderr = '';
    let late = false;
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, seconds * 1000);
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => { stderr = (stderr + chunk).slice(-MOST_SAID); });
    }
    const end = (answer) => { clearTimeout(timer); done(answer); };
    child.on('error', (error) => end({
      why: error.code === 'ENOENT'
        ? `openEMS runner ${basename(program)} was not found. Build scan/openems/Dockerfile or set OPENEMS_CLI`
        : `openEMS could not be started: ${error.message}`,
    }));
    child.on('close', (code) => {
      if (late) end({ why: `openEMS took longer than ${seconds} s and was stopped` });
      else if (code !== 0) end({ why: `openEMS exited with code ${code}: ${stderr.trim().split('\n').at(-1) || 'no error output'}` });
      else end({ stderr });
    });
  });
}

/** Compute summary return-loss statistics and curve series from parsed Touchstone points */
export function summarizeTouchstone(parsed, { leastReturnLossDb = null } = {}) {
  const ghz = parsed.points.map((p) => Number((p.hz / 1e9).toFixed(6)));
  const mags = parsed.points.map((p) => clampMag(Math.hypot(p.s11[0], p.s11[1])));
  const s11Db = mags.map((m) => Number((20 * Math.log10(m)).toFixed(4)));
  const returnLossDb = mags.map((m) => Number((-20 * Math.log10(m)).toFixed(4)));
  const worstIdx = mags.reduce((best, m, i) => (m > mags[best] ? i : best), 0);
  const resIdx = mags.reduce((best, m, i) => (m < mags[best] ? i : best), 0);
  return {
    ghz,
    s11_db: s11Db,
    return_loss_db: returnLossDb,
    least_return_loss_db: leastReturnLossDb,
    min_return_loss_db: returnLossDb[worstIdx],
    max_s11_db: s11Db[worstIdx],
    max_s11_at_ghz: ghz[worstIdx],
    resonant_ghz: ghz[resIdx],
  };
}

/** Ensure a Touchstone path from result.json stays strictly inside outDir */
function safeOutputPath(outDir, relName) {
  if (typeof relName !== 'string' || !relName || isAbsolute(relName)) return null;
  const resolved = resolve(outDir, relName);
  const rel = relative(outDir, resolved);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return resolved;
}

/**
 * Run Stage 2 openEMS checks for antennas declared in settings.radio or drawn on the board.
 * Emits radio/openems as not checked whenever openEMS is unavailable, stackup is unstated,
 * or the solver fails/does not converge — never a false pass.
 */
export async function emChecks(text, settings = {}, opts = {}) {
  const [findings, notChecked, assumptions, rfCurves, files] = [[], [], [], [], new Map()];
  const gap = (why, important = true) => notChecked.push({ check: 'radio/openems', why, important });

  const board = readBoard(text);
  const b = new Parts(board, markedPads(text));
  const copper = readCopper(text);
  const drawn = drawnCopper(text);
  const fileStack = readStackup(text);
  const prints = new Map(board.parts.map((p) => [p.ref, p.footprint]));
  const parts = new Map(board.parts.map((p) => [p.ref, p]));
  const detected = antennasOf(b, prints);
  const radioAntennas = (settings.radio ?? []).filter((r) => r.antenna !== undefined);

  const targets = [];
  const seenRefs = new Set();
  for (const r of radioAntennas) {
    seenRefs.add(r.antenna);
    const det = detected.find((d) => d.part.ref === r.antenna);
    targets.push({ antenna: r.antenna, feed: det?.feed ?? null, ghz: r.ghz, leastReturnLossDb: r.least_return_loss_db ?? null });
  }
  for (const det of detected) {
    if (seenRefs.has(det.part.ref)) continue;
    if (!drawn.some((d) => d.ref === det.part.ref)) continue;
    targets.push({ antenna: det.part.ref, feed: det.feed, ghz: [2.4, 2.48], leastReturnLossDb: null, guessedBand: true });
  }
  if (!targets.length) return { findings, notChecked, assumptions, rfCurves, files };

  const stack = resolvedStack(fileStack, settings.stackup);
  if (!stack) {
    gap('openEMS full-wave simulation needs a stated stack-up (layer thicknesses and dielectric constants). Enter them in KiCad board setup or under "stackup" in boardscan.yaml');
    return { findings, notChecked, assumptions, rfCurves, files };
  }

  const cli = opts.cli !== undefined
    ? opts.cli
    : (process.env.OPENEMS_CLI || (opts.allowDocker === true || process.env.OPENEMS_RUN === '1' ? DOCKER_SCRIPT : ''));
  const seconds = opts.seconds ?? (Number(process.env.OPENEMS_LIMIT) || 300);

  if (!cli) {
    gap('openEMS is not configured for this run. Build scan/openems/Dockerfile and set OPENEMS_RUN=1 or OPENEMS_CLI to run full-wave antenna return-loss simulation');
    return { findings, notChecked, assumptions, rfCurves, files };
  }

  for (const target of targets) {
    const part = parts.get(target.antenna);
    if (!part) {
      gap(`${target.antenna}: there is no antenna ${target.antenna} on this board`);
      continue;
    }
    const path = target.feed ? pathOf(b, target.feed) : [];
    const name = safeName(target.antenna);
    const spec = buildEmSpec({
      antenna: target.antenna,
      path,
      board,
      copper,
      drawn,
      stack,
      ghz: target.ghz,
      ohms: 50,
      name,
    });
    if (!spec) {
      gap(`${target.antenna}: could not construct an openEMS simulation spec from the board geometry and stack-up`);
      continue;
    }
    if (target.guessedBand) assumptions.push(`${target.antenna}: simulated over 2.4 to 2.48 GHz by default because no band was given under "radio" in boardscan.yaml.`);

    const workDir = mkdtempSync(join(tmpdir(), 'boardscan-openems-'));
    try {
      const specPath = join(workDir, 'spec.json');
      const outDir = join(workDir, 'out');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(specPath, JSON.stringify(spec, null, 2));
      const ran = await runProgram(cli, [specPath, outDir], seconds);
      if (ran.why) { gap(`${target.antenna}: ${ran.why}`); continue; }

      const summaryPath = join(outDir, 'result.json');
      if (!existsSync(summaryPath)) {
        gap(`${target.antenna}: openEMS produced no result.json summary`);
        continue;
      }
      let summary;
      try {
        summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
      } catch {
        gap(`${target.antenna}: openEMS result.json could not be parsed`);
        continue;
      }
      if (!summary.converged) {
        gap(`${target.antenna}: openEMS simulation did not converge within the timestep limit, so return loss is not checked`);
        continue;
      }

      const tsName = summary.touchstone_file ?? `${name}.s1p`;
      const tsPath = safeOutputPath(outDir, tsName);
      if (!tsPath) {
        gap(`${target.antenna}: openEMS reported a Touchstone path outside the output directory`);
        continue;
      }
      if (!existsSync(tsPath)) {
        gap(`${target.antenna}: openEMS did not write ${basename(tsPath)}`);
        continue;
      }

      const rawTs = readFileSync(tsPath, 'utf8');
      const ports = tsName.endsWith('.s2p') ? 2 : 1;
      let parsed;
      try {
        parsed = readTouchstone(rawTs, ports);
      } catch (error) {
        gap(`${target.antenna}: Touchstone output could not be read: ${error.message}`);
        continue;
      }

      const storedTs = /^! .*openEMS full-wave/i.test(rawTs)
        ? rawTs
        : `! ${target.antenna}: openEMS full-wave FDTD simulation by boardscan\n${rawTs}`;
      const fileName = `${name}${ports === 2 ? '.s2p' : '.s1p'}`;
      files.set(fileName, storedTs);

      const stats = summarizeTouchstone(parsed, { leastReturnLossDb: target.leastReturnLossDb });
      rfCurves.push({
        antenna: target.antenna,
        label: `${target.antenna} (${target.ghz[0]}–${target.ghz[1]} GHz)`,
        solver: 'openEMS',
        reference_ohms: parsed.ohms,
        ...stats,
        mesh_cells: summary.mesh_cells ?? null,
        converged: true,
      });

      const cellsNote = summary.mesh_cells ? `${summary.mesh_cells} mesh cells` : 'FDTD mesh';
      const basis = `openEMS full-wave FDTD simulation (${cellsNote}, end criteria ${summary.end_criteria ?? spec.simulation.end_criteria}) using ${stack.name}. Not a physical VNA measurement`;

      if (target.leastReturnLossDb !== null && stats.min_return_loss_db < target.leastReturnLossDb) {
        findings.push({
          rule: 'radio/antenna-return-loss',
          result: 'fail',
          severity: 'high',
          parts: [target.antenna],
          nets: path,
          found: `${target.antenna} has a minimum simulated return loss of ${round(stats.min_return_loss_db)} dB at ${round(stats.max_s11_at_ghz)} GHz (resonant dip at ${round(stats.resonant_ghz)} GHz).`,
          limit: `at least ${target.leastReturnLossDb} dB return loss across ${target.ghz[0]} to ${target.ghz[1]} GHz`,
          why: 'High reflection at the feed port wastes transmit power and reduces receiver sensitivity.',
          fix: `Adjust the antenna geometry or add/tune matching components on ${path.join(', ') || target.antenna}, then re-run openEMS and verify on a real board with a VNA.`,
          basis,
          image: null,
          count: 1,
          places: [{ x_mm: part.at[0], y_mm: part.at[1], what: `${part.ref} ${part.value}`, ref: part.ref }],
        });
      } else if (target.leastReturnLossDb !== null) {
        assumptions.push(`${target.antenna}: openEMS simulated at least ${round(stats.min_return_loss_db)} dB return loss over ${target.ghz[0]}–${target.ghz[1]} GHz (target ${target.leastReturnLossDb} dB). Not measured on hardware.`);
      } else {
        assumptions.push(`${target.antenna}: openEMS simulated minimum return loss of ${round(stats.min_return_loss_db)} dB (dip at ${round(stats.resonant_ghz)} GHz). No least_return_loss_db limit was set in boardscan.yaml.`);
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  return { findings, notChecked, assumptions, rfCurves, files };
}
