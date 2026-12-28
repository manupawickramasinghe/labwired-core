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

For your own files, only the chip is simulated so far. A pin that nothing drives reads low, so a button that needs an outside pull-up looks pressed, and the analog inputs give fixed values.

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
| `src/programs.js` | The example, and programs that people open |
| `src/firmware.js` | Tells what kind of file it is, or what to do instead |
| `src/instruments.js` | The panel with the meters and the oscilloscope |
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
