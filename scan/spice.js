// Wrapper around the external `labwired-spice` CLI. Never fakes a pass when the binary is absent, fails, or times out.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const MOST_STDOUT = 32 * 1024 * 1024;
const MOST_STDERR = 64 * 1024;
const HALF_POWER_DB = 20 * Math.log10(Math.SQRT2);
const SWEEP_KINDS = new Set(['dec', 'oct', 'lin']);

const notChecked = (why) => ({ ok: false, notChecked: { check: 'spice', why, important: false } });
const isPosFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isValidNode = (node) => typeof node === 'string' && node.trim().length > 0 && !node.startsWith('--');
const isSpiceScalar = (v) => isPosFinite(v) || (typeof v === 'string' && v.trim().length > 0 && !v.startsWith('-'));

function programOf(opts) {
  return opts?.program || process.env.LABWIRED_SPICE || 'labwired-spice';
}

function secondsOf(opts) {
  return isPosFinite(opts?.seconds) ? opts.seconds : 30;
}

function parseNotes(stderr) {
  return stderr
    .split(/\r?\n/)
    .filter((line) => line.startsWith('note:'))
    .map((line) => line.slice('note:'.length).trim())
    .filter(Boolean);
}

function lastErrorLine(stderr) {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('note:'));
  return lines.at(-1) || '';
}

function spawnSpice(program, args, seconds) {
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let late = false;
    let tooLarge = false;
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    const timer = setTimeout(() => {
      late = true;
      child.kill('SIGKILL');
    }, seconds * 1000);
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(answer);
    };
    child.stdout.on('data', (chunk) => {
      if (stdout.length + chunk.length > MOST_STDOUT) {
        tooLarge = true;
        child.kill('SIGKILL');
        return;
      }
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-MOST_STDERR);
    });
    child.on('error', (error) => {
      const why = error.code === 'ENOENT'
        ? `${basename(program)} was not found. Build labwired-spice, or set LABWIRED_SPICE to its path`
        : `${basename(program)} could not be started: ${error.message}`;
      finish({ why });
    });
    child.on('close', (code) => {
      if (late) return finish({ why: `${basename(program)} took longer than ${seconds} s and was stopped` });
      if (tooLarge) return finish({ why: `${basename(program)} produced more than ${MOST_STDOUT} bytes of output` });
      if (code !== 0) {
        const detail = lastErrorLine(stderr);
        return finish({ why: detail ? `${basename(program)} failed: ${detail}` : `${basename(program)} exited with code ${code}` });
      }
      return finish({ stdout, stderr });
    });
  });
}

async function runJson(netlist, subArgs, expectedCommand, opts) {
  if (typeof netlist !== 'string' || !netlist.trim()) return notChecked('netlist text is empty');
  const program = programOf(opts);
  const seconds = secondsOf(opts);
  const folder = mkdtempSync(join(tmpdir(), 'labwired-spice-'));
  try {
    const file = join(folder, 'circuit.cir');
    writeFileSync(file, netlist, 'utf8');
    const [sub, ...rest] = subArgs;
    const ran = await spawnSpice(program, ['--json', sub, file, ...rest], seconds);
    if (ran.why) return notChecked(ran.why);
    let data;
    try {
      data = JSON.parse(ran.stdout);
    } catch {
      return notChecked(`the JSON output of ${basename(program)} could not be read`);
    }
    if (!isPlainObject(data) || data.command !== expectedCommand) {
      return notChecked(`the output of ${basename(program)} had an unexpected shape for '${expectedCommand}'`);
    }
    const notes = parseNotes(ran.stderr);
    return { ok: true, data, notes };
  } catch (error) {
    return notChecked(`labwired-spice could not be run: ${error.message}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function withNotes(payload, notes) {
  return notes.length ? { ...payload, notes } : payload;
}

function interpolateCrossing(lowPt, highPt, thresholdDb) {
  if (!Number.isFinite(lowPt.db) || !Number.isFinite(highPt.db) || lowPt.db === highPt.db) {
    return Number.isFinite(highPt.db) ? highPt.hz : lowPt.hz;
  }
  const t = (thresholdDb - lowPt.db) / (highPt.db - lowPt.db);
  return lowPt.hz * Math.pow(highPt.hz / lowPt.hz, t);
}

/** Summarizes an AC response array with DC/passband gain and log-interpolated -3 dB crossings. */
export function bodeSummary(points) {
  const empty = {
    dc_gain: null,
    dc_db: null,
    passband_gain: null,
    passband_db: null,
    peak_hz: null,
    low_3db_hz: null,
    high_3db_hz: null,
    bandwidth_3db_hz: null,
  };
  if (!Array.isArray(points) || points.length === 0) return empty;
  const clean = points
    .filter((p) => isPlainObject(p) && isPosFinite(p.hz) && typeof p.mag === 'number' && Number.isFinite(p.mag) && p.mag >= 0)
    .map((p) => ({
      hz: p.hz,
      mag: p.mag,
      db: typeof p.db === 'number' && Number.isFinite(p.db) ? p.db : (p.mag > 0 ? 20 * Math.log10(p.mag) : -Infinity),
    }))
    .sort((a, b) => a.hz - b.hz);
  if (clean.length === 0) return empty;

  const first = clean[0];
  let peakIdx = 0;
  for (let i = 1; i < clean.length; i += 1) {
    if (clean[i].mag > clean[peakIdx].mag) peakIdx = i;
  }
  const peak = clean[peakIdx];
  const dcDb = Number.isFinite(first.db) ? first.db : null;
  if (peak.mag === 0 || !Number.isFinite(peak.db)) {
    return { ...empty, dc_gain: first.mag, dc_db: dcDb, passband_gain: 0, peak_hz: peak.hz };
  }

  const thresholdDb = peak.db - HALF_POWER_DB;
  let high3db = null;
  for (let i = peakIdx; i < clean.length - 1; i += 1) {
    const a = clean[i];
    const b = clean[i + 1];
    if (a.db >= thresholdDb && b.db <= thresholdDb && a.db !== b.db) {
      high3db = interpolateCrossing(a, b, thresholdDb);
      break;
    }
  }
  let low3db = null;
  for (let i = peakIdx; i > 0; i -= 1) {
    const a = clean[i - 1];
    const b = clean[i];
    if (a.db <= thresholdDb && b.db >= thresholdDb && a.db !== b.db) {
      low3db = interpolateCrossing(a, b, thresholdDb);
      break;
    }
  }
  const bandwidth = low3db !== null && high3db !== null
    ? high3db - low3db
    : high3db !== null
      ? high3db
      : null;
  return {
    dc_gain: first.mag,
    dc_db: dcDb,
    passband_gain: peak.mag,
    passband_db: peak.db,
    peak_hz: peak.hz,
    low_3db_hz: low3db,
    high_3db_hz: high3db,
    bandwidth_3db_hz: bandwidth,
  };
}

/** DC operating point of every external node in a SPICE netlist. */
export async function operatingPoint(netlist, opts = {}) {
  const res = await runJson(netlist, ['op'], 'op', opts);
  if (!res.ok) return res;
  if (!isPlainObject(res.data.nodes)) return notChecked('the operating-point output had no nodes object');
  return withNotes({ ok: true, command: 'op', nodes: res.data.nodes }, res.notes);
}

/** AC sweep at explicit frequencies (number[]) or `{ kind: 'dec'|'oct'|'lin', start_hz, stop_hz, points }`. */
export async function acSweep(netlist, node, freqsOrSweep, opts = {}) {
  if (!isValidNode(node)) return notChecked(`'${node}' is not a valid node name`);
  let tail;
  if (Array.isArray(freqsOrSweep)) {
    if (freqsOrSweep.length === 0 || !freqsOrSweep.every(isPosFinite)) {
      return notChecked('frequencies must be a non-empty array of positive numbers');
    }
    tail = freqsOrSweep.map(String);
  } else if (isPlainObject(freqsOrSweep)) {
    const kind = String(freqsOrSweep.kind ?? '').toLowerCase();
    const start = freqsOrSweep.start_hz ?? freqsOrSweep.start;
    const stop = freqsOrSweep.stop_hz ?? freqsOrSweep.stop;
    const points = freqsOrSweep.points;
    if (!SWEEP_KINDS.has(kind) || !isPosFinite(start) || !isPosFinite(stop) || stop < start || !Number.isInteger(points) || points < 1) {
      return notChecked('sweep must have kind dec/oct/lin, start_hz <= stop_hz above 0, and integer points >= 1');
    }
    tail = ['--sweep', kind, String(start), String(stop), String(points)];
  } else {
    return notChecked('frequencies or a sweep object is required');
  }
  const res = await runJson(netlist, ['ac', node, ...tail], 'ac', opts);
  if (!res.ok) return res;
  if (!Array.isArray(res.data.points)) return notChecked('the AC output had no points array');
  return withNotes({
    ok: true,
    command: 'ac',
    node: res.data.node ?? node,
    points: res.data.points,
    bode: bodeSummary(res.data.points),
  }, res.notes);
}

/** Percent change in node voltage (at 'dc') or AC magnitude (at hz) for +1% of each passive part. */
export async function partSensitivity(netlist, node, hzOrDc = 'dc', opts = {}) {
  if (!isValidNode(node)) return notChecked(`'${node}' is not a valid node name`);
  let freqArg;
  if (typeof hzOrDc === 'string' && hzOrDc.toLowerCase() === 'dc') freqArg = 'dc';
  else if (isPosFinite(hzOrDc)) freqArg = String(hzOrDc);
  else return notChecked(`'${hzOrDc}' must be "dc" or a frequency above 0`);
  const res = await runJson(netlist, ['parts', node, freqArg], 'parts', opts);
  if (!res.ok) return res;
  if (!Array.isArray(res.data.sensitivities)) return notChecked('the sensitivity output had no sensitivities array');
  return withNotes({
    ok: true,
    command: 'parts',
    node: res.data.node ?? node,
    frequency: res.data.frequency,
    base_value: res.data.base_value,
    sensitivities: res.data.sensitivities,
  }, res.notes);
}

/** Transient min/max/last summary for the requested nodes. */
export async function transientSummary(netlist, step, stop, nodes, opts = {}) {
  if (!isSpiceScalar(step) || !isSpiceScalar(stop)) return notChecked('step and stop must be positive durations');
  if (!Array.isArray(nodes) || nodes.length === 0 || !nodes.every(isValidNode)) {
    return notChecked('nodes must be a non-empty array of valid node names');
  }
  const res = await runJson(netlist, ['run', String(step), String(stop), ...nodes], 'run', opts);
  if (!res.ok) return res;
  if (!isPlainObject(res.data.nodes)) return notChecked('the transient output had no nodes object');
  return withNotes({
    ok: true,
    command: 'run',
    step: res.data.step,
    stop: res.data.stop,
    nodes: res.data.nodes,
  }, res.notes);
}
