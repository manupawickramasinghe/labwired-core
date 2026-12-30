// A map of cells made smooth, and the lines of equal value on it. Places are in cells: 0, 0 is the corner of the first one.

/** Values where there is no board, from the nearest cells that are, so that the colours run on to the edge */
function filled({ columns, rows, on, degrees }) {
  const values = Float32Array.from(degrees);
  const known = Uint8Array.from(on);
  let open = [];
  known.forEach((is, i) => { if (!is) open.push(i); });
  while (open.length && open.length < known.length) {
    const found = [];
    for (const i of open) {
      const [c, r] = [i % columns, Math.floor(i / columns)];
      let [sum, count] = [0, 0];
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++) {
        for (let x = Math.max(0, c - 1); x <= Math.min(columns - 1, c + 1); x++) if (known[y * columns + x]) { sum += values[y * columns + x]; count += 1; }
      }
      if (count) found.push([i, sum / count]);
    }
    for (const [i, value] of found) { values[i] = value; known[i] = 1; }
    open = open.filter((i) => !known[i]);
  }
  return values;
}

/** For each new place between `count` cells: the four cells around it and how much each counts (Catmull-Rom: the curve goes through the values) */
function weights(count, size) {
  return Array.from({ length: size }, (_, i) => {
    const at = ((i + 0.5) / size) * count - 0.5;
    const first = Math.floor(at);
    const t = at - first;
    const share = [((2 - t) * t - 1) * t, (3 * t - 5) * t * t + 2, ((4 - 3 * t) * t + 1) * t, (t - 1) * t * t].map((w) => w / 2);
    return [-1, 0, 1, 2].map((k, n) => [Math.min(count - 1, Math.max(0, first + k)), share[n]]);
  });
}

/** map: { columns, rows, on: 1 where there is board, degrees }. -> { width, height, values } with `width` places across, without visible cells */
export function smooth(map, width) {
  const { columns, rows } = map;
  const values = filled(map);
  const height = Math.max(1, Math.round((width * rows) / columns));
  const [low, high] = values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
  const [across, down] = [weights(columns, width), weights(rows, height)];
  const wide = new Float32Array(width * rows);
  for (let r = 0; r < rows; r++) for (let x = 0; x < width; x++) for (const [c, share] of across[x]) wide[r * width + x] += share * values[r * columns + c];
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (const [r, share] of down[y]) for (let x = 0; x < width; x++) out[y * width + x] += share * wide[r * width + x];
    // the curve may not go beyond what was worked out
    for (let x = 0; x < width; x++) out[y * width + x] = Math.min(high, Math.max(low, out[y * width + x]));
  }
  return { width, height, values: out };
}

/** The value of the map at a place from 0, 0 to 1, 1, or null where there is no board */
export function valueAt({ columns, rows, on, degrees }, [x, y]) {
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  const [fx, fy] = [x * columns - 0.5, y * rows - 0.5];
  if (!on[Math.min(rows - 1, Math.floor(y * rows)) * columns + Math.min(columns - 1, Math.floor(x * columns))]) return null;
  let [sum, count] = [0, 0];
  for (const r of [Math.floor(fy), Math.floor(fy) + 1]) {
    for (const c of [Math.floor(fx), Math.floor(fx) + 1]) {
      if (r < 0 || c < 0 || r >= rows || c >= columns || !on[r * columns + c]) continue;
      const share = (1 - Math.abs(fx - c)) * (1 - Math.abs(fy - r));
      sum += share * degrees[r * columns + c];
      count += share;
    }
  }
  return count ? sum / count : null;
}

/** Where a map has this value: lines [[x, y], ...] in places of the map, each as long as it goes. A closed line ends where it starts */
export function contours({ width, height, values }, level) {
  const at = (x, y) => values[y * width + x] - level;
  const ends = new Map(); // 'edge' -> its lines
  const lines = new Set();
  // an edge between two places is named after the first one, and by its direction
  const cross = (x, y, down) => {
    const [a, b] = [at(x, y), down ? at(x, y + 1) : at(x + 1, y)];
    const t = a / (a - b);
    return { key: 2 * (y * width + x) + (down ? 1 : 0), p: down ? [x + 0.5, y + t + 0.5] : [x + t + 0.5, y + 0.5] };
  };
  const join = (a, b) => {
    const [first, second] = [ends.get(a.key), ends.get(b.key)];
    ends.delete(a.key);
    ends.delete(b.key);
    if (first && first === second) return void first.points.push(first.points[0]); // closed
    const line = first ?? { points: [a.p], from: a.key, to: a.key };
    if (first && first.to !== a.key) turn(first);
    if (!second) {
      line.points.push(b.p);
      line.to = b.key;
    } else {
      if (second.from !== b.key) turn(second);
      line.points.push(...second.points);
      line.to = second.to;
      lines.delete(second);
    }
    lines.add(line);
    ends.set(line.from, line);
    ends.set(line.to, line);
  };
  const turn = (line) => { line.points.reverse(); [line.from, line.to] = [line.to, line.from]; };
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const [a, b, c, d] = [at(x, y) >= 0, at(x + 1, y) >= 0, at(x + 1, y + 1) >= 0, at(x, y + 1) >= 0]; // clockwise
      if (a === b && b === c && c === d) continue;
      const [top, right, bottom, left] = [a !== b && cross(x, y, false), b !== c && cross(x + 1, y, true), c !== d && cross(x, y + 1, false), d !== a && cross(x, y, true)];
      const cut = [top, right, bottom, left].filter(Boolean);
      if (cut.length === 2) join(...cut);
      else { // a saddle: the middle says which corners hang together
        const high = at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1) >= 0;
        if (high === a) { join(top, right); join(bottom, left); } else { join(top, left); join(right, bottom); }
      }
    }
  }
  return [...lines].map((line) => line.points);
}
