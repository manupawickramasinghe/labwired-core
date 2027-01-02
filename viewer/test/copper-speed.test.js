// Tests for F31: spatial indexing in plane.js, series-parallel reduction + AMG-PCG solver in copper-net.js,
// agreement against exact elimination, cancellation/progress, and 100×80 mm 40-pad ground plane speed (< 2 s).
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { NetCopper } from '../src/copper-loss.js';
import { cellOf, networkOf, solve, terminalsOf } from '../src/copper-net.js';
import { readCopper } from '../src/kicad-copper.js';
import { boxOf, crossing, edgeIndex, edgesOf, isInside, isNear, polygonTester, stretchIndex, stretches } from '../src/plane.js';

const board = (...items) => readCopper(`(kicad_pcb (version 20260206) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) ${items.join('\n')})`);
const pad = (ref, at, size, { net = '(net "GND")', layer = 'F.Cu' } = {}) =>
  `(footprint "x:y" (layer "${layer}") (at ${at}) (property "Reference" "${ref}") (pad "1" smd rect (at 0 0) (size ${size}) (layers "${layer}") ${net}))`;
const track = (start, end, width, { net = '(net "GND")', layer = 'F.Cu' } = {}) =>
  `(segment (start ${start}) (end ${end}) (width ${width}) (layer "${layer}") ${net})`;
const filled = (points, layer = 'F.Cu') => `(filled_polygon (layer "${layer}") (pts ${points.map((p) => `(xy ${p.join(' ')})`).join(' ')}))`;

/** Reference exact minimum-degree elimination (independent of solve()'s > 500 path) */
function solveReferenceExact({ points, links, terminals }) {
  const near = Array.from({ length: points }, () => new Map());
  const parent = Int32Array.from({ length: points }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const more = (a, b, g) => near[a].set(b, (near[a].get(b) ?? 0) + g);
  for (const [a, b, g] of links) {
    if (a === b) continue;
    more(a, b, g);
    more(b, a, g);
    parent[find(a)] = find(b);
  }
  const taken = [];
  const queue = [];
  const put = (i) => (queue[near[i].size] ??= []).push(i);
  near.forEach((_, i) => put(i));
  for (let size = 1; size < queue.length;) {
    const i = queue[size]?.pop();
    if (i === undefined) size += 1;
    if (i === undefined || near[i].size !== size) continue;
    const others = [...near[i]];
    const sum = others.reduce((t, [, g]) => t + g, 0);
    taken.push({ i, sum, to: others.map(([k]) => k), g: others.map(([, v]) => v) });
    near[i].clear();
    others.forEach(([a, ga], n) => {
      near[a].delete(i);
      for (let k = n + 1; k < others.length; k++) {
        const [b, gb] = others[k];
        const add = (ga * gb) / sum;
        more(a, b, add);
        more(b, a, add);
      }
    });
    for (const [a] of others) put(a);
    size = Math.max(1, size - 1);
  }
  const volts = (amps) => {
    const into = new Float64Array(points);
    const v = new Float64Array(points);
    terminals.forEach((p, k) => { into[p] += amps[k]; });
    for (const { i, sum, to, g } of taken) for (let k = 0; k < to.length; k++) into[to[k]] += (into[i] * g[k]) / sum;
    for (let idx = taken.length - 1; idx >= 0; idx--) {
      const { i, sum, to, g } = taken[idx];
      let s = into[i];
      for (let k = 0; k < to.length; k++) s += g[k] * v[to[k]];
      v[i] = s / sum;
    }
    return v;
  };
  const last = terminals.map((p) => terminals.findLastIndex((q) => find(p) === find(q)));
  const seen = last.map((end, k) => {
    const v = volts(terminals.map((_, i) => (i === k) - (i === end)));
    return terminals.map((p) => v[p] - v[terminals[end]]);
  });
  const ohms = terminals.map((_, i) => terminals.map((__, k) => (last[i] === last[k] ? Math.max(0, seen[i][i] + seen[k][k] - 2 * seen[i][k]) : Infinity)));
  return { ohms, volts };
}

function maxRelError(actual, expected) {
  let worst = 0;
  for (let i = 0; i < actual.length; i++) {
    for (let j = 0; j < actual[i].length; j++) {
      const a = actual[i][j], e = expected[i][j];
      if (!Number.isFinite(e)) {
        assert.equal(a, Infinity, `expected Infinity at [${i}][${j}], got ${a}`);
        continue;
      }
      assert.ok(Number.isFinite(a), `expected finite at [${i}][${j}], got ${a}`);
      if (e === 0) {
        assert.ok(Math.abs(a) < 1e-12, `expected 0 at [${i}][${j}], got ${a}`);
      } else {
        worst = Math.max(worst, Math.abs(a / e - 1));
      }
    }
  }
  return worst;
}

function makeCutoutPolygon(w, h, holes) {
  const pts = [[0, 0], [w, 0], [w, h], [0, h]];
  for (const [hx, hy, hw, hh] of holes) {
    const cy = hy + hh / 2;
    pts.push([0, cy], [hx, cy], [hx, hy + hh], [hx + hw, hy + hh], [hx + hw, hy], [hx, hy], [hx, cy], [0, cy]);
  }
  return pts;
}

function makeCircleHolePolygon(w, h, holes) {
  const pts = [[0, 0], [w, 0], [w, h], [0, h]];
  for (const [cx, cy, r, segs] of holes) {
    const ring = Array.from({ length: segs }, (_, i) => {
      const a = (2 * Math.PI * i) / segs;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    });
    pts.push([0, cy], ring[0], ...ring.slice(1).reverse(), ring[0], [0, cy]);
  }
  return pts;
}

function buildLargeGroundBoard() {
  const w = 100, h = 80;
  const items = [];
  for (let i = 0; i < 40; i++) {
    const col = i % 8;
    const row = Math.floor(i / 8);
    const x = 6 + col * 12.5;
    const y = 8 + row * 16;
    const layer = i % 5 === 0 ? 'B.Cu' : 'F.Cu';
    items.push(pad(`U${i + 1}`, `${x} ${y}`, '1.6 1.2', { layer }));
    if (i % 2 === 0) {
      items.push(`(via (at ${x + 1.5} ${y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "GND"))`);
      items.push(track(`${x} ${y}`, `${x + 1.5} ${y}`, 0.35, { layer }));
    }
    if (col < 7 && i % 3 === 0) {
      items.push(track(`${x} ${y}`, `${x + 12.5} ${y}`, 0.4, { layer: 'F.Cu' }));
    }
    if (row < 4 && i % 4 === 0) {
      items.push(track(`${x} ${y}`, `${x} ${y + 16}`, 0.35, { layer: 'B.Cu' }));
    }
  }
  const holes = [
    [15, 18, 6, 4], [42, 12, 8, 5], [70, 20, 5, 10],
    [22, 42, 10, 6], [52, 40, 7, 8], [78, 52, 8, 6],
    [10, 62, 5, 5], [38, 60, 12, 4], [62, 65, 6, 5],
    [30, 28, 4, 8], [58, 25, 6, 4], [85, 32, 6, 8],
  ];
  items.push(`(zone (net "GND") (layer "F.Cu") ${filled(makeCutoutPolygon(w, h, holes), 'F.Cu')})`);
  items.push(`(zone (net "GND") (layer "B.Cu") ${filled(makeCutoutPolygon(w, h, holes.slice(0, 8)), 'B.Cu')})`);
  return board(...items);
}

test('plane.js spatial indexes agree exactly with naive geometry helpers', () => {
  const poly = makeCircleHolePolygon(40, 30, [
    [10, 10, 3, 24], [25, 15, 4, 32], [18, 24, 2, 16], [33, 8, 2.5, 20],
  ]);
  const tester = polygonTester(poly);
  for (let y = -1; y <= 31; y += 2.3) {
    for (let x = -1; x <= 41; x += 2.7) {
      assert.equal(tester.has([x, y]), isInside(poly, [x, y]), `has(${x}, ${y})`);
      assert.equal(tester.near([x, y], 0.8), isNear(poly, [x, y], 0.8), `near(${x}, ${y})`);
    }
  }
  for (const axis of [0, 1]) {
    const idx = stretchIndex([poly], axis);
    for (let at = -2; at <= 42; at += 1.37) {
      const got = idx(at);
      const want = stretches([poly], axis, at);
      assert.equal(got.length, want.length, `stretch count axis=${axis} at=${at}`);
      for (let i = 0; i < want.length; i++) {
        assert.ok(Math.abs(got[i][0] - want[i][0]) < 1e-10 && Math.abs(got[i][1] - want[i][1]) < 1e-10);
      }
    }
  }
  const eIdx = edgeIndex([poly]);
  const segs = [[[0, 0], [40, 30]], [[5, 28], [35, 2]], [[10, 1], [10, 29]], [[-5, 15], [45, 15]]];
  for (const [a, b] of segs) {
    const got = [];
    eIdx.forEachCrossing(a, b, boxOf([a, b]), (t) => got.push(t));
    const want = edgesOf(poly).map(([c, d]) => crossing(a, b, c, d)?.t).filter((t) => t !== undefined);
    got.sort((u, v) => u - v);
    want.sort((u, v) => u - v);
    assert.deepEqual(got.map((v) => v.toFixed(10)), want.map((v) => v.toFixed(10)));
  }
});

test('PCG solver matches exact elimination on a large multi-layer plane with vias, cutouts, tracks, and islands', () => {
  const items = [
    // Main two-layer plane with cutouts, 6 pads, vias, and tracks
    pad('U1', '2 2', '1 1', { layer: 'F.Cu' }),
    pad('U2', '18 2', '1 1', { layer: 'F.Cu' }),
    pad('U3', '10 10', '1.2 1.2', { layer: 'F.Cu' }),
    pad('U4', '2 18', '1 1', { layer: 'B.Cu' }),
    pad('U5', '18 18', '1 1', { layer: 'B.Cu' }),
    pad('U6', '10 10', '1.2 1.2', { layer: 'F.Cu' }), // shares node with U3
    // Disconnected copper island on F.Cu
    pad('U7', '32 5', '1 1', { layer: 'F.Cu' }),
    pad('U8', '38 5', '1 1', { layer: 'F.Cu' }),
    track('32 5', '38 5', 0.4, { layer: 'F.Cu' }),
    // Isolated single pad (not connected to anything)
    pad('U9', '35 18', '1 1', { layer: 'F.Cu' }),
    // Vias stitching F.Cu and B.Cu
    '(via (at 4 4) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "GND"))',
    '(via (at 16 16) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "GND"))',
    '(via (at 10 10) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "GND"))',
    track('2 2', '4 4', 0.5, { layer: 'F.Cu' }),
    track('18 18', '16 16', 0.5, { layer: 'B.Cu' }),
    // Filled pours with holes (> 500 points so AMG-PCG runs!)
    `(zone (net "GND") (layer "F.Cu") ${filled(makeCutoutPolygon(20, 20, [[6, 6, 3, 3], [12, 12, 3, 3]]), 'F.Cu')})`,
    `(zone (net "GND") (layer "B.Cu") ${filled(makeCutoutPolygon(20, 20, [[7, 11, 3, 3]]), 'B.Cu')})`,
  ];
  const read = board(...items);
  const net = read.nets[0];
  const terms = terminalsOf(net);
  const nw = networkOf(net, read, terms, 0.7);
  assert.ok(nw.points > 500, `expected > 500 points, got ${nw.points}`);

  const got = solve(nw);
  const ref = solveReferenceExact(nw);
  const err = maxRelError(got.ohms, ref.ohms);
  assert.ok(err < 1e-4, `max relative error ${err} exceeds 0.01%`);
  assert.equal(got.ohms[0][6], Infinity);
  assert.equal(got.ohms[0][8], Infinity);
  assert.ok(got.ohms[6][7] > 0 && Number.isFinite(got.ohms[6][7]));
  assert.equal(got.ohms[2][5], 0);

  // Verify volts(amps) matches exact elimination for a balanced multi-terminal current vector
  const amps = [1.5, -0.5, -0.3, -0.4, -0.3, 0, 2, -2, 0];
  const vGot = got.volts(amps);
  const vRef = ref.volts(amps);
  const dGot = vGot[nw.terminals[0]] - vGot[nw.terminals[4]];
  const dRef = vRef[nw.terminals[0]] - vRef[nw.terminals[4]];
  assert.ok(Math.abs(dGot / dRef - 1) < 1e-4, `voltage diff ${dGot} vs ${dRef}`);
});

test('large series-parallel track network (> 500 points) reduces exactly', () => {
  const items = [pad('R1', '0 0', '0.5 0.5'), pad('R2', '600 0', '0.5 0.5')];
  for (let i = 0; i < 600; i++) {
    items.push(track(`${i} 0`, `${i + 1} 0`, 0.5));
  }
  const read = board(...items);
  const nw = networkOf(read.nets[0], read);
  assert.ok(nw.points > 500, `expected > 500 points, got ${nw.points}`);
  const got = solve(nw);
  const ref = solveReferenceExact(nw);
  const err = maxRelError(got.ohms, ref.ohms);
  assert.ok(err < 1e-9, `max relative error ${err}`);
});

test('solve() supports progress callbacks and cancellation signal', () => {
  const read = board(
    pad('U1', '1 1', '1 1'),
    pad('U2', '19 19', '1 1'),
    `(zone (net "GND") (layer "F.Cu") ${filled([[0, 0], [20, 0], [20, 20], [0, 20]])})`,
  );
  const nw = networkOf(read.nets[0], read, undefined, 0.5);
  assert.ok(nw.points > 500);
  const events = [];
  const res = solve(nw, { onProgress: (e) => events.push(e) });
  assert.ok(events.length > 0);
  assert.equal(events.at(-1).done, events.at(-1).total);
  assert.ok(res.ohms[0][1] > 0 && Number.isFinite(res.ohms[0][1]));

  const ac = new AbortController();
  ac.abort();
  assert.throws(() => solve(nw, { signal: ac.signal }), { name: 'AbortError' });
});

test('100×80 mm 40-pad ground plane solves in < 2 s with cached NetCopper queries', () => {
  const read = buildLargeGroundBoard();
  const net = read.nets[0];
  const t0 = performance.now();
  const nc = new NetCopper(net, read);
  const solveMs = performance.now() - t0;
  const s = nc.summary;
  assert.equal(s.terminals.length, 40);
  assert.ok(nc.network.points > 20_000, `expected large mesh, got ${nc.network.points}`);
  assert.ok(s.ohms[0][39] > 0 && Number.isFinite(s.ohms[0][39]));
  assert.ok(solveMs < 2000, `100×80 mm 40-pad solve took ${solveMs.toFixed(1)} ms (limit 2000 ms)`);
  // Subsequent volts()/flow() calls hit the cached basis vectors and stay fast
  const tFlow = performance.now();
  const amps = Array(40).fill(0);
  amps[0] = 1; amps[39] = -1;
  const f = nc.flow(amps);
  const flowMs = performance.now() - tFlow;
  assert.ok(f.cells.length > 0);
  assert.ok(flowMs < 500, `cached flow() took ${flowMs.toFixed(1)} ms`);
});
