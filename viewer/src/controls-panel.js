// The Controls tab: what a person does to the circuit from outside. Buttons, the supply, the values of sensors, and what lamps, displays and LED strips show.
import { deviceNote, isDisplay } from './board-devices.js';
import { drawDisplay } from './display.js';
import { $, make } from './dom.js';
import { brightness, lightOfData } from './own-board.js';
import { coloursOf } from './strips.js';
import { supplyText } from './supply.js';
import { withUnit } from './waves.js';

export class ControlsPanel {
  #circuit = null;
  #clockHz = 0;
  #measured = new Map(); // 'U2 temperature' -> { component, channel, value }: what the visitor set
  #inputs = new Map(); // 'U2 temperature' -> set(value)
  #screens = new Map(); // name of a display -> its canvas
  #strips = new Map(); // name of the first LED -> { strip, dots: [element] }
  #switched = {}; // signal -> 1 while a switch of the circuit is on
  #litUntil = 0; // the chip's time up to which the LEDs show their current

  /** bench: { post(message) to the simulator, board(), showLeds(), picture(name, canvas or null) } */
  constructor(bench) {
    this.bench = bench;
    $('volts').addEventListener('input', () => this.setVolts($('volts').valueAsNumber));
    $('volts-reset').addEventListener('click', () => this.setVolts(this.#circuit.supply.volts));
  }

  /** circuit: of a program, see programs.js, or undefined */
  open(circuit, clockHz) {
    this.#circuit = circuit ?? null;
    this.#clockHz = clockHz;
    this.#switched = {};
    this.#litUntil = 0;
    const { buttons = [], lamps = [], supply, devices = [], bare = [], strips = [] } = circuit ?? {};
    $('controls').hidden = !buttons.length && !lamps.length;
    $('supply').hidden = !supply;
    $('no-controls').hidden = Boolean(buttons.length || lamps.length || supply || devices.length || strips.length);
    $('circuit-buttons').replaceChildren(...buttons.map((button) => make('button', { type: 'button', textContent: button.label, 'aria-pressed': Boolean(button.inverse), 'data-command': 'control.press', 'data-args': JSON.stringify({ name: button.label }), onclick: () => this.press(button) })));
    $('lamps').replaceChildren(...lamps.map(({ label }) => make('div', {}, make('dt', { textContent: label }), make('dd', { textContent: '–' }))));
    $('supply-tools').hidden = !supply?.signal;
    this.setVolts(supply?.volts ?? 3.3);
    $('chip-state').textContent = '–';
    this.#buildDevices(devices, bare);
    this.#buildStrips(strips);
  }

  setRunning(running) {
    for (const button of $('circuit-buttons').children) button.disabled = !running;
  }

  /** What the simulator has to know when a program starts */
  get values() { return { ...this.#switched, ...this.#dropped() }; }
  get measured() { return [...this.#measured.values()]; }
  get displays() { return [...this.#screens.keys(), ...this.#strips.keys()]; }
  get names() { return (this.#circuit?.buttons ?? []).map((b) => b.label); }

  // ---- buttons and lamps ----
  /** held for a time on the chip's clock: a click is over too soon for a chip that runs slower than life */
  press({ signal, seconds, stays }) {
    if (!stays) return this.bench.post({ type: 'press', signal, cycles: seconds * this.#clockHz });
    this.#switched[signal] = this.#switched[signal] ? 0 : 1;
    this.bench.post({ type: 'set', signal, value: this.#switched[signal] });
  }

  pressCalled(name) {
    const button = this.#circuit?.buttons.find((b) => b.label === name);
    if (!button) throw new Error(`There is no button "${name}". There are ${this.names.join(', ') || 'none'}.`);
    this.press(button);
  }

  /** held: signals that are on in the simulator, or held on the 3D board */
  showHeld(held) {
    this.#circuit?.buttons.forEach(({ signal, inverse = false }, i) => $('circuit-buttons').children[i].setAttribute('aria-pressed', inverse !== (held.includes(signal) || Boolean(this.#switched[signal]))));
  }

  drawLamps(waves) {
    const lamps = this.#circuit?.lamps ?? [];
    if (!waves || !lamps.length) return; // another program was chosen meanwhile
    const board = this.bench.board();
    if (waves.end < this.#litUntil) this.#litUntil = 0; // started again
    const passed = waves.end > this.#litUntil;
    lamps.forEach(({ gpio, led, wire, visible }, i) => {
      const text = $('lamps').children[i].lastChild;
      if (!wire) return void (text.textContent = board.level(gpio) === 1 ? 'On' : 'Off');
      if (!passed) return;
      // the average since the last look, as an eye would see it: fast PWM looks dim, a slow blink blinks
      const amps = waves.average([wire], (a) => Math.max(a, 0), this.#litUntil);
      const level = brightness(amps);
      board.setGlow(`led_${led}`, visible ? level : 0);
      text.textContent = level ? withUnit(amps, 'A') : 'Off';
    });
    if (passed) this.#litUntil = waves.end;
    if (lamps.some(({ wire }) => wire)) this.bench.showLeds();
  }

  /** What the lamp of a part says now, or undefined if the part is no lamp */
  lampOf(ref) {
    const i = (this.#circuit?.lamps ?? []).findIndex(({ led }) => led === ref);
    return i === -1 ? undefined : $('lamps').children[i].lastChild.textContent;
  }

  // ---- the chip's supply ----
  #dropped() {
    const { signal, volts } = this.#circuit?.supply ?? {};
    return signal ? { [signal]: volts - $('volts').valueAsNumber } : {};
  }

  get supply() { return this.#circuit?.supply; }

  setVolts(volts) {
    $('volts').value = volts;
    $('volts-now').textContent = `${$('volts').valueAsNumber.toFixed(2)} V`;
    for (const [signal, value] of Object.entries(this.#dropped())) this.bench.post({ type: 'set', signal, value });
  }

  dip() {
    const { signal, volts } = this.#circuit.supply;
    this.bench.post({ type: 'press', signal, value: volts - 2.2, cycles: 0.005 * this.#clockHz });
  }

  showSupply(supply) {
    if (!supply.routed || supply.vdd_volts == null) return;
    const { enable } = this.#circuit?.supply ?? {};
    if (!enable) this.bench.board().supply = supply.vdd_volts; // with EN low the board still has its supply
    const text = supplyText(supply, enable);
    if ($('chip-state').textContent === text) return;
    $('chip-state').textContent = text;
    this.bench.showLeds();
  }

  // ---- sensors and displays ----
  #buildDevices(devices, bare) {
    this.#measured.clear();
    this.#inputs.clear();
    this.#screens.clear();
    $('devices').hidden = !devices.length;
    $('bus-note').hidden = !bare.length;
    $('bus-note').textContent = `No pull-up resistor was found on ${bare.join(' and ')}. This simulation cannot notice that. On the real board the program may not find these parts, unless one of them has the resistors itself.`;
    $('device-list').replaceChildren(...devices.map((device) => {
      const { id, type, inputs } = device;
      const box = make('section', { className: 'device', 'aria-label': id }, make('h4', { textContent: `${id} ${type.replace('oled-', '').toUpperCase()}` }), make('p', { className: 'hint', textContent: deviceNote(device) }));
      if (isDisplay(type)) {
        const canvas = make('canvas', { width: 128, height: 64, 'aria-label': `Picture on ${id}` });
        this.#screens.set(id, canvas);
        box.append(canvas);
      }
      box.append(...inputs.map((input) => this.#valueRow(id, input)));
      return box;
    }));
  }

  has(ref) {
    return [...this.#inputs.keys()].some((key) => key.startsWith(`${ref} `)) || this.#screens.has(ref);
  }

  #valueRow(component, { key, label, unit, min, max, value }) {
    const limits = { min, max, step: max - min > 1000 ? 1 : 0.1 };
    const name = `${label}${unit ? `, ${unit}` : ''}`;
    const set = (next, from) => {
      if (!Number.isFinite(next) || next < min || next > max) return false;
      for (const other of [slider, number]) if (other !== from) other.value = next;
      this.#measured.set(`${component} ${key}`, { component, channel: key, value: next });
      this.bench.post({ type: 'measure', component, channel: key, value: next });
      return true;
    };
    const oninput = (e) => set(e.target.valueAsNumber, e.target);
    const tell = { 'data-command': 'control.measure', 'data-args': JSON.stringify({ part: component, quantity: key }), oninput };
    const slider = make('input', { type: 'range', ...limits, value, 'aria-label': `${component} ${name}, slider`, ...tell });
    const number = make('input', { type: 'number', ...limits, value: Number(value.toFixed(2)), 'aria-label': `${component} ${name}`, ...tell });
    this.#inputs.set(`${component} ${key}`, (next) => {
      if (!set(next)) throw new Error(`${label} of ${component} goes from ${min} to ${max}${unit ? ` ${unit}` : ''}.`);
    });
    return make('label', {}, make('span', { textContent: name }), number, slider);
  }

  measure(part, quantity, value) {
    const set = this.#inputs.get(`${part} ${quantity}`);
    if (!set) throw new Error(`There is no "${quantity}" of ${part} to set. There are ${[...this.#inputs.keys()].join(', ') || 'none'}.`);
    set(Number(value));
  }

  // ---- LEDs with a chip inside ----
  #buildStrips(found) {
    this.#strips = new Map(found.map((strip) => [strip.id, { strip, dots: strip.leds.map((name) => make('span', { className: 'dot', title: name })) }]));
    $('strips').hidden = !found.length;
    $('strip-list').replaceChildren(...[...this.#strips.values()].map(({ strip, dots }) => make('section', { className: 'device' },
      make('h4', { textContent: strip.leds.length > 1 ? `${strip.id} to ${strip.leds.at(-1)}` : strip.id }),
      make('p', { className: 'hint', textContent: `Data from ${strip.data}${strip.leds.length > 1 ? ', from one LED to the next' : ''}.` }),
      make('div', { className: 'strip', role: 'img', 'aria-label': `Colours of ${strip.id}` }, ...dots))));
  }

  /** bytes: what the LEDs received, or none to turn them dark */
  #drawStrip({ strip, dots }, bytes = []) {
    coloursOf(strip, bytes).forEach((colour, i) => {
      const { level, rgb } = lightOfData(colour);
      dots[i].style.background = level ? `rgb(${rgb.map((v) => Math.round(255 * v * level)).join(' ')})` : '';
      dots[i].title = `${strip.leds[i]}: ${colour ? `red ${colour.r}, green ${colour.g}, blue ${colour.b}${strip.type === 'sk6812' ? `, white ${colour.w}` : ''}` : 'no data yet'}`;
      this.bench.board().setGlow(`led_${strip.leds[i]}`, level, rgb);
    });
    this.bench.showLeds();
  }

  /** pictures: what displays and strips were sent, see engine.worker.js */
  showPictures(pictures) {
    for (const picture of pictures) {
      if (this.#strips.has(picture.name)) {
        this.#drawStrip(this.#strips.get(picture.name), picture.bytes);
        continue;
      }
      const canvas = this.#screens.get(picture.name);
      if (!canvas) continue;
      drawDisplay(canvas, picture);
      this.bench.picture(picture.name, canvas);
    }
  }

  /** Before a program starts: nothing is lit and nothing is shown */
  dark() {
    this.#litUntil = 0;
    this.bench.board().forgetGlow();
    for (const strip of this.#strips.values()) this.#drawStrip(strip);
    for (const [name, canvas] of this.#screens) {
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      this.bench.picture(name, null);
    }
  }
}
