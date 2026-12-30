// What a probe touches on the copper of a board. Lengths are in mm, in the place of the KiCad file.
import { boxOf, isInside, nearest } from './plane.js';

const RANK = { pad: 0, via: 1, track: 2, area: 3 }; // a pad lies on its track, and both lie in an area

/** How far a point is from the edge of a polygon; 0 inside it */
const awayFrom = (polygon, at) => (isInside(polygon, at) ? 0 : Math.min(...polygon.map((p, i) => nearest(p, polygon[(i + 1) % polygon.length], at).away)));
const near = ([x1, y1, x2, y2], [x, y], reach) => x >= x1 - reach && x <= x2 + reach && y >= y1 - reach && y <= y2 + reach;

/** All that can be touched on a board, from readCopper() in kicad-copper.js: each with the box around it, to be quick */
export function touchable({ nets }) {
  return nets.flatMap((net) => {
    const of = (kind, layers, box, away, more) => ({ net, kind, layers, box, away, more });
    return [
      ...net.pads.flatMap(({ ref, number, layers, polygons }) => polygons.map((p) => of('pad', layers, boxOf(p), (at) => awayFrom(p, at), { ref, number }))),
      ...net.vias.map(({ at, radius, layers }) => of('via', layers, boxOf([[at[0] - radius, at[1] - radius], [at[0] + radius, at[1] + radius]]), (p) => Math.max(0, Math.hypot(p[0] - at[0], p[1] - at[1]) - radius))),
      ...net.tracks.map(({ a, b, width, layer }) => {
        const [x1, y1, x2, y2] = boxOf([a, b]);
        return of('track', [layer], [x1 - width / 2, y1 - width / 2, x2 + width / 2, y2 + width / 2], (p) => Math.max(0, nearest(a, b, p).away - width / 2), { width });
      }),
      ...net.fills.map(({ layer, polygon }) => of('area', [layer], boxOf(polygon), (at) => awayFrom(polygon, at))),
    ];
  });
}

/**
 * things: from touchable(). at: [x, y]. ref: the part that was touched instead of the board: then its nearest pad counts.
 * -> { net: its name, kind: 'pad' | 'via' | 'track' | 'area', ref?, number?, width?, parts: [refs on this net] }, or null for bare board
 * What the point is on comes before what is only near it, and a pad before a via, a track and an area.
 */
export function placeAt(things, { at, layer, ref, reach = 0.3 }) {
  let best = null;
  for (const thing of things) {
    if (ref !== undefined ? thing.kind !== 'pad' || thing.more.ref !== ref : !thing.layers.includes(layer) || !near(thing.box, at, reach)) continue;
    const away = thing.away(at);
    if (ref === undefined && away > reach) continue;
    const rank = ref !== undefined ? 0 : RANK[thing.kind] + (away > 0 ? 10 : 0);
    if (!best || rank < best.rank || (rank === best.rank && away < best.away)) best = { thing, away, rank };
  }
  if (!best) return null;
  const { net, kind, more } = best.thing;
  return { net: net.name, kind, ...more, parts: [...new Set(net.pads.map((pad) => pad.ref))] };
}

/** The piece of copper at a point, of the lines from NetCopper.under(squares, true): -> { amps?, density in A/mm² }, or null */
export function currentAt(lines, { at, layer, kind }, thickness) {
  let best = null;
  for (const line of lines) {
    if (line.layer !== layer || Boolean(line.cell) !== (kind === 'area')) continue;
    const { away } = nearest(...line.line, at);
    if (away <= line.width && (!best || away < best.away)) best = { ...line, away };
  }
  if (!best) return null;
  return { density: best.density, ...(kind === 'area' ? {} : { amps: best.density * best.width * thickness }) };
}
