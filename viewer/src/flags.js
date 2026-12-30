// Small flags on the board for the highest and the lowest value, each with a line to its place. They stay beside their
// place while the board turns, inside the view, and off each other and off the legend and the title.
//
//   const flags = new Flags(container);
//   flags.show([{ kind: 'high', text: '47.3 °C', where: 'U2', spot: [x, y, z] in m }]);
//   flags.place((spot) => ({ x, y }), [the elements that they must not cover]);
import { make } from './make.js';

const AWAY = [34, 58, 90, 130]; // pixels from the place to the flag
const AROUND = Array.from({ length: 12 }, (_, i) => (i * Math.PI) / 6 - Math.PI / 4);
const EDGE = 6;

const overlap = (a, b, room = 4) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + room) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + room);

/**
 * flags: [{ x, y: its place, w, h: size of its label, was: where the label stands now, or nothing }], the most important first
 * size: { w, h } of the view. taken: [{ x, y, w, h }]. -> [{ x, y }], the left upper corner of each label
 */
export function placeFlags(flags, size, taken = []) {
  const full = [...taken];
  return flags.map((flag) => {
    const { x, y, w, h, was } = flag;
    const others = flags.map((f) => ({ x: f.x - 9, y: f.y - 9, w: 18, h: 18 })); // the places themselves stay to be seen
    let best = null;
    for (const away of AWAY) {
      for (const turn of AROUND) {
        const [cx, cy] = [Math.cos(turn), Math.sin(turn)];
        const box = { x: x + cx * away + (cx < -0.3 ? -w : cx > 0.3 ? 0 : -w / 2), y: y + cy * away + (cy < -0.3 ? -h : cy > 0.3 ? 0 : -h / 2), w, h };
        const out = Math.max(0, EDGE - box.x) + Math.max(0, EDGE - box.y) + Math.max(0, box.x + w + EDGE - size.w) + Math.max(0, box.y + h + EDGE - size.h);
        const covers = [...full, ...others].reduce((sum, other) => sum + overlap(box, other), 0);
        // near its place, upwards rather than down, and not somewhere else at every step while the board turns
        const cost = out * 50 + covers * 5 + away + (cy > 0 ? 20 : 0) + (was ? Math.min(40, Math.hypot(box.x - x - was.dx, box.y - y - was.dy) / 3) : 0);
        if (!best || cost < best.cost) best = { ...box, cost };
      }
    }
    full.push(best);
    return { x: best.x, y: best.y };
  });
}

const SVG = 'http://www.w3.org/2000/svg';

export class Flags {
  #flags = [];

  constructor(container) {
    this.lines = document.createElementNS(SVG, 'svg');
    this.lines.setAttribute('class', 'flag-lines');
    this.lines.setAttribute('aria-hidden', 'true');
    this.box = make('div', { className: 'flags', data: { region: 'flags' } }, this.lines);
    container.append(this.box);
  }

  show(flags) {
    const same = flags.length === this.#flags.length && flags.every((f, i) => f.kind === this.#flags[i].kind);
    if (!same) {
      this.box.replaceChildren(this.lines);
      this.lines.replaceChildren();
      this.#flags = flags.map(({ kind }) => {
        const [text, where] = [make('b'), make('span')];
        const label = make('div', { className: `flag ${kind}` }, make('i', { textContent: kind === 'high' ? 'Max' : 'Min' }), text, where);
        const [line, dot] = ['line', 'circle'].map((name) => document.createElementNS(SVG, name));
        dot.setAttribute('r', 3.5);
        this.lines.append(line, dot);
        this.box.append(label);
        return { kind, label, text, where, line, dot };
      });
    }
    this.#flags.forEach((flag, i) => {
      flag.spot = flags[i].spot;
      if (flag.said === `${flags[i].text} ${flags[i].where}`) return;
      flag.said = `${flags[i].text} ${flags[i].where}`;
      flag.text.textContent = flags[i].text;
      flag.where.textContent = flags[i].where ?? '';
      flag.size = null; // measured when it is placed
    });
  }

  /** project: a place on the board -> { x, y } in the view. obstacles: elements in the same container */
  place(project, obstacles = []) {
    if (!this.#flags.length) return;
    const view = this.box.getBoundingClientRect();
    if (!view.width) return;
    const shown = this.#flags.filter((flag) => {
      flag.at = flag.spot && project(flag.spot);
      const { x, y } = flag.at ?? { x: -1, y: -1 };
      const hidden = !flag.spot || x < 0 || y < 0 || x > view.width || y > view.height;
      flag.label.hidden = hidden;
      for (const e of [flag.line, flag.dot]) e.style.display = hidden ? 'none' : '';
      return !hidden;
    });
    for (const flag of shown) flag.size ??= { w: flag.label.offsetWidth, h: flag.label.offsetHeight };
    const taken = obstacles.filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { x: r.x - view.x, y: r.y - view.y, w: r.width, h: r.height }; });
    const places = placeFlags(shown.map((flag) => ({ ...flag.at, ...flag.size, was: flag.was })), { w: view.width, h: view.height }, taken);
    shown.forEach((flag, i) => {
      const [{ x, y }, { w, h }, at] = [places[i], flag.size, flag.at];
      flag.was = { dx: x - at.x, dy: y - at.y };
      flag.label.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      const near = { x: Math.min(x + w, Math.max(x, at.x)), y: Math.min(y + h, Math.max(y, at.y)) }; // the point of the label next to it
      for (const [name, value] of Object.entries({ x1: at.x, y1: at.y, x2: near.x, y2: near.y })) flag.line.setAttribute(name, value);
      flag.dot.setAttribute('cx', at.x);
      flag.dot.setAttribute('cy', at.y);
    });
  }
}
