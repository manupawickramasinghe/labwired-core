# boardscan: look for faults before a board is called finished

One command for a KiCad board, made for AI agents that design boards, and for the people who have to trust them. `boardscan` is a working name.

```sh
node scan/boardscan.js ./my-board --firmware build/app.bin --report out/
```

It needs Node 22, `kicad-cli` from KiCad, and the simulator engine (`npm run fetch-engine` in `viewer/`). It has no packages to install.

| Exit code | Means |
|---|---|
| 0 | No fault was found, and everything important was checked |
| 1 | Faults were found |
| 2 | Something important was **not checked**, or the command could not run |

**No board can get a 0 yet.** Current, part limits, heat and the program come with the next steps. Until then the best answer is 2, and the report says why. That is on purpose: a gate that opens before it has looked is worse than none.

## What it looks at today

- **KiCad's own checks**, ERC and DRC, and whether board and schematic agree.
- **Protection and supply**, from the board file alone, so for every microcontroller:

  | Rule | Finds |
  |---|---|
  | `protection/coil-without-diode`, `coil-diode-backwards` | A relay whose coil has no diode, or one the wrong way round |
  | `protection/gate-floats` | A MOSFET whose gate nobody holds while the chip starts |
  | `protection/input-floats` | An input for a button without a pull-up or pull-down |
  | `protection/mains-input-without-clamp` | A chip that measures mains through a capacitor, or a resistor without a divider, with nothing that limits a surge |
  | `protection/mains-without-fuse` | A mains supply module without a fuse before it |
  | `protection/usb-without-esd` | USB data lines without a protection part. A warning |
  | `supply/output-capacitor` | A regulator with less capacitance at its output than its datasheet asks for. A warning |

  Nets called `LINE`, `NEUTRAL` and the like count as mains, and so do the inputs of a mains supply module. Name others under `mains` in the settings.
- **The rules of this project for the circuit** (`viewer/mcp/problems.js`): parts without a supply, too much voltage on a pin, LEDs without a resistor, pull-ups of the I2C bus, enable and boot pins, values against part numbers. They need a chip that the simulator knows. For any other board they are *not checked*.

## What it writes

The answer comes as text. With `--report FOLDER` there are two files as well:

- `report.json`: every finding with its rule, parts, nets, place, reason and fix, and what it rests on.
- `report.sarif`: the same for GitHub, which shows it in a pull request. Run the command from the top folder of the repository, so that the paths fit.

A report starts with **what was ignored, what was assumed and what was not checked**, before the faults.

## Settings: boardscan.yaml

The file lies beside the board, or is named with `--settings`.

```yaml
ignore:
  - rule: kicad/drc/clearance
    parts: [U2]
    nets: [LINE, COM]
    reason: Two ends of the current sensor, only millivolts between them
```

Each entry needs a reason, and every fault that it hides is shown at the start of the report. `mains: [L1, N]` names nets that carry mains. `loads`, `air_celsius`, `expect` and `matched` are read, but nothing uses them yet, and the report says so. Anything else is refused.

## A board cannot hide its faults

The agent that draws the board also writes its KiCad project, where a rule can be switched off, a fault excluded, or a distance of 0 mm allowed. So KiCad runs a second time on a copy without these settings. What is an error only there is listed under *Ignored*.

Not noticed: a net class that asks for too little distance in the first place. The report only says that the distances are those of the project.

## Which way round is a diode?

From the names of its pins, or from the printed bar in the drawing. The numbers of the pads are not used: a published board was found where a footprint with the name of KiCad's own has them the other way round. Without names and without a bar the diode is *not checked*.

## Variables

| Name | For |
|---|---|
| `KICAD_CLI` | Path of `kicad-cli`, if it is not found by itself |
| `BOARDSCAN_SECONDS` | The longest that one check of KiCad may take, 120 if not given |

Boards from strangers: run it where there is no network and nothing to lose. An image for that comes with a later step.

## Tests

```sh
cd scan && npm test
```

They use a stand-in for KiCad. `KICAD_CLI=/path/to/kicad-cli npm test` also runs the real one on the small board in `test/boards/lamp`, and `PLANTED=/path/to/boards` the boards with planted mistakes, which are not in this repository.
