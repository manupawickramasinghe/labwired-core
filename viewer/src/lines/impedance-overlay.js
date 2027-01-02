// Per-segment characteristic impedance (Z0 / Zdiff) overlay for KiCad boards.
// Computes impedance from the board stack-up and cross-section solver (lines/section.js + stackup.js)
// and maps each segment to a diverging color scale around target 50 ohm (single-ended) / 90 ohm (differential).
import { readCopper } from '../kicad-copper.js';
import { drawnCopper, readStackup } from '../stackup.js';
import { CopperMap } from './copper-map.js';
import { Impedances, statedStack, usualStacks } from './stacks.js';

export const DEFAULT_TARGET = 50;
export const DEFAULT_DIFF_TARGET = 90;
export const DEFAULT_TOLERANCE = 0.15;

const M = 0.001; // mm -> metres for Three.js
const PLANE_RE = /^\/?(GND|VSS|AGND|DGND|PGND|EARTH)/i;
const UNKNOWN_RGB = [138, 144, 152];
const LOW_RGB = [48, 112, 232];
const OK_RGB = [46, 184, 108];
const HIGH_RGB = [228, 68, 52];
const MAX_DEV = 0.5; // clamp color scale at ±50% of target

const lerp = (a, b, t) => Math.round(a + (b - a) * t);
const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const rgbToHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/** Relative deviation `(ohms - target) / target`, or null if unknown. */
export function deviationOf(ohms, target = DEFAULT_TARGET) {
  if (!Number.isFinite(ohms) || !(target > 0)) return null;
  return (ohms - target) / target;
}

/** `'low' | 'ok' | 'high' | 'unknown'` relative to `target` ± `tolerance`. */
export function classifyImpedance(ohms, target = DEFAULT_TARGET, tolerance = DEFAULT_TOLERANCE) {
  const dev = deviationOf(ohms, target);
  if (dev === null) return 'unknown';
  if (Math.abs(dev) <= tolerance) return 'ok';
  return dev < 0 ? 'low' : 'high';
}

/** Diverging RGB color around `target`: blue = low, green = on target, orange-red = high, grey = unknown. */
export function impedanceColour(ohms, target = DEFAULT_TARGET, tolerance = DEFAULT_TOLERANCE) {
  const dev = deviationOf(ohms, target);
  if (dev === null) return [...UNKNOWN_RGB];
  const clamped = Math.max(-MAX_DEV, Math.min(MAX_DEV, dev));
  const t = Math.abs(clamped) / MAX_DEV;
  const edge = clamped < 0 ? LOW_RGB : HIGH_RGB;
  // Hold closer to green inside the tolerance band so in-spec tracks read clearly.
  const blend = Math.abs(clamped) <= tolerance ? (t * 0.35) : (0.35 + ((Math.abs(clamped) - tolerance) / (MAX_DEV - tolerance)) * 0.65);
  return mixRgb(OK_RGB, edge, Math.min(1, Math.max(0, blend)));
}

export const impedanceHex = (ohms, target = DEFAULT_TARGET, tolerance = DEFAULT_TOLERANCE) => rgbToHex(impedanceColour(ohms, target, tolerance));

/** Pair base key for complementary net names like `USB_D+`/`USB_D-`, `TX_P`/`TX_N`, `CLKP`/`CLKN`, `DIFF_DP`/`DIFF_DM`. */
function pairBaseOf(net) {
  const clean = net.replace(/^\/+/, '');
  const plusMinus = /^(.+?)([+-])$/.exec(clean);
  if (plusMinus) return { base: plusMinus[1], side: plusMinus[2] === '+' ? 'p' : 'n' };
  const sep = /^(.+?[_.-])([pn]|[dm]p?)$/i.exec(clean);
  if (sep) {
    const tag = sep[2].toLowerCase();
    if (tag === 'p' || tag === 'dp') return { base: sep[1], side: 'p' };
    if (tag === 'n' || tag === 'dm') return { base: sep[1], side: 'n' };
  }
  const suffix = /^(.{2,})(DP|DM|TXP|TXN|RXP|RXN|P|N)$/i.exec(clean);
  if (suffix) {
    const tag = suffix[2].toLowerCase();
    if (tag.endsWith('p')) return { base: suffix[1] + tag.slice(0, -1), side: 'p' };
    if (tag.endsWith('n')) return { base: suffix[1] + tag.slice(0, -1), side: 'n' };
    if (tag === 'dm') return { base: `${suffix[1]}d`, side: 'n' };
  }
  return null;
}

const areDiffNetNames = (a, b) => {
  if (!a || !b || a === b) return false;
  const pa = pairBaseOf(a);
  const pb = pairBaseOf(b);
  return Boolean(pa && pb && pa.base.toLowerCase() === pb.base.toLowerCase() && pa.side !== pb.side);
};

const covered = (stretches) => stretches.reduce((sum, [from, to]) => sum + (to - from), 0);
const nearestPlane = (map, layerCount, layer, a, b, step, isPlane) => {
  for (let k = layer + step; k >= 0 && k < layerCount; k += step) {
    if (covered(map.under(k, a, b, isPlane)) >= 0.5) return k;
  }
  return null;
};

const perp = ([ax, ay], [bx, by]) => {
  const len = Math.hypot(bx - ax, by - ay);
  return len > 0 ? [-(by - ay) / len, (bx - ax) / len] : [0, 1];
};

/** Estimate gap to a parallel differential partner segment on the same layer, or null. */
function findPartnerGap(seg, allOnLayer) {
  const [ax, ay] = seg.a;
  const [bx, by] = seg.b;
  const [dx, dy] = [bx - ax, by - ay];
  const len = Math.hypot(dx, dy);
  if (len < 0.05) return null;
  const [ux, uy] = [dx / len, dy / len];
  const [nx, ny] = [-uy, ux];
  const maxGap = Math.max(1.0, 5 * seg.width);
  let best = null;
  for (const other of allOnLayer) {
    if (other === seg || !areDiffNetNames(seg.net, other.net)) continue;
    const odx = other.b[0] - other.a[0];
    const ody = other.b[1] - other.a[1];
    const olen = Math.hypot(odx, ody);
    if (olen < 0.05) continue;
    const dot = Math.abs((ux * odx + uy * ody) / olen);
    if (dot < 0.98) continue;
    // Project partner onto segment direction to verify overlap.
    const t0 = (other.a[0] - ax) * ux + (other.a[1] - ay) * uy;
    const t1 = (other.b[0] - ax) * ux + (other.b[1] - ay) * uy;
    const lo = Math.max(0, Math.min(t0, t1));
    const hi = Math.min(len, Math.max(t0, t1));
    if (hi - lo < 0.05) continue;
    const midx = (other.a[0] + other.b[0]) / 2;
    const midy = (other.a[1] + other.b[1]) / 2;
    const centerDist = Math.abs((midx - ax) * nx + (midy - ay) * ny);
    const gap = centerDist - (seg.width + other.width) / 2;
    if (gap > 0.01 && gap <= maxGap && (best === null || gap < best.gap)) {
      best = { gap, partnerNet: other.net };
    }
  }
  return best;
}

const medianOf = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const roundN = (v, digits = 3) => (Number.isFinite(v) ? Number(v.toFixed(digits)) : null);

/**
 * Compute per-segment characteristic impedance across a KiCad board.
 * @param {string} boardText Raw `.kicad_pcb` contents.
 * @param {object} [options]
 * @param {number} [options.target=50] Target single-ended impedance (ohms).
 * @param {number} [options.diffTarget=90] Target differential impedance (ohms).
 * @param {number} [options.tolerance=0.15] Relative tolerance band around target (e.g. 0.15 = ±15%).
 * @param {number} [options.ghz=0] Optional highest frequency of interest in GHz.
 * @param {object} [options.stack] Optional override stack object (same shape as `statedStack()`).
 * @param {number} [options.defaultBoardMm=1.6] Fallback board thickness when not specified.
 * @param {RegExp} [options.planePattern] Regex matching reference plane net names.
 */
export function computeImpedanceOverlay(boardText, options = {}) {
  const target = options.target ?? DEFAULT_TARGET;
  const diffTarget = options.diffTarget ?? DEFAULT_DIFF_TARGET;
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
  const ghz = options.ghz ?? 0;
  const planePattern = options.planePattern ?? PLANE_RE;

  const copper = readCopper(boardText);
  const stackup = readStackup(boardText);
  const drawn = drawnCopper(boardText);
  const map = new CopperMap(copper, drawn);
  const explicit = options.stack ?? statedStack(stackup);
  const assumedStackup = !explicit;
  const stack = explicit ?? usualStacks(copper.layers.length, stackup.board ?? options.defaultBoardMm ?? 1.6)[0];

  const isPlane = (piece) => piece.kind === 'area' && planePattern.test(piece.net ?? '');
  const isSameLayerGround = (seg) => (piece) => piece.net !== seg.net && planePattern.test(piece.net ?? '');
  const solver = new Impedances();

  // Gather tracks grouped by layer for differential pair checks.
  const byLayer = copper.layers.map(() => []);
  for (const net of copper.nets) {
    for (const track of net.tracks) {
      const length = Math.hypot(track.b[0] - track.a[0], track.b[1] - track.a[1]);
      if (length <= 1e-6 || !(track.width > 0)) continue;
      byLayer[track.layer]?.push({ net: net.name, layer: track.layer, layerName: copper.layers[track.layer].name, a: track.a, b: track.b, width: track.width, length });
    }
  }

  const segments = [];
  const probeReach = (w) => Math.max(1.5, 4 * w);

  for (const [layer, list] of byLayer.entries()) {
    for (const seg of list) {
      const mid = [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2];
      const [nx, ny] = perp(seg.a, seg.b);
      const reach = probeReach(seg.width);
      const up = nearestPlane(map, copper.layers.length, layer, seg.a, seg.b, -1, isPlane);
      const down = nearestPlane(map, copper.layers.length, layer, seg.a, seg.b, 1, isPlane);
      const leftHit = map.next(layer, mid, [mid[0] + nx * reach, mid[1] + ny * reach], isSameLayerGround(seg));
      const rightHit = map.next(layer, mid, [mid[0] - nx * reach, mid[1] - ny * reach], isSameLayerGround(seg));
      const near = leftHit ? Math.max(0.01, leftHit.away - seg.width / 2) : null;
      const far = rightHit ? Math.max(0.01, rightHit.away - seg.width / 2) : null;

      const partner = findPartnerGap(seg, list);
      const isDiff = partner !== null;
      const piece = {
        layer,
        width: seg.width,
        near: roundN(near, 3),
        far: isDiff ? roundN(near, 3) : roundN(far, 3),
        gap: isDiff ? roundN(partner.gap, 3) : null,
        up,
        down,
      };
      const solved = solver.of(stack, piece, isDiff, ghz);
      const segTarget = isDiff ? diffTarget : target;
      const ohms = solved.why ? null : roundN(solved.ohms, 2);
      const deviation = deviationOf(ohms, segTarget);
      const status = classifyImpedance(ohms, segTarget, tolerance);
      const rgb = impedanceColour(ohms, segTarget, tolerance);
      segments.push({
        net: seg.net,
        partnerNet: partner?.partnerNet ?? null,
        mode: isDiff ? 'differential' : 'single-ended',
        layer,
        layerName: seg.layerName,
        a: seg.a,
        b: seg.b,
        lengthMm: roundN(seg.length, 3),
        widthMm: roundN(seg.width, 4),
        gapMm: isDiff ? roundN(partner.gap, 4) : null,
        reference: { up: up !== null ? copper.layers[up].name : null, down: down !== null ? copper.layers[down].name : null },
        ohms,
        epsEff: solved.why ? null : roundN(solved.eps, 3),
        targetOhms: segTarget,
        deviation: deviation === null ? null : roundN(deviation, 4),
        status,
        color: rgbToHex(rgb),
        rgb,
        why: solved.why ?? null,
      });
    }
  }

  const computedVals = segments.filter((s) => s.ohms !== null).map((s) => s.ohms);
  const diffPairs = new Set(
    segments
      .filter((s) => s.mode === 'differential' && s.partnerNet)
      .map((s) => [s.net, s.partnerNet].sort().join(' / ')),
  ).size;
  const stats = {
    total: segments.length,
    computed: computedVals.length,
    unknown: segments.length - computedVals.length,
    inSpec: segments.filter((s) => s.status === 'ok').length,
    low: segments.filter((s) => s.status === 'low').length,
    high: segments.filter((s) => s.status === 'high').length,
    minOhms: computedVals.length ? Math.min(...computedVals) : null,
    maxOhms: computedVals.length ? Math.max(...computedVals) : null,
    medianOhms: computedVals.length ? roundN(medianOf(computedVals), 2) : null,
    diffPairs,
    uniqueCrossSections: solver.count,
  };

  return {
    stackupName: stack.name,
    assumedStackup,
    target,
    diffTarget,
    tolerance,
    layers: copper.layers.map((l) => l.name),
    segments,
    stats,
    missing: stackup.missing,
  };
}

/**
 * Build a Three.js Group rendering colored impedance ribbons for every segment.
 * Inject `THREE` so headless unit tests can pass a stub or the real `three` module.
 */
export function buildImpedanceGroup(overlay, { thickness = 1.6, middle = [0, 0], THREE, liftMm = 0.03 } = {}) {
  if (!THREE) throw new Error('buildImpedanceGroup requires a Three.js namespace as { THREE }.');
  const group = new THREE.Group();
  group.name = 'Impedance overlay';
  const lastLayer = Math.max(1, overlay.layers.length - 1);
  const disposables = [];
  const materials = new Map();

  const materialFor = (hex) => {
    if (!materials.has(hex)) {
      const mat = new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: 0.92, depthWrite: false });
      materials.set(hex, mat);
      disposables.push(mat);
    }
    return materials.get(hex);
  };

  for (const seg of overlay.segments) {
    const dx = seg.b[0] - seg.a[0];
    const dy = seg.b[1] - seg.a[1];
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-6)) continue;
    const width = Math.max(seg.widthMm, 0.08);
    const geom = new THREE.PlaneGeometry(len * M, width * M);
    disposables.push(geom);
    const mesh = new THREE.Mesh(geom, materialFor(seg.color));
    const midX = ((seg.a[0] + seg.b[0]) / 2 - middle[0]) * M;
    const midZ = ((seg.a[1] + seg.b[1]) / 2 - middle[1]) * M;
    let y;
    if (seg.layer === 0) y = (thickness + liftMm) * M;
    else if (seg.layer === lastLayer) y = -liftMm * M;
    else y = thickness * (1 - seg.layer / lastLayer) * M;
    mesh.position.set(midX, y, midZ);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = -Math.atan2(dy, dx);
    mesh.userData = {
      kind: 'impedance-segment',
      net: seg.net,
      mode: seg.mode,
      layer: seg.layerName,
      ohms: seg.ohms,
      targetOhms: seg.targetOhms,
      deviation: seg.deviation,
      status: seg.status,
      widthMm: seg.widthMm,
      color: seg.color,
    };
    group.add(mesh);
  }

  group.userData = {
    stats: overlay.stats,
    stackupName: overlay.stackupName,
    assumedStackup: overlay.assumedStackup,
    dispose: () => { for (const d of disposables) d.dispose?.(); },
  };
  return group;
}
