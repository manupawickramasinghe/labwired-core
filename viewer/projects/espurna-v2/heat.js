// What warms the parts of the ESPurna-H v2.0 board, from their makers' datasheets.
// perWatt is how many degrees a part gets warmer than the air for each watt.
export const heat = [
  {
    ref: 'K1',
    name: 'K1 relay, SRD-05VDC-SL-C',
    causes: [{ watts: [0.36, 0.36], gpio: 10 }],
    perWatt: [70, 70],
    atLeast: true,
    note: 'The coil only: 0.36 W, and about 25 °C warmer according to the graph in the Songle datasheet. The contacts add heat: up to 1.6 W at 4 A if they had the 100 mΩ the datasheet allows at most.',
  },
  {
    ref: 'U3',
    name: 'U3 regulator, AMS1117-3.3',
    // (5 V - 3.3 V) x the chip's current, and 5 V x its own 5 to 11 mA
    causes: [{ watts: [1.7 * 0.023 + 5 * 0.005, 1.7 * 0.028 + 5 * 0.011] }],
    perWatt: [55, 90],
    note: 'Makes 3.3 V from 5 V for the ESP32-C3. The AMS datasheet gives 55 to 90 °C per watt, depending on the copper around it.',
  },
  {
    ref: 'U2',
    name: 'U2 current sensor, ACS712-20A',
    causes: [{ wire: 'board.i(VAM)', ohms: [0.0012, 0.0012] }, { watts: [0.05, 0.065] }],
    perWatt: [23, 23],
    atLeast: true,
    note: 'The load current runs through 1.2 mΩ inside it, and it uses 10 to 13 mA itself. The Allegro datasheet gives 23 °C per watt on a test board with much more copper than this one.',
  },
  {
    ref: 'U5',
    name: 'U5 ESP32-C3 chip',
    causes: [{ watts: [3.3 * 0.023, 3.3 * 0.028] }],
    note: '23 to 28 mA at 160 MHz with the radio off, from the Espressif datasheet. Wi-Fi takes several times more. Espressif gives no figure for how warm the chip gets per watt.',
  },
];
