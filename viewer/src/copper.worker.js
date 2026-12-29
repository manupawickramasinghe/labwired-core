// Works out the copper of a board off the page's own thread: a large ground area takes about a second.
import { NetCopper } from './copper-loss.js';
import { readCopper } from './kicad-copper.js';

let nets = new Map();
let last; // the place of the back layer

onmessage = ({ data }) => {
  const { type, id } = data;
  try {
    if (type === 'open') {
      const board = readCopper(data.text);
      const apart = new Set(data.apart);
      last = board.layers.length - 1;
      nets = new Map(board.nets.filter((net) => net.pads.length > 1).map((net) => [net.name, new NetCopper(net, board, (ref) => apart.has(ref))]));
      postMessage({ type: 'nets', id, assumed: board.assumed, nets: [...nets.values()].map((net) => net.summary) });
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
