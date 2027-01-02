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
- **Radio modules and antennas**, from the board file alone. Nothing is simulated: the rules ask whether the maker's drawing was kept.

  | Rule | Finds |
  |---|---|
  | `radio/copper-under-antenna` | Copper on any layer under the antenna of a module. A fault above 30 % of its area, a warning above 2 % |
  | `radio/antenna-inside-board` | An antenna with more than 5 mm of board beyond its end. A warning |
  | `radio/no-plane-under-track` | A track to an antenna without ground on the next copper layer. A warning |
  | `radio/no-matching-place` | An antenna or its socket without places for matching parts. A warning |

  Known are ESP32-WROOM-32E, ESP32-WROVER-E, ESP32-S2-SOLO, ESP32-S3-WROOM-1 and the MINI-1 modules of S2, S3, C3 and C6, with source and page in `radio-modules.js`. **Any other module is *not checked***, SuperMini boards and ESP-12F among them: no drawing of its maker with the antenna area was found.
- **Fast tracks:** USB, HDMI, PCI Express and Ethernet pairs, which are found by their names, the tracks to antennas, and whatever the settings name.

  | Rule | Finds |
  |---|---|
  | `lines/impedance` | A track whose impedance sends power back: 0.5 dB is a warning, 1 dB a fault |
  | `lines/pair-length` | Two halves of a pair, or a group, that differ too much in length |
  | `lines/plane-missing` | A pair without any plane above or below it. A warning |
  | `lines/plane-gap` | A pair or antenna track across a slot in its plane, if the current has to go more than 10 mm round it. A warning |
  | `lines/stackup-differs` | Settings and board file that disagree about the layers by more than 10 % |

  Only a net in the settings can get a fault. One that was guessed from its name gets a warning at most, and is listed under *Assumed*.

  Impedances come from a field calculation of the cross-section (`viewer/src/lines/section.js`), and are judged by what they do to the signal: 5 mm of a wrong track do no harm at 480 Mbit/s. **They need the stack-up**: the distance between the layers and its material. If the board file does not state it, several usual ones are calculated. If all give the same answer, that is the answer. If not, the net is *not checked*, and the report says what it depends on.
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

**The limits of 30 %, 2 %, 5 mm, 10 mm, 0.5 dB and 1 dB, and the lengths for guessed pairs, are rules of thumb of this project.** No maker states them, and each finding says so.

## What it writes

The answer comes as text. With `--report FOLDER` there are files as well:

- `report.html`: for people. The verdict, what was not checked, each fault with its cause, what to do, where it is and the wave behind it, and pictures of the board. It is one file with everything inside, runs nothing and loads nothing.
- `report.json`: every finding with its rule, parts, nets, place, reason and fix, and what it rests on.
- `report.sarif`: the same for GitHub, which shows it in a pull request. Run the command from the top folder of the repository, so that the paths fit.

A report starts with **what was ignored, what was assumed and what was not checked**, before the faults.

The pictures lie in `images/` too: `3d.png`, drawn by KiCad, and with loads `heat.png`, `current.png` and `current-bottom.png`.

`report.json` lists every fast track with its length and impedance under `lines`. With a stated stack-up there is a Touchstone file for each in `lines/`, such as `RF_ANT.s2p`, which radio programs and network analysers read. It holds the tracks alone, without pads, vias, bends and parts, and is calculated, not measured.

## Settings: boardscan.yaml

The file lies beside the board, or is named with `--settings`.

```yaml
loads:                       # what is plugged in, at its highest
  - {from: NO, to: NEUTRAL, volts_ac: 230, amps: 5}
  - {from: "+5V", to: GND, volts_dc: 5, amps: 1, feed: U1}   # feed: the part that the current comes from, if that is not clear
air_celsius: 40              # 25 if not given
mains: [LINE, NEUTRAL]
stackup:                     # what the board maker promises, from the front to the back
  source: mail of the maker, 3 March
  gaps_mm: [0.21, 1.065, 0.21]     # between each two copper layers
  er: [4.4, 4.6, 4.4]              # constant of the material. loss: [...] if it is known
matched:
  - {nets: [USB_DP, USB_DM], ohms: 90, max_difference_mm: 2}   # ghz: the highest frequency that matters
  - {nets: [DQ0, DQ1, DQ2, DQ3], max_difference_mm: 1}         # a group: each track is compared
radio:
  - {net: RF_ANT, ohms: 50, ghz: [2.4, 2.48]}
ignore:
  - rule: kicad/drc/clearance
    parts: [U2]
    nets: [LINE, COM]
    reason: Two ends of the current sensor, only millivolts between them
```

Each entry needs a reason, and every fault that it hides is shown at the start of the report. `mains` names nets that carry mains. `expect` is read, but nothing uses it yet, and the report says so. An `antenna` under `radio` is always *not checked*: that needs a field simulation. Anything else is refused.

## A board cannot hide its faults

The agent that draws the board also writes its KiCad project, where a rule can be switched off, a fault excluded, or a distance of 0 mm allowed. So KiCad runs a second time on a copy without these settings. What is an error only there is listed under *Ignored*.

Not noticed: a net class that asks for too little distance in the first place. The report only says that the distances are those of the project.

## Which way round is a diode?

From the names of its pins, or from the printed bar in the drawing. The numbers of the pads are not used: a published board was found where a footprint with the name of KiCad's own has them the other way round. Without names and without a bar the diode is *not checked*.

## What fast tracks do not tell

- **No board was measured.** The calculation was compared with exact formulas (within 1 %) and with two tracks that Antmicro measured (see `viewer/test/fixtures/gerber2ems`).
- Pads, vias, bends, side branches, parts on the track and crosstalk are not in the impedance. The report counts the vias. Etched tracks are a little narrower at the top, which is not counted either.
- An impedance that fits does not mean that memory, HDMI or PCI Express will work.
- Whether an antenna that is drawn on the board is tuned, and how well it sends, is *not checked*. So is every module that is not in the table.
- Areas that are not filled in the file are *not checked*. Press B in KiCad and save.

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
