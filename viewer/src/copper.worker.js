// Works out the copper of a board off the page's own thread: a large ground area takes about a second.
import { NetCopper } from './copper-loss.js';
import { arrowsOf, lossesOf, strong } from './flow.js';
import { readCopper } from './kicad-copper.js';
import { currentAt, placeAt, touchable } from './probe.js';

let nets = new Map();
let last; // the place of the back layer
let board;
let things; // for the probe, made when it is first used

onmessage = ({ data }) => {
  const { type, id } = data;
  try {
    if (type === 'open') {
      board = readCopper(data.text);
      things = null;
      last = board.layers.length - 1;
      nets = new Map(board.nets.filter((net) => net.pads.length > 1).map((net) => [net.name, new NetCopper(net, board, (ref) => data.joins[ref])]));
      postMessage({ type: 'nets', id, assumed: board.assumed, nets: [...nets.values()].map((net) => net.summary) });
    } else if (type === 'find') {
      const layer = data.side === 'back' ? last : 0;
      things ??= touchable(board);
      const place = placeAt(things, { ...data, layer });
      postMessage({ type: 'found', id, turn: data.turn, place: place && { ...place, at: data.at, layer } });
    } else if (type === 'through') {
      const { place, squares } = data;
      const lines = nets.get(place.net)?.under(squares, true).lines ?? [];
      postMessage({ type: 'found', id, turn: data.turn, place: currentAt(lines, place, board.layers[place.layer].thickness) });
    } else {
      const losses = new Map();
      const lines = [];
      for (const [name, squares] of data.squares) {
        const { lines: own = [], ...loss } = nets.get(name).under(squares, data.lines);
        losses.set(name, loss);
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
      postMessage({ type: 'losses', id, shows: data.shows, losses, lines: data.lines ? Float32Array.from(shown) : null, arrows: data.shows === 'flow' ? strong(arrows, densest) : null });
    }
  } catch (error) {
    postMessage({ type: 'error', id, message: error.message });
  }
};
