// Export utilities: standalone ngspice/LTspice .cir netlist, waveforms as CSV and IEEE 1364 VCD,
// and copper resistance table as CSV. Pure JS (no Node-only APIs).
import { NetCopper } from './copper-loss.js';

const LABWIRED_COMMENT = /^\*\s*(chip|pin|device|leds|nothing to simulate)\b/i;
const LABWIRED_ELEMENT = /^(?:[rvcsld]lw_|vlw_chip\b)/i;

/**
 * Format a SPICE netlist so ngspice and LTspice can run it directly without LabWired extensions.
 * options: { title, format: 'ngspice' | 'ltspice', tran, includeComments = true }
 */
export function exportSpiceNetlist(circuitText, options = {}) {
  const { title, format = 'ngspice', tran, includeComments = true } = options;
  if (format !== 'ngspice' && format !== 'ltspice') {
    throw new Error(`Unsupported SPICE export format "${format}". Use "ngspice" or "ltspice".`);
  }
  const rawLines = String(circuitText ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const body = [];
  let detectedTitle = '';
  let hasTran = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const trimmed = rawLines[i].trim();
    if (!trimmed) continue;
    if (/^\.end\b/i.test(trimmed)) continue;
    if (trimmed.startsWith('*')) {
      if (!detectedTitle && i === 0) {
        const maybe = trimmed.slice(1).trim();
        if (maybe && !LABWIRED_COMMENT.test(trimmed)) {
          detectedTitle = maybe;
          continue;
        }
      }
      if (LABWIRED_COMMENT.test(trimmed)) continue;
      if (includeComments) body.push(trimmed);
      continue;
    }
    // Skip LabWired internal co-sim elements if exporting an already-connected deck
    if (LABWIRED_ELEMENT.test(trimmed)) continue;
    // Skip ngspice-only .control/.endc blocks when exporting for LTspice
    if (format === 'ltspice' && /^\.control\b/i.test(trimmed)) {
      while (i < rawLines.length && !/^\.endc\b/i.test(rawLines[i].trim())) i += 1;
      continue;
    }
    if (/^\.tran\b/i.test(trimmed)) {
      if (tran) continue; // replaced by explicit option below
      hasTran = true;
    }
    body.push(trimmed);
  }

  const head = `* ${(title ?? detectedTitle) || `LabWired exported circuit (${format})`}`;
  const out = [head, ...body];
  if (tran) {
    if (typeof tran === 'string') out.push(`.tran ${tran.trim()}`);
    else if (tran.step && tran.stop) out.push(`.tran ${tran.step} ${tran.stop}`);
  } else if (!hasTran) {
    out.push('.tran 10u 10m');
  }
  out.push('.end');
  return `${out.join('\n')}\n`;
}

const csvCell = (val, delimiter = ',') => {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes('"') || s.includes(delimiter) || s.includes('\n') || s.includes('\r')) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
};

const fmtNumber = (v, precision = 6) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  return Number(v.toPrecision(precision)).toString();
};

/** Normalize a Waves instance or plain waveform object into { channels, samples }. */
function normalizeWaves(waves) {
  if (!waves) return { channels: [], samples: [] };
  if (Array.isArray(waves.channels) && Array.isArray(waves.samples)) {
    return { channels: waves.channels, samples: waves.samples };
  }
  if (Array.isArray(waves.t) && waves.series && typeof waves.series === 'object') {
    const channels = Object.keys(waves.series);
    const samples = waves.t.map((t, i) => ({ t, values: channels.map((ch) => waves.series[ch][i]) }));
    return { channels, samples };
  }
  throw new Error('Expected a Waves object with { channels, samples } or { t, series }.');
}

/**
 * Export waveforms as RFC 4180 CSV with columns: time_s,<channel1>,<channel2>,...
 * options: { channels, precision = 6, delimiter = ',' }
 */
export function exportWaveformsCsv(waves, options = {}) {
  const { channels: requested, precision = 6, delimiter = ',' } = options;
  const { channels, samples } = normalizeWaves(waves);
  const selected = requested ?? channels;
  const indices = selected.map((name) => {
    const idx = channels.indexOf(name);
    if (idx === -1) throw new Error(`Waveform channel "${name}" not found.`);
    return idx;
  });

  const rows = [['time_s', ...selected].map((h) => csvCell(h, delimiter)).join(delimiter)];
  for (const sample of samples) {
    const cells = [fmtNumber(sample.t, Math.max(precision, 8))];
    for (const idx of indices) cells.push(fmtNumber(sample.values?.[idx], precision));
    rows.push(cells.join(delimiter));
  }
  return `${rows.join('\n')}\n`;
}

const TIMESCALE_SECONDS = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };

function parseTimescale(spec = '1us') {
  const m = /^(\d+)\s*(s|ms|us|ns|ps|fs)$/i.exec(String(spec).trim());
  if (!m) throw new Error(`Invalid VCD timescale "${spec}". Use e.g. "1ms", "1us", "1ns", or "100ps".`);
  const amount = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (![1, 10, 100].includes(amount)) {
    throw new Error(`VCD timescale multiplier must be 1, 10, or 100 (got ${amount}).`);
  }
  return { label: `${amount}${unit}`, seconds: amount * TIMESCALE_SECONDS[unit] };
}

/** Generate compact IEEE 1364 VCD identifiers from printable ASCII '!' (33) .. '~' (126). */
function vcdId(index) {
  const base = 94;
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(33 + (n % base)) + out;
    n = Math.floor(n / base) - 1;
  } while (n >= 0);
  return out;
}

const sanitizeVcdName = (name) => String(name).replace(/\s+/g, '_');

/**
 * Export waveforms as IEEE 1364 VCD (Value Change Dump).
 * options:
 *   - timescale: '1ms' | '1us' | '1ns' | '100ns' | ... (default '1us')
 *   - mode: 'auto' | 'digital' | 'real' (default 'auto')
 *   - threshold: voltage/value threshold for digital conversion (default 1.65)
 *   - channels: subset of channel names
 *   - scope: VCD module scope name (default 'board')
 *   - date: optional ISO date string for deterministic output
 *   - version: generator string (default 'labwired-viewer')
 */
export function exportWaveformsVcd(waves, options = {}) {
  const {
    timescale = '1us',
    mode = 'auto',
    threshold = 1.65,
    channels: requested,
    scope = 'board',
    date = new Date().toISOString(),
    version = 'labwired-viewer',
  } = options;
  if (!['auto', 'digital', 'real'].includes(mode)) {
    throw new Error(`Invalid VCD mode "${mode}". Use "auto", "digital", or "real".`);
  }
  const ts = parseTimescale(timescale);
  const { channels, samples } = normalizeWaves(waves);
  const selected = requested ?? channels;
  const indices = selected.map((name) => {
    const idx = channels.indexOf(name);
    if (idx === -1) throw new Error(`Waveform channel "${name}" not found.`);
    return idx;
  });

  const defs = selected.map((name, k) => {
    const idx = indices[k];
    let kind = 'real';
    if (mode === 'digital') kind = 'wire';
    else if (mode === 'auto') {
      const onlyBits = samples.length > 0 && samples.every((s) => {
        const v = s.values?.[idx];
        return v === 0 || v === 1;
      });
      kind = onlyBits ? 'wire' : 'real';
    }
    return { name: sanitizeVcdName(name), idx, id: vcdId(k), kind, bitThreshold: mode === 'digital' ? threshold : 0.5 };
  });

  const formatVal = (val, d) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return d.kind === 'wire' ? 'x' : null;
    if (d.kind === 'wire') return val >= d.bitThreshold ? '1' : '0';
    return Number(val.toPrecision(12)).toString();
  };

  const lines = [
    '$date',
    `  ${date}`,
    '$end',
    '$version',
    `  ${version}`,
    '$end',
    '$timescale',
    `  ${ts.label}`,
    '$end',
    `$scope module ${sanitizeVcdName(scope)} $end`,
    ...defs.map((d) => (d.kind === 'wire'
      ? `$var wire 1 ${d.id} ${d.name} $end`
      : `$var real 64 ${d.id} ${d.name} $end`)),
    '$upscope $end',
    '$enddefinitions $end',
  ];

  const last = new Map();
  let lastTick = null;

  if (samples.length) {
    lines.push('$dumpvars');
    const first = samples[0];
    lastTick = Math.max(0, Math.round(first.t / ts.seconds));
    for (const d of defs) {
      const formatted = formatVal(first.values?.[d.idx], d);
      if (formatted === null) continue;
      last.set(d.id, formatted);
      lines.push(d.kind === 'wire' ? `${formatted}${d.id}` : `r${formatted} ${d.id}`);
    }
    lines.push('$end');

    for (let i = 1; i < samples.length; i += 1) {
      const sample = samples[i];
      const tick = Math.max(lastTick, Math.round(sample.t / ts.seconds));
      const changes = [];
      for (const d of defs) {
        const formatted = formatVal(sample.values?.[d.idx], d);
        if (formatted === null || last.get(d.id) === formatted) continue;
        last.set(d.id, formatted);
        changes.push(d.kind === 'wire' ? `${formatted}${d.id}` : `r${formatted} ${d.id}`);
      }
      if (!changes.length) continue;
      if (tick !== lastTick) {
        lines.push(`#${tick}`);
        lastTick = tick;
      }
      lines.push(...changes);
    }
  }

  return `${lines.join('\n')}\n`;
}

const terminalLabel = (t) => (typeof t === 'string' ? t : `${t.ref || '?'}.${(t.pads ?? []).join('/')}`);

/**
 * Export copper resistance table as CSV.
 * Accepts:
 *   - readCopper() result ({ layers, gaps, nets }) — computes NetCopper per net automatically
 *   - array of NetCopper instances or summary objects ({ name, terminals, ohms })
 *   - array of flat rows ({ net, from, to, resistance_ohm })
 */
export function exportCopperResistanceCsv(input, options = {}) {
  const { delimiter = ',', joins } = options;
  const rows = [['net', 'from', 'to', 'resistance_ohm', 'connected'].map((h) => csvCell(h, delimiter)).join(delimiter)];

  let summaries = [];
  if (input && !Array.isArray(input) && Array.isArray(input.nets) && Array.isArray(input.layers)) {
    for (const net of input.nets) {
      if (!net.pads || net.pads.length < 2) continue;
      const nc = new NetCopper(net, input, joins);
      summaries.push(nc.summary);
    }
  } else if (Array.isArray(input)) {
    if (input.length && 'from' in input[0] && 'to' in input[0] && 'resistance_ohm' in input[0]) {
      for (const row of input) {
        const connected = Number.isFinite(row.resistance_ohm);
        rows.push([
          csvCell(row.net, delimiter),
          csvCell(row.from, delimiter),
          csvCell(row.to, delimiter),
          connected ? fmtNumber(row.resistance_ohm, 6) : 'inf',
          connected ? 'true' : 'false',
        ].join(delimiter));
      }
      return `${rows.join('\n')}\n`;
    }
    summaries = input.map((item) => item.summary ?? item);
  } else {
    throw new Error('Expected a readCopper() result, an array of NetCopper/summary objects, or resistance rows.');
  }

  for (const summary of summaries) {
    const { name, terminals = [], ohms = [] } = summary;
    for (let i = 0; i < terminals.length; i += 1) {
      for (let j = i + 1; j < terminals.length; j += 1) {
        const r = ohms[i]?.[j];
        if (r === undefined) continue;
        const connected = Number.isFinite(r);
        rows.push([
          csvCell(name, delimiter),
          csvCell(terminalLabel(terminals[i]), delimiter),
          csvCell(terminalLabel(terminals[j]), delimiter),
          connected ? fmtNumber(r, 6) : 'inf',
          connected ? 'true' : 'false',
        ].join(delimiter));
      }
    }
  }
  return `${rows.join('\n')}\n`;
}
