import catalog from '../../models3d/models.json';
import { Board } from './board.js';
import { BoardScene } from './scene.js';
import './style.css';

const files = import.meta.glob('../../models3d/glb/*.glb', { query: '?url', import: 'default', eager: true });
const $ = (id) => document.getElementById(id);

const model = catalog.models[0];
const board = new Board(model);
const levels = [['Off', null], ['Low', 0], ['High', 1]];

$('title').textContent = model.title;
$('size').textContent = `${model.board_mm[0]} × ${model.board_mm[1]} mm`;
$('credit').textContent = `${model.source.credit} (${model.source.license})`;
$('credit').href = model.source.repo;

for (const gpio of board.gpios) {
  const pin = model.pins.find((p) => p.gpio === gpio);
  const users = Object.values(model.parts).filter((p) => p.gpio === gpio).map((p) => p.name);
  const row = document.createElement('fieldset');
  row.className = 'pin';
  const legend = document.createElement('legend');
  legend.textContent = `GPIO${gpio}`;
  row.append(legend);
  if (users.length) row.append(Object.assign(document.createElement('span'), { className: 'use', textContent: users.join(', ') }));
  const set = Object.assign(document.createElement('span'), { className: 'levels' });
  for (const [text, level] of levels) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: `gpio${gpio}`, checked: level === null });
    input.addEventListener('change', () => board.setLevel(gpio, level));
    label.append(input, text);
    set.append(label);
  }
  row.append(set);
  row.dataset.pin = pin.name;
  $('pins').append(row);
}

let scene;
try {
  scene = new BoardScene($('view'));
  await scene.load(board, files[`../../models3d/glb/${model.id}.glb`]);
} catch (error) {
  $('status').textContent = `The 3D view could not start: ${error.message}`;
  throw error;
}
$('status').remove();

const showLeds = () => board.leds.forEach((led) => scene.setLed(led.key, board.isLit(led)));
board.onChange((gpio, level) => {
  showLeds();
  const index = levels.findIndex(([, l]) => l === level);
  document.getElementsByName(`gpio${gpio}`)[index].checked = true;
});
showLeds();

const labels = model.pins.map((pin) => {
  const tag = Object.assign(document.createElement('span'), { className: 'tag', textContent: pin.name });
  $('labels').append(tag);
  return { pin, tag };
});
scene.onDraw = () => {
  if (!$('show-labels').checked) return;
  // names stand outside the board, whichever way it is turned
  const placed = labels.map(({ pin, tag }) => ({ pin, tag, ...scene.pinOnScreen(pin) }));
  const middle = (side) => {
    const own = placed.filter((l) => Math.sign(l.pin.at[0]) === side);
    return own.reduce((sum, l) => sum + l.x, 0) / own.length;
  };
  const leftSide = middle(-1) < middle(1) ? -1 : 1;
  for (const { pin, tag, x, y, front } of placed) {
    const left = Math.sign(pin.at[0]) === leftSide;
    tag.style.transform = `translate(${x + (left ? -18 : 18)}px, ${y}px) translate(${left ? '-100%' : '0'}, -50%)`;
    tag.hidden = !front;
  }
};
$('show-labels').addEventListener('change', (e) => {
  $('labels').hidden = !e.target.checked;
  scene.draw();
});
$('reset').addEventListener('click', () => scene.resetView());

$('view').addEventListener('pointermove', (e) => {
  const name = e.buttons ? null : scene.partAt(e.offsetX, e.offsetY);
  $('part').textContent = name ?? '';
  $('part').hidden = !name;
});
$('view').addEventListener('pointerleave', () => ($('part').hidden = true));

// The simulator and the tests drive the board through this.
window.labwiredViewer = { board, scene };
document.documentElement.dataset.ready = 'true';
