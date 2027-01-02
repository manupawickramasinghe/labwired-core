# Checklist: what the Zektopic boards need

What is missing or wrong, found by [running all Zektopic boards](BOARD-TESTS.md) on 30 December 2026. Each line names the boards that need it and the [feature](FEATURES.md) that adds it. The lines of each part are in order of how much they unblock.

Tick a line when its feature is merged **and** its acceptance test passes. "Files" are board files, "repos" are repositories, because some hold several versions of one board.

## Opening a board

- [x] **A board without a known chip opens anyway,** in 3D, with copper, probe and circuit. 61 of 70 KiCad files, 21 repos. → F02 ([#88](https://github.com/manupawickramasinghe/labwired-core/pull/88))
- [x] **Pin names come from the schematic beside the board.** 40 of 70 KiCad files have none in the board file, among them most of the newest boards. → F03 ([#89](https://github.com/manupawickramasinghe/labwired-core/pull/89))
- [x] **Eagle and Altium boards open** (conversion hints in browser + external `kicad-cli` wrapper for MCP/CLI). → F05 ([#90](https://github.com/manupawickramasinghe/labwired-core/pull/90))
- [x] **KiCad 5 boards open** (upgrade hints in browser + external `kicad-cli` wrapper for MCP/CLI). → F05 ([#90](https://github.com/manupawickramasinghe/labwired-core/pull/90))
- [x] **The page says when nothing is connected.** Walkie-talkie, CH32V003 EVT board, ST-Link-V21-clone. → F04 ([#88](https://github.com/manupawickramasinghe/labwired-core/pull/88))
- [x] **You can say which chip and which part it is.** Walkie-talkie drop-in `CH32V203C8 <-> STM32F103C8` compatibility hint, `STM32-BARE` hint, and `<board>.labwired.json` overrides (chip swap, part value/model/fitted/wiper/jumper, supplies, custom `.subckt`). → F06 ([#98](https://github.com/manupawickramasinghe/labwired-core/pull/98))

## Chips

- [x] **ESP8266, ESP8285:** 13 files, 4 repos: nodemcu-devkit, nodemcu-devkit-v1.0, espurna-board v0.6 to v0.8, espusb. **Now in the viewer.** → F11 ([#102](https://github.com/manupawickramasinghe/labwired-core/pull/102))
- [ ] **ESP32:** 8 files, 7 repos: Esp32LeafInverterBridge, RejsaCAN v2.5, esp32-blue-audio-puck, datalogger 1, EsPiFF, AgonLight2, 16-Cell-Battery-Emulator. Programs of ESP-IDF 5.5 and 6.1 stop at the start. → F12
- [x] **ESP32-S3:** 6 files, 5 repos: ESP32S3-DEVKIT-MINI, dataloggers 2 and 3, RejsaCAN v3.4, so-dimm-esp32-cm, laptop power. **Now supported in the viewer with separated UART/USB console streams.** → F10 ([#93](https://github.com/manupawickramasinghe/labwired-core/pull/93))
- [ ] **ATtiny816, ATtiny402:** 5 files, 2 repos: ocreeb-mk-2, Solar_nRF. No chip file. The ATmega4809 of the same family is there. → F18
- [ ] **ESP32-S2:** 3 files, 2 repos: LORA-GPS-Tracker, Reflow-Controller. Programs are not loaded. → F15
- [ ] **STM32F105:** 3 files, 1 repo: CAN-USB-STM32. No chip file. → F16
- [ ] **CH32V203:** 1 repo: ET--Discover-Walkie-Talkie. Watchdog (`iwdg`) and `bxcan1` added ([#75](https://github.com/manupawickramasinghe/labwired-core/pull/75)); flash controller, PWR, RTC, BKP, CRC, WWDG, USB still open. → F13
- [ ] **ESP32-C6:** 1 repo: RejsaCAN v6.0. Programs of ESP-IDF 5.5 stop at the start. → F14
- [ ] **ESP32-H2:** 1 repo: universal-zigbee-sensor-kicad. The same. → F14
- [x] **STM32F407VE:** 1 repo: lumenpnp mobo. **Now in the viewer.** → F17 ([#102](https://github.com/manupawickramasinghe/labwired-core/pull/102))
- [x] **RP2040:** 1 repo: EsPiFF. **Now in the viewer** (with UF2 parser/extractor). → F17 ([#102](https://github.com/manupawickramasinghe/labwired-core/pull/102))
- [x] **nRF52840:** 1 repo: laptop keyboard. **Now in the viewer.** → F17 ([#102](https://github.com/manupawickramasinghe/labwired-core/pull/102))
- [x] **CH32V003J:** 1 repo: laptop audio. **Now in the viewer.** → F17 ([#102](https://github.com/manupawickramasinghe/labwired-core/pull/102))

Not planned: the eZ80 of AgonLight2, the S905X3 of vontar-x3-pcb, the CM3588 module of the laptop and the Game Boy processor. These boards still gain from F02 and from the checks of the board itself.

## Parts

Counted over all tested files, conversions included, and sorted by the number of repositories.

- [x] **Parts described in files, not in code,** each with its source and a test (`viewer/parts/*.json`, `viewer/src/parts-db.js`). → F20 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [x] **Protection against surges, 17 repos:** USBLC6-2, NUP2105L, SM712, SM6T18CA, SMAJ12A, SMF30A, SMF43A, LESD5D5. → F23 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [x] **Linear regulators, 15 repos:** AP2112K, SPX3819, NCP1117, LM1117, ME2807 (note: MicrOne's published datasheet describes a 3-pin voltage detector/supervisor; caveat noted in `source`), ME6239, 6219P33 (`XC6219`), RT9193, AMS1117CD-5.0. → F21 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [x] **Crystals, 14 repos:** 8, 12, 16, 24 and 25 MHz and 32.768 kHz. → F22 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [x] **Jumpers, solder jumpers and slide switches, about 12 repos:** `TERM`, `ALWAYS_ON`, `CAN_TERMINATION`, `SLEEP`, `5V LINK`. → F22 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [x] **Names that the current list misses, 8 repos:** SS26, SK36A and MBR0520 as Schottky diodes, S8050 with a reference such as `VT1`, AO3401A and IRLML6402 as P-channel transistors. Resistor arrays and common-mode chokes too. → F22 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [ ] **USB to serial, 7 repos:** CH340C, CP2102, CH340T. → F27
- [ ] **LEDs with a chip inside, 6 repos:** WS2812B, SK6812, APA102. RejsaCAN, ESP32S3-DEVKIT-MINI, lumenpnp, ocreeb, LORA-GPS-Tracker, Reflow-Controller. → F26
- [ ] **Switching regulators, 6 repos:** LM2596 module, BD9G101G, LMR14006, MT3608, SY8113B, TPS564257. gate remote, CAN-USB, RejsaCAN, AgonLight2, vontar, laptop. → F24
- [ ] **CAN and RS-485, 5 repos:** TJA1051, TJA1055, SN65HVD230, ISO1050, THVD1410. CAN-USB, dataloggers, Leaf bridge, RejsaCAN, stm32-slcan. → F27
- [ ] **Load switches and isolated supplies, 5 repos:** TPS25200, MT9700, LM66100, B0505S, HLK-5M05. dataloggers, EsPiFF, RejsaCAN, laptop, ESPurna v0.8. → F24
- [ ] **Sensors and displays on chips other than the ESP32-C3, 4 repos:** MPU6050, BME680 and OLED sockets of the dataloggers, the audio puck, LORA-GPS-Tracker and Reflow-Controller. → F25
- [ ] **SPI devices, at least 4 repos:** nRF24L01 of the walkie-talkie, LoRa radio of LORA-GPS-Tracker, MAX6675 of Reflow-Controller, SD card of RejsaCAN. The engine has models for the first two. → F29
- [ ] **Batteries, 3 repos:** TP4056 and BL4054B chargers, DW01A protection. walkie-talkie, audio puck, AgonLight2. → F24
- [x] **Potentiometers, 2 repos, 53 parts:** 16-Cell-Battery-Emulator and One-Day-PCB-Project. **Fixed:** modeled as a 2-resistor divider instead of a varistor. → F22 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [ ] **Mains metering, 1 repo, 5 boards:** HLW8012, on every ESPurna up to v0.8. → F28
- [ ] **Audio, 2 repos:** MAX9814 and PAM8302A of the walkie-talkie, the audio puck. → F29
- [ ] **Light, 1 repo, 35 parts:** BPW34 photodiodes of Solar_nRF. → F28

## Solving

- [ ] **More than 128 unknowns.** The viewer now asks for up to 512, with the same dense solver: a step of 512 takes about 25 times as long as one of 128. Islands and a sparse solver are still to come. lumenpnp mobo needs 150 and vontar-x3-pcb 170. With more parts modelled, others will follow: the laptop's motherboard is at 115 nodes. → F30
- [ ] **Faster copper.** vontar-x3-pcb did not finish one net in 90 seconds; three more boards take 22 to 31 seconds. → F31

## Checks that commercial tools have and this one lacks

- [x] Checks before the start, in plain language. All boards (`boardscan`). → F40 ([#59](https://github.com/manupawickramasinghe/labwired-core/pull/59), [#69](https://github.com/manupawickramasinghe/labwired-core/pull/69), [#85](https://github.com/manupawickramasinghe/labwired-core/pull/85))
- [x] KiCad's own ERC and DRC results next to ours (`boardscan`). → F41 ([#69](https://github.com/manupawickramasinghe/labwired-core/pull/69))
- [x] Voltage drop and current density over the whole board, with limits (`boardscan`). → F42 ([#69](https://github.com/manupawickramasinghe/labwired-core/pull/69))
- [x] Creepage between mains and low voltage (2-layer surface creepage around milled slots & board edges, 5 standards, non-certification disclaimer). ESPurna (5 versions), dataloggers (3). → F43 ([#99](https://github.com/manupawickramasinghe/labwired-core/pull/99))
- [x] Every part's voltage, current and power against its limits (`boardscan` & `viewer/src/part-limits.js`). → F34 ([#69](https://github.com/manupawickramasinghe/labwired-core/pull/69), [#85](https://github.com/manupawickramasinghe/labwired-core/pull/85))
- [x] Impedance, length and matching of fast tracks (`boardscan`, isolated OpenEMS FDTD container, and 3D `Z0` track overlay in the viewer + MCP `impedance_map`). → F44 ([#72](https://github.com/manupawickramasinghe/labwired-core/pull/72), [#94](https://github.com/manupawickramasinghe/labwired-core/pull/94), [#102](https://github.com/manupawickramasinghe/labwired-core/pull/102))
- [x] Supply impedance and decoupling (complex `Z_PDN(f)` 10 kHz–500 MHz, ESL/ESR + via L, anti-resonances, cap-removal ranking in `viewer`, `scan/pdn.js`, and MCP `pdn_impedance`). → F45 ([#101](https://github.com/manupawickramasinghe/labwired-core/pull/101))
- [x] Tracks that cross a gap in the ground below them (for USB, fast pairs and antenna tracks in `boardscan`). → F46 ([#72](https://github.com/manupawickramasinghe/labwired-core/pull/72))
- [x] Spread of values, worst case, and which value matters most (`labwired-spice`, CLI/MCP, browser UI). → F33 ([#77](https://github.com/manupawickramasinghe/labwired-core/pull/77), [#91](https://github.com/manupawickramasinghe/labwired-core/pull/91), [#92](https://github.com/manupawickramasinghe/labwired-core/pull/92))
- [x] Frequency response (`labwired-spice`, CLI/MCP, browser Bode plot). → F32 ([#77](https://github.com/manupawickramasinghe/labwired-core/pull/77), [#91](https://github.com/manupawickramasinghe/labwired-core/pull/91), [#92](https://github.com/manupawickramasinghe/labwired-core/pull/92))

## Working with it

- [ ] One command tests every board and shows what got better or worse. All boards, and every feature here needs it. → F01
- [x] A report for each board, with pass, fail and not checked (`boardscan` HTML/JSON/SARIF). → F50 ([#68](https://github.com/manupawickramasinghe/labwired-core/pull/68), [#69](https://github.com/manupawickramasinghe/labwired-core/pull/69))
- [ ] Tests with firmware that are written down once and run again. ESPurna v2 first. → F52
- [x] Two versions of a board compared (`boardscan diff`, `viewer/src/board-diff.js`, MCP `compare_boards`). → F51 ([#100](https://github.com/manupawickramasinghe/labwired-core/pull/100))
- [x] Supply tree (`viewer/src/supply-tree.js`, MCP `supply_tree`) and export for ngspice / CSV / VCD (`viewer/src/export.js`, MCP `export_circuit`). → F54, F55 ([#100](https://github.com/manupawickramasinghe/labwired-core/pull/100))
- [ ] Schematic beside the board. → F53
- [x] Heat fed back into the circuit (coupled electro-thermal fixed-point solver with runaway detection in `viewer/src/thermal-feedback.js`, MCP `thermal_feedback`). → F35 ([#101](https://github.com/manupawickramasinghe/labwired-core/pull/101))
- [ ] Later: reflections and crosstalk. → F47

## Mistakes to fix

Small, and worth doing early.

- [x] A board without a known chip is refused as a whole. → F02 ([#88](https://github.com/manupawickramasinghe/labwired-core/pull/88))
- [x] A `.brd` or `.PcbDoc` file gets "This is not an ESP32-C3 program". → F05 ([#90](https://github.com/manupawickramasinghe/labwired-core/pull/90))
- [x] No warning when 0 pins connect. → F04 ([#88](https://github.com/manupawickramasinghe/labwired-core/pull/88))
- [x] A potentiometer is called a varistor. → F22 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [x] `AMS1117CD-5.0` is not recognised, because the search expects `AMS1117-5.0`. → F22 ([#97](https://github.com/manupawickramasinghe/labwired-core/pull/97))
- [ ] The CH32V203 has no watchdog, so programs that use it die. → Watchdog added in [#75](https://github.com/manupawickramasinghe/labwired-core/pull/75); other peripherals still open (F13)
- [ ] The offered example line can be wrong: on the walkie-talkie it suggests 5 V on the +3V3 net. → F04
- [ ] Starting an ESP32-S2 from its boot ROM asks for an ESP32-S3 flash file. → F15
- [x] ESP32-S3 text is doubled when a program writes to UART and USB. → F10 ([#93](https://github.com/manupawickramasinghe/labwired-core/pull/93))
