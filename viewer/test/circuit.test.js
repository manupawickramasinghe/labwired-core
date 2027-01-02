import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXAMPLE, circuitError, connectCircuit, number, readCircuit } from '../src/circuit.js';

const parts = (text) => JSON.parse(connectCircuit(text).system).cosim_models[0];

test('numbers are read as SPICE reads them', () => {
  for (const [text, value] of [['10', 10], ['4.7k', 4700], ['.5', 0.5], ['2meg', 2e6], ['2M', 2e-3], ['100nF', 1e-7], ['10us', 1e-5], ['1e-6', 1e-6], ['5ohm', 5], ['-3', -3]]) {
    assert.ok(Math.abs(number(text) - value) < 1e-9 * Math.abs(value), `${text} -> ${number(text)}`);
  }
  for (const text of ['', 'k', 'led', '{R}', undefined]) assert.equal(number(text), null, text);
});

test('the example: pins and supply by name, the button, and what can be measured', () => {
  const c = readCircuit(EXAMPLE);
  assert.deepEqual([...c.pins], [[8, 'GPIO8'], [9, 'GPIO9']]);
  assert.equal(c.supply, '3V3');
  assert.deepEqual(c.controls, ['press_BOOT']);
  assert.deepEqual(c.nodes, ['3V3', 'GPIO8', 'smooth', 'led', 'GPIO9']);
  assert.deepEqual(c.wires, ['V1', 'D1']);
  assert.equal(c.step, 1e-5);
  const { circuit } = connectCircuit(EXAMPLE);
  assert.deepEqual(circuit.buttons[0], { label: 'Press BOOT', signal: 'ui.press_BOOT.on', seconds: 0.1 });
  assert.deepEqual(circuit.scope, [{ red: 'board.v(GPIO8)' }, { red: 'board.v(smooth)' }]);
});

test('a title in the first line is left out, a part there is kept, and line numbers stay the same', () => {
  const kept = (first) => !readCircuit(`${first}\nR9 a b 1k\n`).lines[0].startsWith('*');
  for (const title of ['RC filter test circuit', 'C3 board test rig', 'My ESP32 board', 'Voltage divider for GPIO3', 'Driver stage']) assert.equal(kept(title), false, title);
  for (const part of ['R1 a b 10k', 'V1 a 0 3.3', 'V1 a 0 SIN(0 325 50)', 'V1 a 0 dc 5', 'V1 a 0 TRNOISE(1m 10u)', 'D1 a b LED', 'S1 a 0 press ron=1 roff=1g', '.model LED D(N=2)']) assert.equal(kept(part), true, part);
  const { lines } = readCircuit('title here\nR1 a b\n+ 10k\n* note\n+ tc1=0.001\nR2 b 0 1k\n.end\n');
  assert.deepEqual(lines, ['* title here', 'R1 a b 10k tc1=0.001', '*', '* note', '*', 'R2 b 0 1k', '* .end', '']);
});

test('comments that name pins win over node names', () => {
  // IO0 and GPIO8 here belong to something else on the board
  const c = readCircuit('* pin GPIO10 = RELAY\n* pin 3V3 = +3V3\nR1 RELAY GPIO8 1k\nR2 +3v3 IO0 10k\n');
  assert.deepEqual([...c.pins], [[10, 'RELAY']]);
  assert.equal(c.supply, '+3v3', 'as the part spells it');
  assert.throws(() => readCircuit('* pin GPIO10 = COIL\nR1 a b 1k\n'), /Line 1: no part is connected to "COIL"/);
  assert.throws(() => readCircuit('* pin RESET = a\nR1 a b 1k\n'), /Line 1: "RESET" is not a pin/);
  assert.throws(() => readCircuit('R1 GPIO12 b 1k\n'), /no GPIO12/);
  assert.throws(() => readCircuit('* pin GPIO1 = a\n* pin IO1 = b\nR1 a b 1k\n'), /GPIO1 is connected twice/);
});

test('each pin can drive, let go, pull up and pull down, and is read back', () => {
  const m = parts('V1 3V3 0 3.3\nR1 GPIO3 0 1k\nR2 GPIO10 0 1k\n');
  assert.deepEqual(m.outputs, { lw_in3: 'board.gpio_in.gpio3', lw_adc3: 'board.analog.gpio3_volts', lw_in10: 'board.gpio_in.gpio10', lw_vdd: 'board.power.vdd_volts' });
  assert.equal(m.config.probes.lw_adc3, 'v(GPIO3)');
  const inputs = Object.keys(m.inputs);
  assert.equal(inputs.length, 10); // four for each pin, the radio, and the chip's current
  assert.match(m.config.netlist_text, /^Slw_high3 3V3 lw_out3 lw_level3 ron=68 /m); // GPIO3 starts weaker than GPIO10
  assert.match(m.config.netlist_text, /^Slw_high10 3V3 lw_out10 lw_level10 ron=34 /m);
  assert.match(m.config.netlist_text, /^Rlw_leak\d GPIO3 0 1e12$/m); // a node in the air must not stop the simulation
  for (const signal of inputs.filter((i) => i !== 'lw_amps')) assert.match(m.config.netlist_text, new RegExp(`^Slw_\\w+ .* ${signal} ron=`, 'm'), signal);
});

test('a circuit without a supply node gets a steady 3.3 V for the pins, and does not feed the chip', () => {
  const m = parts('R1 GPIO3 0 1k\n');
  assert.match(m.config.netlist_text, /^Vlw_rail lw_rail 0 3.3$/m);
  assert.equal(m.outputs.lw_vdd, undefined);
  assert.equal(connectCircuit('R1 GPIO3 0 1k\n').circuit.supply, undefined);
});

test('nodes of every kind of part are found, and models are not taken for nodes', () => {
  const c = readCircuit(`* all
Q1 c b e NPN
M1 d g s s NMOS w=1
E1 x 0 c b 2
F1 y 0 V1 2
V1 y 0 SIN(0 5 60)
X1 inp inn vp vn out LM358
S1 k 0 ctl 0 vt=1 ron=1 roff=1g
S2 k 0 heater ron=1 roff=1g
K1 L1 L2 0.9
L1 l1a 0 1m
L2 l2a 0 1m
`);
  assert.deepEqual(c.nodes, ['c', 'b', 'e', 'd', 'g', 's', 'x', 'y', 'inp', 'inn', 'vp', 'vn', 'out', 'k', 'ctl', 'l1a', 'l2a']);
  assert.deepEqual(c.controls, ['heater']);
  assert.equal(c.hz, 60);
  assert.deepEqual(connectCircuit('S2 k 0 heater ron=1 roff=1g\nR1 k 0 1\n').circuit.buttons, [{ label: 'heater', signal: 'ui.heater.on', stays: true }]);
});

test('the chip is a load on its supply, and only if the circuit feeds it', () => {
  const fed = connectCircuit('V1 3V3 0 3.3\nR1 GPIO3 0 1k\n');
  assert.match(fed.system, /Slw_run lw_chip lw_run 3V3 0 vt=2.51 vh=0.05 /);
  const { inputs, config } = JSON.parse(fed.system).cosim_models[0];
  assert.equal(inputs.lw_amps, 'board.chip.current_a');
  // the simulator refuses to start if the two are not the same
  assert.ok(config.netlist_text.includes(`\nRlw_run lw_run 0 ${config.photoresistors.lw_amps.r_ref_ohms}\n`));
  assert.deepEqual(fed.circuit.wires[0], ['board.i(Vlw_chip)', 'The chip']);
  assert.equal(config.max_unknowns, 512); // else the simulator refuses the larger boards
  assert.equal(fed.circuit.buttons.at(-1).signal, 'ui.lw_send.on');
  const other = connectCircuit('R1 GPIO3 0 1k\n');
  assert.ok(!other.system.includes('lw_chip'));
  assert.deepEqual(other.circuit.buttons, []);
});

test('the supply and every connected pin are watched for too much voltage, also in a large circuit', () => {
  const many = Array.from({ length: 70 }, (_, i) => `R${i} n${i} 0 1k`).join('\n');
  const { system, circuit } = connectCircuit(`${many}\nV1 VCC 0 3.3\nRa BUS VCC 1k\nRb 0 VCC 1k\n* pin 3V3 = VCC\n* pin GPIO4 = BUS\n* pin GPIO5 = GND\n`);
  assert.deepEqual(circuit.limits, [['board.v(VCC)', 'Supply of the chip'], ['board.v(BUS)', 'GPIO4']]);
  const { trace } = JSON.parse(system).cosim_models[0].config;
  for (const wave of ['v(VCC)', 'v(BUS)']) assert.equal(trace.filter((t) => t === wave).length, 1);
});

test('the time step stays within what the simulator can use', () => {
  const step = (text) => parts(`R1 a 0 1\n${text}\n`).step_ns;
  assert.equal(step(''), 10_000);
  assert.equal(step('.tran 20u 1'), 20_000);
  assert.equal(step('.tran 1n 1'), 1000);
  assert.equal(step('.tran 1 10'), 100_000);
});

test('text that is no circuit, and names that the viewer needs itself, are refused', () => {
  assert.throws(() => readCircuit(''), /no parts/);
  assert.throws(() => readCircuit('hello\n'), /no parts/);
  assert.throws(() => readCircuit('+ 10k\n'), /Line 1 continues/);
  assert.throws(() => readCircuit('* x\nRlw a b 1\nSlw_x a b c ron=1 roff=2\nlw_a b c d\n'), /Line 4/);
});

test('what the simulator says about the circuit is put in plain words', () => {
  const text = '* x\nR1 a 0 1k\n.include parts.lib\nR2 a 0 0\n';
  const says = (m) => circuitError(`co-sim: failed to start the declared models: Simulation error: analog co-sim model 'board': ${m}`, text);
  assert.equal(says('element `.include parts.lib` needs ngspice; use `adapter: external_process` with `x`'), 'Line 3: ".include parts.lib" cannot be simulated in the browser. The command line can, with ngspice.');
  assert.equal(says('netlist line 4: resistance must be finite and non-zero (in `R2 a 0 0`)'), 'Line 4: resistance must be finite and non-zero (in `R2 a 0 0`)');
  assert.equal(says('circuit needs 900 unknowns, over the limit of 800; use `adapter: external_process`'), 'The circuit cannot be calculated: circuit needs 900 unknowns, over the limit of 800');
  assert.equal(circuitError('Step Error: something else', text), null);
});

test('a noise source reaches the simulator as it was written, and a switch called "quiet" becomes a button', () => {
  const noise = 'VN n quiet_n DC 0 TRNOISE(5m 20u 0 0)';
  const text = `V1 3V3 0 3.3\n${noise}\nS1 quiet_n GPIO3 quiet ron=1e12 roff=1\nR1 GPIO3 0 1k\nR2 n 0 1k\n`;
  const m = parts(text);
  assert.ok(m.config.netlist_text.split('\n').includes(noise));
  assert.equal(m.inputs.quiet, 'ui.quiet.on');
  const { circuit } = connectCircuit(text);
  assert.deepEqual(circuit.buttons[0], { label: 'Sensor noise', signal: 'ui.quiet.on', stays: true, inverse: true });
  assert.equal(circuit.hz, 500, 'noise has no frequency');
});

test('ESP32-S3 circuits wire GPIO, EN, 3V3, ADC1 and datasheet drive/pull values', () => {
  const { chip, system, circuit } = connectCircuit('* chip ESP32-S3\nV1 3V3 0 3.3\nR1 GPIO1 0 1k\nR2 GPIO17 0 1k\nR3 GPIO19 0 1k\nR4 GPIO48 0 1k\n');
  assert.equal(chip.id, 'esp32s3');
  const { chip: id, cosim_models: [board] } = JSON.parse(system);
  assert.equal(id, 'esp32s3');
  assert.equal(board.inputs.lw_level48, 'board.gpio_pad.gpio48');
  assert.equal(board.outputs.lw_adc1, 'board.analog.gpio1_volts');
  assert.equal(board.outputs.lw_adc48, undefined, 'GPIO48 has no ADC1 channel');
  assert.equal(board.outputs.lw_vdd, undefined, 'C3-only supply model is not applied to S3');
  assert.deepEqual(circuit.limits, []);
  assert.match(board.config.netlist_text, /^Slw_high17 3V3 lw_out17 lw_level17 ron=68 /m);
  assert.match(board.config.netlist_text, /^Slw_high19 3V3 lw_out19 lw_level19 ron=17 /m);
  assert.match(board.config.netlist_text, /^Slw_high48 3V3 lw_out48 lw_level48 ron=34 /m);
  assert.match(board.config.netlist_text, /^Slw_up48 3V3 GPIO48 lw_pullup48 ron=45000 /m);
  assert.equal(readCircuit('* chip ESP32-S3\n* pin EN = RST\nR1 3V3 RST 10k\n').enable, 'RST');
  assert.throws(() => readCircuit('* chip ESP32-S3\nR1 GPIO26 0 1k\n'), /ESP32-S3 has no GPIO26.*GPIO0 to 21 and 33 to 48/);
});
