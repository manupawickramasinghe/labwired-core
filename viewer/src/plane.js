// A little geometry on polygons and lines. A point is [x, y]; a polygon is a list of points.

export const edgesOf = (polygon) => polygon.map((p, i) => [p, polygon[(i + 1) % polygon.length]]);
/** [left, top, right, bottom] */
export const boxOf = (points) => points.reduce(([x1, y1, x2, y2], [x, y]) => [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)], [Infinity, Infinity, -Infinity, -Infinity]);
export const boxesMeet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const add = (total, x) => total + x;
export const areaOf = (polygon) => Math.abs(edgesOf(polygon).map(([[ax, ay], [bx, by]]) => ax * by - bx * ay).reduce(add, 0)) / 2;

/** KiCad joins a hole to the outer edge by a cut, which is there twice and so does not count */
export function isInside(polygon, [x, y]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [[ax, ay], [bx, by]] = [polygon[i], polygon[j]];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

/** The place on the line from a to b that is nearest to p: { t: 0 at a, 1 at b; away: the distance } */
export function nearest([ax, ay], [bx, by], [x, y]) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return { t, away: Math.hypot(ax + t * dx - x, ay + t * dy - y) };
}
/** Is a point in a polygon, or at most so far from its edge? */
export const isNear = (polygon, p, reach) => isInside(polygon, p) || edgesOf(polygon).some(([a, b]) => nearest(a, b, p).away <= reach);

/** Where the line from a to b meets the line from c to d: { t: 0 at a, 1 at b; u: 0 at c, 1 at d }, or null */
export function crossing([ax, ay], [bx, by], [cx, cy], [dx, dy]) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (!d) return null;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

/** The stretches of the line x = at (axis 0) or y = at (axis 1) that are in any of the polygons: [[from, to], ...] in order */
export function stretches(polygons, axis, at) {
  const found = polygons.flatMap((polygon) => {
    const cuts = edgesOf(polygon).filter(([a, b]) => a[axis] > at !== b[axis] > at)
      .map(([a, b]) => a[1 - axis] + ((at - a[axis]) / (b[axis] - a[axis])) * (b[1 - axis] - a[1 - axis])).sort((p, q) => p - q);
    return cuts.flatMap((cut, i) => (i % 2 ? [] : [[cut, cuts[i + 1]]]));
  }).filter(([from, to]) => to - from > 1e-6).sort((p, q) => p[0] - q[0]);
  const joined = [];
  for (const [from, to] of found) {
    if (joined.length && from <= joined.at(-1)[1] + 1e-4) joined.at(-1)[1] = Math.max(joined.at(-1)[1], to);
    else joined.push([from, to]);
  }
  return joined;
}
