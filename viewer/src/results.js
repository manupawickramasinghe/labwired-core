// One result at a time on the board: the temperature or the heat of its parts, the temperature of the board with the way of its
// heat, and the current density, the current flow or the voltage drop in its copper. It asks for the numbers, colours the
// board, and shows the title, the legend, the highest and the lowest value, and the value under the pointer.
//
//   const results = new Results(viewport, {     // viewport: the element around the canvas, with a position of its own
//     canvas, copper,                           // the canvas of the 3D view, and the CopperPanel
//     scene: () => scene or null,               // null while another board loads
//     program: () => program, waves: () => instruments.waves, level: (gpio) => board.level(gpio),
//     changed: () => {},                        // a result was chosen, or has new numbers
//   });
//   results.open()    when another project was opened and its board is loaded
//   results.start()   when a program has started
//   results.update()  about 15 times a second while it runs; also keeps the Copper list up to date
//   results.place()   in scene.onDraw: the flags follow the board
//   results.show('heat-flow') -> state(), results.available('heat-flow') -> true or why not, results.state()
//   commands.add(...results.commands())         // result.none, result.temperature, ...
import './css/results.css';
import * as THREE from 'three';
import { BoardHeat } from './board-heat-panel.js';
import { inkOn } from './colour-scales.js';
import { valueAt } from './contours.js';
import { Flags } from './flags.js';
import { degreesText, heatOf, powerText } from './heat.js';
import { Legend } from './legend.js';
import { iconButton, make } from './make.js';
import { rangeOf, rgbOf, steadyRange } from './result-range.js';
import { currentOn, highestOf, mapExtremes } from './result-values.js';

const M = 0.001;
const PARTS_MS = 1000; // temperatures are averages, and do not hurry
const WARMER = 10; // °C: the smallest range of a temperature. A board 1 °C warmer than the air must not look red-hot
const LEAST = { 'A/mm²': 0.1, V: 1e-4, W: 1e-3 };
const RUN = 'Run the program to see this result.';
const NO_COPPER = 'Only for a board from a KiCad file: this 3D model has no copper data.';
const DROPS = 'Where alternating current flows, this is the moment when it is strongest, the same for all nets.';

const RESULTS = {
  temperature: {
    title: 'Temperature of the parts', unit: '°C', scale: 'warm', least: WARMER, hint: 'Colours each part by the temperature at which it settles',
    about: 'Each part: its simulated power times the degrees per watt from its datasheet, after a long time at this power. The parts do not warm each other here. Grey: not worked out, because no datasheet figure or no simulated power is known. Nobody has measured this board, and in a closed box the air is warmer than the room.',
  },
  'parts-heat': {
    title: 'Heat of the parts', unit: 'W', scale: 'amount', hint: 'Colours each part by the power that it turns into heat',
    about: 'The power that each part turns into heat, averaged, from its simulated voltage and current. Grey: not worked out.',
  },
  'heat-flow': {
    title: 'Temperature and heat flow', unit: '°C', scale: 'warm', least: WARMER, hint: 'Colours the board by its temperature, with arrows that show where the heat goes',
    about: 'The board after a long time, as one layer of cells: heat spreads through its copper and glass fibre and leaves to the air from both sides. The power of each part goes into the board under it. Without a case, a heat sink, or parts that give their heat to the air themselves, which would make the board cooler: the temperature of a part from its datasheet is therefore often lower than that of the board here. Arrows: which way the heat goes, larger where it is more.',
  },
  'current-density': {
    title: 'Current density', unit: 'A/mm²', scale: 'amount', hint: 'Colours the copper by how much current its cross-section carries',
    about: 'The current through each mm² of the copper\'s cross-section, RMS over the last period, for steady current in copper at 20 °C. The highest value is the average over a whole track or a straight cut across an area. Next to a pad, which counts as a perfect conductor, single places show more than there is. Grey copper carries next to none, or a current that the simulator does not show. The inner layers cannot be seen here.',
  },
  'current-flow': {
    title: 'Current flow', unit: 'A/mm²', scale: 'amount', hint: 'Arrows along the copper, from plus to minus',
    about: `Colours: the current density, RMS over the last period. Arrows go from plus to minus, larger and faster where the current is denser. ${DROPS}`,
  },
  'voltage-drop': {
    title: 'Voltage drop', unit: 'V', scale: 'amount', hint: 'Colours the copper by the voltage that is lost on the way',
    about: `The voltage lost in the copper since the highest place of the same net, at 20 °C. ${DROPS} Solder is left out.`,
  },
};
const COPPER = { 'current-density': 'density', 'current-flow': 'flow', 'voltage-drop': 'lost' };
export const RESULT_NAMES = ['none', ...Object.keys(RESULTS)];

export class Results {
  name = 'none';
  #shown = null; // what is on the board: { low, high, highest, lowest, range, read(place) }
  #ranges = new Map(); // name -> { low, high } set by hand
  #before = null; // the automatic range before
  #stepped = false;
  #due = 0;
  #plain = []; // the board's own materials meanwhile
  #painted = null; // 'parts', 'map' or 'copper'
  #turn = 0;
  #pointer = null;
  #probing = false;

  constructor(container, bench) {
    Object.assign(this, { container, bench, heat: new BoardHeat(bench.copper) });
    this.title = make('b');
    this.sub = make('span');
    this.note = make('span');
    this.about = make('p', { className: 'result-about', hidden: true });
    this.info = iconButton('info', 'About this result', { className: 'result-info', 'aria-expanded': false, onclick: () => this.#explain(this.about.hidden) });
    this.box = make('section', { className: 'result-title', data: { region: 'result' }, 'aria-label': 'Result', hidden: true },
      make('div', { className: 'result-name' }, this.title, this.info), this.sub, this.note, this.about);
    this.box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.about.hidden) { e.stopPropagation(); this.#explain(false); } });
    this.tip = make('output', { className: 'result-tip', hidden: true });
    container.append(this.box);
    this.flags = new Flags(container);
    this.legend = new Legend(container, { changed: ({ low, high, stepped }) => {
      if (low === null) this.#ranges.delete(this.name); else this.#ranges.set(this.name, { low, high });
      this.#before = null;
      this.#stepped = stepped;
      this.#again();
    } });
    container.append(this.tip);
    this.air = make('input', { type: 'number', min: -40, max: 85, step: 1, value: this.heat.air, 'aria-label': 'Temperature of the air, °C', oninput: () => this.air.checkValidity() && this.setAir({ air: this.air.valueAsNumber }) });
    this.draught = make('select', { 'aria-label': 'Air around the board', onchange: () => this.setAir({ wind: Number(this.draught.value) }) }, make('option', { value: 10, textContent: 'Still air' }), make('option', { value: 25, textContent: 'Light draught' }));
    this.airField = make('label', { className: 'field' }, make('span', { textContent: 'Air, °C' }), this.air);
    this.draughtField = make('label', { className: 'field' }, make('span', { textContent: 'Around it' }), this.draught);
    bench.canvas.addEventListener('pointermove', (e) => { this.#pointer = e.buttons ? null : { x: e.offsetX, y: e.offsetY }; this.#read(); });
    bench.canvas.addEventListener('pointerleave', () => { this.#pointer = null; this.#read(); });
  }

  // ---- for the shell ----
  /** true, or a sentence that says why this result cannot be shown for the project */
  available(name) {
    if (name === 'none') return true;
    if (!RESULTS[name]) return `There is no result "${name}".`;
    const { circuit, copper, ownBoard } = this.bench.program();
    if (!circuit) return 'This project has no circuit, so there are no currents.';
    if (name === 'temperature' || name === 'parts-heat') return circuit.heat?.length ? true : 'The power of no part of this project can be worked out.';
    return copper && ownBoard ? true : NO_COPPER;
  }

  show(name) {
    const why = this.available(name);
    if (why !== true) throw new Error(why);
    if (name === this.name) return this.state();
    this.#clean();
    this.name = name;
    this.#before = null;
    this.#explain(false);
    const result = RESULTS[name];
    this.box.hidden = !result;
    if (result) {
      this.about.textContent = result.about;
      this.#say();
      this.legend.extra.replaceChildren(...(name === 'heat-flow' ? [this.airField, this.draughtField] : name === 'temperature' ? [this.airField] : []));
      if (name === 'heat-flow') {
        this.#paint('map', {}, 1);
        this.heat.look((found) => this.#warm(found));
      } else if (COPPER[name]) {
        this.#paint('copper', new Float32Array(), 1); // the bare copper, until there are currents
        this.bench.copper.look(COPPER[name], (found) => this.#copper(found));
      } else this.#parts();
    }
    this.bench.changed?.();
    return this.state();
  }

  open() {
    if (this.name !== 'none') this.show('none');
    this.#ranges.clear();
    this.heat.start();
  }

  start() {
    this.heat.start();
    this.#before = null;
  }

  update() {
    const { circuit, files } = this.bench.program();
    const waves = this.bench.waves();
    if (!circuit || !waves) return;
    this.bench.copper.update(waves, circuit.hz);
    this.heat.update(waves, circuit, this.bench.level, files?.circuit?.left);
    if (this.#painted === 'parts' && performance.now() > this.#due) this.#parts();
  }

  /** While the probe is on, its own label is at the pointer; the legend still marks the value */
  set probing(on) {
    this.#probing = on;
    this.#read();
  }

  /** air: °C, wind: W/(m² K) from each side of the board */
  setAir(values) {
    this.heat.set(values);
    this.air.value = this.heat.air;
    this.draught.value = this.heat.wind;
    this.#before = null;
    if (this.name === 'temperature') this.#parts();
  }

  /** What a person sees, as plain JSON */
  state() {
    const result = RESULTS[this.name];
    if (!result) return { result: 'none' };
    const s = this.#shown;
    return { result: this.name, title: result.title, unit: result.unit, low: s?.range.low ?? null, high: s?.range.high ?? null, highest: s?.highest ? { value: s.highest.value, at: s.highest.at } : null, lowest: s?.lowest ? { value: s.lowest.value, at: s.lowest.at } : null, note: s ? s.note : RUN };
  }

  commands() {
    return RESULT_NAMES.map((name) => ({
      id: `result.${name}`, title: RESULTS[name]?.title ?? 'No result', group: 'Results', icon: name,
      hint: RESULTS[name]?.hint ?? 'Shows the board as it looks', run: () => this.show(name), enabled: () => this.available(name), checked: () => this.name === name,
    }));
  }

  /** The flags follow the board */
  place() {
    const scene = this.bench.scene();
    if (!scene || !this.#shown) return;
    this.flags.place(([x, y, z]) => {
      const p = scene.project([x, y, z]);
      return { x: p.x, y: p.y };
    }, [this.box, this.legend.box]);
  }

  // ---- the numbers ----
  /** The new range: by hand, or automatic around low..high */
  #range(low, high) {
    const { unit, scale, least = LEAST[unit] } = RESULTS[this.name];
    const own = this.#ranges.get(this.name);
    this.#before = own ?? steadyRange(this.#before, low, high, least);
    return rangeOf({ ...this.#before, scale, unit, stepped: this.#stepped });
  }

  #again() {
    if (this.name === 'none') return;
    if (this.#shown) this.#shown.draw();
    this.bench.changed?.();
  }

  #parts() {
    this.#due = performance.now() + PARTS_MS;
    const scene = this.bench.scene();
    const { circuit } = this.bench.program();
    if (!scene) return;
    const [warm, air] = [this.name === 'temperature', this.heat.air];
    const parts = (circuit.heat ?? []).flatMap((part) => {
      const { watts, celsius } = heatOf(part, this.bench.waves(), this.bench.level, air);
      const span = warm ? celsius : watts;
      return span ? [{ ref: part.ref, value: span[1], text: warm ? degreesText(part, celsius) : powerText(watts) }] : []; // the warm end of a range, as in the list
    });
    if (!parts.length) return void this.#paint('parts', {});
    const [first, ...others] = parts.toSorted((a, b) => b.value - a.value);
    const flag = ({ ref, value, text }) => {
      const spot = spotOf(scene, ref);
      return { value, text: () => text, at: { part: ref }, where: `${ref}${spot?.[1] < 0 ? ', on the back' : ''}`, spot };
    };
    const dark = (circuit.heat ?? []).length - parts.length;
    this.#set({
      draw: () => {
        const range = this.#range(warm ? Math.min(air, ...parts.map((p) => p.value)) : 0, first.value);
        this.#paint('parts', Object.fromEntries(parts.map((p) => [p.ref, `#${rgbOf(range, p.value).map((v) => v.toString(16).padStart(2, '0')).join('')}`])));
        return range;
      },
      highest: flag(first),
      lowest: others.length ? flag(others.at(-1)) : null,
      sub: warm ? `Steady state, air ${air} °C` : 'Average now',
      note: ['Estimate', dark && `${dark} ${dark > 1 ? 'parts' : 'part'} not known`].filter(Boolean).join(' · '),
      read: ({ ref }) => { const part = parts.find((p) => p.ref === ref); return part && { value: part.value, text: part.text, where: ref }; },
    });
  }

  #warm(found) {
    const { air, missing } = found;
    const map = { ...found, degrees: found.degrees.map((d) => d + air) };
    const { highest, lowest } = mapExtremes(map);
    const { width, height, thickness } = this.#board;
    const text = (v) => `${v.toFixed(1)} °C`;
    const flag = ({ value, at: [x, y] }, part) => {
      const mm = [(x - 0.5) * width, (y - 0.5) * height];
      return { value, text: () => text(value), at: { ...(part ? { part } : {}), mm: rounded(mm) }, where: part ?? '', spot: [mm[0] * M, thickness * M, mm[1] * M] };
    };
    const { watts } = found;
    this.#set({
      draw: () => {
        const range = this.#range(air, highest.value);
        const colour = ({ at: [x, y] }) => { const v = valueAt(map, [x / width + 0.5, y / height + 0.5]); return inkOn(rgbOf(range, v ?? range.low)) === '#ffffff' ? [255, 255, 255] : [20, 23, 27]; };
        this.#paint('map', map, range, found.arrows && { ...found.arrows, full: { full: found.arrows.full, colour } });
        return range;
      },
      highest: flag(highest, found.near),
      lowest: flag(lowest),
      sub: `Steady state, ${this.heat.wind > 10 ? 'light draught' : 'still air'} at ${air} °C`,
      note: ['Estimate', `${powerText([watts, watts])} in all`, missing.length && `without ${missing.length > 4 ? `${missing.length} parts` : missing.join(', ')}`].filter(Boolean).join(' · '),
      read: ({ at: [x, y] }) => { const value = valueAt(map, [x / width + 0.5, y / height + 0.5]); return value === null ? null : { value, text: text(value) }; },
    });
  }

  #copper({ lines, arrows, most, top }) {
    const [flow, lost] = [this.name === 'current-flow', this.name === 'voltage-drop'];
    // a density is that of a whole cross-section: the peak of one cell at a pad only says how small the cells are
    const highest = lost ? highestOf(lines) : top && { value: top.density, at: [0, 1].map((k) => (top.line[0][k] + top.line[1][k]) / 2), back: top.side === 'back' };
    const value = highest?.value ?? 0;
    const text = (v) => { // in the unit of the legend
      const { by, unit } = this.#shown.range;
      return `${v * by >= 100 ? (v * by).toFixed(0) : Number((v * by).toPrecision(3))} ${unit}`;
    };
    const { thickness, middle } = this.#board;
    const mm = highest?.at.map((v, k) => v - middle[k]);
    const flag = value > 0 && {
      value, text: () => text(value), where: '', spot: [mm[0] * M, highest.back ? 0 : thickness * M, mm[1] * M],
      at: { mm: rounded(mm), side: highest.back ? 'back' : 'front' },
    };
    if (flag && top) {
      Object.assign(flag, { where: `${top.net}${top.side === 'front' ? '' : top.side === 'back' ? ', on the back' : ', inside the board'}` });
      flag.at = { net: top.net, ...flag.at, side: top.side, width_mm: Number(top.width.toFixed(3)), amps: top.amps };
    }
    const peaks = !lost && most > value * 1.02;
    this.#set({
      draw: () => {
        const range = this.#range(0, value);
        this.#paint('copper', lines, range);
        if (flow) this.bench.scene()?.showFlow(arrows, { full: value || 1 }, middle);
        return range;
      },
      highest: flag || null,
      lowest: null, // most copper carries nothing, and each net loses nothing where it begins
      legendNote: peaks ? 'Local peaks at pads are higher' : '',
      sub: lost ? 'From the start of each net' : `RMS over the last period${flow ? ', arrows from plus to minus' : ''}`,
      note: ['Estimate', !(value > 0) && 'no known current'].filter(Boolean).join(' · '),
      read: ({ at, back }) => {
        const here = currentOn(lines, [at[0] + middle[0], at[1] + middle[1]], back);
        return here === null ? null : { value: here, text: `${text(here)}${!lost && here > value * 1.02 ? ', local peak' : ''}` };
      },
    });
    if (flag && lost) this.#nameNet(flag, highest);
  }

  /** The net at the highest place: the worker knows it */
  async #nameNet(flag, { at, back }) {
    const turn = (this.#turn += 1);
    const place = await this.bench.copper.find(at, back ? 'back' : 'front');
    if (turn !== this.#turn || this.#shown?.highest !== flag || !place) return;
    flag.at = { net: place.net, ...(place.kind === 'pad' ? { part: place.ref } : {}), ...flag.at };
    flag.where = `${place.net}${back ? ', on the back' : ''}`;
    this.#flag();
  }

  // ---- on the screen ----
  get #board() {
    const { ownBoard: { model: { board_mm: [width, height, thickness] }, middle } } = this.bench.program();
    return { width, height, thickness, middle };
  }

  #set(shown) {
    const net = this.#shown?.highest?.at;
    if (net?.net && !shown.highest?.where && `${net.mm}` === `${shown.highest?.at.mm}`) Object.assign(shown.highest, { at: net, where: this.#shown.highest.where }); // the same place as before
    this.#shown = shown;
    const draw = shown.draw;
    shown.draw = () => {
      const range = (shown.range = draw());
      const goesOver = (sign) => [shown.highest, shown.lowest].some((f) => f && (sign > 0 ? f.value > range.high * (1 + 1e-9) : f.value < range.low - 1e-9 * Math.abs(range.low)));
      this.legend.show(range, { name: RESULTS[this.name].title, above: goesOver(1), below: goesOver(-1), auto: !this.#ranges.has(this.name), note: shown.legendNote });
      this.#say();
      this.#flag();
      this.#read();
    };
    shown.draw();
    this.bench.changed?.();
  }

  #say() {
    const { title, unit } = RESULTS[this.name];
    this.title.textContent = `${title}, ${this.#shown?.range.unit ?? unit}`;
    this.sub.textContent = this.#shown?.sub ?? RUN;
    this.note.textContent = this.#shown?.note ?? '';
  }

  #flag() {
    const { highest, lowest } = this.#shown;
    this.flags.show([['high', highest], ['low', lowest]].filter(([, flag]) => flag).map(([kind, flag]) => ({ ...flag, kind, text: flag.text() })));
    this.place();
  }

  #explain(open) {
    this.about.hidden = !open;
    this.info.setAttribute('aria-expanded', open);
  }

  /** The value under the pointer, at the legend and next to the pointer */
  #read() {
    const scene = this.bench.scene();
    let found = null;
    if (this.#pointer && this.#shown && scene) {
      const { x, y } = this.#pointer;
      const place = this.#painted === 'parts' ? { ref: scene.partAt(x, y)?.split(' ')[0] } : boardPoint(scene, x, y);
      found = place && this.#shown.read(place);
    }
    this.legend.mark(found?.value ?? null);
    this.tip.hidden = !found || this.#probing;
    if (this.tip.hidden) return;
    this.tip.textContent = [found.where, found.text].filter(Boolean).join('  ');
    const [w, h] = [this.container.clientWidth, this.container.clientHeight];
    const { x, y } = this.#pointer;
    this.tip.style.transform = `translate(${Math.min(x + 14, w - this.tip.offsetWidth - 6)}px, ${Math.min(y + 18, h - this.tip.offsetHeight - 6)}px)`;
  }

  /** kind: which way of painting the board, the rest as the scene wants it */
  #paint(kind, what, full, arrows) {
    const scene = this.bench.scene();
    this.#painted = kind;
    if (!scene) return;
    if (kind === 'parts') return scene.setHeat(what);
    this.#ownLight(scene);
    if (kind === 'map') scene.showBoardHeat(what, full, arrows);
    else scene.showCopper(what, full);
  }

  #clean() {
    const scene = this.bench.scene();
    this.heat.look(null);
    this.bench.copper.look(null);
    for (const { mesh, material, own } of this.#plain) {
      if (mesh.material === own) mesh.material = material;
      own.dispose();
    }
    this.#plain = [];
    if (scene) {
      if (this.#painted === 'parts') scene.setHeat(null);
      if (this.#painted === 'map') scene.showBoardHeat(null);
      if (this.#painted === 'copper') {
        scene.showCopper(null);
        scene.showFlow(null);
      }
    }
    this.#painted = this.#shown = null;
    this.legend.hide();
    this.flags.show([]);
    this.tip.hidden = true;
  }

  /** While a result is on the board, its faces show their colours as they are, without light and shade: the same as in the legend */
  #ownLight(scene) {
    if (this.#plain.length) return;
    scene.model?.traverse((mesh) => {
      if (!/^Board, (front|back)$/.test(mesh.userData.name ?? mesh.name) || !mesh.material?.map) return;
      const { material } = mesh;
      const own = new THREE.MeshBasicMaterial({ map: material.map, side: material.side, toneMapped: false });
      mesh.material = own;
      this.#plain.push({ mesh, material, own });
    });
  }
}

const rounded = (mm) => mm.map((v) => Number(v.toFixed(1)));

/** The top of a part, in m, or null if the board does not have it */
function spotOf(scene, ref) {
  const box = new THREE.Box3();
  scene.model.traverse((o) => { if (o.isMesh && (o.userData.name ?? o.name).startsWith(`${ref} `)) box.expandByObject(o); });
  if (box.isEmpty()) return null;
  const middle = box.getCenter(new THREE.Vector3());
  return [middle.x, middle.y > 0 ? box.max.y : box.min.y, middle.z]; // 0 is the back of the board
}

/** The place on the board itself under a point of the canvas, through the parts: { at: [x, y] in mm from its middle, back }, or null */
function boardPoint(scene, x, y) {
  const { camera, canvas, board } = scene;
  const back = camera.position.y < 0;
  const ray = new THREE.Vector3((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2, 0.5).unproject(camera).sub(camera.position);
  const t = ((back ? 0 : board.model.board_mm[2] * M) - camera.position.y) / ray.y;
  if (!(t > 0)) return null;
  const at = [camera.position.x + t * ray.x, camera.position.z + t * ray.z].map((v) => v / M);
  const [w, h] = board.model.board_mm;
  return Math.abs(at[0]) <= w / 2 && Math.abs(at[1]) <= h / 2 ? { at, back } : null;
}
