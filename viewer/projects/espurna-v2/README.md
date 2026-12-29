# ESPurna-H v2.0 with its mains circuit

Real firmware measuring a simulated 230 V board: a wall switch with a relay, a capacitor-coupled voltage sensor and an ACS712 current sensor.

| File | What it is |
|---|---|
| `firmware/` | Source of the test firmware, for ESP-IDF 5.5. Not product firmware |
| `firmware.bin` | That source, built with ESP-IDF 5.5.4 and merged with its bootloader |
| `board.cir` | The circuit, from [espurna-board](https://github.com/Zektopic/espurna-board) commit `afb29e05` |
| `system.yaml` | Which pins go where |

Compared with ngspice on the same circuit:

| | ngspice | Firmware in the viewer |
|---|---|---|
| Relay off | 230.0 V, 0.00 A | 230.0 V, 0.00 A |
| Relay on | 230.0 V, 3.99 A, 916 W | 230.0 V, 3.99 A, 916 W |

That is without the current sensor's noise. With it, which is how the project starts, the firmware prints 0.020 to 0.022 A when the relay is off, for 0.0206 A calculated by hand, and still 3.99 A when it is on. The calculation is in [noise.test.js](../../test-engine/noise.test.js). The noise is the datasheet's typical value; a real sensor also has slow drift and an offset, which are not simulated.

**A simulation cannot show that a board is safe on mains.** The relay is an ideal contact, and heat, insulation and surges are not simulated.
