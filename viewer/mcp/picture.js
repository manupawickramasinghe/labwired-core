// A flat picture of a KiCad board from above or below, with a result in colours, without a browser.
import { along, strong } from '../src/flow.js';
import { SCALE } from '../src/heat.js';
import { round } from '../src/kicad-shape.js';
import { LETTER, Picture } from './png.js';

// the dark look of src/css/tokens.css, which a program without a browser cannot use itself
const LOOK = { back: '#1b1f24', rule: '#343b45', text: '#e6e9ed', less: '#aab3be' };
const PLAIN = { board: '#1f4a33', copper: '#2f6b4a', pad: '#c9b27c', silk: '#d8dfe6', part: '#14171b', edge: '#5b6672' };
const UNDER = { board: '#262c34', copper: '#323a45', pad: '#48525f', silk: '#4d5865', part: null, edge: '#8892a0' }; // below a result
const VIRIDIS = ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725']; // from matplotlib, CC0
const STEPS = 32; // colours of a map, so that equal neighbours become one shape
const ARROWS = 260;
const MOST_SVG = 400_000; // characters
const [TOP, RIGHT, FOOT, EDGE] = [58, 128, 30, 18];

/** 0 to 1 -> a colour between those of the list */
function between(colours, part) {
  const at = Math.min(1, Math.max(0, part)) * (colours.length - 1);
  const i = Math.min(Math.floor(at), colours.length - 2);
  const parts = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
  const [a, b] = [parts(colours[i]), parts(colours[i + 1])];
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * (at - i)).toString(16).padStart(2, '0')).join('')}`;
}

/** 4 to 9 round values from low to high */
export function ticks(low, high) {
  const power = 10 ** Math.floor(Math.log10((high - low) / 9));
  const [from, count, step] = [1, 2, 5, 10, 20].map((n) => n * power).map((s) => { const first = Math.ceil(low / s - 1e-9); return [first, Math.floor(high / s + 1e-9) - first + 1, s]; }).find(([, n]) => n <= 9);
  return Array.from({ length: count }, (_, i) => Number(((from + i) * step).toPrecision(6)));
}

/** For a small range with a large number of zeros: 0.0036 A -> 3.6 mA */
function unitOf(unit, most) {
  if (!['A', 'V', 'W', 'A/mm²', 'W/mm'].includes(unit) || most >= 0.5) return { unit, by: 1 };
  return most >= 5e-4 ? { unit: `m${unit}`, by: 1e3 } : { unit: `µ${unit}`, by: 1e6 };
}
const digits = (v) => String(Number(v.toPrecision(3)));

/** A line with round ends as a polygon, or a plain one if it is as wide as long: a cell of an area */
function strip([ax, ay], [bx, by], width) {
  const long = Math.hypot(bx - ax, by - ay) || 1e-9;
  const turn = Math.atan2(by - ay, bx - ax);
  const r = width / 2;
  if (long <= width * 1.01) { const [x, y] = [(-(by - ay) / long) * r, ((bx - ax) / long) * r]; return [[ax + x, ay + y], [bx + x, by + y], [bx - x, by - y], [ax - x, ay - y]]; }
  const end = (x, y, from) => Array.from({ length: 7 }, (_, i) => [x + r * Math.cos(from + (i * Math.PI) / 6), y + r * Math.sin(from + (i * Math.PI) / 6)]);
  return [...end(bx, by, turn - Math.PI / 2), ...end(ax, ay, turn + Math.PI / 2)];
}

/**
 * What to draw, in pixels -> { width, height, shapes: [{ polygons, colour, alpha } or { text, x, y, size, colour }] }
 * shape: from readShape(). result: from resultOf(), or null for the board alone. side: 'top' or 'bottom'. lit: [{ ref, colour, level: 0 to 1 }]
 */
export function drawBoard(shape, { result = null, side = 'top', width = 1000, title = '', note = '', lit = [] } = {}) {
  const inside = [width - RIGHT - 2 * EDGE, Math.max(300, width * 0.9)];
  const scale = Math.min(inside[0] / shape.width, inside[1] / shape.height);
  const height = Math.ceil(TOP + shape.height * scale + FOOT + EDGE);
  const middle = [EDGE + inside[0] / 2, TOP + (shape.height * scale) / 2];
  const flip = side === 'bottom' ? -1 : 1;
  const at = ([x, y]) => [middle[0] + flip * x * scale, middle[1] + y * scale];
  const shapes = [];
  const add = (polygons, colour, alpha = 1) => { if (colour) shapes.push({ polygons: polygons.map((p) => p.map(at)), colour, alpha }); };
  const write = (text, x, y, size, colour) => shapes.push({ text, x, y, size, colour });
  const wide = (text, size) => (text.length * LETTER.wide - 1) * size;
  const line = (points, w, colour, closed) => points.slice(closed ? 0 : 1).forEach((p, i) => add([strip(closed ? p : points[i], closed ? points[(i + 1) % points.length] : p, Math.max(w, 1.2 / scale))], colour));

  const corners = ([x1, y1, x2, y2]) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];

  const look = result ? UNDER : PLAIN;
  const own = side === 'bottom' ? shape.back : shape.front;
  add([shape.outline, ...shape.holes], look.board);
  for (const zone of own.zones) add([zone], look.copper);
  for (const { points, width: w } of own.copper) line(points, w, look.copper);
  for (const pad of own.pads) add([pad], look.pad);

  const paint = result?.paint ?? {};
  const range = paint.scale ?? result?.range;
  const unit = paint.scale?.unit ?? result?.unit;
  const colours = unit === '°C' ? SCALE.colours : paint.arrows && !paint.map ? VIRIDIS.slice(3) : VIRIDIS; // thin arrows in the darkest colours would not be seen
  const [low, high] = range ? [range.min, Math.max(range.max, range.min + 1e-12)] : [0, 1];
  const colourOf = (value) => between(colours, (value - low) / (high - low));
  if (paint.map) {
    const { grid: { size, columns, rows, from, on }, values } = paint.map;
    const step = (i) => (on[i] ? Math.round(((values[i] - low) / (high - low)) * STEPS) : -1);
    for (let r = 0; r < rows; r++) {
      for (let c = 0, end; c < columns; c = end) {
        const value = step(r * columns + c);
        for (end = c + 1; end < columns && step(r * columns + end) === value;) end += 1;
        if (value < 0) continue;
        // on whole pixels, or a line would show between two cells
        const [[x1, y1], [x2, y2]] = [[c, r], [end, r + 1]].map(([i, k]) => at([from[0] + i * size, from[1] + k * size]).map(Math.round));
        shapes.push({ polygons: [corners([x1, y1, x2, y2])], colour: between(colours, value / STEPS), alpha: 0.9 });
      }
    }
  }
  if (paint.lines) {
    const kept = [];
    for (let i = 0; i < paint.lines.length; i += 7) if (Boolean(paint.lines[i]) === (side === 'bottom')) kept.push(paint.lines.slice(i, i + 7));
    for (const [, x1, y1, x2, y2, w, value] of kept.sort((a, b) => a[6] - b[6])) if (value > high * 0.01) add([strip([x1, y1], [x2, y2], Math.max(w, 1 / scale))], colourOf(value));
  }

  const parts = shape.parts.filter((p) => p.side === (side === 'bottom' ? 'back' : 'front') && p.ref);
  for (const part of parts) {
    const value = paint.parts?.get(part.ref);
    if (value !== undefined) add([corners(part.box)], colourOf(value));
    else add([corners(part.box)], look.part, 0.8);
    line(corners(part.box), 0, look.edge, true);
  }
  for (const s of own.silk) if (s.points && !result) line(s.points, s.width, look.silk, s.closed);
  for (const { x, y, w, h } of shape.drills) if (w * scale > 3) add([round(x, y, Math.min(w, h) / 2).slice(0, -1)], LOOK.back);
  for (const { ref, colour, level } of lit) {
    const part = parts.find((p) => p.ref === ref);
    if (!part || !level) continue;
    const [x1, y1, x2, y2] = part.box;
    for (const [r, alpha] of [[1.6, 0.25], [1, 0.45], [0.55, 1]]) add([round((x1 + x2) / 2, (y1 + y2) / 2, (r * Math.max(x2 - x1, y2 - y1, 1.5)) / 2)], colour, alpha * level);
  }
  if (paint.arrows) {
    let most = 0;
    for (let i = 6; i < paint.arrows.length; i += 7) most = Math.max(most, paint.arrows[i]);
    const both = Boolean(paint.map); // heat goes through the whole thickness
    const mine = both ? paint.arrows : paint.arrows.filter((_, i) => Boolean(paint.arrows[i - (i % 7)]) === (side === 'bottom'));
    for (const { at: [x, y], turn, density } of along(strong(mine, most), Math.max(shape.width, shape.height) / 24, ARROWS)) {
      const long = (both ? 6 : 8) / scale;
      const point = (forward, aside) => [x + long * (forward * Math.cos(turn) - aside * Math.sin(turn)), y + long * (forward * Math.sin(turn) + aside * Math.cos(turn))];
      add([[point(1, 0), point(-0.7, 0.6), point(-0.35, 0), point(-0.7, -0.6)]], both ? '#ffffff' : colourOf(density), both ? 0.35 + (0.65 * density) / most : 1);
    }
  }

  // names, the largest parts first, and none over another
  const taken = [];
  const label = (text, [x, y], size, colour) => {
    const [w, h] = [wide(text, size), LETTER.high * size];
    const box = [x - w / 2 - 2, y - h / 2 - 2, x + w / 2 + 2, y + h / 2 + 2];
    if (box[0] < 0 || box[2] > width - RIGHT + EDGE || taken.some((t) => box[0] < t[2] && t[0] < box[2] && box[1] < t[3] && t[1] < box[3])) return false;
    taken.push(box);
    shapes.push({ polygons: [corners(box)], colour: LOOK.back, alpha: 0.6 });
    write(text, x - w / 2, y - h / 2, size, colour);
    return true;
  };
  const scaled = result && range ? unitOf(unit, high) : null;
  const place = result?.highest?.at_mm;
  if (place) {
    const [x, y] = at(place);
    shapes.push({ polygons: [round(x, y, 6).slice(0, -1), round(x, y, 3.5).slice(0, -1)], colour: '#ffffff', alpha: 1 });
    label(`${digits(result.highest.value * scaled.by)} ${scaled.unit}`, [x, y - 18], 2, '#ffffff');
  }
  const area = ({ box: [x1, y1, x2, y2] }) => (x2 - x1) * (y2 - y1);
  for (const { ref, box: [x1, y1, x2, y2] } of parts.toSorted((a, b) => area(b) - area(a))) {
    const [x, y] = at([(x1 + x2) / 2, (y1 + y2) / 2]);
    const [aside, away] = [((x2 - x1) * scale + wide(ref, 2)) / 2 + 5, ((y2 - y1) * scale) / 2 + 12];
    [[x, y], [x, y - away], [x, y + away], [x + aside, y], [x - aside, y]].some((spot) => label(ref, spot, 2, LOOK.text));
  }

  const fit = (text, size, room) => (wide(text, size) > room ? `${text.slice(0, Math.max(0, Math.floor(room / size / LETTER.wide) - 2))}..` : text);
  write(fit([result?.title ?? 'Board', title, `from ${side === 'bottom' ? 'below' : 'above'}`].filter(Boolean).join(', '), 2, width - 2 * EDGE), EDGE, 14, 2, LOOK.text);
  write(fit(result ? (range ? result.when : 'Nothing is known here yet') : `${digits(shape.width)} x ${digits(shape.height)} mm`, 1, width - 2 * EDGE), EDGE, 38, 1, LOOK.less);
  if (note) write(fit(note, 1, width - 2 * EDGE), EDGE, height - 18, 1, LOOK.less);
  if (scaled) {
    const [x, y1, y2] = [width - RIGHT + 14, TOP + 26, Math.max(TOP + 150, height - FOOT - EDGE - 10)];
    const yOf = (v) => y2 - ((v - low) / (high - low)) * (y2 - y1);
    for (let i = 0; i < 64; i++) shapes.push({ polygons: [corners([x, y2 - ((i + 1) / 64) * (y2 - y1), x + 18, y2 - (i / 64) * (y2 - y1) + 0.5])], colour: between(colours, i / 63), alpha: 1 });
    write(scaled.unit, x, TOP + 4, 2, LOOK.text);
    for (const v of ticks(low * scaled.by, high * scaled.by)) {
      shapes.push({ polygons: [corners([x + 18, yOf(v / scaled.by) - 0.5, x + 24, yOf(v / scaled.by) + 0.5])], colour: LOOK.less, alpha: 1 });
      write(String(v), x + 28, yOf(v / scaled.by) - 7, 2, LOOK.text);
    }
  }
  return { width, height, shapes };
}

export function toPng({ width, height, shapes }) {
  const picture = new Picture(width, height, LOOK.back);
  for (const s of shapes) if (s.polygons) picture.fill(s.polygons, s.colour, s.alpha); else picture.write(s.text, s.x, s.y, s.size, s.colour);
  return picture.png();
}

const safe = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export function toSvg({ width, height, shapes }) {
  const short = (v) => Number(v.toFixed(1));
  const drawn = shapes.map((s) => (s.polygons
    ? `<path fill="${s.colour}"${s.alpha < 1 ? ` fill-opacity="${short(s.alpha * 10) / 10}"` : ''} fill-rule="evenodd" d="${s.polygons.map((p) => `M${p.map(([x, y]) => `${short(x)} ${short(y)}`).join('L')}Z`).join('')}"/>`
    : `<text x="${short(s.x)}" y="${short(s.y + LETTER.high * s.size)}" font-size="${s.size * 10}" textLength="${short((s.text.length * LETTER.wide - 1) * s.size)}" fill="${s.colour}">${safe(s.text)}</text>`));
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="monospace"><rect width="100%" height="100%" fill="${LOOK.back}"/>${drawn.join('\n')}</svg>`;
  if (text.length > MOST_SVG) throw new Error(`This picture would be ${Math.round(text.length / 1000)} kB as SVG. Ask for "png" instead.`);
  return text;
}
