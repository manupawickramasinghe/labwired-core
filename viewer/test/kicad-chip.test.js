// Finding the ESP32-C3 on real boards, and which of its pins is behind which pad.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { whyNoChip } from '../src/kicad-chip.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';

/** pads: { 1: 'GND', 2: ['OUT', 'its name'] } */
const part = (ref, value, footprint, pads) => `(footprint "lib:${footprint}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(pads).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${[net].flat()[0] ? `(net "${[net].flat()[0]}")` : ''} ${Array.isArray(net) ? `(pinfunction "${net[1]}")` : ''})`).join('\n')})`;
const board = (...parts) => readBoard(`(kicad_pcb (version 20260206) ${parts.join('\n')})`);
/** Every net of the chip gets a resistor to ground, so that each known pin counts. -> { pin: net } */
function pinsOf(chip, options) {
  const nets = [...new Set(board(chip).parts[0].pads.map((p) => p.net))].filter((n) => n && n !== 'GND' && !n.startsWith('unconnected-'));
  const { text } = circuitFromBoard(board(chip, ...nets.map((net, i) => part(`R${i + 1}`, '1k', 'R', { 1: net, 2: 'GND' }))), options);
  return Object.fromEntries([...text.matchAll(/^\* pin (\S+) = (\S+)$/gm)].map(([, pin, net]) => [pin, net]));
}
/** A chip whose pads 1 to n lie on nets P1, P2..., except those of the supply and ground */
const numbered = (value, footprint, n, supply, ground) => part('U1', value, footprint, Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, ground.includes(i + 1) ? 'GND' : supply.includes(i + 1) ? '+3V3' : `P${i + 1}`])));
const gpios = (text) => Object.fromEntries(text.split(' ').map((s) => s.split('=')).map(([gpio, pad]) => [`GPIO${gpio}`, `P${pad}`]));

test('a board without pin names: the numbers of the pads, as in the datasheets', () => {
  // GPIO = pad, copied by hand from the documents that kicad-chip.js names, in the order of the GPIOs
  for (const [chip, wanted] of [
    [numbered('XIAO ESP32C3', 'XIAO-ESP32-C3-SMD', 14, [12], [13]), '2=1 3=2 4=3 5=4 6=5 7=6 8=9 9=10 10=11 20=8 21=7'],
    [numbered('ESP32-C3-WROOM-02-N4', 'ESP32-C3-WROOM-02', 19, [1], [9, 19]), '0=18 1=17 2=16 3=15 4=3 5=4 6=5 7=6 8=7 9=8 10=10 18=13 19=14 20=11 21=12'],
    [numbered('ESP32-C3-MINI-1U-H4', 'ESP32-C3-MINI-1U', 53, [3], [1, 2, 11, 14, 36, 53]), '0=12 1=13 2=5 3=6 4=18 5=19 6=20 7=21 8=22 9=23 10=16 18=26 19=27 20=30 21=31'],
    [numbered('ESP32-C3FH4', 'QFN-32-1EP_5x5mm_P0.5mm', 33, [2, 3, 11, 17], [33]), '0=4 1=5 2=6 3=8 4=9 5=10 6=12 7=13 8=14 9=15 10=16 18=25 19=26 20=27 21=28'],
  ]) assert.deepEqual(pinsOf(chip), { ...gpios(wanted), '3V3': '+3V3' }, chip.slice(0, 80));
});

test('numbers do not count where they are not certain', () => {
  const none = (chip) => assert.deepEqual(pinsOf(chip), {}, chip.slice(0, 90));
  none(numbered('ESP32-C3-WROOM-02', 'ESP32-C3-WROOM-02', 19, [12], [10])); // ground is not where the datasheet has it
  none(numbered('XIAO ESP32C3', 'XIAO', 14, [], [12, 13])); // the 3.3 V pad on ground
  none(numbered('ESP32-C3-DevKitM-1', 'devkit', 30, [2], [1, 30])); // another board, with its own numbers
  none(numbered('ESP32-C3', 'my-module', 19, [1], [9, 19]));
  // names win: if one of them does not fit the table, the table is not used at all
  const named = (name) => part('U1', 'ESP32-C3-WROOM-02', 'ESP32-C3-WROOM-02', { 3: 'A', 4: ['B', name], 9: 'GND' });
  assert.deepEqual(pinsOf(named('IO5')), { GPIO4: 'A', GPIO5: 'B' });
  assert.deepEqual(pinsOf(named('IO6')), { GPIO6: 'B' });
});

test('a SuperMini is numbered in many ways, so its names and its supply decide', () => {
  const mini = (pads) => part('U1', 'ESP32-C3 SuperMini', 'x', pads);
  // no names at all: ground and 3.3 V show one row, and nothing shows which way the other one runs
  assert.deepEqual(pinsOf(mini({ 2: 'GND', 3: '+3V3', 4: 'A', 14: 'B' })), { '3V3': '+3V3', GPIO4: 'A' });
  assert.deepEqual(pinsOf(mini({ 1: '+3V3', 2: 'GND', 3: 'SEL', 4: 'A' })), {}); // somebody's own numbers
  // KiCad names the unused pins. Here they prove the numbers of the others, in both rows
  assert.deepEqual(pinsOf(mini({ 2: 'GND', 3: '+3V3', 4: 'A', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 14: 'B' })), { '3V3': '+3V3', GPIO4: 'A', GPIO10: 'B' });
  // other numberings from real boards: the names of a few unused pins and the place of ground settle the rest
  const free = (pins) => Object.fromEntries(pins.map(([pad, pin]) => [pad, `unconnected-(U1-${pin}-Pad${pad})`]));
  assert.deepEqual(pinsOf(mini({ ...free([[1, 'IO5'], [4, 'IO8']]), 2: 'A', 12: 'B', 13: 'C', 14: '+3V3', 15: 'GND' })), { GPIO6: 'A', GPIO3: 'B', GPIO4: 'C', '3V3': '+3V3' });
  assert.deepEqual(pinsOf(mini({ ...free([[3, 'GPIO7'], [8, 'GPIO21_TX']]), 1: 'A', 10: 'GND', 11: '+3V3', 12: 'B', 16: 'C' })), { GPIO5: 'A', GPIO4: 'B', GPIO0: 'C', '3V3': '+3V3' });
  assert.deepEqual(pinsOf(mini({ ...free([[1, 'IO21'], [4, 'IO9']]), 3: 'A', 15: 'GND', 14: '+3V3', 13: 'B' })), { GPIO10: 'A', GPIO4: 'B', '3V3': '+3V3' });
  // a name that fits none of them, or ground in a place where it cannot be
  assert.deepEqual(pinsOf(mini({ ...free([[3, 'GPIO2'], [12, 'GPIO8'], [15, 'GPIO21']]), 1: 'A', 7: 'GND' })), {});
  assert.deepEqual(pinsOf(mini({ ...free([[1, 'IO5']]), 2: 'A', 12: 'GND' })), {});
  assert.deepEqual(pinsOf(mini({ 0: ['A', 'GPIO0_0'], 7: ['B', 'GPIO7_7'], 3.3: ['+3V3', '3V3'], G: 'GND' })), { GPIO0: 'A', GPIO7: 'B', '3V3': '+3V3' });
});

test('pads that are called what is printed on the board', () => {
  const mini = (pads) => part('U1', 'ESP32-C3', 'x', pads);
  const plain = { 0: 'A', 4: 'B', 21: 'C', 5: '', 20: '', '3.3': '+3V3', '5V': '+5V', G: 'GND' };
  const wanted = { GPIO0: 'A', GPIO4: 'B', GPIO21: 'C', '3V3': '+3V3' };
  assert.deepEqual(pinsOf(mini(plain)), wanted);
  assert.deepEqual(pinsOf(mini({ 1: ['A', '0_1'], 2: ['B', '4_2'], 3: ['C', '21_3'], 4: ['+3V3', '3.3V_4'], 5: ['+5V', '5V_5'] })), wanted);
  assert.deepEqual(pinsOf(mini({ IO0: 'A', G4: 'B', GP21: 'C', '3V3': '+3V3', GND: 'GND' })), wanted);
  assert.deepEqual(pinsOf(mini({ ...plain, 11: 'D' })), {}); // counted, not printed
  assert.deepEqual(pinsOf(mini({ 0: 'A', 4: 'B', 21: 'C' })), {});
});

test('names of pins as the makers write them', () => {
  const xiao = part('U1', 'Seeed XIAO ESP32-C3', 'x', { 1: ['A', 'D0'], 5: ['B', 'PA8_A4_D4_SDA'], 7: ['C', 'D6/TX'], 11: ['D', 'D10'], 12: ['+3V3', '3V3_OUT'], 13: ['GND', 'GND'] });
  assert.deepEqual(pinsOf(xiao), { GPIO2: 'A', GPIO6: 'B', GPIO21: 'C', GPIO10: 'D', '3V3': '+3V3' });
  // the symbol of the XIAO with an ESP32-S3, on a board that says it has a C3
  assert.deepEqual(pinsOf(part('U1', 'XIAO ESP32C3', 'x', { 1: ['A', 'GPIO1_A0_D0'], 7: ['B', 'GPIO43_TX_D6'] })), { GPIO2: 'A', GPIO21: 'B' });
  // a symbol with a mistake: two pads are D3. On the back, some pins are there a second time, and that is right
  assert.deepEqual(pinsOf(part('U1', 'XIAO ESP32C3', 'x', { 3: ['A', 'D2'], 4: ['unconnected-(U1-D3-Pad4)', 'D3'], 5: ['B', 'GPIO4_A3_D3_SDA'], 19: ['unconnected-(U1-D2-Pad19)', 'D2/MTMS'] })), { GPIO4: 'A' });
  const bare = part('U1', 'ESP32-C3', 'QFN-32', { 4: ['A', 'XTAL_32K_P'], 9: ['B', 'MTMS'], 13: ['C', 'MTDO'], 14: ['D', 'IO_8'], 17: ['+3V3', 'VDD3P3_CPU'], 23: ['E', 'GPIO16'], 27: ['F', 'U0RXD'] });
  assert.deepEqual(pinsOf(bare), { GPIO0: 'A', GPIO4: 'B', GPIO7: 'C', GPIO8: 'D', GPIO20: 'F', '3V3': '+3V3' }); // GPIO16 belongs to the flash
  assert.deepEqual(pinsOf(part('U1', 'ESP32-C3-DevKit', 'x', { 1: ['A', 'D4'], 2: 'GND' })), {}); // D4 only means something on a XIAO
});

test('the chip is found by its value or footprint, whatever its reference and spelling', () => {
  const pads = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [i + 1, i ? 'GND' : ['A', 'IO4']]));
  for (const [ref, value, footprint] of [['IC1', 'ESP32-C3-WROOM-02-N4', 'x'], ['J1', 'ESP32_C3_Super_Mini', 'x'], ['ESP32', '~', 'ESP32-C3_DevKit'], ['XIAO ESP32C3 DIP', 'MOUDLE-SEEEDUINO-XIAO-ESP32C3', 'x'], ['BD2', 'WEMOS_C3_mini', 'x'], ['U1', 'XIAO', 'MCU_Seeed_ESP32C3']]) {
    const found = circuitFromBoard(board(part(ref, value, footprint, pads)));
    assert.equal(found.chip, ref);
    assert.deepEqual(found.left, []);
  }
  // a plug that is only named after the chip, and a capacitor called C3
  const none = circuitFromBoard(board(part('J2', 'ESP32-C3 PROG', 'x', { 1: 'TX', 2: 'RX', 3: 'GND' }), part('C3', '100n', 'C_0402', { 1: 'A', 2: 'GND' })));
  assert.equal(none.chip, null);
  const both = circuitFromBoard(board(part('J1', 'ESP32-C3 socket', 'x', pads), part('U3', 'ESP32-C3', 'QFN-32', pads)));
  assert.deepEqual([both.chip, both.chips], ['U3', ['U3', 'J1']]);
});

test('the value says which chip it is, not the footprint', () => {
  const pads = { 1: 'GND', 3: '+3V3', 5: ['A', 'IO2'] };
  const chipOf = (...parts) => circuitFromBoard(board(...parts)).chip;
  const c6 = part('U1', 'ESP32-C6-MINI-1-N4', 'WIFIM-SMD_ESP32-C3-MINI-1', pads); // as on the RejsaCAN v6.0
  assert.equal(chipOf(c6), null);
  assert.equal(whyNoChip(board(c6).parts), 'No chip that can run was found on this board: U1 is ESP32-C6-MINI-1-N4, although its footprint is named after the ESP32-C3. These chips can run here: ESP32-C3, ESP32-S3, STM32F103C8, STM32F401CC, STM32F401CE, CH32V203C8, CH32V003F4, ESP8266, STM32F407VE, RP2040, nRF52840, CH32V003J4, STM32F105RB, ATtiny402 and ATtiny816.');
  assert.equal(chipOf(part('U1', 'ESP32-38_pins', 'x', pads).replace('lib:x', 'XIAO_ESP32C3:MODULE_NODEMCU')), null); // only the library is called that
  assert.match(whyNoChip(board(part('U2', 'XIAO-RP2040-DIP', 'x', pads)).parts), /: U2 is XIAO-RP2040-DIP\. These chips/);
  assert.match(whyNoChip(board(part('R1', '1k', 'R', pads)).parts), /on this board\. These chips/);
  assert.equal(chipOf(part('U1', 'XIAO-ESP32-C3-SMD', 'XIAO-ESP32-C6-DIP', pads)), 'U1');
  assert.equal(chipOf(part('U1', 'ESP32', 'ESP32-C3-MINI-1', pads)), 'U1'); // which ESP32 is not said
});

test('ESP32-S3 modules (WROOM-1, MINI-1) and bare chip resolve pads and names cleanly', () => {
  const wroom = numbered('ESP32-S3-WROOM-1-N8', 'ESP32-S3-WROOM-1', 41, [2], [1, 40, 41]);
  assert.deepEqual(
    pinsOf(wroom),
    {
      ...gpios('0=27 1=39 2=38 3=15 4=4 5=5 6=6 7=7 8=12 9=17 10=18 11=19 12=20 13=21 14=22 15=8 16=9 17=10 18=11 19=13 20=14 21=23 35=28 36=29 37=30 38=31 39=32 40=33 41=34 42=35 43=37 44=36 45=26 46=16 47=24 48=25'),
      '3V3': '+3V3',
    },
  );
  const mini = numbered('ESP32-S3-MINI-1-N8', 'ESP32-S3-MINI-1', 65, [3], [1, 2, 42, 43, 46, 65]);
  assert.deepEqual(
    pinsOf(mini),
    {
      ...gpios('0=4 1=5 2=6 3=7 4=8 5=9 6=10 7=11 8=12 9=13 10=14 11=15 12=16 13=17 14=18 15=19 16=20 17=21 18=22 19=23 20=24 21=25 33=28 34=29 35=31 36=32 37=33 38=34 39=35 40=36 41=37 42=38 43=39 44=40 45=41 46=44 47=27 48=30'),
      '3V3': '+3V3',
    },
  );
  const named = part('U1', 'ESP32-S3', 'QFN-56', { 1: ['+3V3', 'VDD3P3'], 2: ['A', 'XTAL_32K_P'], 3: ['B', 'MTCK'], 4: ['C', 'U0TXD'], 5: ['D', 'U0RXD'], 6: ['E', 'IO26'], 7: ['F', 'GPIO48'], 8: ['G', 'USB_D-'], 9: ['H', 'USB_D+'] });
  assert.deepEqual(pinsOf(named), { '3V3': '+3V3', GPIO15: 'A', GPIO39: 'B', GPIO43: 'C', GPIO44: 'D', GPIO48: 'F', GPIO19: 'G', GPIO20: 'H' });
  // S3 value wins over borrowed C3 footprint, and S31 is still rejected
  assert.equal(circuitFromBoard(board(part('U1', 'ESP32-S3-MINI-1', 'ESP32-C3-MINI-1', { 1: 'GND', 3: '+3V3' }))).kind.id, 'esp32s3');
  assert.equal(circuitFromBoard(board(part('U1', 'ESP32-S31', 'ESP32-S3-MINI-1', { 1: 'GND', 3: '+3V3' }))).chip, null);
  assert.match(whyNoChip(board(part('U1', 'ESP32-S31', 'ESP32-S3-MINI-1', { 1: 'GND', 3: '+3V3' })).parts), /although its footprint is named after the ESP32-S3/);
});
