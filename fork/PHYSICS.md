# Plan: more of the real board in the simulation

The goal is to test a whole ESP32 board before it is built: the firmware, the circuit, the power supply, noise, the copper, heat and radio. Commercial tools split these between separate programs too. So does this plan, because the time steps differ by a factor of about 10^15: field solvers need steps of a tenth of a picosecond, while a board takes a minute to warm up.

Two rules follow:

1. **Fast things run together, slow things are worked out beforehand.** Firmware and circuit advance side by side. Copper, heat and antennas are calculated once per board, and give the circuit a few resistors, capacitors or curves.
2. **No solver is written from scratch** when a good open one exists.

What comes next is in [BACKLOG.md](BACKLOG.md).

## Where it stands

| Part | State |
|---|---|
| Real firmware, from Espressif's own boot ROM | Works, on the command line and in the browser |
| Firmware and nonlinear circuit side by side | Works. The ESPurna board agrees with ngspice within 1 % |
| Accurate 3D boards from CAD | Works, seven boards |
| Real parts on own boards | 406 CAD packages from KiCad's library, laid on the pads. Others are built from their pads, with a usual height |
| Your own circuit, step 4 | Works in the viewer, as text and from a KiCad board file, also straight from a public GitHub repository together with its program. Of 670 real designs with a wired ESP32-C3, 74 % get at least one connected pin (45 % before). The ESPurna board agrees with the hand-made circuit within 0.2 % |
| The chip's current and its reset, step 1 | Works. The current follows the processor: running, waiting or in reset. Sending is a button. Light sleep, deep sleep and other clock speeds are not simulated |
| Real pins, step 2 | Drive strength and pull resistors work for the ESP32-C3. A warning above 3.6 V and below -0.3 V works in the viewer |
| Sensor noise, step 3 | Works, for white noise. The ACS712 of the ESPurna board has the noise of its datasheet, and the reading changes by the amount calculated by hand. Other parts, the supply and the ADC itself have none yet |
| Heat, step 6 | Two estimates. Each part: its simulated power, times a datasheet figure. The board: how heat spreads through copper and glass fibre into still air, checked against textbook formulas, with arrows for its flow. The map lets all heat of a part leave through the board, so under tall parts it is on the high side: a relay's own surface would take about half of its heat. Neither is compared with a measurement or fed back into the circuit |
| LEDs, buttons and reset | LEDs of your own board light from their current. Its buttons can be pressed in 3D, also a reset button on the chip's EN pin |
| Copper, step 5 | Resistance of tracks, vias and filled areas, their losses, and the same in the circuit. The ESPurna's load path at 16 A loses 0.74 W, as by hand; its four parts agree within 8 %. Direct current only |
| Sensors and displays of your own board | Work over I2C, with values that you set. The bus itself is not a circuit: missing pull-ups are only reported by the page |
| LEDs with a chip inside | WS2812 and SK6812 chains read the bits on the ESP32-C3's pin from their timing, on your own board too. Their current and supply are not simulated |
| Measuring on the board itself | Two leads on the 3D board: voltage of any pad, track or area of a KiCad board, and the current there if it is known |
| Current flow | Arrows on the 3D board show direction and strength of the current, and colours the voltage lost, from the same calculation as the copper losses |
| Checks for AI agents, step 8 | Works, as a local MCP server in `viewer/mcp`. A part without a model on the measured net gives "not checked", and so does one of which only the data is simulated |
| Mistakes found without running | Five plain rules, in the MCP server only so far: LED without a resistor, I2C without pull-up, enable and boot pins of the ESP32-C3, more than 3.6 V on its pins, and the data level of WS2812 LEDs. Tried on 13 real board files: one finding, the advice to pull up GPIO2, which is right |
| Other chips | STM32F103C8, STM32F401CC and CE, CH32V203C8 and CH32V003F4 run programs with circuits on their pins, also from a KiCad board. Their own current and brown-out are still to come |
| Everything else below | Not started |

## Steps, in order

Each step is one or more small pull requests. Its test decides whether it is done. The order puts the faults that most often stop a new board first.

| # | Step | Built with | Done when |
|---|---|---|---|
| 1 | **Power supply.** The chip draws current that depends on what it is doing, pins follow the 3.3 V rail, and a sagging rail resets the chip | LabWired's supply route, datasheet currents | A weak regulator makes real firmware brown out, and a larger capacitor cures it |
| 2 | **Real pins.** Drive strength, the 45 kohm internal pull-ups, input thresholds, and a warning above 3.6 V | Datasheet values in the chip files | An I2C bus with too large a pull-up fails, and 5 V on a pin is reported |
| 3 | **Noise.** On sensors, supply and ADC, repeatable from a seed | Noise sources in the circuit | The ACS712's noise (0.11 A peak to peak, 0.017 A RMS) shows up in the ESPurna reading by the amount calculated by hand |
| 4 | **Your own circuit in the viewer.** Open a netlist, then a KiCad schematic | `kicad-cli` netlist export | The ESPurna schematic gives the same readings as the hand-made circuit |
| 5 | **Copper.** Resistance of tracks and planes, and the voltage lost in them | The viewer's own grid, because direct current needs no field solver. FastHenry2 for inductance later | The loss in the ESPurna's 16 A track matches a hand calculation within 10 % |
| 6 | **Heat.** Part temperatures from their power, shown as colours on the 3D board, and fed back into the circuit | KiTherm, reduced to a small resistor and capacitor network | A published measurement is matched within 10 % |
| 7 | **Radio.** Antenna match and efficiency from the board's copper | gerber2ems with openEMS, or Palace, then scikit-rf | A simple antenna with a known answer is matched |
| 8 | **Checks for AI agents.** One command that runs a board's tests and says pass, fail or not checked | A local MCP server with the viewer's own modules | A missing part model gives "not checked", never "pass" |

## What cannot be simulated

- **The inside of the ESP32.** Espressif publishes no transistor or IBIS models. Pins, current and radio impedance come from its datasheets.
- **The radio itself.** Its firmware is a closed binary. Wi-Fi is simulated as packets, not waves.
- **Certification.** Radio, safety and mains approval need real measurements.
- **Spread between parts,** solder joints, and undocumented chip faults.

Every result should say how sure it is. LabWired already labels its models *Modeled*, *Smoke-tested* or *Hardware-compared*, and new ones here will do the same.

## Licences

Checked on GitHub on 28 December 2026.

| Tool | Licence | How it is used |
|---|---|---|
| LabWired, [esp32sim](https://github.com/mikroverk/esp32sim), [kicad-happy](https://github.com/aklofas/kicad-happy) | MIT | May be built in |
| [Espressif's boot ROMs](https://github.com/espressif/esp-rom-elfs), [gerber2ems](https://github.com/antmicro/gerber2ems), [Palace](https://github.com/awslabs/palace) | Apache-2.0 | May be built in, with their notices |
| [scikit-rf](https://github.com/scikit-rf/scikit-rf), [spicebind](https://github.com/themperek/spicebind) | BSD-3-Clause | May be built in |
| [KiTherm](https://github.com/samerps/KiTherm), [openEMS](https://github.com/thliebig/openEMS), [Xyce](https://github.com/Xyce/Xyce) | GPL-3.0 | **Only as separate programs** that read and write files |
| [FastHenry2](https://github.com/ediloren/FastHenry2) | No licence file found by GitHub | To be settled before use |

Ideas also come from commercial and source-available tools such as LTspice, Wokwi, BetterSPICE and Keysight ADS. Only their ideas: no code, models or artwork are copied from them.
