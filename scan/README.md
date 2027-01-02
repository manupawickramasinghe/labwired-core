# boardscan: look for faults before a board is called finished

One command for a KiCad board, made for AI agents that design boards, and for the people who have to trust them. `boardscan` is a working name.

```sh
node scan/boardscan.js ./my-board --firmware build/app.bin --report out/
```

It needs Node 22, `kicad-cli` from KiCad, and the simulator engine (`npm run fetch-engine` in `viewer/`). It has no packages to install.

### In a container

For boards from strangers, and where KiCad is not installed:

```sh
scan/in-docker.sh ./my-board --report out/
```

The first time it gets the image `ghcr.io/manupawickramasinghe/boardscan:edge`: 3.7 GB on the disk, nearly all of it KiCad. [NOTICE.md](NOTICE.md) says what is in it. To build it yourself: `docker build -f scan/Dockerfile -t boardscan .` in the top folder, and `BOARDSCAN_IMAGE=boardscan` before the command.

It has no network, can write to nothing but the report, and stops after 10 minutes (`BOARDSCAN_LIMIT`, in seconds).

### For an agent

- **MCP:** the server in [viewer/mcp](../viewer/mcp/README.md) has the tool `scan_board`.
- **Skill:** copy [skill/SKILL.md](skill/SKILL.md) to `.claude/skills/boardscan/` in your project, or give its text to another agent.

### In a pull request

```yaml
- uses: actions/checkout@v4
- id: boardscan
  uses: manupawickramasinghe/labwired-core/scan@main
  with: { board: hardware/my-board }
- uses: actions/upload-artifact@v4            # the report with its pictures
  if: always()
  with: { name: boardscan, path: "${{ steps.boardscan.outputs.report }}" }
- uses: github/codeql-action/upload-sarif@v3  # shows each fault at its line. Needs "security-events: write"
  if: always()
  with: { sarif_file: "${{ steps.boardscan.outputs.report }}/report.sarif" }
```

| Exit code | Means |
|---|---|
| 0 | No fault was found, and everything important was checked |
| 1 | Faults were found |
| 2 | Something important was **not checked**, or the command could not run |

A 0 needs three things: the board with its schematic, the `loads` in `boardscan.yaml`, and the program with `--firmware`. Without them the best answer is 2, and the report says what is missing. That is on purpose: a gate that opens before it has looked is worse than none.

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
  | `protection/pin-on-load` | A pin of the chip directly on the output for a load with more volts |
  | `supply/output-capacitor` | A regulator with less capacitance at its output than its datasheet asks for. A warning |

  Nets called `LINE`, `NEUTRAL` and the like count as mains, and so do the inputs of a mains supply module. Name others under `mains` in the settings.
- **Current and heat of the loads** that `boardscan.yaml` names. Each load current is followed from its connector through relays, fuses and sensors to where it comes from, and back. No program is needed: a relay on the way counts as on, for a long time.

  | Rule | Finds |
  |---|---|
  | `heat/hot-spot` | A place more than 60 °C warmer than the air, or over 105 °C, with the load that would be right |
  | `current/track` | Copper too narrow by IPC-2221. A fault over 10 mm and more, else a warning |
  | `current/via` | A large current through one via. A warning |
  | `current/voltage-lost` | More than 5 % of the voltage lost in the copper. A warning |
  | `current/part-rating`, `current/measuring-range` | A relay contact or current sensor with more than its datasheet allows |

  Without `loads`, current and heat are *not checked*. The report says which way it took each current. Look at that line: if it is wrong, so is the answer.
- **Each part against its datasheet**, over a whole run. No program is needed: the circuit runs alone for a moment, with its supplies on and the loads plugged in, and every output of the chip that switches a transistor or an LED goes on and off once. Every step of 20 µs counts, so a spike is seen however short it is.

  | Rule | Finds |
  |---|---|
  | `limits/voltage`, `limits/current`, `limits/power` | A part beyond a limit, with the moment and the datasheet |
  | `limits/margin` | More than 80 % of a voltage or 50 % of a power. A warning |
  | `limits/never-switches` | A transistor whose gate does not move when its pin does |

  `report.json` lists every part with its load in per cent under `part_loads`. A part without figures here is named as *not checked*. If a missing protection explains what happens to a part, it is said there, as one fault.
- **What is measured:** `limits/converter-range` is a pin of the ESP32-C3 that gets more volts than its converter can read, and `limits/cut-off` an amplifier that runs into its supply.
- **The program**, named with `--firmware`. It runs on this board for 0.6 s, and nobody presses a button.

  | Rule | Finds |
  |---|---|
  | `program/drives-a-button` | A pin that the program uses as an output and that is a button on this board |
  | `program/pin-not-driven` | A transistor or an LED on a pin that the program does not use as an output. A warning |
  | `program/crashes`, `never-starts`, `supply-dips` | A program that does not keep running, or a chip without enough supply |

  Whether it does what it should is not known. Chips that can run: ESP32-C3, STM32F103C8, STM32F401CC and CE, CH32V203C8, CH32V003F4. For other chips it is *not checked*.
- **The rules of this project for the circuit** (`viewer/mcp/problems.js`): parts without a supply, too much voltage on a pin, LEDs without a resistor, pull-ups of the I2C bus, enable and boot pins, values against part numbers. They need a chip that the simulator knows. For any other board they are *not checked*.

## What it writes

The answer comes as text. With `--report FOLDER` there are files as well:

- `report.html`: for people. The verdict, what was not checked, each fault with its cause, what to do, where it is and the wave behind it, and pictures of the board. It is one file with everything inside, runs nothing and loads nothing.
- `report.json`: every finding with its rule, parts, nets, place, reason and fix, and what it rests on.
- `report.sarif`: the same for GitHub, which shows it in a pull request. Run the command from the top folder of the repository, so that the paths fit.

A report starts with **what was ignored, what was assumed and what was not checked**, before the faults.

The pictures lie in `images/` too: `3d.png`, drawn by KiCad, and with loads `heat.png`, `current.png` and `current-bottom.png`.

## Settings: boardscan.yaml

The file lies beside the board, or is named with `--settings`.

```yaml
loads:                       # what is plugged in, at its highest
  - {from: NO, to: NEUTRAL, volts_ac: 230, amps: 5}
  - {from: "+5V", to: GND, volts_dc: 5, amps: 1, feed: U1}   # feed: the part that the current comes from, if that is not clear
air_celsius: 40              # 25 if not given
mains: [LINE, NEUTRAL]
ignore:
  - rule: kicad/drc/clearance
    parts: [U2]
    nets: [LINE, COM]
    reason: Two ends of the current sensor, only millivolts between them
```

Each entry needs a reason, and every fault that it hides is shown at the start of the report. `mains` names nets that carry mains. `expect` and `matched` are read, but nothing uses them yet, and the report says so. Anything else is refused.

## A board cannot hide its faults

The agent that draws the board also writes its KiCad project, where a rule can be switched off, a fault excluded, or a distance of 0 mm allowed. So KiCad runs a second time on a copy without these settings. What is an error only there is listed under *Ignored*.

Not noticed: a net class that asks for too little distance in the first place. The report only says that the distances are those of the project.

## Which way round is a diode?

From the names of its pins, or from the printed bar in the drawing. The numbers of the pads are not used: a published board was found where a footprint with the name of KiCad's own has them the other way round. Without names and without a bar the diode is *not checked*.

## Variables

| Name | For |
|---|---|
| `KICAD_CLI` | Path of `kicad-cli`, if it is not found by itself |
| `BOARDSCAN_IMAGE` | Another image for `in-docker.sh` |
| `BOARDSCAN_FOLDER` | Folder of the board in its repository, if it is called otherwise here. `in-docker.sh` sets it |
| `BOARDSCAN_SECONDS` | The longest that one check of KiCad may take, 120 if not given |

## Tests

```sh
cd scan && npm test
```

They use a stand-in for KiCad. `KICAD_CLI=/path/to/kicad-cli npm test` also runs the real one on the small board in `test/boards/lamp`, and `PLANTED=/path/to/boards` the boards with planted mistakes, which are not in this repository.
