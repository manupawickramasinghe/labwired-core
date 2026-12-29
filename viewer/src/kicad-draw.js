// Draws one side of a KiCad board flat, for the 3D board to wear.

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
