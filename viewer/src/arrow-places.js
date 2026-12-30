// Where the arrows of a current stand and how they move. arrows, from flow.js: 7 numbers each, back (0 or 1), x1, y1, x2, y2,
// width, density. Tracks give one piece after the other; an area gives a short line in each square of BLOCK mm.
const BLOCK = 1.5; // as EVERY in flow.js
const AREA_WIDTH = BLOCK / 2;
const AREA_LENGTH = BLOCK * 0.8;
const SAME = 1e-3; // mm

const share = (v) => v - Math.floor(v);

/** Tracks that follow each other with about the same current become one line */
function chains(tracks) {
  const key = (back, [x, y]) => `${back} ${Math.round(x / SAME / 10)} ${Math.round(y / SAME / 10)}`;
  const starts = Map.groupBy(tracks, (t) => key(t.back, t.from));
  const used = new Set();
  const next = (t) => (starts.get(key(t.back, t.to)) ?? []).find((n) => !used.has(n) && Math.abs(n.density - t.density) < 0.15 * t.density);
  const ends = new Set(tracks.map((t) => key(t.back, t.to)));
  const found = [];
  // those that nothing leads to come first, then what is left in the middle
  for (const first of [...tracks.filter((t) => !ends.has(key(t.back, t.from))), ...tracks]) {
    if (used.has(first)) continue;
    const line = [];
    for (let t = first; t; t = next(t)) { used.add(t); line.push(t); }
    found.push(line);
  }
  return found;
}

/** An area, and not a track: the short line in each square of it */
const isSquare = (width, length) => Math.abs(width - AREA_WIDTH) < SAME && Math.abs(length - AREA_LENGTH) < 2 * SAME;

/**
 * full: the density of the strongest. gap: mm between arrows. most: how many arrows there may be
 * -> [{ back, density, strength: 0 to 1, count: how many arrows, width, line: [{ from, to, start, length }], length }] for a track, and with `at` and `turn` for a place in an area
 */
export function piecesOf(arrows, full, gap, most) {
  const all = [];
  for (let i = 0; i < arrows.length; i += 7) {
    const [back, x1, y1, x2, y2, width, density] = arrows.slice(i, i + 7);
    all.push({ back: Boolean(back), from: [x1, y1], to: [x2, y2], width, density, length: Math.hypot(x2 - x1, y2 - y1) });
  }
  const only = all.every((p) => Math.abs(p.width - AREA_WIDTH) < SAME); // the whole board, as for heat
  const isArea = (p) => only || isSquare(p.width, p.length);
  const strength = (density) => Math.min(1, density / full);
  const lines = chains(all.filter((p) => !isArea(p))).map((parts) => {
    let length = 0;
    const line = parts.map((p) => { const start = length; length += p.length; return { from: p.from, to: p.to, start, length: p.length }; });
    const { back, width, density } = parts.reduce((a, b) => (b.length > a.length ? b : a));
    return { back, width, density, strength: strength(density), line, length, count: Math.round(length / gap) || (length > gap * 0.4 ? 1 : 0) };
  });
  const areas = all.filter(isArea).map(({ back, from, to, density }) => {
    const middle = [0, 1].map((k) => (from[k] + to[k]) / 2);
    const square = middle.map((v) => Math.floor(v / BLOCK));
    const even = square.map((v) => (v + 0.5) * BLOCK);
    // in the middle of its square, unless the copper is only at its edge
    const at = Math.hypot(even[0] - middle[0], even[1] - middle[1]) < BLOCK * 0.35 ? even : middle;
    return { back, density, strength: strength(density), square, at, turn: Math.atan2(to[1] - from[1], to[0] - from[0]), count: 1 };
  });
  const room = most - lines.reduce((sum, l) => sum + l.count, 0);
  let every = Math.max(1, Math.round((gap * (only ? 1.6 : 1)) / BLOCK)); // fewer and larger ones if the whole board is full of them
  const thinned = () => areas.filter(({ square }) => square.every((v) => ((v % every) + every) % every === 0));
  while (every < 50 && thinned().length > room) every += 1;
  return [...lines, ...thinned().map((a) => ({ ...a, step: every * BLOCK }))].filter((p) => p.count);
}

/** Few different speeds, so that an arrow does not jump when its current changes a little */
const speedOf = (strength, slowest) => [[0.5, 1], [0.25, 0.5], [0.125, 0.25]].find(([least]) => strength >= least)?.[1] ?? slowest;

/** shift: how often the strongest arrows have reached the next one's place. -> [{ back, at, turn, size in mm }], in the order of the pieces */
export function arrowPlaces(pieces, gap, shift = 0, slowest = 0.15) {
  return pieces.flatMap((piece, n) => {
    const { back, strength, count } = piece;
    const moved = shift * speedOf(strength, slowest);
    const size = 0.5 + 0.45 * Math.sqrt(strength);
    if (piece.at) {
      const phase = share(0.5 + moved * (0.85 + 0.3 * share(n * 0.618034))); // not all at once
      const by = (phase - 0.5) * piece.step * 0.8;
      return [{ back, at: [piece.at[0] + by * Math.cos(piece.turn), piece.at[1] + by * Math.sin(piece.turn)], turn: piece.turn, size: piece.step * 1.1 * size * Math.sin(Math.PI * phase) ** 0.5 }];
    }
    const { line, length, width } = piece;
    const step = length / count;
    return Array.from({ length: count }, (_, i) => {
      const along = ((i + share(0.5 + moved)) % count) * step;
      const { from, to, start, length: long } = line.findLast((part) => part.start <= along);
      const t = (along - start) / (long || 1);
      return { back, at: [0, 1].map((k) => from[k] + t * (to[k] - from[k])), turn: Math.atan2(to[1] - from[1], to[0] - from[0]), size: Math.min(gap, step * 1.4) * Math.min(size, Math.max(0.75, (width * 1.7) / gap)) };
    });
  });
}
