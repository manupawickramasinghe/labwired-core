# Board viewer

Shows a real board in 3D in the browser and lights its LEDs from its pin levels.

![The ESP32-C3 SuperMini with its blue LED lit](docs/viewer.jpg)

```sh
cd viewer
npm ci
npm run dev        # open the address it prints
npm test           # board logic
npx playwright install chromium && npm run build && npm run e2e   # the page itself
```

Drag to turn the board, scroll to zoom, point at a part to see its name.

For now you set the pins by hand. Connecting the simulator is the next step. It will use the same call:

```js
labwiredViewer.board.setLevel(8, 0); // GPIO8 low: the blue LED lights
```

| File | Job |
|---|---|
| `src/board.js` | What the board does: pin levels in, lit LEDs out. No drawing |
| `src/scene.js` | Draws the board with [three.js](https://threejs.org). Told which LEDs are lit |
| `src/main.js` | Joins the two and fills the page |

## The simulator engine

The engine is LabWired's Rust simulator, built for the browser. The viewer does not use it yet.

`./build-engine.sh` puts it in `viewer/engine`. The build needs several GB of memory, so you can also download the `engine` file from a green [fork-engine](https://github.com/manupawickramasinghe/labwired-core/actions/workflows/fork-engine.yml) run and unpack it there. `npm run test:engine` boots a real ESP32-C3 program in it.

Boards come from [`models3d`](../models3d/README.md).
