// Passive part sensitivity helpers backed by `labwired-spice` WASM exports.
// Pure ES module (no DOM/CSS imports) so Node unit tests can import it directly.

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isValidNode = (node) => typeof node === 'string' && node.trim().length > 0 && !node.trim().startsWith('--');
const SPICE_POSITIVE = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:[a-z]+)?$/i;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function normalizeFreq(freqOrDc) {
  if (freqOrDc === undefined || freqOrDc === null || freqOrDc === '') return 'dc';
  if (typeof freqOrDc === 'number') {
    return Number.isFinite(freqOrDc) && freqOrDc > 0 ? String(freqOrDc) : null;
  }
  if (typeof freqOrDc === 'string') {
    const trimmed = freqOrDc.trim();
    if (!trimmed) return 'dc';
    if (trimmed.toLowerCase() === 'dc') return 'dc';
    if (trimmed.startsWith('-')) return null;
    if (SPICE_POSITIVE.test(trimmed)) {
      const asNum = Number(trimmed);
      if (Number.isFinite(asNum) && asNum <= 0) return null;
      return trimmed;
    }
  }
  return null;
}

function formatBase(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'n/a';
  return `${Number(v.toPrecision(5))} V`;
}

function formatSignedPct(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'n/a';
  return `${v >= 0 ? '+' : ''}${v.toFixed(4)}%`;
}

/** Runs passive sensitivity via `engine.spice_parts`, returning `{ ok: false, reason }` honestly when unavailable. */
export async function runSensitivity(engine, netlist, node, freqOrDc = 'dc') {
  if (!engine || typeof engine.spice_parts !== 'function') {
    return {
      ok: false,
      reason: 'This WASM engine build does not export spice_parts. Rebuild the engine to run sensitivity analysis.',
    };
  }
  if (typeof netlist !== 'string' || !netlist.trim()) {
    return { ok: false, reason: 'No SPICE netlist is available for this project.' };
  }
  if (!isValidNode(node)) {
    return { ok: false, reason: `'${node}' is not a valid node name.` };
  }
  const freqArg = normalizeFreq(freqOrDc);
  if (!freqArg) {
    return { ok: false, reason: `'${freqOrDc}' must be "dc" or a positive frequency in Hz.` };
  }
  try {
    const raw = await engine.spice_parts(netlist, node.trim(), freqArg);
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!isPlainObject(data) || data.command !== 'parts' || !Array.isArray(data.sensitivities)) {
      return { ok: false, reason: data?.reason || 'Unexpected sensitivity response from WASM engine.' };
    }
    const sensitivities = [...data.sensitivities]
      .filter((row) => isPlainObject(row) && typeof row.part === 'string' && typeof row.delta_pct === 'number' && Number.isFinite(row.delta_pct))
      .sort((a, b) => Math.abs(b.delta_pct) - Math.abs(a.delta_pct) || a.part.localeCompare(b.part));
    return {
      ok: true,
      node: data.node ?? node.trim(),
      frequency: data.frequency,
      base_value: data.base_value ?? null,
      sensitivities,
    };
  } catch (error) {
    return { ok: false, reason: error?.message ?? String(error) };
  }
}

/** Renders an escaped HTML ranked horizontal bar chart and table for part sensitivity results. */
export function sensitivityTableHtml(result) {
  if (!result || result.ok === false) {
    const reason = escapeHtml(result?.reason || 'Sensitivity analysis could not run.');
    return `<p class="hint spice-error">${reason}</p>`;
  }
  const rows = Array.isArray(result.sensitivities) ? result.sensitivities : [];
  const freqLabel = result.frequency === 'dc' ? 'DC' : `${result.frequency} Hz`;
  const summary = `<p class="spice-summary"><strong>${escapeHtml(result.node)}</strong> at ${escapeHtml(freqLabel)} · base <span class="number">${escapeHtml(formatBase(result.base_value))}</span></p>`;
  if (rows.length === 0) {
    return `${summary}<p class="hint">No passive parts affect this node.</p>`;
  }
  const sorted = [...rows]
    .filter((row) => isPlainObject(row) && typeof row.part === 'string' && typeof row.delta_pct === 'number' && Number.isFinite(row.delta_pct))
    .sort((a, b) => Math.abs(b.delta_pct) - Math.abs(a.delta_pct) || a.part.localeCompare(b.part));
  const maxAbs = Math.max(...sorted.map((r) => Math.abs(r.delta_pct)), 0);
  const body = sorted.map((row, idx) => {
    const abs = Math.abs(row.delta_pct);
    const widthPct = maxAbs > 0 ? Math.max(2, Math.round((abs / maxAbs) * 1000) / 10) : 0;
    const isTop = maxAbs > 0 && (idx < 2 || abs >= maxAbs * 0.5);
    const dirClass = row.delta_pct >= 0 ? 'pos' : 'neg';
    const rowClass = isTop ? 'spread-row top' : 'spread-row';
    const effect = `+1% moves it ${formatSignedPct(row.delta_pct)}`;
    return [
      `<tr class="${rowClass}">`,
      `<th scope="row" class="number">${escapeHtml(row.part)}</th>`,
      `<td class="spread-bar-cell" aria-hidden="true"><span class="spread-track"><span class="spread-bar ${dirClass}" style="width:${widthPct}%"></span></span></td>`,
      `<td class="number">${escapeHtml(effect)}</td>`,
      '</tr>',
    ].join('');
  }).join('');
  return [
    summary,
    '<table class="list spread-table">',
    '<thead><tr><th scope="col">Part</th><th scope="col">Impact</th><th scope="col">Effect</th></tr></thead>',
    `<tbody>${body}</tbody>`,
    '</table>',
  ].join('');
}
