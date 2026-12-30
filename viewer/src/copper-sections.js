// The current through whole cross-sections of the copper: what a density means for a board, and not the peak of one cell of the calculation.

const SHARE = 0.1; // of the net's current: a cut across less of it is only a corner of an area
/**
 * The current through whole cross-sections: every track, and the straight cuts across the areas. net: a NetCopper. parts: from steadyParts(), or
 * one list of steady currents. -> [{ kind: 'track' or 'area', layer, line, width, amps, density }], the densest first.
 * One cell of an area is no cross-section: next to a pad, which counts as a perfect conductor, it shows a peak that gets higher with smaller cells.
 */
export function crossSections({ network: { tracks, cuts, links }, volts, board: { layers } }, parts) {
  const flows = parts.map((amps) => { const v = volts(amps); return links.map(([a, b, siemens]) => (v[a] - v[b]) * siemens); });
  const of = (kind) => ({ layer, line, width, links: own }) => {
    const amps = Math.hypot(...flows.map((flow) => own.reduce((sum, i) => sum + (flow[i] ?? 0), 0)));
    return { kind, layer, line, width, amps, density: amps / width / layers[layer].thickness };
  };
  const all = Math.max(0, ...(parts[0] ?? []).map((_, i) => Math.hypot(...parts.map((amps) => amps[i]))));
  return [...tracks.map(of('track')), ...cuts.map(of('area')).filter((cut) => cut.amps >= SHARE * all)].sort((a, b) => b.density - a.density);
}

/**
 * The cross-section of an area at a place. sections: from crossSections(). reach: mm to the next cut, the size of a cell
 * Cuts run both ways through a place; the one that more current crosses is the one across it. null in a corner with next to no current
 */
export function sectionAt(sections, { at: [x, y], layer }, reach) {
  const through = ({ line: [[x1, y1], [x2, y2]] }) => x >= Math.min(x1, x2) - reach && x <= Math.max(x1, x2) + reach && y >= Math.min(y1, y2) - reach && y <= Math.max(y1, y2) + reach;
  return sections.filter((s) => s.kind === 'area' && s.layer === layer && through(s)).reduce((best, s) => (best && best.amps >= s.amps ? best : s), null);
}
