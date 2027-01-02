# About this fork

This is a free, open source fork of [LabWired Core](https://github.com/w1ne/labwired-core). The goal is a simulator that runs **real firmware together with its real circuit**, shows it in 3D, and also runs in CI. Everything here can be self-hosted. Nothing needs an account.

## Why a fork

| Topic | Upstream | This fork |
|---|---|---|
| Browser app and 3D view | Runs at app.labwired.com, not in the public repo | Built here, in the open |
| New sensor and circuit models | Go to a private repo (see `scripts/check-ip-moat.sh`) | Added here, in the open |
| Engine, chips, command line | MIT | The same code, synced from upstream |

## Plan

Each row is one or more small pull requests, tested before they are opened.

| Step | What | Status |
|---|---|---|
| 1 | Fork CI, and no publishing of upstream's site from here | Done: [#1](https://github.com/manupawickramasinghe/labwired-core/pull/1), [#5](https://github.com/manupawickramasinghe/labwired-core/pull/5) |
| 2 | ngspice: no missed time steps | Done: [#2](https://github.com/manupawickramasinghe/labwired-core/pull/2) |
| 3 | 3D models from CAD, starting with the ESP32-C3 SuperMini | Done: [#3](https://github.com/manupawickramasinghe/labwired-core/pull/3) |
| 4 | 3D board viewer | Done: [#4](https://github.com/manupawickramasinghe/labwired-core/pull/4) |
| 5 | Firmware in the viewer, including your own | Done: [#6](https://github.com/manupawickramasinghe/labwired-core/pull/6), [#7](https://github.com/manupawickramasinghe/labwired-core/pull/7), [#8](https://github.com/manupawickramasinghe/labwired-core/pull/8) |
| 6 | One Docker image with the viewer, the command line and ngspice | Done: [#9](https://github.com/manupawickramasinghe/labwired-core/pull/9), [#15](https://github.com/manupawickramasinghe/labwired-core/pull/15), [#23](https://github.com/manupawickramasinghe/labwired-core/pull/23) |
| 7 | Firmware and circuit together in the viewer: the ESPurna v2 board, with instruments, temperatures and its own 3D model | Done: [#10](https://github.com/manupawickramasinghe/labwired-core/pull/10), [#16](https://github.com/manupawickramasinghe/labwired-core/pull/16), [#19](https://github.com/manupawickramasinghe/labwired-core/pull/19), [#20](https://github.com/manupawickramasinghe/labwired-core/pull/20), [#21](https://github.com/manupawickramasinghe/labwired-core/pull/21) |
| 8 | More boards in 3D: S3, C6, H2, C5 and S31-Zero, and a start page to choose from | Done: [#14](https://github.com/manupawickramasinghe/labwired-core/pull/14), [#17](https://github.com/manupawickramasinghe/labwired-core/pull/17), [#18](https://github.com/manupawickramasinghe/labwired-core/pull/18) |
| 9 | First release: [notes](fork/releases/0.1.0.md) | Done: [0.1.0](https://github.com/manupawickramasinghe/labwired-core/releases/tag/fork-v0.1.0) |
| 10 | The physics around the chip. Done so far: supply dips and brown-out, [#13](https://github.com/manupawickramasinghe/labwired-core/pull/13), [#22](https://github.com/manupawickramasinghe/labwired-core/pull/22), [#24](https://github.com/manupawickramasinghe/labwired-core/pull/24), your own circuits as text, [#26](https://github.com/manupawickramasinghe/labwired-core/pull/26), [#27](https://github.com/manupawickramasinghe/labwired-core/pull/27), the chip's own current, [#28](https://github.com/manupawickramasinghe/labwired-core/pull/28), KiCad boards, also in 3D, [#30](https://github.com/manupawickramasinghe/labwired-core/pull/30), [#31](https://github.com/manupawickramasinghe/labwired-core/pull/31). copper and its losses, [#36](https://github.com/manupawickramasinghe/labwired-core/pull/36), sensor noise, [#41](https://github.com/manupawickramasinghe/labwired-core/pull/41), a current that follows the program, [#42](https://github.com/manupawickramasinghe/labwired-core/pull/42), heat spreading, [#46](https://github.com/manupawickramasinghe/labwired-core/pull/46). Planned: the whole supply, heat fed back into the circuit, and radio | In progress, see [fork/PHYSICS.md](fork/PHYSICS.md) |
| 11 | Chip gaps: STM32F1 Standby wake-up, ESP8266 pins driving a circuit, STM32L452, STM32F105 | Planned |
| 12 | Speed: ESP32-C3 ROM boot, and solving the circuit when a pin is read | Planned |
| 13 | Your own hardware and firmware: import from GitHub, and working parts, sensors and displays on your own board | Done: [#34](https://github.com/manupawickramasinghe/labwired-core/pull/34), [#35](https://github.com/manupawickramasinghe/labwired-core/pull/35), [#37](https://github.com/manupawickramasinghe/labwired-core/pull/37), [#39](https://github.com/manupawickramasinghe/labwired-core/pull/39) |
| 14 | Measure on the board itself: probe, current flow and heat flow | Done: [#44](https://github.com/manupawickramasinghe/labwired-core/pull/44), [#45](https://github.com/manupawickramasinghe/labwired-core/pull/45), [#46](https://github.com/manupawickramasinghe/labwired-core/pull/46) |
| 15 | A local MCP server for AI agents | Done: [#43](https://github.com/manupawickramasinghe/labwired-core/pull/43) |
| 16 | STM32 and WCH chips in the viewer | First five chips done: [#40](https://github.com/manupawickramasinghe/labwired-core/pull/40), [#47](https://github.com/manupawickramasinghe/labwired-core/pull/47). More in the [backlog](fork/BACKLOG.md) |
| 17 | Second release: [notes](fork/releases/0.2.0.md) | Done: [0.2.0](https://github.com/manupawickramasinghe/labwired-core/releases/tag/fork-v0.2.0) |
| 18 | A design like an engineering tool, one list of commands for people and agents, and real CAD parts: [design](fork/DESIGN.md) | Done with 0.3.0 |
| 19 | LEDs with a chip inside (WS2812, SK6812) on the ESP32-C3 | Done with 0.3.0 |
| 20 | Third release: [notes](fork/releases/0.3.0.md) | [0.3.0](https://github.com/manupawickramasinghe/labwired-core/releases/tag/fork-v0.3.0) |
| 21 | **A review of boards that AI agents design,** with a report: [goal](fork/REVIEW.md). `boardscan` CLI, KiCad ERC/DRC, protection rules, current/heat, HTML/JSON/SARIF report, Docker/MCP/Action, firmware run (step 7) | Done: [#59](https://github.com/manupawickramasinghe/labwired-core/pull/59), [#68](https://github.com/manupawickramasinghe/labwired-core/pull/68), [#69](https://github.com/manupawickramasinghe/labwired-core/pull/69), [#70](https://github.com/manupawickramasinghe/labwired-core/pull/70), [#85](https://github.com/manupawickramasinghe/labwired-core/pull/85) |
| 22 | RF keep-out, fast-track impedance/length checks (R1–R5), and isolated OpenEMS FDTD container with microstrip/stub benchmarks and SVG S11 chart | Done: [#72](https://github.com/manupawickramasinghe/labwired-core/pull/72), [#94](https://github.com/manupawickramasinghe/labwired-core/pull/94) |
| 23 | `labwired-spice` analysis crate (`.ac`, `.sens`, `.noise`, `.subckt`, transmission lines), CLI `--json`/`--sweep`, MCP tools, and WASM Bode plot & sensitivity UI (F32, F33) | Done: [#77](https://github.com/manupawickramasinghe/labwired-core/pull/77), [#91](https://github.com/manupawickramasinghe/labwired-core/pull/91), [#92](https://github.com/manupawickramasinghe/labwired-core/pull/92) |
| 24 | Upstream branch audit picks & sync to `v0.29.0` (`9d624a388`), incl. regulator reverse-current block, 512 unknowns, CH32V203 watchdog/CAN1, LumenPnP parts, op-amp supply bounds, and Nano 33 BLE Sense 3.3 V | Done: [#73](https://github.com/manupawickramasinghe/labwired-core/pull/73)–[#76](https://github.com/manupawickramasinghe/labwired-core/pull/76), [#78](https://github.com/manupawickramasinghe/labwired-core/pull/78)–[#84](https://github.com/manupawickramasinghe/labwired-core/pull/84), [#86](https://github.com/manupawickramasinghe/labwired-core/pull/86), [#87](https://github.com/manupawickramasinghe/labwired-core/pull/87), [#95](https://github.com/manupawickramasinghe/labwired-core/pull/95) |
| 25 | Any KiCad board without a known chip (F02, F04), schematic/sub-sheet pin names (F03), multi-EDA conversion hints & `kicad-cli` wrapper (F05), and ESP32-S3 viewer with separated UART/USB streams (F10) | Done: [#88](https://github.com/manupawickramasinghe/labwired-core/pull/88), [#89](https://github.com/manupawickramasinghe/labwired-core/pull/89), [#90](https://github.com/manupawickramasinghe/labwired-core/pull/90), [#93](https://github.com/manupawickramasinghe/labwired-core/pull/93) |
| 26 | Wave 2: declarative JSON parts library, pot divider fix, LDOs & TVS clamps (F20–F23), `<board>.labwired.json` overrides & drop-in chip hints (F06), 2-layer mains creepage around slots (F43), board diff, supply tree & `.cir`/CSV/VCD export (F51, F54, F55), PDN impedance & coupled electro-thermal feedback (F45, F35), and viewer chips (ESP8266, STM32F407VE, RP2040, nRF52840, CH32V003J) + 3D track `Z0` overlay (F11, F17, R10) | Done: [#97](https://github.com/manupawickramasinghe/labwired-core/pull/97)–[#102](https://github.com/manupawickramasinghe/labwired-core/pull/102) |
| 27 | Wave 3: recorded firmware tests & linked schematic view (F52, F53), deterministic sparse LU + island decomposition (`HARD_MAX_UNKNOWNS = 4096`, F30), 18 power-supply models (F24), ESP32-S2/H2/C6/classic fixes (F12 partial, F14 partial, F15), `STM32F105RB`, `ATtiny402` & `ATtiny816` L0 descriptors + viewer entries (F16, F18), and spatial-indexed AMG-PCG copper solver (F31) | Done: [#104](https://github.com/manupawickramasinghe/labwired-core/pull/104)–[#109](https://github.com/manupawickramasinghe/labwired-core/pull/109) |
| 28 | Fourth release: [notes](fork/releases/0.4.0.md) | [0.4.0](https://github.com/manupawickramasinghe/labwired-core/releases/tag/fork-v0.4.0) |
| 29 | Remaining roadmap items (full ESP32/C6/H2 IDF 5.5/6.1 ROM boot, CH32V203 peripherals, sensors/LEDs/buses/metering/SPI F25–F29, reflections/crosstalk F47, F01 batch runner): [test results](fork/BOARD-TESTS.md), [checklist](fork/CHECKLIST.md), [features](fork/FEATURES.md) and a [comparison](fork/COMPARISON.md) with Altium, Ansys, Cadence and open tools | Planned |

## 3D models

Models are made from CAD with real dimensions, not drawn by eye. The first source is [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad) (MIT), which records where each dimension comes from. Every model added here must state its source and licence.

## Code from other projects

Slabvolt and Velxio have good ideas, but both are AGPL-3.0 and this project is MIT. **Do not copy code, artwork or part files from them.** Ideas may be rebuilt from scratch, or their programs run separately.

## Continuous integration

Tests run on GitHub's own runners, which are free for public repositories. Self-hosted runners are deliberately not used: on a public repository, a stranger's pull request could run commands on the machine behind them. GitHub [advises against it](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners).

**Nothing runs by itself.** Pushes, pull requests and merges start no workflow, so that this project uses little of what GitHub gives away. Only a release tag does. The routine is:

1. Test on your own computer: `npm run fetch-engine` once, then `npm test`, `npm run test:engine`, `npm run build` and `npm run e2e` in `viewer/`, and `python3 -m pytest models3d tools/cosim`.
2. Changes to the Rust code need more memory than many computers have. Collect them, then start `fork-rust` and `fork-engine` **once** for the lot: `gh workflow run fork-rust.yml --ref <branch>`.
3. Before a release, start `fork-docker` once on `main`.

The same goes for upstream's own workflows here. When upstream changes the `on:` part of one, keep this fork's version.

Two of upstream's workflows publish on every change to `main`: its documentation site (`deploy-docs`) and its model catalog (`publish-model-catalog`). They are limited to upstream's own repository, so this fork does not publish LabWired's site under its name.

## Taking changes from upstream

```sh
git remote add upstream https://github.com/w1ne/labwired-core.git
git fetch upstream
git switch -c sync/upstream-$(date +%F) origin/main
git merge upstream/main
```

Open that branch as a pull request, and start `fork-rust`, `fork-engine` and `fork-ci` once on it before merging. To keep merges easy, new work goes in its own files and folders where it can.

## Releases

1. Write what is new in `fork/releases/<version>.md` and merge it.
2. Start `fork-docker` on `main` and wait until it has published the image of that commit.
3. Push the tag: `git tag fork-v0.1.0 <commit> && git push origin fork-v0.1.0`.

`fork-release` then gives that same, already tested image its version number and `latest`, and attaches the viewer as a zip file. Tags start with `fork-v`, because upstream's own release workflows start on `v*` and publish to upstream's places.
