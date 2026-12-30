// Pictures of the current in the copper: which way it goes, and the voltage that is lost on the way.
//
// place, from NetCopper.flow() in copper-loss.js: { tracks: [{ layer, line: [a, b], width, amps, density, volts: [at a, at b] }],
// cells: [{ layer, at, size, vector: [x, y] in A/mm, density, volts }] }. amps above 0 go from a to b, as usual from plus to
// minus. volts are counted down from the highest place of the net.

const EVERY = 1.5; // mm between arrows in a filled area
const LEAST = 0.02; // of the strongest current: less is not drawn
const PIECE = 1; // mm: a longer track changes its colour on the way

/**
 * Arrows for one net, as numbers in one list: [back (0 or 1), x1, y1, x2, y2, width, density] from where to where, with the current.
 * last: the place of the back layer. The inner layers cannot be seen
 */
export function arrowsOf({ tracks, cells }, last) {
  const seen = ({ layer }) => layer === 0 || layer === last;
  const found = tracks.filter((t) => seen(t) && t.amps).map(({ layer, line: [a, b], width, amps, density }) => ({ layer, from: amps > 0 ? a : b, to: amps > 0 ? b : a, width, density }));
  const blocks = new Map();
  for (const { layer, at, size, vector, density } of cells.filter(seen)) {
    const key = [layer, ...at.map((v) => Math.floor(v / EVERY))].join(' ');
    const block = blocks.get(key) ?? { layer, sum: [0, 0], at: [0, 0], density: 0, count: 0, size };
    [0, 1].forEach((k) => { block.sum[k] += vector[k]; block.at[k] += at[k]; });
    block.density += density;
    block.count += 1;
    blocks.set(key, block);
  }
  for (const { layer, sum, at, density, count, size } of blocks.values()) {
    const strength = Math.hypot(...sum);
    if (!strength) continue;
    const half = Math.max(EVERY, size) * 0.4;
    const [x, y] = at.map((v) => v / count);
    const [dx, dy] = sum.map((v) => (v / strength) * half);
    found.push({ layer, from: [x - dx, y - dy], to: [x + dx, y + dy], width: EVERY / 2, density: density / count });
  }
  return found.flatMap(({ layer, from, to, width, density }) => [layer && 1, ...from, ...to, width, density]);
}

/** Without the arrows for next to no current. full: the density of the strongest */
export function strong(arrows, full) {
  const kept = [];
  for (let i = 0; i < arrows.length; i += 7) if (arrows[i + 6] >= LEAST * full) for (let k = 0; k < 7; k++) kept.push(arrows[i + k]);
  return Float32Array.from(kept);
}

/** Lines to colour by the voltage lost up to there, in the same kind of list, with volts in the last place */
export function lossesOf({ tracks, cells }, last) {
  const seen = ({ layer }) => layer === 0 || layer === last;
  return [
    ...cells.filter(seen).flatMap(({ layer, at: [x, y], size, volts }) => [layer && 1, x - size / 2, y, x + size / 2, y, size, volts]),
    ...tracks.filter(seen).flatMap(({ layer, line: [a, b], width, volts }) => {
      const pieces = Math.min(200, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / PIECE));
      const on = (t) => [0, 1].map((k) => a[k] + t * (b[k] - a[k]));
      return Array.from({ length: pieces }, (_, i) => [layer && 1, ...on(i / pieces), ...on((i + 1) / pieces), width, volts[0] + ((i + 0.5) / pieces) * (volts[1] - volts[0])]).flat();
    }),
  ];
}

/**
 * Where to draw arrows on these lines, `gap` mm apart, at most `most`. shift: 0 to 1, how far they have moved to the next one.
 * -> [{ back, at: [x, y], turn: radians from the x axis towards y, width, density }]. Short pieces one after the other share their arrows.
 */
export function along(arrows, gap, most, shift = 0) {
  let length = 0;
  for (let i = 0; i < arrows.length; i += 7) length += Math.hypot(arrows[i + 3] - arrows[i + 1], arrows[i + 4] - arrows[i + 2]);
  const step = Math.max(gap, length / most);
  const found = [];
  let next = (shift % 1) * step;
  for (let i = 0; i < arrows.length; i += 7) {
    const [back, x1, y1, x2, y2, width, density] = arrows.slice(i, i + 7);
    const long = Math.hypot(x2 - x1, y2 - y1);
    for (; next < long; next += step) found.push({ back: Boolean(back), at: [x1 + ((x2 - x1) * next) / long, y1 + ((y2 - y1) * next) / long], turn: Math.atan2(y2 - y1, x2 - x1), width, density });
    next -= long;
  }
  return found.slice(0, most);
}
