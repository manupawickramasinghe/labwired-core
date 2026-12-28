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

Drag to turn the board, scroll to zoom, point at a part to see its name.

**Run** starts a real ESP32-C3 program in LabWired's simulator, inside the page. Its serial output appears as it is sent, and its pins drive the LEDs. *Slow motion* makes fast programs visible. Without a program running, you can set the pins by hand.

| File | Job |
|---|---|
| `src/board.js` | What the board does: pin levels in, lit LEDs out. No drawing |
| `src/scene.js` | Draws the board with [three.js](https://threejs.org). Told which LEDs are lit |
| `src/machine.js` | One simulated chip: run it, then see what it printed and which pins changed |
| `src/engine.worker.js` | Runs the chip off the page's own thread, at the chosen speed |
| `src/programs.js` | The programs that come with the viewer |
| `src/main.js` | Joins them and fills the page |

## The simulator engine

The engine is LabWired's Rust simulator, built for the browser. Without it the board still shows and the pins work by hand, but programs do not run.

`./build-engine.sh` puts it in `viewer/public/engine`. The build needs several GB of memory, so you can also download the `engine` file from a green [fork-engine](https://github.com/manupawickramasinghe/labwired-core/actions/workflows/fork-engine.yml) run and unpack it there. `npm run test:engine` boots a real ESP32-C3 program in it.

Boards come from [`models3d`](../models3d/README.md).
