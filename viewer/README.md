# Board viewer

Shows a real board in 3D in the browser, runs a real program on it, and lights its LEDs from its pins.

![The ESP32-C3 SuperMini with its blue LED lit](docs/viewer.jpg)

```sh
cd viewer
npm ci
npm run dev        # open the address it prints
npm test           # board logic
npx playwright install chromium && npm run build && npm run e2e   # the page itself
```

Drag to turn the board, *Turn over* for its other side, scroll to zoom, point at a part to see its name.

The start page lists the projects and the boards. Each has its own address, such as `#/espurna-v2` or `#/board/esp32-s3-supermini`. Programs run on the ESP32-C3 for now; on the other boards you can look around and set pins by hand. In the workbench, *Project*, *Serial* and *Instruments* fold away to give the board more room, and *Settings* has the appearance and the 3D detail.

**Run** starts a real ESP32-C3 program in LabWired's simulator, inside the page. Its serial output appears as it is sent, and its pins drive the LEDs. *Slow motion* makes fast programs visible. Without a program running, you can set the pins by hand.

## Running your own program

Press **Open file…** or drop the file on the page. It never leaves your browser.

| Made with | Open this file |
|---|---|
| Arduino IDE (ESP32 core 3) | Sketch > Export Compiled Binary, then the file ending in `.merged.bin` |
| ESP-IDF | Run `idf.py merge-bin`, then `build/merged-binary.bin` |
| No operating system | The `.elf` file |

It has to be built for the ESP32-C3. ESP-IDF and Arduino programs start from Espressif's own boot ROM, which takes about a quarter of a second of chip time, or some seconds here.

Without a circuit, only the chip is simulated. A pin that nothing drives reads low, so a button that needs an outside pull-up looks pressed, and the analog inputs give fixed values. The next section adds a circuit.

## Your own circuit

Press **Your own circuit** on the start page, or open a `.cir`, `.ckt`, `.net`, `.sp`, `.spi` or `.spice` file. Open a circuit and a program together, or one after the other. *Edit circuit* changes the circuit as text, and saves it to a file.

![A blink signal and the same signal after a filter](docs/own-circuit.jpg)

It is a SPICE circuit, one part a line. The page connects it to the chip:

| In the circuit | Means |
|---|---|
| A node `GPIO8` | Pin GPIO8 of the chip. GPIO0 to 4 are also analog inputs |
| A node `3V3` (also `+3V3`, `V33`) | The chip's supply. Below about 2.51 V the chip is held in reset |
| Node `0` or `GND` | Ground |
| `* pin GPIO8 = RELAY` | For other node names. If a circuit has such lines, only they count |
| `S1 GPIO9 0 press_BOOT ron=0.05 roff=1e9` | A button *Press BOOT* on the page |
| `S2 a b heavy_load ron=10 roff=1e9` | A switch *heavy_load* that stays on until the next click |
| `V2 a b 0` | A wire whose current you can measure |
| `.tran 20u` | The time between two calculations: 1 to 100 µs, else 10 µs |

A pin drives through a resistance and takes its current from the supply node, so a weak supply sags. The resistance is worked out from the ESP32-C3 datasheet for the strength each pin starts with: 68 ohm for GPIO2 to 5, 17 ohm for GPIO18 and 19, and 34 ohm for the others. A program that sets another strength is not followed. The internal pull resistors are 45 kohm, the datasheet's typical value.

**From a KiCad board.** Open the `.kicad_pcb` file of a board with an ESP32-C3. The page reads the parts, their values and what they are connected to, and turns them into such a circuit. The pins of the chip connect by themselves. The editor then lists the parts that are *not* simulated, with the reason, and you add what is plugged in from outside, such as `VMAINS LINE NEUTRAL SIN(0 325 50)`.

It knows resistors, capacitors, coils, ferrite beads, fuses, push buttons, common diodes, LEDs and small transistors, and AMS1117, MCP1700, MCP6001, BAV199DW, ACS712, HLK-PM01 and SRD-05VDC. Anything else is left out and listed, never guessed. To teach it a part, add it to `src/kicad-parts.js`. Part models are typical values from datasheets, not the makers' own models. The tracks count as perfect wires.

The board itself is shown in 3D: its real outline, holes, tracks, pads and lettering on both sides. Its parts are simple blocks in the right place, with the size drawn in the footprint and a usual height, because the file only names the exact 3D models. Point at one for its name. Parts that are not fitted are not shown.

![The ESPurna-H v2 board, opened from its KiCad file, with its heater on](docs/own-board.jpg)

The ESPurna-H v2 board opened this way gives the same readings as the circuit drawn by hand, within 1 %. A test checks this with the board's real file and firmware.

**The chip's own current** flows from the supply node too, so you can see whether a regulator, cable or capacitor is good enough. The ammeter calls it *The chip*. *Wi-Fi burst* adds what the radio takes while it sends. Try this circuit with an ESP-IDF or Arduino program: the burst resets the chip. Then add `C1 3V3 0 1000u ic=3.2`, and it survives.

```
V1 battery 0 3.3
R1 battery 3V3 3
R2 GPIO8 0 1meg
```

| | Current at 3.3 V | From the ESP32-C3 datasheet v2.5 |
|---|---|---|
| The processor runs | 28 mA | Table 5-8, 160 MHz, all peripherals on |
| It waits for an interrupt (`wfi`) | 21 mA | Table 5-8, "CPU is idle" |
| Wi-Fi burst, 1 ms | 335 mA more | Table 5-7, 802.11b at 21 dBm, the highest of all |
| Below the reset voltage | 1 µA | Table 5-9, switched off |

The current follows the program: the simulator counts for how long the processor ran and waited in each calculation step, and takes the average. A program that waits half of the time draws (28 + 21) / 2 = 24.5 mA. FreeRTOS lets the processor wait whenever no task has work, so an ESP-IDF or Arduino program that only sits in `delay()` draws about 21 mA.

It is an estimate:

- The simulator does not model light sleep, deep sleep or a changed processor clock, so they do not lower the current. The processor always runs at 160 MHz here.
- The figures are for all peripherals switched on. What a program switches off makes no difference.
- The button stands in for the radio, which is not simulated.

**Too much voltage.** If the circuit puts more than 3.6 V or less than -0.3 V on the chip's supply or on a connected pin, a message above the board names the pin, the voltage and for how long. It stays until the program starts again. This also works for KiCad boards and for the ESPurna project.

![The warning about 5 V on GPIO3](docs/too-much-voltage.jpg)

- The limits come from the ESP32-C3 datasheet v2.5: Table 5-1 for the supply. That table has no line for the other pins, so they get Table 5-4's limit for an input: 0.3 V above the supply, which is 3.6 V for a chip on 3.3 V. With a lower supply the real limit is lower too, and that is not checked.
- The voltage must be too high for three calculation steps in a row, 30 µs at the usual 10 µs. A wrong value of the calculation lasts one step, and ringing changes sides at every step. A real spike shorter than that can harm a chip too, but is not reported.
- Protection inside the chip is not simulated. A weak source, such as 5 V through 100 kohm, shows its full 5 V here.

Limits:

- The parts are [those of LabWired's own solver](../crates/core/src/analog/netlist.rs). `.subckt` and `.include` need ngspice, which only the command line has. The page says which line is the problem.
- At most 128 unknowns: nodes, plus voltage sources and coils.
- When the supply returns, a program from a bare `.elf` file is loaded and started again by the simulator. On a real chip such a program needs a boot loader for that. Settings of the chip's timers and other units survive the restart here, unlike on a real chip.

## Circuits

**ESPurna v2** in the program list runs firmware and circuit together: the solver and the chip advance side by side, 20 µs at a time. The firmware prints what *it* measures, and the instruments show what the circuit does, so you can compare. See [its folder](projects/espurna-v2/README.md).

**Instruments.** Add as many voltmeters and ammeters as you like. A voltmeter has a red and a black lead to put on any two points, and reads AC (RMS), DC (average) or peak to peak. The oscilloscope has up to four channels, each with its own scale, 1 to 10 ms per division, and a freeze button. The meters are ideal: they don't load the circuit.

![Instruments on the ESPurna circuit](docs/instruments.jpg)

**Supply.** Set the 3.3 V rail yourself, or let it dip to 2.2 V for 5 ms. Below about 2.51 V, the level that ESP-IDF sets by default, the chip is held in reset and its pins let go, so the relay drops out. When the voltage is back, the chip starts again from its boot ROM.

![The chip held in reset](docs/supply.jpg)

**Temperature.** For four parts of the ESPurna board, the page works out the power from the running circuit and the datasheets, and from that the temperature the part settles at. Set the air temperature yourself. The figures and their sources are in [heat.js](projects/espurna-v2/heat.js). They are estimates: "or more" means that a cause of heat has no figure, or that the figure is for a board that cools better. The parts don't warm each other. Tick *Heat* above the board to see the temperatures as colours; parts without a figure stay grey.

![Heat view](docs/heat.jpg)

A press of the wall button lasts 80 ms on the chip's clock, however long you click, because the chip runs slower than life.

| File | Job |
|---|---|
| `src/board.js` | What the board does: pin levels in, lit LEDs out. No drawing |
| `src/scene.js` | Draws the board with [three.js](https://threejs.org). Told which LEDs are lit |
| `src/machine.js` | One simulated chip: run it, then see what it printed and which pins changed |
| `src/engine.worker.js` | Runs the chip off the page's own thread, at the chosen speed |
| `src/programs.js` | The example, and files that people open |
| `src/circuit.js` | Reads a circuit file and connects it to the chip's pins |
| `src/kicad.js`, `src/kicad-parts.js`, `src/sexpr.js` | Turn a KiCad board into a circuit |
| `src/kicad-shape.js`, `src/kicad-draw.js`, `src/kicad-model.js` | Turn a KiCad board into a 3D model |
| `src/firmware.js` | Tells what kind of file it is, or what to do instead |
| `src/instruments.js` | The panel with the meters and the oscilloscope |
| `src/limits.js` | Finds voltages that a real chip could not take |
| `src/supply.js` | What the supply does to the chip, in words |
| `src/heat.js` | Where part temperatures settle, from their power |
| `src/waves.js` | The circuit's last 100 ms, and what a meter and a scope show for it |
| `src/serial.js` | Removes terminal colour codes from the serial text |
| `src/start.js` | The start page, settings and panels. Loads the rest when a project is opened |
| `src/settings.js` | Choices kept on the device |
| `src/main.js` | The workbench: joins the board, the program and the instruments |

## The simulator engine

The engine is LabWired's Rust simulator, built for the browser. Without it the board still shows and the pins work by hand, but programs do not run.

`./build-engine.sh` puts it in `viewer/public/engine`. The build needs several GB of memory, so you can also download the `engine` file from a green [fork-engine](https://github.com/manupawickramasinghe/labwired-core/actions/workflows/fork-engine.yml) run and unpack it there. `npm run test:engine` boots a real ESP32-C3 program in it.

Boards come from [`models3d`](../models3d/README.md).
