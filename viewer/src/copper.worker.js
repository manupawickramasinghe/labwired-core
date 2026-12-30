// Works out the copper of a board off the page's own thread: a large ground area takes about a second.
import { NetCopper, steadyParts } from './copper-loss.js';
import { crossSections, sectionAt } from './copper-sections.js';
import { arrowsOf, lossesOf, strong } from './flow.js';
import { gridOf, heatFlow, powerOn, spread, warmest } from './board-heat.js';
import { RHO } from './copper-net.js';
import { readCopper } from './kicad-copper.js';
import { readShape } from './kicad-shape.js';
import { currentAt, placeAt, touchable } from './probe.js';

let nets = new Map();
let last; // the place of the back layer
let board;
let things; // for the probe, made when it is first used
let text;
let warm; // for the heat of the board, made when it is first used: { shape, grid, before }

onmessage = ({ data }) => {
  const { type, id } = data;
  try {
    if (type === 'open') {
      board = readCopper(data.text);
      things = warm = null;
      text = data.text;
      last = board.layers.length - 1;
      nets = new Map(board.nets.filter((net) => net.pads.length > 1).map((net) => [net.name, new NetCopper(net, board, (ref) => data.joins[ref])]));
      postMessage({ type: 'nets', id, assumed: board.assumed, nets: [...nets.values()].map((net) => net.summary) });
    } else if (type === 'find') {
      const layer = data.side === 'back' ? last : 0;
      things ??= touchable(board);
      const place = placeAt(things, { ...data, layer });
      postMessage({ type: 'found', id, turn: data.turn, place: place && { ...place, at: data.at, layer } });
    } else if (type === 'heat') {
      if (!warm) {
        const shape = readShape(text);
        warm = { shape, grid: gridOf(shape, board) };
      }
      const { shape: { parts, middle: [mx, my] }, grid } = warm;
      const sources = data.parts.flatMap(({ ref, watts }) => parts.filter((p) => p.ref === ref).slice(0, 1).map(({ box }) => ({ box, watts })));
      for (const [name, squares] of data.squares) {
        for (const { layer, line: [[x1, y1], [x2, y2]], width, density } of nets.get(name).under(squares, true).lines) {
          // R I² with I = density x width x thickness
          const watts = RHO * density ** 2 * Math.hypot(x2 - x1, y2 - y1) * width * board.layers[layer].thickness;
          if (watts > 1e-9) sources.push({ watts, box: [Math.min(x1, x2) - mx, Math.min(y1, y2) - my, Math.max(x1, x2) - mx, Math.max(y1, y2) - my] });
        }
      }
      const degrees = (warm.before = spread(grid, powerOn(grid, sources), data.wind, warm.before));
      const { at, warmer } = warmest(grid, degrees);
      const near = parts.filter(({ box: [x1, y1, x2, y2] }) => at[0] >= x1 && at[0] <= x2 && at[1] >= y1 && at[1] <= y2)[0]?.ref;
      const arrows = arrowsOf({ tracks: [], cells: heatFlow(grid, degrees) }, last);
      let most = 0;
      for (let i = 6; i < arrows.length; i += 7) most = Math.max(most, arrows[i]);
      postMessage({ type: 'found', id, turn: data.turn, place: {
        columns: grid.columns, rows: grid.rows, on: grid.on, degrees: Float32Array.from(degrees), most: warmer, near,
        watts: sources.reduce((sum, s) => sum + s.watts, 0), arrows: { list: strong(arrows, most), full: most },
      } });
    } else if (type === 'through') {
      const { place, squares } = data;
      const lines = nets.get(place.net)?.under(squares, true).lines ?? [];
      const here = currentAt(lines, place, board.layers[place.layer].thickness);
      const net = nets.get(place.net);
      // of an area the average over its cross-section counts: one cell at a pad shows more than there is
      const section = here && place.kind === 'area' ? sectionAt(crossSections(net, steadyParts(squares)), place, net.network.cells[0].size) : null;
      postMessage({ type: 'found', id, turn: data.turn, place: section ? { amps: section.amps, density: section.density, width: section.width, here: here.density } : here });
    } else {
      const losses = new Map();
      const lines = [];
      let top = null; // the densest cross-section of all nets
      for (const [name, squares] of data.squares) {
        const { lines: own = [], ...loss } = nets.get(name).under(squares, data.lines);
        losses.set(name, loss);
        const [best] = data.lines && data.shows !== 'lost' ? crossSections(nets.get(name), steadyParts(squares)) : [];
        if (best?.density > (top?.density ?? 0)) top = { ...best, net: name, side: best.layer === 0 ? 'front' : best.layer === last ? 'back' : 'inside' };
        // the inner layers cannot be seen
        for (const { layer, line, width, density } of own) if (density > 0.01 && (layer === 0 || layer === last)) lines.push(layer && 1, ...line.flat(), width, density);
      }
      // the arrows, and the voltage lost, need currents with a direction
      const moments = [...(data.moments ?? [])].map(([name, { amps }]) => nets.get(name).flow(amps));
      const drops = data.shows === 'lost' ? moments.flatMap((flow) => lossesOf(flow, last)) : null;
      const arrows = data.shows === 'flow' ? moments.flatMap((flow) => arrowsOf(flow, last)) : [];
      let densest = 0;
      for (let i = 6; i < arrows.length; i += 7) densest = Math.max(densest, arrows[i]);
      const shown = drops ?? lines;
      postMessage({ type: 'losses', id, shows: data.shows, losses, top, lines: data.lines ? Float32Array.from(shown) : null, arrows: data.shows === 'flow' ? strong(arrows, densest) : null });
    }
  } catch (error) {
    postMessage({ type: 'error', id, message: error.message });
  }
};
