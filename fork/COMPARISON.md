# Comparison with commercial and open tools

Where this fork stands next to Altium Designer, Ansys and Cadence, what can be learned from open-source tools, and what stays out of reach. Collected on 30 December 2026 from the makers' own pages, linked below. What to build is in [FEATURES.md](FEATURES.md).

## What this fork has that the others do not

It runs **the real program of the chip together with the board's own circuit**, read from the KiCad file, and shows the result on the 3D board. Altium, SIwave, Sigrity and PSpice analyse the board or the circuit. Firmware is not part of them, although PSpice can be coupled with Simulink. Wokwi and Renode run firmware, without the analogue circuit of your board.

So the aim is not to copy a layout program. KiCad draws the board. This fork should answer: *does this board, with this program, work?* The checks of the large tools are worth having where they help with that answer.

## Feature by feature

"Now" is what was seen working in [the board tests](BOARD-TESTS.md) or stands in [PHYSICS.md](PHYSICS.md).

| Area | Altium Designer | Ansys | Cadence | This fork now | Planned |
|---|---|---|---|---|---|
| Firmware with the circuit | - | - | PSpice with Simulink, for models of a controller | **Works** for **15 chips** in the viewer (incl. ESP32-S3, ESP8266, STM32F407VE, RP2040, nRF52840, CH32V003J, STM32F105RB, ATtiny402, ATtiny816) | Full ESP32/C6/H2 ROM boot, F13 |
| Circuit over time | Mixed analogue and digital simulation, SPICE 3f5 | - | PSpice | **Works**, deterministic sparse LU + islands up to **4096 unknowns** (regulator reverse-current block & op-amp supply limits) | |
| Frequency response | AC sweep, impedance, noise | Yes, for the board | PSpice | **Works** (`labwired-spice` CLI/MCP + browser Bode plot) | |
| Spread, worst case, sensitivity | Monte Carlo, parameter and temperature sweep | - | PSpice: Monte Carlo, sensitivity, optimiser | **Sensitivity & tolerance sweeps** (`labwired-spice` CLI/MCP + browser UI) | Monte Carlo |
| Stress on parts | - | - | PSpice: Smoke. Allegro X: overload and lifetime | Voltage limits of MCU pins + `boardscan` part limits | Lifetime |
| Voltage drop, current density | Power Analyzer by Keysight | SIwave | Sigrity X | Resistance, losses, current arrows, and `boardscan` limits | Visual limits on 3D |
| Supply impedance, decoupling | - | SIwave, with automatic choice of capacitors | Sigrity X | **Works** (complex `Z_PDN(f)` 10 kHz–500 MHz, cap-removal ranking in viewer/`scan`/MCP) | Full-shape copper L |
| Track impedance | Signal Analyzer by Keysight | SIwave | Allegro X, Sigrity X | **Works** in `boardscan`, **3D `Z0` overlay** in viewer & MCP `impedance_map` | |
| Reflections, crosstalk | Signal Integrity, Signal Analyzer | SIwave, IBIS and IBIS-AMI, DDR | Sigrity X, field solver | Missing | F47, simple cases |
| Interference | Return-path rule | SIwave: EMI scanner. HFSS: full-wave | Return-path check | In `boardscan` (antenna keep-out & return-path gaps) | Board-wide F46 |
| Full 3D fields, antennas | - | HFSS | - | **Isolated OpenEMS FDTD container** (`boardscan` + SVG S11 chart) | Palace, UI integration |
| Heat | - | Icepak: flowing air, heat of the tracks, over time | Sigrity X with heat | Two estimates in still air + `boardscan` checks + **coupled electro-thermal feedback** (`thermal_feedback`) | Enclosure / heatsink |
| Layout rules | 65 rule types, creepage among them | - | Constraint manager, checks for manufacturing | KiCad ERC/DRC wrapped in `boardscan` + protection rules + **2-layer mains creepage around slots** | |
| Schematic checks | Not looked at | - | Automatic schematic audit | `boardscan` circuit & pin checks + **linked `.kicad_sch` SVG view** with live net voltages | More F40 rules |
| Part models | SPICE, PSpice and many LTspice models | Encrypted 3D parts | Over 35,000 in PSpice | Declarative JSON library (`viewer/parts/*.json`: LDOs, TVS, semiconductors, passives, **18 power-supply models**) + custom `.subckt` overrides | F25–F29 |
| Input files | Not looked at | ODB++ and others | Not looked at | KiCad 6+ directly; Eagle, Altium, KiCad 5 via hints / external `kicad-cli`; `<board>.labwired.json` overrides | |
| Runs in a browser, free, scriptable by an AI agent | - | - | - | **Works** | |

A dash means that it was not found on the pages read. It does not prove that the maker has nothing.

### Pages read

- **Altium:** [Signal Analyzer](https://www.altium.com/capabilities/design/signal-analyzer), [Power Analyzer](https://www.altium.com/in/capabilities/design/power-analyzer), [signal integrity](https://www.altium.com/documentation/altium-designer/analyzing-signal-integrity), [circuit simulation](https://www.altium.com/documentation/altium-designer/circuit-simulation?version=6.0), [rule types](https://www.altium.com/documentation/altium-designer/pcb-design-rule-types?version=18.0), [verification datasheet](https://resources.altium.com/p/design-verification-datasheet)
- **Ansys:** [SIwave](https://ansys.synopsys.com/products/electronics/ansys-siwave), [Icepak](https://ansys.synopsys.com/products/electronics/ansys-icepak), [HFSS](https://ansys.synopsys.com/Products/Electronics/ANSYS-HFSS)
- **Cadence:** [Allegro X](https://www.cadence.com/en_US/home/resources/datasheets/allegro-x-design-platform-ds.html), [Sigrity X Aurora](https://www.cadence.com/en_US/home/resources/datasheets/sigrity-aurora-pcb-analysis-ds.html), [PSpice](https://www.cadence.com/en_US/home/resources/datasheets/pspice-advanced-circuit-simulation-ds.html)

None of these programs was run. This table compares what their makers say with what was seen here.

## What stays out of reach

Better said now than after months of work.

- **DDR4, PCI Express and other very fast links.** They need the chip makers' models, measured board material and solvers that were checked against measurements for decades. F44 can compare lengths and impedance. It cannot say that vontar-x3-pcb's memory will work.
- **A full-wave solver like HFSS.** openEMS and Palace exist and are good, but slow and hard to set up. They can be called for an antenna, not for a whole board at each click.
- **Heat with moving air** as in Icepak. Still air, a simple box and a heat sink are possible.
- **A library like PSpice's.** Makers' models usually may not be passed on. Ours grows with the boards that need it; other models come from the user's disk.
- **Approval.** Radio, interference and safety approval need a laboratory. No result here replaces it.
- **The trust of a commercial tool.** That comes from comparison with real measurements. One measured board, an ESPurna v2 for example, is worth more than ten new features.

What is within reach: finding the ordinary mistakes of boards like these, two to four layers with a microcontroller, before they are ordered. A missing pull-up, a regulator without headroom, a supply that sags when the radio sends, a track that is too narrow, a program that uses the wrong pin.

## Open-source tools

Licences were read in each project's own licence file, unless stated. **This fork is MIT.** Code under MIT, BSD, ISC or Apache-2.0 may be built in, with its notice. GPL programs may only run separately. From AGPL projects, no code at all; see [FORK.md](../FORK.md#code-from-other-projects).

| Tool | Licence | What it does well | Use here |
|---|---|---|---|
| [KiCad](https://www.kicad.org) | GPL-3.0 | Reads Eagle, Altium, PADS and more; ERC and DRC on the command line | Run separately: F05, F41 |
| [padne](https://github.com/atx/padne) | GPL-3.0 | Voltage drop in copper with finite elements | Compare results: F42 |
| [KiPI](https://github.com/drewsum/KiPI) | GPL-3.0 | Voltage drop with heat, supply tree | Compare results, and an idea: F42, F54 |
| [kisi](https://forum.kicad.info/t/72277) | GPL-3.0 | Impedance, crosstalk and supply impedance in the browser | Ideas: F44, F45 |
| [Z0 Suite](https://forum.kicad.info/t/72139) | Not stated | Impedance, eye diagram, spread, inside KiCad | Ideas only |
| KiPIDA | AGPL-3.0 | Voltage drop inside KiCad | Nothing taken |
| [KiTherm](https://github.com/samerps/KiTherm) | GPL-3.0 | Heat of a KiCad board | Compare results: F35 |
| [openEMS](https://github.com/thliebig/openEMS), Elmer, Xyce | GPL-3.0, GPL-2.0, GPL-3.0 | Fields, multi-physics, very large circuits | Run separately |
| [gerber2ems](https://github.com/antmicro/gerber2ems), [Palace](https://github.com/awslabs/palace) | Apache-2.0 | Track impedance from Gerbers, 3D fields | Check F44, antenna |
| [RFsim](https://github.com/NBalciunas/kicad-rfsim) | MIT | Antennas and tracks of a KiCad board with openEMS, from inside KiCad | Ideas and code allowed: R7 in F44 |
| [kicad2ems](https://github.com/lowprocess/kicad2ems) | GPL-3.0 | KiCad board to openEMS model | Ideas only |
| [EMerge](https://github.com/FennisRobert/EMerge) | GPL-2.0 | Fields with finite elements | Run separately, as a second opinion |
| [scikit-rf](https://github.com/scikit-rf/scikit-rf) | BSD-3-Clause | S-parameters | Second opinion for F44, antenna |
| [Renode](https://github.com/renode/renode) | MIT | Whole systems of several boards, tests in CI | Ideas for F27 and F52, code allowed |
| [Wokwi](https://docs.espressif.com/projects/esp-idf/en/stable/third-party-tools/wokwi.html) | Service closed; [wokwi-elements](https://github.com/wokwi/wokwi-elements), rp2040js and avr8js are MIT | Tests in CI, a simple way to write a new part | Idea for F20 and F52 |
| [KiCanvas](https://github.com/theacodes/kicanvas) | MIT | Shows KiCad schematics in the browser | Build in: F53 |
| [kicad-happy](https://github.com/aklofas/kicad-happy) | MIT | Rule checks of a design, made for AI agents | Ideas and code allowed: F40 |
| [InteractiveHtmlBom](https://github.com/openscopeproject/InteractiveHtmlBom) | MIT | One HTML file with board and list of parts | Idea for F50 |
| KiBot, KiKit | AGPL-3.0, MIT | Production files and panels, automated | Not the aim here |
| [atopile](https://github.com/atopile/atopile), [tscircuit](https://github.com/tscircuit/tscircuit) | MIT | Circuits as code, with values checked | Idea: tolerances in F33 |
| Horizon EDA, LibrePCB, Freerouting | GPL-3.0 | Drawing and routing boards | Not the aim here |
| Qucs-S | GPL-2.0 | Diagrams for ngspice results | Idea for F32 |
| faer | MIT, as crates.io states | Sparse equations in Rust | May be built in: F30 |

Slabvolt and Velxio stay as FORK.md says: AGPL-3.0, nothing copied.
