// Works out the copper of a board off the page's own thread: a large ground area takes about a second.
import { NetCopper } from './copper-loss.js';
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
      postMessage({ type: 'losses', id, losses, lines: data.lines ? Float32Array.from(lines) : null });
    }
  } catch (error) {
    postMessage({ type: 'error', id, message: error.message });
  }
};
