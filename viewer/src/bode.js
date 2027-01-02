// Interactive Bode plot helpers backed by `labwired-spice` WASM exports.
// Pure ES module (no DOM/CSS imports) so Node unit tests can import it directly.

const HALF_POWER_DB = 20 * Math.log10(Math.SQRT2);
const SWEEP_KINDS = new Set(['dec', 'oct', 'lin']);
const MAX_SWEEP_POINTS = 10_000;
const MAX_SWEEP_FREQS = 100_000;

const isPosFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isValidNode = (node) => typeof node === 'string' && node.trim().length > 0 && !node.trim().startsWith('--');

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function formatHz(hz) {
  if (!isPosFinite(hz)) return 'n/a';
  if (hz >= 1e9) return `${Number((hz / 1e9).toPrecision(3))} GHz`;
  if (hz >= 1e6) return `${Number((hz / 1e6).toPrecision(3))} MHz`;
  if (hz >= 1e3) return `${Number((hz / 1e3).toPrecision(3))} kHz`;
  if (hz >= 1) return `${Number(hz.toPrecision(3))} Hz`;
  return `${Number((hz * 1e3).toPrecision(3))} mHz`;
}

function interpolateCrossing(lowPt, highPt, thresholdDb) {
  if (!Number.isFinite(lowPt.db) || !Number.isFinite(highPt.db) || lowPt.db === highPt.db) {
    return Number.isFinite(highPt.db) ? highPt.hz : lowPt.hz;
  }
  const t = (thresholdDb - lowPt.db) / (highPt.db - lowPt.db);
  return lowPt.hz * Math.pow(highPt.hz / lowPt.hz, t);
}

/** Summarizes an AC sweep with DC/passband gain and log-interpolated -3 dB crossings. */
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

function validateSweep(sweep) {
  if (Array.isArray(sweep)) {
    if (sweep.length === 0 || sweep.length > MAX_SWEEP_FREQS || !sweep.every(isPosFinite)) {
      return `frequencies must be a non-empty array of positive Hz values (limit ${MAX_SWEEP_FREQS}).`;
    }
    return null;
  }
  if (isPlainObject(sweep)) {
    const kind = String(sweep.kind ?? '').toLowerCase();
    const { start_hz: startHz, stop_hz: stopHz, points } = sweep;
    if (!SWEEP_KINDS.has(kind)) return `sweep kind "${sweep.kind}" must be dec, oct, or lin.`;
    if (!isPosFinite(startHz) || !isPosFinite(stopHz) || stopHz < startHz) {
      return 'sweep requires start_hz <= stop_hz, both above zero.';
    }
    if (!Number.isInteger(points) || points < 1 || points > MAX_SWEEP_POINTS) {
      return `sweep points must be a whole number from 1 to ${MAX_SWEEP_POINTS}.`;
    }
    return null;
  }
  return 'Provide a frequency array or a sweep object { kind, start_hz, stop_hz, points }.';
}

/** Runs an AC sweep via `engine.spice_ac`, returning `{ ok: false, reason }` honestly on missing export or failure. */
export async function runBode(engine, netlist, node, sweep) {
  if (!engine || typeof engine.spice_ac !== 'function') {
    return {
      ok: false,
      reason: 'This WASM engine build does not export spice_ac. Rebuild the engine to run AC sweeps.',
    };
  }
  if (typeof netlist !== 'string' || !netlist.trim()) {
    return { ok: false, reason: 'No SPICE netlist is available for this project.' };
  }
  if (!isValidNode(node)) {
    return { ok: false, reason: `'${node}' is not a valid node name.` };
  }
  const sweepErr = validateSweep(sweep);
  if (sweepErr) return { ok: false, reason: sweepErr };
  try {
    const raw = await engine.spice_ac(netlist, node.trim(), JSON.stringify(sweep));
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!isPlainObject(data) || data.command !== 'ac' || !Array.isArray(data.points)) {
      return { ok: false, reason: data?.reason || 'Unexpected AC response from WASM engine.' };
    }
    return {
      ok: true,
      node: data.node ?? node.trim(),
      points: data.points,
      summary: bodeSummary(data.points),
    };
  } catch (error) {
    return { ok: false, reason: error?.message ?? String(error) };
  }
}

function niceBounds(values, pad = 3, minSpan = 10) {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [-20, 0];
  if (max - min < minSpan) {
    const mid = (max + min) / 2;
    min = mid - minSpan / 2;
    max = mid + minSpan / 2;
  } else {
    min -= pad;
    max += pad;
  }
  return [Math.floor(min / 5) * 5, Math.ceil(max / 5) * 5];
}

function decadeValues(minHz, maxHz) {
  const firstExp = Math.ceil(Math.log10(minHz) - 1e-9);
  const lastExp = Math.floor(Math.log10(maxHz) + 1e-9);
  const out = [];
  for (let exp = firstExp; exp <= lastExp; exp += 1) {
    out.push({ exp, hz: Math.pow(10, exp) });
  }
  return out;
}

function placeholderSvg(title, message) {
  const label = escapeXml(title || 'Bode plot');
  const note = escapeXml(message);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 180" role="img" aria-label="${label}: ${note}" class="bode-svg">`,
    `<title>${label}</title>`,
    `<desc>${note}</desc>`,
    '<rect x="0" y="0" width="480" height="180" rx="3" fill="var(--screen)"/>',
    `<text x="240" y="94" text-anchor="middle" fill="var(--screen-dim)" font-family="var(--font)" font-size="12">${note}</text>`,
    '</svg>',
  ].join('');
}

/** Builds a zero-script, accessible, escaped inline SVG dual Bode plot (dB magnitude + phase vs log10 Hz). */
export function bodeSvg(points, { title = 'Bode plot', summary } = {}) {
  const clean = (Array.isArray(points) ? points : [])
    .filter((p) => isPlainObject(p) && isPosFinite(p.hz))
    .map((p) => ({
      hz: p.hz,
      db: typeof p.db === 'number' && Number.isFinite(p.db)
        ? p.db
        : (isPosFinite(p.mag) ? 20 * Math.log10(p.mag) : null),
      phase: typeof p.phase_deg === 'number' && Number.isFinite(p.phase_deg) ? p.phase_deg : null,
    }))
    .filter((p) => p.db !== null || p.phase !== null)
    .sort((a, b) => a.hz - b.hz);

  if (clean.length === 0) {
    return placeholderSvg(title, 'No AC points to plot.');
  }

  const dbPts = clean.filter((p) => p.db !== null);
  const phPts = clean.filter((p) => p.phase !== null);
  if (dbPts.length === 0) {
    return placeholderSvg(title, 'Zero AC response (check that a source has an AC value).');
  }

  const width = 480;
  const height = 290;
  const padL = 52;
  const padR = 16;
  const plotW = width - padL - padR;
  const magTop = 26;
  const magH = 112;
  const phTop = 162;
  const phH = 92;

  const minHz = clean[0].hz;
  const maxHz = clean[clean.length - 1].hz;
  const minLog = Math.log10(minHz);
  const rawMaxLog = Math.log10(maxHz);
  const maxLog = rawMaxLog > minLog ? rawMaxLog : minLog + 1;
  const xOf = (hz) => padL + ((Math.log10(hz) - minLog) / (maxLog - minLog)) * plotW;

  const [dbMin, dbMax] = niceBounds(dbPts.map((p) => p.db), 3, 12);
  const yDb = (db) => magTop + ((dbMax - db) / (dbMax - dbMin)) * magH;

  const phValues = phPts.length ? phPts.map((p) => p.phase) : [-90, 0];
  const phLo = Math.min(-90, Math.floor(Math.min(...phValues) / 45) * 45);
  const phHi = Math.max(0, Math.ceil(Math.max(...phValues) / 45) * 45);
  const phSpan = phHi > phLo ? phHi - phLo : 90;
  const yPh = (deg) => phTop + ((phHi - deg) / phSpan) * phH;

  const resolvedSummary = summary ?? bodeSummary(points);
  const corners = [
    resolvedSummary?.low_3db_hz,
    resolvedSummary?.high_3db_hz,
  ].filter((f) => isPosFinite(f) && f >= minHz && f <= maxHz);

  const safeTitle = escapeXml(title);
  const descParts = [`${clean.length} frequency points from ${formatHz(minHz)} to ${formatHz(maxHz)}`];
  if (corners.length) descParts.push(`-3 dB corner at ${corners.map(formatHz).join(' and ')}`);
  const safeDesc = escapeXml(descParts.join('; '));

  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${safeTitle}" class="bode-svg">`,
    `<title>${safeTitle}</title>`,
    `<desc>${safeDesc}</desc>`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="3" fill="var(--screen)"/>`,
    `<rect x="${padL}" y="${magTop}" width="${plotW}" height="${magH}" fill="none" stroke="var(--screen-grid)"/>`,
    `<rect x="${padL}" y="${phTop}" width="${plotW}" height="${phH}" fill="none" stroke="var(--screen-grid)"/>`,
    `<text x="${padL}" y="16" fill="var(--screen-text)" font-family="var(--font)" font-size="11" font-weight="600">${safeTitle}</text>`,
    `<text x="${width - padR}" y="16" text-anchor="end" fill="var(--screen-dim)" font-family="var(--mono)" font-size="10">dB / deg</text>`,
  ];

  // Log-frequency decade gridlines and axis labels.
  const decades = decadeValues(minHz, maxHz);
  for (const { exp, hz } of decades) {
    const x = xOf(hz).toFixed(2);
    out.push(`<line data-decade="${exp}" x1="${x}" y1="${magTop}" x2="${x}" y2="${magTop + magH}" stroke="var(--screen-grid)" stroke-dasharray="2 3"/>`);
    out.push(`<line x1="${x}" y1="${phTop}" x2="${x}" y2="${phTop + phH}" stroke="var(--screen-grid)" stroke-dasharray="2 3"/>`);
    out.push(`<text x="${x}" y="${phTop + phH + 15}" text-anchor="middle" fill="var(--screen-dim)" font-family="var(--mono)" font-size="10">${escapeXml(formatHz(hz))}</text>`);
  }
  out.push(`<text x="${padL + plotW / 2}" y="${height - 5}" text-anchor="middle" fill="var(--screen-dim)" font-family="var(--font)" font-size="10">Frequency (log10 Hz)</text>`);

  // Horizontal magnitude gridlines (4 intervals).
  for (let i = 0; i <= 4; i += 1) {
    const v = dbMin + ((dbMax - dbMin) * i) / 4;
    const y = yDb(v).toFixed(2);
    out.push(`<line x1="${padL}" y1="${y}" x2="${padL + plotW}" y2="${y}" stroke="var(--screen-grid)" stroke-opacity="0.6"/>`);
    out.push(`<text x="${padL - 6}" y="${(Number(y) + 3).toFixed(2)}" text-anchor="end" fill="var(--screen-dim)" font-family="var(--mono)" font-size="10">${escapeXml(`${Math.round(v * 10) / 10} dB`)}</text>`);
  }

  // Horizontal phase gridlines.
  const phTicks = [];
  for (let deg = phLo; deg <= phHi; deg += 45) phTicks.push(deg);
  const phStep = phTicks.length > 5 ? 2 : 1;
  phTicks.forEach((deg, idx) => {
    if (idx % phStep !== 0 && idx !== phTicks.length - 1) return;
    const y = yPh(deg).toFixed(2);
    out.push(`<line x1="${padL}" y1="${y}" x2="${padL + plotW}" y2="${y}" stroke="var(--screen-grid)" stroke-opacity="0.6"/>`);
    out.push(`<text x="${padL - 6}" y="${(Number(y) + 3).toFixed(2)}" text-anchor="end" fill="var(--screen-dim)" font-family="var(--mono)" font-size="10">${escapeXml(`${deg} deg`)}</text>`);
  });

  // -3 dB reference line and corner markers.
  if (Number.isFinite(resolvedSummary?.passband_db) && corners.length > 0) {
    const targetDb = resolvedSummary.passband_db - HALF_POWER_DB;
    if (targetDb >= dbMin && targetDb <= dbMax) {
      const ty = yDb(targetDb).toFixed(2);
      out.push(`<line x1="${padL}" y1="${ty}" x2="${padL + plotW}" y2="${ty}" stroke="var(--warning)" stroke-width="1" stroke-dasharray="4 3"/>`);
    }
    for (const fc of corners) {
      const cx = xOf(fc);
      const cy = yDb(targetDb);
      const anchor = cx > padL + plotW * 0.65 ? 'end' : 'start';
      const labelX = anchor === 'end' ? cx - 5 : cx + 5;
      out.push(`<line data-corner="${fc.toPrecision(6)}" x1="${cx.toFixed(2)}" y1="${magTop}" x2="${cx.toFixed(2)}" y2="${phTop + phH}" stroke="var(--warning)" stroke-width="1" stroke-dasharray="3 3"/>`);
      if (targetDb >= dbMin && targetDb <= dbMax) {
        out.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="3.5" fill="var(--warning)" stroke="var(--screen)" stroke-width="1"/>`);
      }
      out.push(`<text x="${labelX.toFixed(2)}" y="${magTop + 12}" text-anchor="${anchor}" fill="var(--warning)" font-family="var(--mono)" font-size="10">${escapeXml(`-3 dB ${formatHz(fc)}`)}</text>`);
    }
  }

  // Magnitude curve.
  const magPath = dbPts.map((p) => `${xOf(p.hz).toFixed(2)},${yDb(p.db).toFixed(2)}`).join(' ');
  out.push(`<polyline fill="none" stroke="var(--accent-text)" stroke-width="1.75" stroke-linejoin="round" points="${magPath}"/>`);

  // Phase curve.
  if (phPts.length > 0) {
    const phPath = phPts.map((p) => `${xOf(p.hz).toFixed(2)},${yPh(p.phase).toFixed(2)}`).join(' ');
    out.push(`<polyline fill="none" stroke="var(--good)" stroke-width="1.5" stroke-linejoin="round" points="${phPath}"/>`);
  }

  out.push('</svg>');
  return out.join('');
}
