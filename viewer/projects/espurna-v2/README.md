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

**A simulation cannot show that a board is safe on mains.** The relay is an ideal contact, the ACS712 has no noise, and heat, insulation and surges are not simulated.
