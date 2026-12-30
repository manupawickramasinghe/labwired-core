// The names of the header pins, next to their pads on the 3D board.
import { $, make } from './dom.js';

export class PinNames {
  #labels = [];
  on = false;

  constructor(scene) {
    this.scene = scene;
  }

  open(pins) {
    this.#labels = pins.map((pin) => ({ pin, tag: make('span', { className: 'tag', textContent: pin.name }) }));
    $('labels').replaceChildren(...this.#labels.map(({ tag }) => tag));
    this.place();
  }

  get any() { return this.#labels.length > 0; }

  turn(on) {
    this.on = on;
    this.place(); // before they show, or they flash in the corner for a moment
    $('labels').hidden = !on;
  }

  /** They stand outside the board, whichever way it is turned */
  place() {
    if (!this.on || !this.#labels.length) return;
    const placed = this.#labels.map(({ pin, tag }) => ({ pin, tag, ...this.scene.pinOnScreen(pin) }));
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
  }
}
