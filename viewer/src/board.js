// What a board does, without any drawing: pin levels in, lit LEDs out.
// Pins start as null: nothing drives them yet.
import { labelOf } from './chips.js';

const LED_VOLTS = 1.8; // about what a red LED needs to light at all

export class Board {
  #levels = new Map();
  #listeners = new Set();
  #glow = new Map(); // LEDs of an own board: how bright, from their current or their data
  #colours = new Map(); // and in which colour, for those that change it
  /** Volts on the board's 3.3 V rail */
  supply = 3.3;

  constructor(model) {
    this.model = model;
    // some LEDs and buttons hang on a GPIO that is not on the header
    for (const { gpio } of [...model.pins, ...Object.values(model.parts), ...(model.gpios ?? []).map((g) => ({ gpio: g }))]) if (gpio !== undefined) this.#levels.set(gpio, null);
  }

  get gpios() {
    return [...this.#levels.keys()].sort((a, b) => `${a}`.localeCompare(`${b}`, 'en', { numeric: true }));
  }

  level(gpio) {
    if (!this.#levels.has(gpio)) throw new RangeError(`${this.model.title} has no ${labelOf(gpio)}`);
    return this.#levels.get(gpio);
  }

  /** level: 0, 1, or null when nothing drives the pin */
  setLevel(gpio, level) {
    if (level !== 0 && level !== 1 && level !== null) throw new TypeError(`level must be 0, 1 or null, not ${level}`);
    if (this.level(gpio) === level) return;
    this.#levels.set(gpio, level);
    for (const listener of this.#listeners) listener(gpio, level);
  }

  onChange(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get leds() {
    return Object.entries(this.model.parts)
      .filter(([key]) => key.startsWith('led_'))
      .map(([key, part]) => ({ key, ...part }));
  }

  get buttons() {
    return Object.entries(this.model.parts).filter(([key]) => key.startsWith('button_')).map(([, part]) => part);
  }

  get displays() {
    return Object.entries(this.model.parts).filter(([key]) => key.startsWith('display_')).map(([key, part]) => ({ id: key.slice('display_'.length), ...part }));
  }

  /** level: 0 to 1, for an LED that follows its simulated current and not a pin. rgb: its colour now, if that changes */
  setGlow(key, level, rgb) {
    this.#glow.set(key, level);
    if (rgb) this.#colours.set(key, rgb);
  }

  /** [r, g, b], each up to 1, or undefined for an LED of one colour */
  colour(led) {
    return this.#colours.get(led.key);
  }

  forgetGlow() {
    this.#glow.clear();
    this.#colours.clear();
  }

  /** 0 to 1 */
  brightness(led) {
    return this.#glow.get(led.key) ?? (this.isLit(led) ? 1 : 0);
  }

  isLit(led) {
    if (this.supply < LED_VOLTS) return false;
    if (led.on) return led.on === 'always';
    // an RGB LED listens to data, not to a level; and an LED stays dark if nobody knows which level lights it
    if (led.kind === 'ws2812' || !led.active) return false;
    return this.level(led.gpio) === (led.active === 'low' ? 0 : 1);
  }

  /** What to expect of the LEDs when setting pins by hand */
  get hints() {
    return this.leds.filter((led) => led.gpio !== undefined).map((led) => {
      if (led.kind === 'ws2812') return `The RGB LED on ${labelOf(led.gpio)} needs data from a program.`;
      if (!led.active) return `The LED on ${labelOf(led.gpio)} stays dark here: it is not known whether high or low lights it.`;
      return `The LED on ${labelOf(led.gpio)} lights when the pin is ${led.active}.`;
    });
  }
}

/** Position of a pin on the 3D model, in metres. See "Axes and units" in models3d/README.md. */
export function pinPosition(model, pin) {
  const [, length, thickness] = model.board_mm;
  return [pin.at[0] / 1000, thickness / 1000, (pin.at[1] - length / 2) / 1000];
}

/** "U1 ESP32-C3FN4, ic" -> "U1 ESP32-C3FN4" */
export const partName = (mesh) => mesh.replace(/, [a-z]+$/, '');
