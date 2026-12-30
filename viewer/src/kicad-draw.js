// Draws one side of a KiCad board flat, for the 3D board to wear.
import { inkOn } from './colour-scales.js';
import { contours, smooth, valueAt } from './contours.js';
import { colourAt } from './heat.js';
import { cssOf, rgbOf } from './result-range.js';

const COLOURS = { mask: '#0c5c33', copper: '#157a45', pad: '#cfa84f', silk: '#f2f2ee', drill: '#1b1d1f' };

/**
 * g: a 2D canvas context of shape.width * scale by shape.height * scale pixels.
 * The back is drawn as seen through the board from the front, so its lettering is mirrored here and right on the board.
 */
export function drawSide(g, shape, side, scale, colours = COLOURS) {
  const { copper, pads, zones, silk } = shape[side];
  g.setTransform(scale, 0, 0, scale, (shape.width * scale) / 2, (shape.height * scale) / 2);
  const trace = (points, closed) => {
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (closed) g.closePath();
  };
  const fill = (polygons, colour) => {
    g.fillStyle = colour;
    for (const p of polygons) { trace(p, true); g.fill(); }
  };
  const stroke = ({ points, width, closed }, colour) => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    trace(points, closed);
    g.stroke();
  };
  g.lineCap = g.lineJoin = 'round';
  g.fillStyle = colours.mask;
  g.fillRect(-shape.width / 2, -shape.height / 2, shape.width, shape.height);
  fill(zones, colours.copper);
  for (const line of copper) stroke(line, colours.copper);

  for (const mark of silk) {
    if (mark.points) {
      if (mark.fill) fill([mark.points], colours.silk);
      if (mark.width) stroke(mark, colours.silk);
      continue;
    }
    const { text, at: [x, y, angle = 0], size: [w, h], width, mirror, justify } = mark;
    g.save();
    g.translate(x, y);
    g.rotate((-angle * Math.PI) / 180);
    if (mirror) g.scale(-1, 1);
    // KiCad's letters are h high, and its sizes w and h are for the letters of its own line font
    g.scale(w / h, 1);
    g.font = `${width > 0.17 * h ? 'bold ' : ''}${h * 1.35}px sans-serif`;
    g.textAlign = justify;
    g.textBaseline = 'middle';
    g.fillStyle = colours.silk;
    const lines = text.split('\n');
    lines.forEach((line, i) => g.fillText(line, 0, (i - (lines.length - 1) / 2) * h * 1.6));
    g.restore();
  }
  fill(pads, colours.pad);
  g.fillStyle = colours.drill;
  for (const { x, y, w, h, angle } of shape.drills) hole(g, x, y, w, h, angle);
}

const QUIET = { mask: '#262b32', copper: '#4b535d', pad: '#6d7681', silk: '#0000', drill: '#15181b' };
const STEPS = 64; // colours

/** full: the value at the bright end of the first page's legend, or a range from rangeOf() in result-range.js */
const colouring = (full) => (typeof full === 'number' ? { low: 0, high: full, colour: (v) => rgbIn(colourAt(v / full)) } : { ...full, colour: (v) => rgbOf(full, v) });
const rgbIn = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));

/**
 * The same with the copper coloured by its current, or by the voltage lost. lines: 7 numbers each, from copper.worker.js:
 * 0 for the front or 1 for the back, x1, y1, x2, y2 in the file's own place, width, and the value. full: see colouring().
 * A range with faint: 0 to 1 only tints the copper, for arrows on top
 */
export function drawCopper(g, shape, side, scale, lines, full) {
  drawSide(g, shape, side, scale, QUIET);
  const wanted = side === 'front' ? 0 : 1;
  const { low, high, colour, faint = 1 } = colouring(full);
  const byColour = Array.from({ length: STEPS }, () => []);
  for (let i = 0; i < lines.length; i += 7) {
    const step = Math.min(STEPS - 1, Math.floor(((lines[i + 6] - low) / (high - low)) * STEPS));
    if (lines[i] === wanted && step > 0) byColour[step].push(i); // next to none stays grey
  }
  g.save();
  g.translate(-shape.middle[0], -shape.middle[1]);
  const grey = rgbIn(QUIET.copper);
  byColour.forEach((own, step) => {
    g.strokeStyle = `rgb(${colour(low + ((step + 0.5) / STEPS) * (high - low)).map((v, k) => Math.round(grey[k] + faint * (v - grey[k]))).join(' ')})`;
    for (const i of own) {
      const [, x1, y1, x2, y2, width] = lines.subarray(i, i + 6);
      const cell = Math.abs(Math.hypot(x2 - x1, y2 - y1) - width) < 1e-4; // of a filled area, and not a track
      g.lineWidth = cell ? width * 1.12 : width; // or the seams between the cells show
      g.lineCap = cell ? 'butt' : 'round';
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    }
  });
  g.restore();
  g.fillStyle = QUIET.drill;
  for (const { x, y, w, h, angle } of shape.drills) hole(g, x, y, w, h, angle);
}

function hole(g, x, y, w, h, angle) {
  g.beginPath();
  g.ellipse(x, y, w / 2, h / 2, (-angle * Math.PI) / 180, 0, 2 * Math.PI);
  g.fill();
}

const WIDE = 900; // places across the smooth map
const LINES = 300; // and across the one in which the lines of equal temperature are looked for
const pictures = new WeakMap(); // map -> its colours and lines, which are the same for both sides

function pictureOf(map, full) {
  const known = pictures.get(map);
  if (known?.full === full) return known;
  const { low, high, colour } = colouring(full);
  const SHADES = 1024;
  const shades = Array.from({ length: SHADES }, (_, i) => colour(low + ((i + 0.5) / SHADES) * (high - low)));
  const { width, height, values } = smooth(map, WIDE);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  const pixels = image.data;
  values.forEach((v, i) => {
    const [r, green, b] = shades[Math.min(SHADES - 1, Math.max(0, Math.floor(((v - low) / (high - low)) * SHADES)))];
    pixels[i * 4] = r;
    pixels[i * 4 + 1] = green;
    pixels[i * 4 + 2] = b;
    pixels[i * 4 + 3] = 255;
  });
  context.putImageData(image, 0, 0);
  const coarse = full.ticks ? smooth(map, LINES) : null;
  const lines = (full.ticks ?? []).slice(1, -1).map((level) => ({ level, lines: contours(coarse, level).map((line) => line.map(([x, y]) => [x / coarse.width, y / coarse.height])) }));
  const picture = { full, canvas, lines };
  pictures.set(map, picture);
  return picture;
}

/**
 * One side of the board in the colours of its temperature, with thin lines of equal temperature at the marks of the
 * legend. map: { columns, rows, on: 1 where there is board, degrees }. full: see colouring()
 */
export function drawHeat(g, shape, side, scale, map, full) {
  drawSide(g, shape, side, scale, QUIET);
  if (!map.degrees) return;
  const { width: w, height: h } = shape;
  const { canvas, lines } = pictureOf(map, full);
  g.imageSmoothingQuality = 'high';
  g.drawImage(canvas, -w / 2, -h / 2, w, h);

  // pads and holes stay to be seen, to know the place, without changing the colours
  const large = Math.max(w, h);
  g.lineWidth = large * 0.0009;
  g.strokeStyle = '#ffffff59';
  g.beginPath();
  for (const pad of shape[side].pads) [...pad, pad[0]].forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
  g.fillStyle = QUIET.drill;
  for (const { x, y, w: dw, h: dh, angle } of shape.drills) hole(g, x, y, dw, dh, angle);

  const size = large * 0.017;
  g.font = `600 ${size}px "IBM Plex Sans", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  const labels = []; // where they are, so that none lies on another
  for (const { level, lines: own } of lines) {
    const ink = inkOn(rgbOf(full, level));
    g.lineWidth = large * 0.0014;
    g.strokeStyle = `${ink}b3`;
    const placed = own.map((line) => line.map(([x, y]) => [(x - 0.5) * w, (y - 0.5) * h]));
    g.beginPath();
    for (const line of placed) line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    for (const line of placed) {
      const label = labelPlace(line, size, (p) => valueAt(map, [p[0] / w + 0.5, p[1] / h + 0.5]) !== null && labels.every((other) => Math.hypot(other[0] - p[0], other[1] - p[1]) > size * 4));
      if (!label) continue;
      labels.push(label.at);
      g.save();
      g.translate(...label.at);
      if (side === 'back') g.scale(-1, 1); // as the lettering, see drawSide()
      g.rotate(side === 'back' ? -label.turn : label.turn);
      g.lineWidth = size * 0.4;
      g.strokeStyle = cssOf(full, level);
      const text = full.text(level);
      g.strokeText(text, 0, 0);
      g.fillStyle = ink;
      g.fillText(text, 0, 0);
      g.restore();
    }
  }
}

/** The straightest place of a line for a label, on the board and free: { at, turn }, or null. The text is never upside down */
export function labelPlace(line, size, free) {
  const reach = size * 1.6; // to each side
  const length = line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
  if (length < reach * 5) return null;
  let best = null;
  const every = Math.max(1, Math.floor(line.length / 60));
  for (let i = every; i < line.length - 1; i += every) {
    let [a, b] = [i, i];
    while (a > 0 && Math.hypot(line[a][0] - line[i][0], line[a][1] - line[i][1]) < reach) a -= 1;
    while (b < line.length - 1 && Math.hypot(line[b][0] - line[i][0], line[b][1] - line[i][1]) < reach) b += 1;
    const ends = [line[a], line[b]];
    const across = Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]);
    if (across < reach * 1.8 || ![line[i], ...ends].every(free)) continue;
    let turn = Math.atan2(ends[1][1] - ends[0][1], ends[1][0] - ends[0][0]);
    if (Math.abs(turn) > Math.PI / 2) turn -= Math.sign(turn) * Math.PI;
    // straight, and as level as can be
    const cost = Math.hypot(...[0, 1].map((k) => (ends[0][k] + ends[1][k]) / 2 - line[i][k])) / reach + Math.abs(turn) / 4;
    if (!best || cost < best.cost) best = { at: line[i], turn, cost };
  }
  return best && { at: best.at, turn: best.turn };
}
