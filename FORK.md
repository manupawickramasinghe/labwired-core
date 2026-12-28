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
| 1 | Fork CI and this page | This pull request |
| 2 | ngspice: no missed time steps | Next |
| 3 | 3D models: a repeatable STEP to GLB pipeline, starting with the ESP32-C3 SuperMini | Planned |
| 4 | 3D viewer that loads those models | Planned |
| 5 | Viewer runs firmware through the WebAssembly engine: serial output, pins, LEDs | Planned |
| 6 | One Docker image with the command line, ngspice and the viewer | Planned |
| 7 | Real board and circuit together: the ESPurna v2 example with checks on volts, amps and watts | Planned |
| 8 | Chip gaps: STM32F1 Standby wake-up, ESP8266 pins driving a circuit, STM32L452, STM32F105 | Planned |
| 9 | Speed: ESP32-C3 ROM boot, and solving the circuit when a pin is read | Planned |

## 3D models

Models are made from CAD with real dimensions, not drawn by eye. The first source is [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad) (MIT), which records where each dimension comes from. Every model added here must state its source and licence.

## Code from other projects

Slabvolt and Velxio have good ideas, but both are AGPL-3.0 and this project is MIT. **Do not copy code, artwork or part files from them.** Ideas may be rebuilt from scratch, or their programs run separately.

## Continuous integration

Tests run on GitHub's own runners, which are free for public repositories. Self-hosted runners are deliberately not used: on a public repository, a stranger's pull request could run commands on the machine behind them. GitHub [advises against it](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners).

Two of upstream's workflows publish on every change to `main`: its documentation site (`deploy-docs`) and its model catalog (`publish-model-catalog`). They are limited to upstream's own repository, so this fork does not publish LabWired's site under its name.

## Taking changes from upstream

```sh
git remote add upstream https://github.com/w1ne/labwired-core.git
git fetch upstream
git switch -c sync/upstream-$(date +%F) origin/main
git merge upstream/main
```

Open that branch as a pull request, so CI runs before it is merged. To keep merges easy, new work goes in its own files and folders where it can.
