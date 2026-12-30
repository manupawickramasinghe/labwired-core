// How warm a board gets from its parts and its copper: the one place where the page, the tools for agents and boardscan get it from.
import { bodiesOn, powerOn, spread } from './board-heat.js';
import { RHO } from './copper-net.js';
import { knownHeight } from './part-height.js';

/**
 * shape: from readShape(), with the parts that are fitted. grid: from gridOf(). copper: from readCopper(). nets: Map(name -> NetCopper).
 * squares: Map(net -> squares of its currents, see NetCopper.under()). watts: Map(ref -> power of the part). wind: W/(m² K) from each side.
 * before: an earlier answer, to be quicker -> { warmer: degrees above the air for each cell, watts: of all together, copper: the watts of the copper }
 */
export function warmBoard({ shape, grid, copper, nets, squares, watts, wind, before }) {
  const [mx, my] = shape.middle;
  const seen = new Set();
  const first = shape.parts.filter((p) => p.ref && !seen.has(p.ref) && seen.add(p.ref));
  const sources = first.filter((p) => watts.get(p.ref) > 0).map((p) => ({ ref: p.ref, box: p.box, watts: watts.get(p.ref) }));
  let lost = 0;
  for (const [name, own] of squares) {
    for (const { layer, line: [[x1, y1], [x2, y2]], width, density } of nets.get(name).under(own, true).lines) {
      // R I² with I = density x width x thickness
      const heat = RHO * density ** 2 * Math.hypot(x2 - x1, y2 - y1) * width * copper.layers[layer].thickness;
      if (heat <= 1e-9) continue;
      lost += heat;
      sources.push({ watts: heat, box: [Math.min(x1, x2) - mx, Math.min(y1, y2) - my, Math.max(x1, x2) - mx, Math.max(y1, y2) - my] });
    }
  }
  const bodies = bodiesOn(grid, first.map((p) => ({ ref: p.ref, box: p.box, height: knownHeight(p.footprint) })), wind);
  return { warmer: spread(grid, powerOn(grid, sources, bodies), wind, before, bodies), watts: sources.reduce((sum, s) => sum + s.watts, 0), copper: lost };
}
