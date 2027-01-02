// One simulated chip: run it for a while, then see what it printed and what its pins do.
import { wireOf } from './chips.js';
import { plain } from './plain.js';
import { UsbText } from './serial.js';

const USB_CYCLES = 8_000_000; // 50 ms between two looks at the USB port
const LEVEL = { 0: 0, 1: 1 }; // "z" (not driven) and "x" (two drivers disagree) have no level

export class Machine {
  #sim;
  #gpios;
  #cursor = 0;
  #waveCursor = 0;
  #decoder = new TextDecoder();
  #usbDecoder = new TextDecoder();
  #usb = new UsbText();
  #usbBuf = '';
  #hasUsbStream = false;
  #usbAt = 0;
  cycles = 0;

  /**
   * program: { system, chip } as text, and either { firmware } with an .elf file, or { blobs } with a flash
   * image and the chip's boot ROM. gpios: the pins to watch, see chips.js
   */
  constructor(WasmSimulator, program, gpios) {
    this.#sim = WasmSimulator.new_from_config(program.system, program.chip, program.firmware ?? new Uint8Array(), program.blobs ?? {});
    this.#gpios = gpios;
    const watched = plain(this.#sim.watch_logic_signals(gpios.map(wireOf)));
    const bad = watched?.find((w) => w.error);
    if (!watched || bad) throw new Error(bad?.error ?? 'the simulator cannot watch these pins');
  }

  /** Names of the circuit's waveforms; empty without a circuit */
  get waveforms() {
    return plain(this.#sim.analog_channels()).map((c) => c.name);
  }

  /** Tell the circuit something from outside, such as a pressed button */
  set(signal, value) {
    this.#sim.set_cosim_signal(signal, value);
  }

  /** Measured values, such as the temperature at a sensor: [{ component, channel, value }] */
  measure(values) {
    if (values.length) this.#sim.set_inputs(values);
  }

  /** What a display shows, { width, height, bytes, generation }, or null if that has not changed since `generation` */
  display(id, generation) {
    const now = plain(this.#sim.get_display(id, false))?.meta.generation;
    if (!now || now === generation) return null;
    const { width, height, bytes } = plain(this.#sim.get_display(id, true));
    return { width, height, bytes, generation: now };
  }

  /** What the program made of some pins: [{ pin, mode: 'input', 'output', 'af' for a peripheral, 'analog' or 'unknown', func: the signal on it, or null }] */
  routing(pins) {
    return plain(this.#sim.pin_routing(pins.map(wireOf))).map(({ mode, func }, i) => ({ pin: pins[i], mode, func: func ?? null }));
  }

  /** { routed, vdd_volts, held_in_reset, brown_out_resets, power_on_resets, reset_volts, ... }; routed is false without a circuit that feeds the chip */
  supply() {
    return plain(this.#sim.supply_status());
  }

  /** Waveform samples since the last call: [{ t: seconds, values }] */
  waves() {
    const seen = plain(this.#sim.analog_trace_snapshot(this.#waveCursor));
    this.#waveCursor = seen.next_cursor;
    return seen.samples.map((s) => ({ t: s.time_ns / 1e9, values: s.values }));
  }

  /** Run about `cycles` clock cycles. -> { text, levels: { 8 or 'PA5': 0 | 1 | null } } with only the pins that changed */
  step(cycles) {
    for (let left = cycles; left > 0;) {
      const done = this.#sim.step_batch(Math.min(left, 50_000));
      if (!done) throw new Error('the program stopped');
      left -= done;
      this.cycles += done;
    }
    const seen = plain(this.#sim.read_logic_states(this.#cursor));
    this.#cursor = seen.cursor;
    const levels = {};
    for (const edge of seen.edges) levels[this.#gpios[edge.ch]] = LEVEL[edge.state] ?? null;
    return { text: this.#text(), levels };
  }

  /** From UART0, and what the program says on the USB port only */
  #text() {
    const text = this.#decoder.decode(this.#sim.drain_uart_output(), { stream: true });
    this.#usb.uart(text);
    if (typeof this.#sim.drain_usb_output === 'function') {
      const usb = this.#usbDecoder.decode(this.#sim.drain_usb_output(), { stream: true });
      if (usb) {
        this.#hasUsbStream = true;
        this.#usbBuf += usb;
      }
    }
    if (this.cycles - this.#usbAt < USB_CYCLES) return text;
    this.#usbAt = this.cycles;
    if (this.#hasUsbStream) {
      const out = this.#usb.push(this.#usbBuf);
      this.#usbBuf = '';
      return text + out;
    }
    return text + this.#usb.read(new TextDecoder().decode(this.#sim.unheard_console_output()));
  }

  free() {
    this.#sim.free();
  }
}
