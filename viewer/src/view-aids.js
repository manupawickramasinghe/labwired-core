// The cross of axes and the scale that lie over a corner of the 3D view. They follow the camera by themselves.
//   const remove = mountViewAids(document.querySelector('.viewport'), scene);
const SVG = 'http://www.w3.org/2000/svg';
const ARM = 22; // px
// x and y as on the board seen from above, z up from it. Colours of the design: only the letters tell them apart
const element = (name, set, inside = []) => {
  const e = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(set)) e.setAttribute(key, value);
  e.append(...inside);
  return e;
};

/** container: an element with position: relative around the canvas. -> a function that takes them away again */
export function mountViewAids(container, scene) {
  const arms = new Map(['x', 'y', 'z'].map((name) => [name, {
    line: element('line', { x1: 0, y1: 0, stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }),
    letter: Object.assign(element('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: 'currentColor' }), { textContent: name.toUpperCase() }),
  }]));
  const cross = element('svg', { viewBox: '-34 -34 68 68', width: 68, height: 68, class: 'view-axes', role: 'img', 'aria-label': 'How the board lies', style: 'position:absolute;left:8px;bottom:8px;pointer-events:none;color:var(--text-2);font:600 var(--size-xs)/1 var(--mono)' },
    [...arms.values()].flatMap(({ line, letter }) => [line, letter]));
  const scale = Object.assign(document.createElement('div'), { className: 'view-scale' });
  scale.style.cssText = 'position:absolute;right:12px;bottom:12px;pointer-events:none;color:var(--text-2);font:var(--size-xs)/1 var(--mono);text-align:center;padding-bottom:4px;border:solid currentColor;border-width:0 1.5px 1.5px;box-sizing:border-box';
  container.append(cross, scale);
  const update = () => {
    if (!scene.model) return;
    for (const { name, to: [x, y], near } of scene.axes()) {
      const { line, letter } = arms.get(name);
      const long = Math.hypot(x, y);
      line.setAttribute('x2', x * ARM);
      line.setAttribute('y2', y * ARM);
      // an axis that points at the viewer has its letter in the middle
      letter.setAttribute('x', x * (ARM + 8 * Math.min(1, long * 4)));
      letter.setAttribute('y', y * (ARM + 8 * Math.min(1, long * 4)));
      line.style.opacity = letter.style.opacity = near < -0.05 ? 0.45 : 1;
    }
    const { mm, pixels } = scene.scale(110);
    scale.textContent = mm >= 1 ? `${mm} mm` : `${Math.round(mm * 1000)} µm`;
    scale.style.width = `${Math.round(pixels)}px`;
  };
  const stop = scene.watch(update);
  update();
  return () => { stop(); cross.remove(); scale.remove(); };
}
