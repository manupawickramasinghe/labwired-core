// The small marks over the 3D view: how the board lies, and how large it is.
import { MathUtils } from 'three';
import { $, make } from './dom.js';
import { axesOf, scaleFor } from './views.js';

const LONG = 22; // pixels, an axis that lies in the picture
const LONGEST = 110; // pixels, the bar of the scale
const NS = 'http://www.w3.org/2000/svg';
const shape = (tag, properties) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(properties)) e.setAttribute(k, v);
  return e;
};

export function setUpMarks(scene) {
  const cross = shape('svg', { viewBox: '-32 -32 64 64', width: 64, height: 64, role: 'img', 'aria-label': 'Directions of the board: x to the right, y to its upper edge, z up from it' });
  const axes = new Map(['x', 'y', 'z'].map((name) => {
    const [line, text] = [shape('line', { x1: 0, y1: 0 }), shape('text', { 'text-anchor': 'middle', dy: '0.35em' })];
    text.textContent = name;
    const group = shape('g', { class: `axis-${name}` });
    group.append(line, text);
    return [name, { group, line, text }];
  }));
  const bar = make('span', { className: 'bar' });
  const said = make('span');
  $('axes').append(cross);
  $('measure').append(said, bar);

  /** After every picture */
  return () => {
    const { camera, controls, canvas } = scene;
    // the axis that points to the viewer is drawn last, over the others
    for (const { name, to: [x, y] } of axesOf(camera).sort((a, b) => a.near - b.near)) {
      const { group, line, text } = axes.get(name);
      line.setAttribute('x2', x * LONG);
      line.setAttribute('y2', y * LONG);
      text.setAttribute('x', x * (LONG + 7));
      text.setAttribute('y', y * (LONG + 7));
      group.style.opacity = Math.hypot(x, y) < 0.15 ? 0 : 1; // it points straight at the viewer
      cross.append(group);
    }
    const height = 2 * camera.position.distanceTo(controls.target) * Math.tan(MathUtils.degToRad(camera.fov / 2)) * 1000; // mm
    const { mm, pixels } = scaleFor(height / (canvas.clientHeight || 1), LONGEST);
    said.textContent = `${mm} mm`;
    bar.style.width = `${pixels}px`;
  };
}
