// The buttons of the 3D board: pressed with the mouse, a finger or a key, for as long as they are held.
import { $, make } from './dom.js';
import { pressable } from './press.js';

/** A finger covers more than one point */
const NEAR = [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]];

export class Presses {
  #list = []; // see press.js
  #finger = null;
  held = null; // the one that is held down now

  /** bench: { scene, running(), free(): may the pointer press now?, down(press), up(press) } */
  constructor(bench) {
    this.bench = bench;
    const view = $('view');
    view.addEventListener('pointerdown', (e) => {
      if (e.button || this.held || !bench.free()) return;
      const names = (e.pointerType === 'touch' ? NEAR : NEAR.slice(0, 1)).map(([x, y]) => bench.scene.partAt(e.offsetX + x, e.offsetY + y));
      const press = this.#list.find((p) => names.includes(p.name));
      if (!press) return;
      e.stopImmediatePropagation(); // the board stays where it is
      this.#finger = e.pointerId;
      view.setPointerCapture(this.#finger);
      this.hold(press);
    }, { capture: true });
    for (const over of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      view.addEventListener(over, (e) => {
        if (e.pointerId !== this.#finger) return;
        this.#finger = null;
        this.letGo();
      });
    }
  }

  /** parts: of the board's model. circuit: with its buttons, or the program itself */
  open(parts, circuit) {
    this.held = null;
    this.#list.forEach(({ name }) => this.bench.scene.setPressed(name, false));
    this.#list = pressable(parts, circuit);
    $('presses').replaceChildren(...this.#list.map((press) => make('button', {
      type: 'button',
      textContent: `${press.name}: hold Space`,
      onkeydown: (e) => {
        if (![' ', 'Enter'].includes(e.key)) return;
        e.preventDefault(); // or it counts as a click too
        if (!e.repeat) this.hold(press);
      },
      onkeyup: (e) => [' ', 'Enter'].includes(e.key) && this.letGo(),
      onblur: () => this.letGo(),
      onclick: () => { this.hold(press); this.letGo(); }, // from a screen reader
    })));
    this.place();
  }

  place() {
    this.#list.forEach(({ name }, i) => {
      const { x, y } = this.bench.scene.buttonOnScreen(name);
      $('presses').children[i].style.transform = `translate(${x}px, ${y}px) translate(-50%, 14px)`;
    });
  }

  has(name) { return this.#list.some((p) => p.name === name); }

  /** signals: that are on in the simulator */
  show(signals = []) {
    for (const press of this.#list) this.bench.scene.setPressed(press.name, press === this.held || signals.includes(press.signal));
  }

  hold(press) {
    if (!this.bench.running() || this.held) return;
    this.held = press;
    this.show();
    this.bench.down(press);
  }

  letGo() {
    if (!this.held) return;
    const press = this.held;
    this.held = null;
    this.bench.up(press);
  }
}
