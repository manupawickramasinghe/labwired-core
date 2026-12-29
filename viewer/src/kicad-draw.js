// Draws one side of a KiCad board flat, for the 3D board to wear.
import { colourAt } from './heat.js';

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
  for (const { x, y, w, h, angle } of shape.drills) {
    g.beginPath();
    g.ellipse(x, y, w / 2, h / 2, (-angle * Math.PI) / 180, 0, 2 * Math.PI);
    g.fill();
  }
}

const QUIET = { mask: '#23282e', copper: '#59616b', pad: '#7b848e', silk: '#0000', drill: '#1b1d1f' };
const STEPS = 32; // colours

/**
 * The same with the copper coloured by its current. lines: 7 numbers each, from copper.worker.js: 0 for the front or
 * 1 for the back, x1, y1, x2, y2 in the file's own place, width, A/mm². full: the density that gets the last colour
 */
export function drawCopper(g, shape, side, scale, lines, full) {
  drawSide(g, shape, side, scale, QUIET);
  const wanted = side === 'front' ? 0 : 1;
  const byColour = Array.from({ length: STEPS }, () => []);
  for (let i = 0; i < lines.length; i += 7) {
    const step = Math.min(STEPS - 1, Math.floor((lines[i + 6] / full) * STEPS));
    if (lines[i] === wanted && step > 0) byColour[step].push(i); // next to none stays grey
  }
  g.save();
  g.translate(-shape.middle[0], -shape.middle[1]);
  byColour.forEach((own, step) => {
    g.strokeStyle = colourAt(step / (STEPS - 1));
    for (const i of own) {
      const [, x1, y1, x2, y2, width] = lines.subarray(i, i + 6);
      g.lineWidth = width;
      g.lineCap = Math.abs(Math.hypot(x2 - x1, y2 - y1) - width) < 1e-4 ? 'butt' : 'round'; // a cell of a filled area, or a track
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    }
  });
  g.restore();
}

/**
 * One side of the board in the colours of its temperature. map: { columns, rows, on, degrees above the air }, full: the
 * degrees at the bright end of the scale
 */
export function drawHeat(g, shape, side, scale, { columns, rows, on, degrees }, full) {
  drawSide(g, shape, side, scale, QUIET);
  if (!degrees) return;
  const small = Object.assign(document.createElement('canvas'), { width: columns, height: rows });
  const context = small.getContext('2d');
  const image = context.createImageData(columns, rows);
  for (let i = 0; i < on.length; i++) {
    let t = degrees[i];
    if (!on[i]) { // an edge that runs through a cell takes the colour of the board next to it
      const beside = [i - 1, i + 1, i - columns, i + columns, i - columns - 1, i - columns + 1, i + columns - 1, i + columns + 1].filter((k) => on[k]);
      if (!beside.length) continue;
      t = beside.reduce((sum, k) => sum + degrees[k], 0) / beside.length;
    }
    const colour = colourAt(t / full);
    image.data.set([1, 3, 5].map((k) => parseInt(colour.slice(k, k + 2), 16)).concat(255), i * 4);
  }
  context.putImageData(image, 0, 0);
  g.globalAlpha = 0.88; // tracks and pads shimmer through, to know the place
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, -shape.width / 2, -shape.height / 2, shape.width, shape.height);
  g.globalAlpha = 1;
}
