// Interactive linked KiCad schematic (.kicad_sch) parser, SVG renderer, and pan/zoom controller.
// Pure MIT implementation reusing sexpr.js and kicad-sch.js helpers.
import { all, numbers, one, parse } from './sexpr.js';
import { resolveSheetPath } from './kicad-sch.js';

const PAPER_MM = {
  A5: [210, 148],
  A4: [297, 210],
  A3: [420, 297],
  A2: [594, 420],
  A1: [841, 594],
  A0: [1189, 841],
  A: [279.4, 215.9],
  B: [431.8, 279.4],
  C: [558.8, 431.8],
  D: [863.6, 558.8],
  E: [1117.6, 863.6],
};
const MAX_SHEETS = 64;
const GRID_KEY = (x, y) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
const fmt = (n) => Number(n.toFixed(3));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const propsOf = (node) => Object.fromEntries(all(node, 'property').map(([, name, value]) => [name, value]));
const propNode = (node, name) => all(node, 'property').find((p) => p[1] === name) ?? null;

function readAt(node) {
  const at = one(node, 'at');
  const [x = 0, y = 0, angle = 0] = numbers(at);
  return { x, y, angle };
}

function readPaper(root) {
  const p = one(root, 'paper');
  const label = typeof p[1] === 'string' ? p[1] : 'A4';
  if (label === 'User') {
    const [, , w, h] = p;
    if (Number.isFinite(Number(w)) && Number.isFinite(Number(h))) return { name: 'User', width: Number(w), height: Number(h) };
  }
  const [width, height] = PAPER_MM[label] ?? PAPER_MM.A4;
  const portrait = p.includes('portrait');
  return portrait ? { name: label, width: height, height: width } : { name: label, width, height };
}

/** Transform a point in lib-symbol local coords (Y up) into schematic coords (Y down). */
function transformLibPoint(lx, ly, sym) {
  let x = lx;
  let y = ly;
  if (sym.mirror === 'x') y = -y;
  else if (sym.mirror === 'y') x = -x;
  const rad = ((sym.angle ?? 0) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const rx = x * c - y * s;
  const ry = x * s + y * c;
  return { x: sym.x + rx, y: sym.y - ry };
}

/** Extract graphical primitives and pin positions from a lib_symbols entry. */
function readLibGraphics(root) {
  const raw = new Map();
  for (const sym of all(one(root, 'lib_symbols'), 'symbol')) {
    const id = sym[1];
    if (typeof id !== 'string') continue;
    const ext = one(sym, 'extends')[1] ?? null;
    const rects = [];
    const lines = [];
    const circles = [];
    const pins = [];

    const collect = (node, alternate) => {
      if (!alternate) {
        for (const r of all(node, 'rectangle')) {
          const s = one(r, 'start');
          const e = one(r, 'end');
          const [x1 = 0, y1 = 0] = numbers(s);
          const [x2 = 0, y2 = 0] = numbers(e);
          rects.push({ x1, y1, x2, y2 });
        }
        for (const pl of all(node, 'polyline')) {
          const pts = all(one(pl, 'pts'), 'xy').map((xy) => {
            const [x = 0, y = 0] = numbers(xy);
            return { x, y };
          });
          if (pts.length >= 2) lines.push(pts);
        }
        for (const ci of all(node, 'circle')) {
          const [cx = 0, cy = 0] = numbers(one(ci, 'center'));
          const [radius = 0] = numbers(one(ci, 'radius'));
          if (radius > 0) circles.push({ cx, cy, r: radius });
        }
      }
      for (const pin of all(node, 'pin')) {
        const number = one(pin, 'number')[1];
        if (!number) continue;
        if (alternate && pins.some((p) => p.number === number)) continue;
        const type = typeof pin[1] === 'string' ? pin[1] : 'passive';
        const { x, y, angle } = readAt(pin);
        const [length = 2.54] = numbers(one(pin, 'length'));
        const nameRaw = one(pin, 'name')[1];
        const name = typeof nameRaw === 'string' && nameRaw.trim() !== '~' ? nameRaw.trim() : '';
        pins.push({ number: String(number), name, type, x, y, angle, length });
      }
    };

    collect(sym, false);
    const subs = all(sym, 'symbol');
    const styleOf = (sub) => /_\d+_(\d+)$/.exec(sub[1] ?? '')?.[1] ?? '0';
    for (const sub of subs) if (styleOf(sub) !== '2') collect(sub, false);
    for (const sub of subs) if (styleOf(sub) === '2') collect(sub, true);

    raw.set(id, { extends: ext, rects, lines, circles, pins });
  }

  const resolved = new Map();
  const resolve = (id, seen = new Set()) => {
    if (resolved.has(id)) return resolved.get(id);
    const entry = raw.get(id);
    if (!entry || seen.has(id)) return { rects: [], lines: [], circles: [], pins: [] };
    const nextSeen = new Set(seen).add(id);
    if (!entry.extends) {
      resolved.set(id, { rects: entry.rects, lines: entry.lines, circles: entry.circles, pins: entry.pins });
      return resolved.get(id);
    }
    const lib = id.includes(':') ? id.slice(0, id.lastIndexOf(':')) : '';
    const baseId = lib && raw.has(`${lib}:${entry.extends}`) ? `${lib}:${entry.extends}` : entry.extends;
    const base = resolve(baseId, nextSeen);
    const out = {
      rects: entry.rects.length ? entry.rects : base.rects,
      lines: entry.lines.length ? entry.lines : base.lines,
      circles: entry.circles.length ? entry.circles : base.circles,
      pins: entry.pins.length ? entry.pins : base.pins,
    };
    resolved.set(id, out);
    return out;
  };
  for (const id of raw.keys()) resolve(id);
  return resolved;
}

function placedRefOf(sym) {
  for (const project of all(one(sym, 'instances'), 'project')) {
    for (const path of all(project, 'path')) {
      const ref = one(path, 'reference')[1];
      if (ref) return ref;
    }
  }
  return propsOf(sym).Reference ?? '';
}

function buildNetLookup(wires, junctions, labels, symbols) {
  const parent = new Map();
  const find = (k) => {
    if (!parent.has(k)) parent.set(k, k);
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r);
    let c = k;
    while (parent.get(c) !== r) {
      const next = parent.get(c);
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const w of wires) {
    const ka = GRID_KEY(w.x1, w.y1);
    const kb = GRID_KEY(w.x2, w.y2);
    union(ka, kb);
  }

  // Connect points that land directly on an orthogonal wire segment (T-junctions with junction dots).
  const onSegment = (px, py, w) => {
    const tol = 0.05;
    if (Math.abs(w.x1 - w.x2) <= tol && Math.abs(px - w.x1) <= tol) {
      return py >= Math.min(w.y1, w.y2) - tol && py <= Math.max(w.y1, w.y2) + tol;
    }
    if (Math.abs(w.y1 - w.y2) <= tol && Math.abs(py - w.y1) <= tol) {
      return px >= Math.min(w.x1, w.x2) - tol && px <= Math.max(w.x1, w.x2) + tol;
    }
    return false;
  };

  for (const j of junctions) {
    const kj = GRID_KEY(j.x, j.y);
    for (const w of wires) {
      if (onSegment(j.x, j.y, w)) union(kj, GRID_KEY(w.x1, w.y1));
    }
  }

  for (const lbl of labels) {
    const kl = GRID_KEY(lbl.x, lbl.y);
    for (const w of wires) {
      if (onSegment(lbl.x, lbl.y, w)) union(kl, GRID_KEY(w.x1, w.y1));
    }
  }

  for (const sym of symbols) {
    for (const pin of sym.pins) {
      const kp = GRID_KEY(pin.x, pin.y);
      for (const w of wires) {
        if (onSegment(pin.x, pin.y, w)) union(kp, GRID_KEY(w.x1, w.y1));
      }
    }
  }

  const rootName = new Map();
  for (const lbl of labels) {
    const r = find(GRID_KEY(lbl.x, lbl.y));
    if (!rootName.has(r)) rootName.set(r, lbl.text);
  }
  // Power symbols (#PWR*) name the net they touch via their Value property.
  for (const sym of symbols) {
    if (!sym.isPower || !sym.value) continue;
    for (const pin of sym.pins) {
      const r = find(GRID_KEY(pin.x, pin.y));
      if (!rootName.has(r)) rootName.set(r, sym.value);
    }
  }

  for (const w of wires) w.net = rootName.get(find(GRID_KEY(w.x1, w.y1))) ?? null;
  for (const lbl of labels) lbl.net = lbl.text;
  for (const j of junctions) j.net = rootName.get(find(GRID_KEY(j.x, j.y))) ?? null;
  for (const sym of symbols) {
    for (const pin of sym.pins) {
      pin.net = rootName.get(find(GRID_KEY(pin.x, pin.y))) ?? null;
    }
  }

  const nets = new Map();
  const addNetPoint = (net, x, y) => {
    if (!net) return;
    let b = nets.get(net);
    if (!b) {
      b = { minX: x, minY: y, maxX: x, maxY: y };
      nets.set(net, b);
    } else {
      if (x < b.minX) b.minX = x;
      if (y < b.minY) b.minY = y;
      if (x > b.maxX) b.maxX = x;
      if (y > b.maxY) b.maxY = y;
    }
  };
  for (const w of wires) {
    addNetPoint(w.net, w.x1, w.y1);
    addNetPoint(w.net, w.x2, w.y2);
  }
  for (const lbl of labels) addNetPoint(lbl.net, lbl.x, lbl.y);
  for (const sym of symbols) for (const pin of sym.pins) addNetPoint(pin.net, pin.x, pin.y);
  return nets;
}

function computeBounds(wires, junctions, noConnects, labels, symbols, sheets, paper) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const w of wires) { include(w.x1, w.y1); include(w.x2, w.y2); }
  for (const j of junctions) include(j.x, j.y);
  for (const nc of noConnects) include(nc.x, nc.y);
  for (const l of labels) include(l.x, l.y);
  for (const s of symbols) { include(s.box.x1, s.box.y1); include(s.box.x2, s.box.y2); }
  for (const sh of sheets) { include(sh.x, sh.y); include(sh.x + sh.width, sh.y + sh.height); }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: paper.width, height: paper.height };
  const pad = 12;
  return { x: minX - pad, y: minY - pad, width: Math.max(20, maxX - minX + pad * 2), height: Math.max(20, maxY - minY + pad * 2) };
}

/**
 * Parses a single KiCad `.kicad_sch` file into a renderable scene graph.
 */
export function parseSchematicScene(text, { name = 'Schematic', path = '' } = {}) {
  const root = /^\uFEFF?\s*\(kicad_sch\b/.test(String(text ?? '')) ? parse(text) : null;
  if (!root) throw new Error('This is not a whole KiCad schematic file.');
  const paper = readPaper(root);
  const libs = readLibGraphics(root);

  const wires = [];
  for (const w of all(root, 'wire')) {
    const pts = all(one(w, 'pts'), 'xy').map((xy) => {
      const [x = 0, y = 0] = numbers(xy);
      return { x, y };
    });
    for (let i = 0; i < pts.length - 1; i += 1) {
      wires.push({ x1: pts[i].x, y1: pts[i].y, x2: pts[i + 1].x, y2: pts[i + 1].y, net: null });
    }
  }

  const junctions = all(root, 'junction').map((j) => {
    const { x, y } = readAt(j);
    const [diameter = 0.9144] = numbers(one(j, 'diameter'));
    return { x, y, r: Math.max(0.4, diameter / 2), net: null };
  });

  const noConnects = all(root, 'no_connect').map((nc) => {
    const { x, y } = readAt(nc);
    return { x, y };
  });

  const labels = [];
  for (const kind of ['label', 'global_label', 'hierarchical_label']) {
    for (const node of all(root, kind)) {
      const labelText = typeof node[1] === 'string' ? node[1] : '';
      if (!labelText) continue;
      const { x, y, angle } = readAt(node);
      const shape = kind === 'label' ? null : (one(node, 'shape')[1] ?? 'passive');
      labels.push({ kind, text: labelText, x, y, angle, shape, net: labelText });
    }
  }

  const symbols = [];
  for (const sym of all(root, 'symbol')) {
    const libName = one(sym, 'lib_name')[1];
    const libId = one(sym, 'lib_id')[1];
    const { x, y, angle } = readAt(sym);
    const mirror = one(sym, 'mirror')[1] ?? null;
    const props = propsOf(sym);
    const ref = placedRefOf(sym);
    const value = props.Value ?? '';
    const isPower = ref.startsWith('#');
    const lib = libs.get(libName) ?? libs.get(libId) ?? { rects: [], lines: [], circles: [], pins: [] };
    const placement = { x, y, angle, mirror };

    const pins = lib.pins.map((p) => {
      const tip = transformLibPoint(p.x, p.y, placement);
      const rad = ((p.angle ?? 0) * Math.PI) / 180;
      const bodyPt = transformLibPoint(p.x + p.length * Math.cos(rad), p.y + p.length * Math.sin(rad), placement);
      return {
        number: p.number,
        name: p.name,
        type: p.type,
        x: tip.x,
        y: tip.y,
        bx: bodyPt.x,
        by: bodyPt.y,
        net: null,
      };
    });

    const rects = lib.rects.map((r) => {
      const a = transformLibPoint(r.x1, r.y1, placement);
      const b = transformLibPoint(r.x2, r.y2, placement);
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
    });

    const lines = lib.lines.map((pts) => pts.map((pt) => transformLibPoint(pt.x, pt.y, placement)));

    const circles = lib.circles.map((ci) => {
      const center = transformLibPoint(ci.cx, ci.cy, placement);
      return { cx: center.x, cy: center.y, r: ci.r };
    });

    let minX = x;
    let minY = y;
    let maxX = x;
    let maxY = y;
    const grow = (px, py) => {
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    };
    for (const r of rects) { grow(r.x, r.y); grow(r.x + r.width, r.y + r.height); }
    for (const pts of lines) for (const pt of pts) grow(pt.x, pt.y);
    for (const ci of circles) { grow(ci.cx - ci.r, ci.cy - ci.r); grow(ci.cx + ci.r, ci.cy + ci.r); }
    for (const p of pins) { grow(p.bx, p.by); }
    if (!rects.length && !lines.length && !circles.length) {
      if (pins.length) {
        for (const p of pins) { grow(p.x, p.y); }
      } else {
        grow(x - 4, y - 3);
        grow(x + 4, y + 3);
      }
    }
    if (maxX - minX < 2) { minX -= 2; maxX += 2; }
    if (maxY - minY < 2) { minY -= 2; maxY += 2; }

    const refProp = propNode(sym, 'Reference');
    const valProp = propNode(sym, 'Value');
    const refPos = refProp ? readAt(refProp) : { x: (minX + maxX) / 2, y: minY - 1.5 };
    const valPos = valProp ? readAt(valProp) : { x: (minX + maxX) / 2, y: maxY + 2.5 };

    symbols.push({
      ref,
      value,
      libId: libName ?? libId ?? '',
      x,
      y,
      angle,
      mirror,
      isPower,
      rects,
      lines,
      circles,
      pins,
      box: { x1: minX, y1: minY, x2: maxX, y2: maxY },
      refPos,
      valPos,
    });
  }

  const sheets = all(root, 'sheet').map((sh) => {
    const { x, y } = readAt(sh);
    const [width = 20, height = 15] = numbers(one(sh, 'size'));
    const props = propsOf(sh);
    const sheetName = props.Sheetname ?? props.Sheetfile ?? 'Sub-sheet';
    const sheetFile = props.Sheetfile ?? '';
    const resolved = path && sheetFile ? resolveSheetPath(path, sheetFile) : sheetFile;
    const sheetPins = all(sh, 'pin').map((p) => {
      const pAt = readAt(p);
      return { name: String(p[1] ?? ''), shape: String(p[2] ?? 'passive'), x: pAt.x, y: pAt.y };
    });
    return { name: sheetName, file: sheetFile, path: resolved, x, y, width, height, pins: sheetPins };
  });

  const nets = buildNetLookup(wires, junctions, labels, symbols);
  const bounds = computeBounds(wires, junctions, noConnects, labels, symbols, sheets, paper);

  return {
    name,
    path,
    paper,
    width: paper.width,
    height: paper.height,
    wires,
    junctions,
    noConnects,
    labels,
    symbols,
    sheets,
    nets,
    bounds,
  };
}

/**
 * Parses an entry schematic and any available hierarchical sub-sheets from a map/function.
 * `readFile(path)` may return string or throw/return null if absent.
 */
export function buildSchematicTree(entryPath, readFile, { maxSheets = MAX_SHEETS } = {}) {
  const sheets = new Map();
  const order = [];
  const skipped = [];
  const queue = [{ path: entryPath, name: entryPath.split('/').pop() || 'Root' }];
  const visited = new Set();

  while (queue.length && order.length < maxSheets) {
    const item = queue.shift();
    const key = item.path.toLowerCase();
    if (visited.has(key)) continue;
    visited.add(key);
    let text;
    try {
      text = typeof readFile === 'function' ? readFile(item.path) : readFile?.get?.(item.path) ?? readFile?.[item.path];
    } catch (err) {
      skipped.push({ file: item.path, why: err.message });
      continue;
    }
    if (typeof text !== 'string') {
      skipped.push({ file: item.path, why: 'file not loaded' });
      continue;
    }
    let scene;
    try {
      scene = parseSchematicScene(text, { name: item.name, path: item.path });
    } catch (err) {
      skipped.push({ file: item.path, why: err.message });
      continue;
    }
    sheets.set(item.path, scene);
    order.push(item.path);
    for (const sub of scene.sheets) {
      if (!sub.file) continue;
      const nextPath = resolveSheetPath(item.path, sub.file);
      if (!nextPath) skipped.push({ file: sub.file, why: 'path outside schematic folder' });
      else if (!visited.has(nextPath.toLowerCase())) queue.push({ path: nextPath, name: sub.name || sub.file });
    }
  }
  return { rootPath: order[0] ?? entryPath, sheets, order, skipped };
}

/** Normalizes a Map or plain object of net voltages to a lowercase-keyed Map. */
export function normalizeVoltageMap(voltages) {
  const out = new Map();
  if (!voltages) return out;
  const entries = voltages instanceof Map ? voltages.entries() : Object.entries(voltages);
  for (const [k, v] of entries) {
    if (k === null || k === undefined) continue;
    if (v === null || v === undefined || v === '') continue;
    out.set(String(k).toLowerCase(), typeof v === 'number' ? `${v.toFixed(2)} V` : String(v));
  }
  return out;
}

/** Returns the schematic-coordinate bounding box for a selected part or net, or null. */
export function findSelectionBounds(scene, selection) {
  if (!scene || !selection?.kind || !selection?.id) return null;
  const target = String(selection.id).toLowerCase();
  if (selection.kind === 'part') {
    const matches = scene.symbols.filter((s) => s.ref.toLowerCase() === target);
    if (!matches.length) return null;
    const x1 = Math.min(...matches.map((s) => s.box.x1));
    const y1 = Math.min(...matches.map((s) => s.box.y1));
    const x2 = Math.max(...matches.map((s) => s.box.x2));
    const y2 = Math.max(...matches.map((s) => s.box.y2));
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
  }
  if (selection.kind === 'net') {
    for (const [name, b] of scene.nets.entries()) {
      if (name.toLowerCase() === target) {
        return { x: b.minX, y: b.minY, width: Math.max(4, b.maxX - b.minX), height: Math.max(4, b.maxY - b.minY), cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 };
      }
    }
  }
  return null;
}

function isSelectedItem(selection, kind, id) {
  if (!selection?.kind || !selection?.id || !id) return false;
  return selection.kind === kind && String(selection.id).toLowerCase() === String(id).toLowerCase();
}

/** Renders a parsed schematic scene as standalone SVG markup. Pure MIT, no external dependencies. */
export function renderSchematicSvg(scene, options = {}) {
  const { selected = null, voltages = null } = options;
  const vMap = normalizeVoltageMap(voltages);
  const { x, y, width, height } = scene.bounds;
  const viewBox = `${fmt(x)} ${fmt(y)} ${fmt(width)} ${fmt(height)}`;
  const parts = [];

  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" class="sch-svg" viewBox="${viewBox}" data-sheet-path="${esc(scene.path)}">`);

  // Wires
  parts.push('<g class="sch-layer-wires">');
  for (const w of scene.wires) {
    const sel = w.net && isSelectedItem(selected, 'net', w.net) ? ' is-selected' : '';
    const netAttr = w.net ? ` data-net="${esc(w.net)}"` : '';
    parts.push(`<line class="sch-wire${sel}"${netAttr} x1="${fmt(w.x1)}" y1="${fmt(w.y1)}" x2="${fmt(w.x2)}" y2="${fmt(w.y2)}"/>`);
  }
  parts.push('</g>');

  // Hierarchical sub-sheets
  if (scene.sheets.length) {
    parts.push('<g class="sch-layer-sheets">');
    for (const sh of scene.sheets) {
      parts.push(`<g class="sch-sheet" data-sheet="${esc(sh.path || sh.file)}">`);
      parts.push(`<rect class="sch-sheet-box" x="${fmt(sh.x)}" y="${fmt(sh.y)}" width="${fmt(sh.width)}" height="${fmt(sh.height)}" rx="0.6"/>`);
      parts.push(`<text class="sch-sheet-name" x="${fmt(sh.x + 1.5)}" y="${fmt(sh.y - 1.2)}">${esc(sh.name)}</text>`);
      parts.push(`<text class="sch-sheet-file" x="${fmt(sh.x + 1.5)}" y="${fmt(sh.y + sh.height + 2.8)}">${esc(sh.file)}</text>`);
      for (const p of sh.pins) {
        parts.push(`<circle class="sch-sheet-pin" cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="0.65"/>`);
      }
      parts.push('</g>');
    }
    parts.push('</g>');
  }

  // Placed symbols
  parts.push('<g class="sch-layer-symbols">');
  for (const sym of scene.symbols) {
    const sel = !sym.isPower && isSelectedItem(selected, 'part', sym.ref) ? ' is-selected' : '';
    const partAttr = sym.isPower ? ` data-net="${esc(sym.value)}"` : ` data-part="${esc(sym.ref)}"`;
    parts.push(`<g class="sch-symbol${sym.isPower ? ' sch-power' : ''}${sel}"${partAttr}>`);

    if (!sym.rects.length && !sym.lines.length && !sym.circles.length && !sym.isPower) {
      parts.push(`<rect class="sch-sym-body" x="${fmt(sym.box.x1)}" y="${fmt(sym.box.y1)}" width="${fmt(sym.box.x2 - sym.box.x1)}" height="${fmt(sym.box.y2 - sym.box.y1)}" rx="0.4"/>`);
    }
    for (const r of sym.rects) {
      parts.push(`<rect class="sch-sym-body" x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.width)}" height="${fmt(r.height)}"/>`);
    }
    for (const pts of sym.lines) {
      const d = pts.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(' ');
      parts.push(`<polyline class="sch-sym-line" points="${d}"/>`);
    }
    for (const ci of sym.circles) {
      parts.push(`<circle class="sch-sym-line" cx="${fmt(ci.cx)}" cy="${fmt(ci.cy)}" r="${fmt(ci.r)}"/>`);
    }
    for (const pin of sym.pins) {
      const pinSel = pin.net && isSelectedItem(selected, 'net', pin.net) ? ' is-selected' : '';
      const pinNetAttr = pin.net ? ` data-net="${esc(pin.net)}"` : '';
      parts.push(`<line class="sch-pin${pinSel}"${pinNetAttr} x1="${fmt(pin.x)}" y1="${fmt(pin.y)}" x2="${fmt(pin.bx)}" y2="${fmt(pin.by)}"/>`);
      if (pin.name && !sym.isPower && sym.pins.length > 2) {
        parts.push(`<text class="sch-pin-name" x="${fmt(pin.bx)}" y="${fmt(pin.by - 0.6)}">${esc(pin.name)}</text>`);
      }
      if (pin.number && !sym.isPower) {
        parts.push(`<text class="sch-pin-num" x="${fmt((pin.x + pin.bx) / 2)}" y="${fmt((pin.y + pin.by) / 2 - 0.5)}">${esc(pin.number)}</text>`);
      }
    }
    if (!sym.isPower) {
      if (sym.ref) parts.push(`<text class="sch-ref" x="${fmt(sym.refPos.x)}" y="${fmt(sym.refPos.y)}">${esc(sym.ref)}</text>`);
      if (sym.value) parts.push(`<text class="sch-val" x="${fmt(sym.valPos.x)}" y="${fmt(sym.valPos.y)}">${esc(sym.value)}</text>`);
    } else if (sym.value) {
      parts.push(`<text class="sch-power-label" x="${fmt(sym.x)}" y="${fmt(sym.y - 2.2)}">${esc(sym.value)}</text>`);
    }
    parts.push('</g>');
  }
  parts.push('</g>');

  // Junctions
  if (scene.junctions.length) {
    parts.push('<g class="sch-layer-junctions">');
    for (const j of scene.junctions) {
      const sel = j.net && isSelectedItem(selected, 'net', j.net) ? ' is-selected' : '';
      const netAttr = j.net ? ` data-net="${esc(j.net)}"` : '';
      parts.push(`<circle class="sch-junction${sel}"${netAttr} cx="${fmt(j.x)}" cy="${fmt(j.y)}" r="${fmt(j.r)}"/>`);
    }
    parts.push('</g>');
  }

  // No-connects
  if (scene.noConnects.length) {
    parts.push('<g class="sch-layer-nc">');
    for (const nc of scene.noConnects) {
      const d = 0.9;
      parts.push(`<path class="sch-nc" d="M${fmt(nc.x - d)},${fmt(nc.y - d)}L${fmt(nc.x + d)},${fmt(nc.y + d)}M${fmt(nc.x + d)},${fmt(nc.y - d)}L${fmt(nc.x - d)},${fmt(nc.y + d)}"/>`);
    }
    parts.push('</g>');
  }

  // Net / global / hierarchical labels + live voltage badges
  if (scene.labels.length) {
    parts.push('<g class="sch-layer-labels">');
    for (const lbl of scene.labels) {
      const sel = isSelectedItem(selected, 'net', lbl.text) ? ' is-selected' : '';
      const cls = `sch-label sch-label-${lbl.kind}${sel}`;
      const voltage = vMap.get(lbl.text.toLowerCase()) ?? '';
      parts.push(`<g class="${cls}" data-net="${esc(lbl.text)}">`);
      if (lbl.kind !== 'label') {
        const w = Math.max(5, lbl.text.length * 1.1 + 2.2);
        parts.push(`<rect class="sch-label-box" x="${fmt(lbl.x)}" y="${fmt(lbl.y - 1.5)}" width="${fmt(w)}" height="3" rx="0.5"/>`);
        parts.push(`<text class="sch-label-text" x="${fmt(lbl.x + 1)}" y="${fmt(lbl.y + 0.6)}">${esc(lbl.text)}</text>`);
      } else {
        parts.push(`<text class="sch-label-text" x="${fmt(lbl.x + 0.6)}" y="${fmt(lbl.y - 0.8)}">${esc(lbl.text)}</text>`);
      }
      const badgeW = Math.max(7.5, (voltage || '0.00 V').length * 1.05 + 1.8);
      parts.push(`<g class="sch-voltage-badge" data-voltage-net="${esc(lbl.text)}"${voltage ? '' : ' hidden="hidden"'}>`);
      parts.push(`<rect class="sch-voltage-bg" x="${fmt(lbl.x)}" y="${fmt(lbl.y + 1.2)}" width="${fmt(badgeW)}" height="2.8" rx="0.6"/>`);
      parts.push(`<text class="sch-voltage-text" x="${fmt(lbl.x + 0.9)}" y="${fmt(lbl.y + 3.2)}">${esc(voltage)}</text>`);
      parts.push('</g>');
      parts.push('</g>');
    }
    parts.push('</g>');
  }

  parts.push('</svg>');
  return parts.join('');
}

/** Updates `.is-selected` classes in a rendered schematic SVG without full re-render. */
export function updateSvgSelection(svgEl, selection) {
  if (!svgEl?.querySelectorAll) return 0;
  let count = 0;
  for (const el of svgEl.querySelectorAll('.is-selected')) el.classList.remove('is-selected');
  if (!selection?.kind || !selection?.id) return 0;
  const target = String(selection.id).toLowerCase();
  const attr = selection.kind === 'part' ? 'data-part' : selection.kind === 'net' ? 'data-net' : null;
  if (!attr) return 0;
  for (const el of svgEl.querySelectorAll(`[${attr}]`)) {
    const val = el.getAttribute(attr);
    if (val && val.toLowerCase() === target) {
      el.classList.add('is-selected');
      count += 1;
    }
  }
  return count;
}

/** Updates live voltage badges in a rendered schematic SVG. Returns number of updated badges. */
export function updateSvgVoltages(svgEl, voltages) {
  if (!svgEl?.querySelectorAll) return 0;
  const vMap = normalizeVoltageMap(voltages);
  let updated = 0;
  for (const badge of svgEl.querySelectorAll('[data-voltage-net]')) {
    const net = badge.getAttribute('data-voltage-net');
    const text = net ? vMap.get(net.toLowerCase()) : undefined;
    if (text) {
      badge.removeAttribute('hidden');
      const t = badge.querySelector('.sch-voltage-text');
      if (t) t.textContent = text;
      const bg = badge.querySelector('.sch-voltage-bg');
      if (bg) bg.setAttribute('width', String(fmt(Math.max(7.5, text.length * 1.05 + 1.8))));
      updated += 1;
    } else {
      badge.setAttribute('hidden', 'hidden');
    }
  }
  return updated;
}

/** Interactive browser controller for a dockable/toggleable KiCad schematic pane. */
export class SchematicView {
  #container;
  #canvas;
  #sheetSelect;
  #empty;
  #sheets = new Map();
  #order = [];
  #currentPath = null;
  #selection = null;
  #voltages = new Map();
  #svg = null;
  #vb = { x: 0, y: 0, w: 100, h: 100 };
  #drag = null;
  #onSelect;
  #onClose;
  #onOpenFile;

  constructor(container, { onSelect, onClose, onOpenFile } = {}) {
    this.#container = container;
    this.#onSelect = onSelect;
    this.#onClose = onClose;
    this.#onOpenFile = onOpenFile;
    this.#canvas = container.querySelector('.sch-canvas');
    this.#sheetSelect = container.querySelector('.sch-sheet-select');
    this.#empty = container.querySelector('.sch-empty');

    this.#sheetSelect?.addEventListener('change', () => {
      const next = this.#sheetSelect.value;
      if (this.#sheets.has(next)) this.showSheet(next);
    });
    container.querySelector('.sch-zoom-in')?.addEventListener('click', () => this.#zoomBy(0.8));
    container.querySelector('.sch-zoom-out')?.addEventListener('click', () => this.#zoomBy(1.25));
    container.querySelector('.sch-fit')?.addEventListener('click', () => this.fit());
    container.querySelector('.sch-close')?.addEventListener('click', () => this.#onClose?.());
    container.querySelector('.sch-open')?.addEventListener('click', () => this.#onOpenFile?.());

    this.#canvas?.addEventListener('wheel', (e) => {
      if (!this.#svg) return;
      e.preventDefault();
      const rect = this.#svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const fx = (e.clientX - rect.left) / rect.width;
      const fy = (e.clientY - rect.top) / rect.height;
      this.#zoomBy(e.deltaY > 0 ? 1.15 : 0.87, fx, fy);
    }, { passive: false });

    this.#canvas?.addEventListener('pointerdown', (e) => {
      if (!this.#svg || e.button !== 0) return;
      this.#drag = { x: e.clientX, y: e.clientY, vx: this.#vb.x, vy: this.#vb.y, moved: false };
      this.#canvas.setPointerCapture?.(e.pointerId);
    });

    this.#canvas?.addEventListener('pointermove', (e) => {
      if (!this.#drag || !this.#svg) return;
      const dx = e.clientX - this.#drag.x;
      const dy = e.clientY - this.#drag.y;
      if (Math.hypot(dx, dy) > 4) this.#drag.moved = true;
      if (!this.#drag.moved) return;
      const rect = this.#svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.#vb.x = this.#drag.vx - (dx / rect.width) * this.#vb.w;
      this.#vb.y = this.#drag.vy - (dy / rect.height) * this.#vb.h;
      this.#applyViewBox();
    });

    this.#canvas?.addEventListener('pointerup', (e) => {
      const drag = this.#drag;
      this.#drag = null;
      if (!drag || drag.moved) return;
      const target = e.target;
      const sheetEl = target?.closest?.('[data-sheet]');
      if (sheetEl) {
        const next = sheetEl.getAttribute('data-sheet');
        if (next && this.#sheets.has(next)) {
          this.showSheet(next);
          return;
        }
      }
      const partEl = target?.closest?.('[data-part]');
      if (partEl) {
        this.#onSelect?.('part', partEl.getAttribute('data-part'));
        return;
      }
      const netEl = target?.closest?.('[data-net]');
      if (netEl) {
        this.#onSelect?.('net', netEl.getAttribute('data-net'));
      }
    });
  }

  get currentPath() { return this.#currentPath; }
  get scene() { return this.#sheets.get(this.#currentPath) ?? null; }
  get hasSheets() { return this.#sheets.size > 0; }

  setSheets(sheetsMap, rootPath) {
    this.#sheets = sheetsMap instanceof Map ? new Map(sheetsMap) : new Map();
    this.#order = [...this.#sheets.keys()];
    if (this.#sheetSelect) {
      this.#sheetSelect.replaceChildren();
      for (const path of this.#order) {
        const scene = this.#sheets.get(path);
        const opt = document.createElement('option');
        opt.value = path;
        opt.textContent = scene?.name || path.split('/').pop() || path;
        this.#sheetSelect.append(opt);
      }
      this.#sheetSelect.hidden = this.#order.length <= 1;
    }
    const next = rootPath && this.#sheets.has(rootPath) ? rootPath : this.#order[0] ?? null;
    if (next) this.showSheet(next);
    else this.clear();
  }

  clear() {
    this.#sheets.clear();
    this.#order = [];
    this.#currentPath = null;
    this.#svg = null;
    if (this.#canvas) this.#canvas.innerHTML = '';
    if (this.#empty) this.#empty.hidden = false;
    if (this.#sheetSelect) {
      this.#sheetSelect.replaceChildren();
      this.#sheetSelect.hidden = true;
    }
  }

  showSheet(path) {
    const scene = this.#sheets.get(path);
    if (!scene || !this.#canvas) return;
    this.#currentPath = path;
    if (this.#sheetSelect) this.#sheetSelect.value = path;
    if (this.#empty) this.#empty.hidden = true;
    this.#canvas.innerHTML = renderSchematicSvg(scene, { selected: this.#selection, voltages: this.#voltages });
    this.#svg = this.#canvas.querySelector('svg');
    this.fit();
  }

  fit() {
    const scene = this.scene;
    if (!scene || !this.#svg) return;
    this.#vb = { x: scene.bounds.x, y: scene.bounds.y, w: scene.bounds.width, h: scene.bounds.height };
    this.#applyViewBox();
  }

  setSelection(selection, { center = true } = {}) {
    this.#selection = selection ?? null;
    if (!this.#sheets.size) return;
    if (center && selection?.kind && selection?.id) {
      const currentHit = findSelectionBounds(this.scene, selection);
      if (!currentHit) {
        for (const path of this.#order) {
          if (path === this.#currentPath) continue;
          const otherHit = findSelectionBounds(this.#sheets.get(path), selection);
          if (otherHit) {
            this.showSheet(path);
            this.#centerOn(otherHit);
            return;
          }
        }
      } else {
        this.#centerOn(currentHit);
      }
    }
    if (this.#svg) updateSvgSelection(this.#svg, this.#selection);
  }

  setVoltages(voltages) {
    this.#voltages = normalizeVoltageMap(voltages);
    if (this.#svg) updateSvgVoltages(this.#svg, this.#voltages);
  }

  #centerOn(box) {
    this.#vb.x = box.cx - this.#vb.w / 2;
    this.#vb.y = box.cy - this.#vb.h / 2;
    this.#applyViewBox();
  }

  #zoomBy(factor, fx = 0.5, fy = 0.5) {
    const nextW = Math.max(8, Math.min(2000, this.#vb.w * factor));
    const nextH = Math.max(8, Math.min(2000, this.#vb.h * factor));
    this.#vb.x += (this.#vb.w - nextW) * fx;
    this.#vb.y += (this.#vb.h - nextH) * fy;
    this.#vb.w = nextW;
    this.#vb.h = nextH;
    this.#applyViewBox();
  }

  #applyViewBox() {
    this.#svg?.setAttribute('viewBox', `${fmt(this.#vb.x)} ${fmt(this.#vb.y)} ${fmt(this.#vb.w)} ${fmt(this.#vb.h)}`);
  }
}
