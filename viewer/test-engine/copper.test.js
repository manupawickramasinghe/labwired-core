// The copper of a real board: its 16 A path against a hand calculation, its losses while the real firmware runs, and
// the same with the copper put into the circuit. The board is the one of kicad.test.js.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WasmSimulator, initSync } from '../public/engine/labwired_wasm.js';
import { connectCircuit } from '../src/circuit.js';
import { CopperCircuit } from '../src/copper-circuit.js';
import { NetCopper } from '../src/copper-loss.js';
import { readCopper } from '../src/kicad-copper.js';
import { circuitFromBoard, joinsOf } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { Machine } from '../src/machine.js';

const BOARD = 'https://raw.githubusercontent.com/Zektopic/espurna-board/afb29e053ed6655c972d0bd08f117070b9fe6a68/espurna-h/v2.0/kicad/espurna-v2.kicad_pcb';
const SHA256 = '39ade1c0764a184d1d8101748f57954c694bfc6fcbeef449e94461d403e82526';
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url));
initSync({ module: read('viewer/public/engine/labwired_wasm_bg.wasm') });

const file = Buffer.from(await (await fetch(BOARD)).arrayBuffer());
assert.equal(createHash('sha256').update(file).digest('hex'), SHA256, 'the board file is not the expected one');
const board = readCopper(file.toString());
const { parts } = readBoard(file.toString());
const made = circuitFromBoard({ title: '', parts });
const joins = joinsOf(parts, made.left);
const copper = new Map(board.nets.map((net) => [net.name, new NetCopper(net, board, (ref) => joins[ref])]));

/** By hand, in thousandths of an ohm. Squares of 0.4926 for one layer of 35 µm, and half that for two. See the pull request */
const BY_HAND = [['LINE', 'J1.4', 'U2.3', 1.230], ['COM', 'U2.1', 'K1.1', 0.540], ['NO', 'K1.3', 'J1.3', 0.885], ['NEUTRAL', 'J1.1', 'J1.2', 0.237]];

const ohmsOf = (name, ...pins) => {
  const { ohms, terminals } = copper.get(name).summary;
  const [from, to] = pins.map((pin) => terminals.findIndex((t) => t.ref === pin.split('.')[0] && t.pads.includes(pin.split('.')[1])));
  return ohms[from][to];
};

test('the 16 A path from the plug through sensor and relay and back agrees with a hand calculation', () => {
  let [sum, hand] = [0, 0];
  for (const [name, from, to, milliohms] of BY_HAND) {
    const found = ohmsOf(name, from, to) * 1000;
    assert.ok(Math.abs(found / milliohms - 1) < 0.1, `${name}: ${found} for ${milliohms}`);
    sum += found;
    hand += milliohms;
  }
  const watts = (milliohms) => (16 ** 2 * milliohms) / 1000;
  console.log(`16 A: ${watts(sum).toFixed(3)} W, by hand ${watts(hand).toFixed(3)} W`);
  assert.ok(Math.abs(sum / hand - 1) < 0.1);
});

const TEXT = made.text.replace(/\.end$/, 'VMAINS LINE NEUTRAL SIN(0 325.269 50)\nVHEATER NO HEATER 0\nRHEATER HEATER NEUTRAL 57.5\nREARTH NEUTRAL 0 1meg\nSWALL BTN_IN 0 press_wall ron=1 roff=1e9\n.tran 20u\n');
/** Press the wall button after 340 ms, and keep the last period */
function run(text) {
  const machine = new Machine(WasmSimulator, {
    system: connectCircuit(text).system,
    chip: read('configs/chips/esp32c3.yaml').toString(),
    blobs: {
      esp32c3_flash: read('viewer/projects/espurna-v2/firmware.bin'),
      esp32c3_irom: read('crates/core/roms/esp32c3/esp32c3_rom.bin'),
      esp32c3_drom: read('crates/core/roms/esp32c3/esp32c3_drom.bin'),
    },
  }, [7, 10]);
  let samples = [];
  for (let ms = 0; ms < 520; ms += 20) {
    if (ms === 340) machine.set('ui.press_wall.on', 1);
    if (ms === 440) machine.set('ui.press_wall.on', 0);
    machine.step(20 * 160_000);
    samples = [...samples, ...machine.waves()].slice(-1000);
  }
  return { samples, channels: machine.waveforms };
}
const rms = ({ samples, channels }, name) => Math.sqrt(samples.reduce((sum, s) => sum + s.values[channels.indexOf(name)] ** 2, 0) / samples.length);

test('while it runs: the loss follows from the heater current, and the copper in the circuit takes the same', () => {
  const circuit = new CopperCircuit(TEXT, made, [...copper.values()].map((c) => c.summary));
  const plain = run(TEXT);
  circuit.follow(plain.channels);
  const squares = circuit.squares(plain.samples);
  const lost = new Map([...squares].map(([name, s]) => [name, copper.get(name).under(s)]));
  const amps = rms(plain, 'board.i(VHEATER)');
  assert.ok(Math.abs(amps - 4) < 0.05, `${amps} A`);
  assert.ok(Math.abs(lost.get('NO').watts / (amps ** 2 * ohmsOf('NO', 'K1.3', 'J1.3')) - 1) < 1e-3, `${lost.get('NO').watts} W`);

  const { text, included, full } = circuit.withCopper(new Map([...lost].map(([name, l]) => [name, l.volts])));
  assert.deepEqual([...included].sort(), ['+5V', 'COM', 'LINE', 'NO', 'REL_D'], 'the nets that lost 1 mV or more');
  assert.deepEqual(full, []);
  assert.deepEqual([...circuit.nets.values()].filter((net) => net.unknown.length).map((net) => net.name), []);
  // the heater gets less by the share of these few thousandths of an ohm in its 57.5
  const less = 1 - rms(run(text), 'board.i(VHEATER)') / amps;
  const between = (name) => { const [, from, to] = BY_HAND.find((h) => h[0] === name); return ohmsOf(name, from, to); };
  const share = (between('LINE') + between('COM') + between('NO')) / 57.5;
  assert.ok(Math.abs(less / share - 1) < 0.05, `${less} less, for ${share}`);
});
