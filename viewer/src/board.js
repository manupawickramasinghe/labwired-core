// What a board does, without any drawing: pin levels in, lit LEDs out.
// Pins start as null: nothing drives them yet.

export class Board {
  #levels = new Map();
  #listeners = new Set();

  constructor(model) {
    this.model = model;
    for (const pin of model.pins) if (pin.gpio !== undefined) this.#levels.set(pin.gpio, null);
  }

  get gpios() {
    return [...this.#levels.keys()].sort((a, b) => a - b);
  }

  level(gpio) {
    if (!this.#levels.has(gpio)) throw new RangeError(`${this.model.title} has no GPIO${gpio}`);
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

  isLit(led) {
    if (led.on === 'always') return true;
    return this.level(led.gpio) === (led.active === 'low' ? 0 : 1);
  }
}

/** Position of a pin on the 3D model, in metres. See "Axes and units" in models3d/README.md. */
export function pinPosition(model, pin) {
  const [, length, thickness] = model.board_mm;
  return [pin.at[0] / 1000, thickness / 1000, (pin.at[1] - length / 2) / 1000];
}

/** "U1 ESP32-C3FN4, ic" -> "U1 ESP32-C3FN4" */
export const partName = (mesh) => mesh.replace(/, [a-z]+$/, '');
