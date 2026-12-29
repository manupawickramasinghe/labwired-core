// A real board file runs with its real firmware, and measures the same as the circuit drawn by hand.
// The file is the ESPurna-H v2 board, fetched from its own repository at a fixed commit.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { connectCircuit } from '../src/circuit.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Limits } from '../src/limits.js';
import { Machine } from '../src/machine.js';

const BOARD = 'https://raw.githubusercontent.com/Zektopic/espurna-board/afb29e053ed6655c972d0bd08f117070b9fe6a68/espurna-h/v2.0/kicad/espurna-v2.kicad_pcb';
const SHA256 = '39ade1c0764a184d1d8101748f57954c694bfc6fcbeef449e94461d403e82526';
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });

/** Press the wall button after 340 ms, and give the first reading that the firmware prints, and the heater's peak current */
function measure(system, button, heater, pins = []) {
  const machine = new Machine(WasmSimulator, {
    system,
    chip: read('configs/chips/esp32c3.yaml').toString(),
    blobs: {
      esp32c3_flash: read('viewer/projects/espurna-v2/firmware.bin'),
      esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
      esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
    },
  }, [7, 10]);
  const place = machine.waveforms.indexOf(heater);
  const limits = new Limits(machine.waveforms, pins);
  let text = '';
  let peak = 0;
  for (let ms = 0; ms < 520; ms += 20) {
    if (ms === 340) machine.set(button, 1);
    if (ms === 440) machine.set(button, 0);
    text += machine.step(20 * 160_000).text;
    const waves = machine.waves();
    limits.add(waves);
    peak = Math.max(peak, ...waves.map((s) => Math.abs(s.values[place])));
  }
  const line = /V=([\d.]+) I=([\d.]+) P=([\d.]+)/.exec(text);
  assert.ok(line, `no reading in: ${text.slice(-300)}`);
  assert.deepEqual(limits.found, [], 'this board does not harm its chip');
  return { volts: Number(line[1]), amps: Number(line[2]), watts: Number(line[3]), peak };
}

test('the ESPurna board from its KiCad file reads the same as the circuit drawn by hand', async () => {
  const file = Buffer.from(await (await fetch(BOARD)).arrayBuffer());
  assert.equal(createHash('sha256').update(file).digest('hex'), SHA256, 'the board file is not the expected one');
  const { text, left, chip } = circuitFromBoard(readBoard(file.toString()));
  assert.equal(chip, 'U5');
  // nothing that the ESP32-C3 variant needs is missing
  assert.deepEqual(left.filter((p) => !p.why.startsWith('only for ESP8266')).map((p) => p.ref).sort(), ['J1', 'J2', 'RV1', 'U4']);
  const plugged = text.replace(/\.end$/, 'VMAINS LINE NEUTRAL SIN(0 325.269 50)\nVHEATER NO HEATER 0\nRHEATER HEATER NEUTRAL 57.5\nREARTH NEUTRAL 0 1meg\nSWALL BTN_IN 0 press_wall ron=1 roff=1e9\n.tran 20u\n');
  const byHand = read('viewer/projects/espurna-v2/system.yaml').toString()
    .replace('netlist: ./board.cir', () => `netlist_text: ${JSON.stringify(read('viewer/projects/espurna-v2/board.cir').toString())}`);
  const { system, circuit } = connectCircuit(plugged);
  const kicad = measure(system, 'ui.press_wall.on', 'board.i(VHEATER)', circuit.limits);
  const hand = measure(byHand, 'ui.button.pressed', 'board.i(VAM)');
  for (const what of ['volts', 'amps', 'watts', 'peak']) {
    assert.ok(Math.abs(kicad[what] / hand[what] - 1) < 0.01, `${what}: ${kicad[what]} from KiCad, ${hand[what]} by hand`);
  }
  console.log(JSON.stringify({ kicad, hand }));
});
