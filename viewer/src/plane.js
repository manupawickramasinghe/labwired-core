// A little geometry on polygons and lines. A point is [x, y]; a polygon is a list of points.

export const edgesOf = (polygon) => polygon.map((p, i) => [p, polygon[(i + 1) % polygon.length]]);
/** [left, top, right, bottom] */
export function boxOf(points) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const x = p[0], y = p[1];
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  return [x1, y1, x2, y2];
}
export const boxesMeet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
export function areaOf(polygon) {
  let sum = 0;
  for (let i = 0, n = polygon.length, j = n - 1; i < n; j = i++) {
    const a = polygon[j], b = polygon[i];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

/** KiCad joins a hole to the outer edge by a cut, which is there twice and so does not count */
export function isInside(polygon, [x, y]) {
  let inside = false;
  for (let i = 0, n = polygon.length, j = n - 1; i < n; j = i++) {
    const a = polygon[i], b = polygon[j];
    const ay = a[1], by = b[1];
    if ((ay > y) !== (by > y) && x < a[0] + ((y - ay) / (by - ay)) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
}

/** The place on the line from a to b that is nearest to p: { t: 0 at a, 1 at b; away: the distance } */
export function nearest([ax, ay], [bx, by], [x, y]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return { t, away: Math.hypot(ax + t * dx - x, ay + t * dy - y) };
}

function distSqToEdge(ax, ay, bx, by, x, y) {
  const dx = bx - ax, dy = by - ay;
  const denom = dx * dx + dy * dy;
  let t = denom ? ((x - ax) * dx + (y - ay) * dy) / denom : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const ex = ax + t * dx - x, ey = ay + t * dy - y;
  return ex * ex + ey * ey;
}

/** Is a point in a polygon, or at most so far from its edge? */
export function isNear(polygon, p, reach) {
  if (isInside(polygon, p)) return true;
  if (reach < 0) return false;
  const x = p[0], y = p[1], r2 = reach * reach;
  for (let i = 0, n = polygon.length, j = n - 1; i < n; j = i++) {
    const a = polygon[j], b = polygon[i];
    if (distSqToEdge(a[0], a[1], b[0], b[1], x, y) <= r2) return true;
  }
  return false;
}

/** Where the line from a to b meets the line from c to d: { t: 0 at a, 1 at b; u: 0 at c, 1 at d }, or null */
export function crossing([ax, ay], [bx, by], [cx, cy], [dx, dy]) {
  const abx = bx - ax, aby = by - ay;
  const cdx = dx - cx, cdy = dy - cy;
  const d = abx * cdy - aby * cdx;
  if (!d) return null;
  const acx = cx - ax, acy = cy - ay;
  const t = (acx * cdy - acy * cdx) / d;
  if (t < 0 || t > 1) return null;
  const u = (acx * aby - acy * abx) / d;
  return u >= 0 && u <= 1 ? { t, u } : null;
}

function mergeStretches(found) {
  if (!found.length) return found;
  found.sort((p, q) => p[0] - q[0]);
  const joined = [found[0]];
  for (let i = 1; i < found.length; i++) {
    const cur = found[i];
    const last = joined[joined.length - 1];
    if (cur[0] <= last[1] + 1e-4) {
      if (cur[1] > last[1]) last[1] = cur[1];
    } else {
      joined.push(cur);
    }
  }
  return joined;
}

/** The stretches of the line x = at (axis 0) or y = at (axis 1) that are in any of the polygons: [[from, to], ...] in order */
export function stretches(polygons, axis, at) {
  const other = 1 - axis;
  const found = [];
  for (let p = 0; p < polygons.length; p++) {
    const polygon = polygons[p];
    const cuts = [];
    for (let i = 0, n = polygon.length, j = n - 1; i < n; j = i++) {
      const a = polygon[j], b = polygon[i];
      const aa = a[axis], ba = b[axis];
      if ((aa > at) !== (ba > at)) {
        cuts.push(a[other] + ((at - aa) / (ba - aa)) * (b[other] - a[other]));
      }
    }
    if (cuts.length < 2) continue;
    cuts.sort((u, v) => u - v);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const from = cuts[i], to = cuts[i + 1];
      if (to - from > 1e-6) found.push([from, to]);
    }
  }
  return mergeStretches(found);
}

/** Pre-indexes polygon edges into slab buckets along `axis` for fast repeated stretch queries */
export function stretchIndex(polygons, axis) {
  const other = 1 - axis;
  const polyBoxes = polygons.map((poly) => boxOf(poly));
  let lo = Infinity, hi = -Infinity, totalVerts = 0;
  for (let i = 0; i < polygons.length; i++) {
    const b = polyBoxes[i];
    if (b[axis] < lo) lo = b[axis];
    if (b[axis + 2] > hi) hi = b[axis + 2];
    totalVerts += polygons[i].length;
  }
  const span = hi - lo;
  if (!(totalVerts > 0 && span > 0 && Number.isFinite(span))) return (at) => stretches(polygons, axis, at);
  const count = Math.min(512, Math.max(8, Math.ceil(totalVerts / 4)));
  const invStep = count / span;
  const bucketOf = (v) => {
    const idx = Math.floor((v - lo) * invStep);
    return idx < 0 ? 0 : idx >= count ? count - 1 : idx;
  };
  // Per-bucket flat list of [polyId, a0, b0, a1, slope]
  const counts = new Int32Array(count);
  const polyData = [];
  let nEdges = 0;
  for (let pid = 0; pid < polygons.length; pid++) {
    const polygon = polygons[pid];
    for (let i = 0, n = polygon.length, j = n - 1; i < n; j = i++) {
      const a = polygon[j], b = polygon[i];
      const aa = a[axis], ba = b[axis];
      if (aa === ba) continue;
      const b0 = bucketOf(aa < ba ? aa : ba);
      const b1 = bucketOf(aa < ba ? ba : aa);
      for (let bk = b0; bk <= b1; bk++) counts[bk]++;
      nEdges++;
    }
    polyData.push(pid);
  }
  const bucketStart = new Int32Array(count + 1);
  for (let bk = 0; bk < count; bk++) bucketStart[bk + 1] = bucketStart[bk] + counts[bk];
  const totalSlots = bucketStart[count];
  const edgePoly = new Int32Array(totalSlots);
  const edgeIdx = new Int32Array(totalSlots);
  const ea0 = new Float64Array(nEdges);
  const eb0 = new Float64Array(nEdges);
  const ea1 = new Float64Array(nEdges);
  const eSlope = new Float64Array(nEdges);
  const cursor = new Int32Array(bucketStart);
  let ei = 0;
  for (let pid = 0; pid < polygons.length; pid++) {
    const polygon = polygons[pid];
    for (let i = 0, n = polygon.length, j = n - 1; i < n; j = i++) {
      const a = polygon[j], b = polygon[i];
      const aa = a[axis], ba = b[axis];
      if (aa === ba) continue;
      ea0[ei] = aa;
      eb0[ei] = ba;
      ea1[ei] = a[other];
      eSlope[ei] = (b[other] - a[other]) / (ba - aa);
      const b0 = bucketOf(aa < ba ? aa : ba);
      const b1 = bucketOf(aa < ba ? ba : aa);
      for (let bk = b0; bk <= b1; bk++) {
        const s = cursor[bk]++;
        edgePoly[s] = pid;
        edgeIdx[s] = ei;
      }
      ei++;
    }
  }
  const perPoly = Array.from({ length: polyData.length }, () => []);
  const touched = [];
  const stamped = new Int32Array(polyData.length);
  let stamp = 0;
  return (at) => {
    if (at < lo || at > hi) return [];
    stamp++;
    const bk = bucketOf(at);
    const start = bucketStart[bk], end = bucketStart[bk + 1];
    touched.length = 0;
    for (let s = start; s < end; s++) {
      const id = edgeIdx[s];
      const aa = ea0[id], ba = eb0[id];
      if ((aa > at) !== (ba > at)) {
        const pid = edgePoly[s];
        if (stamped[pid] !== stamp) {
          stamped[pid] = stamp;
          perPoly[pid].length = 0;
          touched.push(pid);
        }
        perPoly[pid].push(ea1[id] + (at - aa) * eSlope[id]);
      }
    }
    if (!touched.length) return [];
    const found = [];
    for (let t = 0; t < touched.length; t++) {
      const cuts = perPoly[touched[t]];
      if (cuts.length < 2) continue;
      cuts.sort((u, v) => u - v);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const from = cuts[i], to = cuts[i + 1];
        if (to - from > 1e-6) found.push([from, to]);
      }
    }
    return mergeStretches(found);
  };
}

/** Bounding-box + optional Y-bucketed edge tester for repeated point-in-polygon / near checks */
export function polygonTester(polygon) {
  const box = boxOf(polygon);
  const [x1, y1, x2, y2] = box;
  const n = polygon.length;
  const spanY = y2 - y1;
  if (n <= 32 || !(spanY > 0 && Number.isFinite(spanY))) {
    return {
      polygon,
      box,
      has(p) {
        const x = p[0], y = p[1];
        return x >= x1 && x <= x2 && y >= y1 && y <= y2 && isInside(polygon, p);
      },
      near(p, reach) {
        const x = p[0], y = p[1];
        if (x < x1 - reach || x > x2 + reach || y < y1 - reach || y > y2 + reach) return false;
        return isNear(polygon, p, reach);
      },
    };
  }
  const count = Math.min(256, Math.max(8, Math.ceil(n / 4)));
  const invStep = count / spanY;
  const bucketOf = (v) => {
    const idx = Math.floor((v - y1) * invStep);
    return idx < 0 ? 0 : idx >= count ? count - 1 : idx;
  };
  const eax = new Float64Array(n);
  const eay = new Float64Array(n);
  const ebx = new Float64Array(n);
  const eby = new Float64Array(n);
  const eMinX = new Float64Array(n);
  const eMaxX = new Float64Array(n);
  const counts = new Int32Array(count);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = polygon[j], b = polygon[i];
    const ax = a[0], ay = a[1], bx = b[0], by = b[1];
    eax[i] = ax; eay[i] = ay; ebx[i] = bx; eby[i] = by;
    eMinX[i] = ax < bx ? ax : bx;
    eMaxX[i] = ax < bx ? bx : ax;
    const b0 = bucketOf(ay < by ? ay : by);
    const b1 = bucketOf(ay < by ? by : ay);
    for (let bk = b0; bk <= b1; bk++) counts[bk]++;
  }
  const bucketStart = new Int32Array(count + 1);
  for (let bk = 0; bk < count; bk++) bucketStart[bk + 1] = bucketStart[bk] + counts[bk];
  const edges = new Int32Array(bucketStart[count]);
  const cursor = new Int32Array(bucketStart);
  for (let i = 0; i < n; i++) {
    const ay = eay[i], by = eby[i];
    const b0 = bucketOf(ay < by ? ay : by);
    const b1 = bucketOf(ay < by ? by : ay);
    for (let bk = b0; bk <= b1; bk++) edges[cursor[bk]++] = i;
  }
  const has = (p) => {
    const x = p[0], y = p[1];
    if (x < x1 || x > x2 || y < y1 || y > y2) return false;
    const bk = bucketOf(y);
    let inside = false;
    for (let s = bucketStart[bk], end = bucketStart[bk + 1]; s < end; s++) {
      const i = edges[s];
      const ay = eay[i], by = eby[i];
      if ((ay > y) !== (by > y)) {
        if (x < eMinX[i]) inside = !inside;
        else if (x < eMaxX[i] && x < eax[i] + ((y - ay) / (by - ay)) * (ebx[i] - eax[i])) inside = !inside;
      }
    }
    return inside;
  };
  return {
    polygon,
    box,
    has,
    near(p, reach) {
      const x = p[0], y = p[1];
      if (x < x1 - reach || x > x2 + reach || y < y1 - reach || y > y2 + reach) return false;
      if (has(p)) return true;
      if (reach < 0) return false;
      const r2 = reach * reach;
      const b0 = bucketOf(y - reach);
      const b1 = bucketOf(y + reach);
      const minX = x - reach, maxX = x + reach;
      for (let bk = b0; bk <= b1; bk++) {
        for (let s = bucketStart[bk], end = bucketStart[bk + 1]; s < end; s++) {
          const i = edges[s];
          if (eMaxX[i] < minX || eMinX[i] > maxX) continue;
          if (distSqToEdge(eax[i], eay[i], ebx[i], eby[i], x, y) <= r2) return true;
        }
      }
      return false;
    },
  };
}

/** X-bucketed edge index across one or more polygons for fast segment-vs-polygon crossing queries */
export function edgeIndex(polygons) {
  let nEdges = 0, x1 = Infinity, x2 = -Infinity;
  for (let p = 0; p < polygons.length; p++) {
    const poly = polygons[p];
    nEdges += poly.length;
    for (let i = 0; i < poly.length; i++) {
      const x = poly[i][0];
      if (x < x1) x1 = x;
      if (x > x2) x2 = x;
    }
  }
  const spanX = x2 - x1;
  if (!nEdges) return { forEachCrossing() {} };
  const eax = new Float64Array(nEdges);
  const eay = new Float64Array(nEdges);
  const ebx = new Float64Array(nEdges);
  const eby = new Float64Array(nEdges);
  const eMinX = new Float64Array(nEdges);
  const eMaxX = new Float64Array(nEdges);
  const eMinY = new Float64Array(nEdges);
  const eMaxY = new Float64Array(nEdges);
  let ei = 0;
  for (let p = 0; p < polygons.length; p++) {
    const poly = polygons[p];
    for (let i = 0, n = poly.length, j = n - 1; i < n; j = i++) {
      const a = poly[j], b = poly[i];
      const ax = a[0], ay = a[1], bx = b[0], by = b[1];
      eax[ei] = ax; eay[ei] = ay; ebx[ei] = bx; eby[ei] = by;
      eMinX[ei] = ax < bx ? ax : bx;
      eMaxX[ei] = ax < bx ? bx : ax;
      eMinY[ei] = ay < by ? ay : by;
      eMaxY[ei] = ay < by ? by : ay;
      ei++;
    }
  }
  if (!(spanX > 0 && Number.isFinite(spanX)) || nEdges <= 32) {
    return {
      forEachCrossing(a, b, box, visit) {
        const [bx1, by1, bx2, by2] = box;
        const abx = b[0] - a[0], aby = b[1] - a[1];
        for (let i = 0; i < nEdges; i++) {
          if (eMaxX[i] < bx1 || eMinX[i] > bx2 || eMaxY[i] < by1 || eMinY[i] > by2) continue;
          const cdx = ebx[i] - eax[i], cdy = eby[i] - eay[i];
          const d = abx * cdy - aby * cdx;
          if (!d) continue;
          const acx = eax[i] - a[0], acy = eay[i] - a[1];
          const t = (acx * cdy - acy * cdx) / d;
          if (t < 0 || t > 1) continue;
          const u = (acx * aby - acy * abx) / d;
          if (u >= 0 && u <= 1) visit(t, u);
        }
      },
    };
  }
  const count = Math.min(256, Math.max(8, Math.ceil(nEdges / 4)));
  const invStep = count / spanX;
  const bucketOf = (v) => {
    const idx = Math.floor((v - x1) * invStep);
    return idx < 0 ? 0 : idx >= count ? count - 1 : idx;
  };
  const counts = new Int32Array(count);
  for (let i = 0; i < nEdges; i++) {
    const b0 = bucketOf(eMinX[i]), b1 = bucketOf(eMaxX[i]);
    for (let bk = b0; bk <= b1; bk++) counts[bk]++;
  }
  const bucketStart = new Int32Array(count + 1);
  for (let bk = 0; bk < count; bk++) bucketStart[bk + 1] = bucketStart[bk] + counts[bk];
  const edges = new Int32Array(bucketStart[count]);
  const cursor = new Int32Array(bucketStart);
  for (let i = 0; i < nEdges; i++) {
    const b0 = bucketOf(eMinX[i]), b1 = bucketOf(eMaxX[i]);
    for (let bk = b0; bk <= b1; bk++) edges[cursor[bk]++] = i;
  }
  const seen = new Int32Array(nEdges);
  let stamp = 0;
  return {
    forEachCrossing(a, b, box, visit) {
      const [bx1, by1, bx2, by2] = box;
      if (bx2 < x1 || bx1 > x2) return;
      stamp++;
      const b0 = bucketOf(bx1), b1 = bucketOf(bx2);
      const ax = a[0], ay = a[1];
      const abx = b[0] - ax, aby = b[1] - ay;
      for (let bk = b0; bk <= b1; bk++) {
        for (let s = bucketStart[bk], end = bucketStart[bk + 1]; s < end; s++) {
          const i = edges[s];
          if (seen[i] === stamp) continue;
          seen[i] = stamp;
          if (eMaxX[i] < bx1 || eMinX[i] > bx2 || eMaxY[i] < by1 || eMinY[i] > by2) continue;
          const cdx = ebx[i] - eax[i], cdy = eby[i] - eay[i];
          const d = abx * cdy - aby * cdx;
          if (!d) continue;
          const acx = eax[i] - ax, acy = eay[i] - ay;
          const t = (acx * cdy - acy * cdx) / d;
          if (t < 0 || t > 1) continue;
          const u = (acx * aby - acy * abx) / d;
          if (u >= 0 && u <= 1) visit(t, u);
        }
      }
    },
  };
}
