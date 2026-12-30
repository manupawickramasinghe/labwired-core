# Test: the Zektopic boards in the simulator

Every repository of [Zektopic](https://github.com/Zektopic) with a circuit board was run through this fork on 30 December 2026. This page says what happened. What to do about it is in [CHECKLIST.md](CHECKLIST.md), and the work itself in [FEATURES.md](FEATURES.md).

## In short

- **32 repositories hold a board design,** 31 with a board layout. That is 95 layout files: 70 from KiCad and 25 from Eagle or Altium.
- **The app opens 5 of the 70 KiCad files.** It refuses 61 because it does not know their chip, and 4 because they were saved by KiCad 5. It cannot open the 25 Eagle and Altium files.
- **On 3 boards the program reaches the circuit from the board file alone:** ESPurna v2 (6 pins), the gate remote (5 pins) and Easy PD Sink (11 pins).
- **1 board was checked with its own firmware against ngspice, and agrees:** ESPurna v2.
- **Most refusals are not needed.** Called directly, the 3D reader draws 65 of the 70 KiCad files and the circuit solver handles 46. Both run only after a chip was found.

The three largest gaps are a board without a known chip (61 files), pin names that are missing from the board file (40 files), and the ESP32, ESP32-S3 and ESP8266 (27 files).

## How it was tested

- Code: `main` at `760ebb4`, engine of release 0.2.0. Its own tests passed first: 202 in `npm test`, 44 in `npm run test:engine`.
- Each file went through the modules the app itself uses: board reader, chip finder, parts to circuit, circuit solver, 3D shape and copper. A board without a known chip is refused by the app, so its other steps were called directly, with an ESP32-C3 standing in for the chip.
- The page itself was opened in Chromium with nine files, to see that it behaves the same. It does.
- Eagle, Altium and KiCad 5 files were converted with `kicad-cli` 10.0.9 (`pcb import` and `pcb upgrade`) and then tested in the same way.
- KiCad's own checks, ERC for the schematic and DRC for the board, ran with KiCad 10.0.9. The numbers are errors, without warnings. A dash means that there was no file for it.
- **"Parts with a model"** counts the parts with an electrical role. Connectors and unfitted parts count as parts without a model, because the app lists them as such.

Not run: `npm run e2e` and the Python tests of `models3d` and `tools/cosim`.

## KiCad boards

| Repository | Board file | Chip on it | Opens in the app? | Parts with a model | Circuit solved | 3D shape | Copper | ERC errors | DRC errors |
|---|---|---|---|---|---|---|---|---|---|
| 16-Cell-Battery-Emulator---With-Wifi- | BatteryEmulator - WIFI/BatteryEmulatorwifi | ESP32 | refused: no known chip | 0 of 208 | nothing to solve | no outline | 93 nets | 215 | 13 + 463 open |
| 16-Cell-Battery-Emulator---With-Wifi- | BatteryEmulator | - | refused: no known chip | 0 of 187 | nothing to solve | no outline | 86 nets | 83 | 1 + 399 open |
| AgonLight2 | HARDWARE/AgonLight2_Rev_A | eZ80 + ESP32-PICO-D4 | refused: KiCad 5 | - | - | yes | - | - | 37 |
| AgonLight2 | HARDWARE/AgonLight2_Rev_B | eZ80 + ESP32-PICO-D4 | refused: KiCad 5 | - | - | yes | - | - | 20 |
| CAN-USB-STM32 | Eagle/kicad-import-2025/Kicad | STM32F105RB | refused: no known chip | 37 of 53 | yes, 24 nodes | yes | 37 nets | 41 | 11 + 4 open |
| CAN-USB-STM32 | Kicad/CAN-USB-STM32 | STM32F105RB | refused: no known chip | 48 of 63 | yes, 33 nodes | yes | 44 nets | 0 | 0 |
| ESP32S3-DEVKIT-MINI | ESP-DEVKIT-MINI | ESP32-S3 | refused: no known chip | 29 of 37 | yes, 21 nodes | yes | 59 nets | 0 | 0 |
| ESP32S3-mini-DATALOGGER | ESP32-DEVKIT-DATALOGGER/ESp32-DEVKIT-DATALOGGER | ESP32 | refused: no known chip | 65 of 113 | yes, 48 nodes | yes | 68 nets | 0 | 0 |
| ESP32S3-mini-DATALOGGER | ESP32-S3-DEVKIT-DATALOGGER/ESp32-DEVKIT-DATALOGGER | ESP32-S3 | refused: no known chip | 65 of 113 | yes, 48 nodes | yes | 78 nets | 0 | 0 |
| ESP32S3-mini-DATALOGGER | ESP32-S3-MINI-DEVKIT-DATALOGGER | ESP32-S3 | refused: no known chip | 65 of 113 | yes, 48 nodes | yes | 78 nets | 0 | 0 |
| ET--Discover-Walkie-Talkie | hardware/walkie-talkie | CH32V203C8 or STM32F103C8 | yes, 0 pins | 103 of 142 | yes, 74 nodes | yes | 91 nets | 0 | 0 |
| EsPiFF | hardware/espiff_v3_1 | RP2040 + ESP32 | refused: no known chip | 126 of 168 | yes, 90 nodes | yes | 163 nets | 2 | 55 |
| Esp32LeafInverterBridge | hardware/kicad/leaf-inverter-bridge | ESP32 | refused: no known chip | 54 of 79 | yes, 37 nodes | yes | 49 nets | 0 | 0 |
| One-Day-PCB-Project | boost-converter | - | refused: no known chip | 0 of 0 | nothing to solve | no outline | no nets | 14 | 1 |
| One-Day-PCB-Project | buck-converter | - | refused: no known chip | 6 of 11 | yes, 4 nodes | yes | 7 nets | 4 | 41 |
| Pump-controller | Pumpchangecontroller | - | refused: no known chip | 14 of 22 | yes, 16 nodes | yes | 19 nets | 17 | 2 |
| RejsaCAN-ESP32 | Auxiliary boards/KiCad/display-adapter-v2 | - | refused: no known chip | 6 of 12 | yes, 5 nodes | yes | 15 nets | 0 | 0 |
| RejsaCAN-ESP32 | Auxiliary boards/KiCad/display-adapter-v3 | - | refused: no known chip | 6 of 12 | yes, 5 nodes | yes | 15 nets | 0 | 0 |
| RejsaCAN-ESP32 | Auxiliary boards/KiCad/microsd-v2 | - | refused: no known chip | 6 of 8 | yes, 5 nodes | yes | 8 nets | 0 | 0 |
| RejsaCAN-ESP32 | Auxiliary boards/KiCad/obd2-angled-v3 | - | refused: no known chip | 0 of 2 | nothing to solve | yes | 4 nets | 0 | 0 |
| RejsaCAN-ESP32 | Auxiliary boards/KiCad/obd2-sandwich-v3 | - | refused: no known chip | 0 of 2 | nothing to solve | yes | 4 nets | 0 | 0 |
| RejsaCAN-ESP32 | Auxiliary boards/KiCad/obd2-sandwich-v6 | - | refused: no known chip | 0 of 3 | nothing to solve | yes | 4 nets | 0 | 0 |
| RejsaCAN-ESP32 | Auxiliary boards/KiCad/thermal-camera | - | refused: no known chip | 5 of 8 | yes, 4 nodes | yes | 5 nets | 0 | 0 |
| RejsaCAN-ESP32 | KiCad/RejsaCAN-v2.5 | ESP32 | refused: no known chip | 49 of 73 | yes, 34 nodes | yes | 55 nets | 0 | 0 |
| RejsaCAN-ESP32 | KiCad/RejsaCAN-v3.4 | ESP32-S3 | refused: no known chip | 46 of 75 | yes, 30 nodes | yes | 52 nets | 0 | 0 |
| RejsaCAN-ESP32 | KiCad/RejsaCAN-v6.0 | ESP32-C6 | refused: no known chip | 44 of 63 | yes, 28 nodes | yes | 43 nets | 0 | 0 |
| Solar_nRF | HW/main-board/solar-nrf-main | nRF52 module + ATtiny402 | refused: no known chip | 22 of 65 | yes, 15 nodes | yes | 44 nets | 0 | 0 |
| Solar_nRF | HW/original-v1/Solar_Array | - | refused: no known chip | 2 of 36 | yes, 1 node | yes | 24 nets | 2 | 9 |
| Solar_nRF | HW/original-v1/Solar_nRF/Solar_nRF.kicad_pro | nRF52 module + ATtiny402 | refused: no known chip | 24 of 54 | yes, 21 nodes | no outline | 40 nets | 9 | 35 + 1 open |
| Solar_nRF | HW/solar-array/solar-nrf-array | - | refused: no known chip | 0 of 24 | nothing to solve | yes | 18 nets | 0 | 0 |
| ch32v003 | Demo Application/Easy_PD_Sink/Easy_PD_Sink_PCB_v2.0/Easy_PD_Sink | CH32V003F4 | yes, 11 pins | 24 of 33 | yes, 18 nodes | yes | 28 nets | 2 | 4 |
| ch32v003 | EVT/PUB/SCHPCB/CH32V003F4P6-R0-1v1 | CH32V003F4 | yes, 0 pins | 21 of 31 | yes, 17 nodes | yes | 32 nets | 4 | 17 |
| esp32-blue-audio-puck | hardware/blueaudio-puck | ESP32 | refused: no known chip | 37 of 48 | yes, 25 nodes | yes | 36 nets | 0 | 0 |
| espurna-board | espurna-h/v0.8/kicad/espurna-h | ESP8266 | refused: no known chip | 39 of 51 | needs its own chip | yes | 37 nets | 2 | 0 |
| espurna-board | espurna-h/v2.0/kicad/espurna-v2 | ESP32-C3 | yes, 6 pins | 43 of 57 | yes, 37 nodes | yes | 38 nets | 0 | 0 |
| espusb | hardware/usb_8285_tiny | ESP8285 | refused: KiCad 5 | - | - | yes | - | - | 49 |
| espusb | hardware/usb_8285 | ESP8285 | refused: KiCad 5 | - | - | yes | - | - | 40 |
| laptop | audio | CH32V003J | refused: no known chip | 28 of 46 | yes, 23 nodes | yes | 35 nets | 6 | 120 |
| laptop | haptic/encoder | - | refused: no known chip | 1 of 7 | yes, 1 node | yes | 5 nets | 2 | 5 |
| laptop | haptic | - | refused: no known chip | 0 of 0 | nothing to solve | no outline | no nets | 1 | 1 |
| laptop | keyboard | nRF52840 | refused: no known chip | 43 of 211 | yes, 32 nodes | yes | 136 nets | 5 | 104 |
| laptop | keyboard/protector | - | refused: no known chip | 3 of 10 | yes, 5 nodes | yes | 8 nets, 1 not filled | 1 | 6 |
| laptop | motherboard/display_eval | - | refused: no known chip | 5 of 12 | yes, 7 nodes | yes | 20 nets | 3 | 228 |
| laptop | motherboard/display_eval_short | - | refused: no known chip | 0 of 4 | nothing to solve | yes | 15 nets | 3 | 39 |
| laptop | motherboard | CM3588 module | refused: no known chip | 183 of 256 | yes, 115 nodes | yes | 236 nets | 490 | 695 |
| laptop | power | ESP32-S3 | refused: no known chip | 137 of 179 | yes, 95 nodes | yes | 115 nets | 14 | 389 |
| laptop | switch | - | refused: no known chip | 5 of 6 | yes, 4 nodes | yes | 5 nets | 1 | 0 |
| lumenpnp | src/PCB/blade12 | - | refused: no known chip | 12 of 38 | yes, 12 nodes | yes | 16 nets | 1 | 54 |
| lumenpnp | src/PCB/blade13 | - | refused: no known chip | 14 of 42 | yes, 15 nodes | yes | 17 nets | 1 | 60 |
| lumenpnp | src/PCB/cal-fid | - | refused: no known chip | 0 of 0 | nothing to solve | yes | no nets | 0 | 0 |
| lumenpnp | src/PCB/datum | - | refused: no known chip | 0 of 5 | nothing to solve | yes | 1 net | 1 | 37 |
| lumenpnp | src/PCB/ftp | - | refused: no known chip | 40 of 81 | yes, 40 nodes | yes | 42 nets | 2 | 0 |
| lumenpnp | src/PCB/ftp/ftp0402 | - | refused: no known chip | 40 of 81 | yes, 40 nodes | yes | 42 nets | 2 | 0 |
| lumenpnp | src/PCB/mobo | STM32F407VE | refused: no known chip | 208 of 356 | no: 150 unknowns, limit 128 | yes | 206 nets | 24 | 3 |
| lumenpnp | src/PCB/nozzle-cal-token | - | refused: no known chip | 0 of 0 | nothing to solve | yes | no nets | 0 | 8 |
| lumenpnp | src/PCB/pi-interface | - | refused: no known chip | 0 of 3 | nothing to solve | yes | 4 nets | 6 | 0 |
| lumenpnp | src/PCB/ringLight | - | refused: no known chip | 10 of 21 | yes, 3 nodes | yes | 12 nets | 0 | 0 |
| lumenpnp | src/PCB/x-cable-chain-support | - | refused: no known chip | 0 of 0 | nothing to solve | yes | no nets | 1 | 0 |
| lumenpnp | src/PCB/xy-limit | - | refused: no known chip | 0 of 3 | nothing to solve | yes | 4 nets | 2 | 0 |
| lumenpnp | src/PCB/z-limit | - | refused: no known chip | 0 of 3 | nothing to solve | yes | 5 nets | 3 | 2 |
| nodemcu-devkit-v1.0 | kicad/nodemcu-devkit | ESP8266 | refused: no known chip | 32 of 43 | yes, 26 nodes | yes | 41 nets | 0 | 0 |
| nodemcu-devkit-v1.0 | kicad/original-v1.0/NODEMCU_DEVKIT_V1.0 | ESP8266 | refused: no known chip | 24 of 34 | needs its own chip | yes | 35 nets | - | 917 |
| nodemcu-devkit | KiCad/nodemcu-devkit | ESP8266 | refused: no known chip | 34 of 42 | yes, 27 nodes | yes | 37 nets | 0 | 0 |
| not-for-airpods-repairs | usb-c_internal_kits/flosspods_1_2_flex | - | refused: no known chip | 8 of 13 | yes, 8 nodes | yes | 12 nets | 3 | 68 |
| not-for-airpods-repairs | usb-c_internal_kits/flosspods_pro_flex | - | refused: no known chip | 6 of 12 | yes, 6 nodes | yes | 15 nets | 0 | 1 |
| so-dimm-esp32-cm | pcb/so-dimm-esp32-cm | ESP32-S3 | refused: no known chip | 16 of 35 | yes, 9 nodes | yes | 60 nets | 0 | 0 |
| stm32-slcan | hardware/STM32-SLCAN | STM32F103 (Blue Pill) | refused: no known chip | 15 of 29 | yes, 19 nodes | yes | 30 nets | 0 | 8 |
| universal-zigbee-sensor-kicad | zigbee-universal-sensor-kicad | ESP32-H2 | refused: no known chip | 13 of 27 | yes, 12 nodes | yes | 32 nets | 0 | 0 |
| vontar-x3-pcb | kicad/vontar-x3-pcb | S905X3 | refused: no known chip | 414 of 577 | no: 170 unknowns, limit 128 | yes | too slow (1 of 312 nets in 90 s) | 0 | 0 |
| wifi-gate-remote-hardware | pcb/gate-remote | ESP32-C3 | yes, 5 pins | 40 of 58 | yes, 38 nodes | yes | 36 nets | 0 | 0 |

Notes:

- **CH32V003 EVT board:** no pin was found from the chip's pads. Four still connect, because their nets happen to have the names PA1, PA2, PD0 and PD4.
- **Walkie-talkie:** 0 pins, with no warning. With the pin names from its schematic it gets 17, and the EVT board 6.
- **16-Cell battery emulator:** its values are placeholders such as `R_0805`, so no part can be simulated. KiCad also finds no closed outline there.
- **Vontar X3:** the copper calculation was stopped after 90 seconds, at the first of 312 nets. LumenPnP's mobo took 31 seconds, the laptop's motherboard 25 and the walkie-talkie 22.
- **not-for-iphone-usb-c** has a schematic and no board, so there was nothing to open.

## Eagle, Altium and KiCad 5 boards, after conversion

The app cannot open these files. It answers a `.brd` or `.PcbDoc` with "This is not an ESP32-C3 program", which is misleading. After conversion all 29 are read, drawn and measured.

| Repository | Board file | Chip on it | Would it open in the app? | Parts with a model | Circuit solved | 3D shape | Copper |
|---|---|---|---|---|---|---|---|
| AgonLight2 | Rev A, after `kicad-cli pcb upgrade` | eZ80 + ESP32-PICO-D4 | refused: no known chip | 136 of 239 | yes, 88 nodes | yes | 157 nets |
| AgonLight2 | Rev B, after `kicad-cli pcb upgrade` | eZ80 + ESP32-PICO-D4 | refused: no known chip | 135 of 239 | yes, 87 nodes | yes | 157 nets |
| CAN-USB-STM32 | Eagle original | STM32F105RB | refused: no known chip | 37 of 53 | yes, 24 nodes | yes | 37 nets, 5 not filled |
| Game-Boy-Pocket-Color | MGBC-MBL-01 2.0S, Eagle | Game Boy CPU | refused: no known chip | 59 of 116 | yes, 47 nodes | yes | 147 nets, 14 not filled |
| Game-Boy-Pocket-Color | MGBC-MBL-01 2.1, Eagle | Game Boy CPU | refused: no known chip | 59 of 116 | yes, 47 nodes | yes | 147 nets, 14 not filled |
| LORA-GPS-Tracker | Eagle | ESP32-S2 | refused: no known chip | 35 of 60 | yes, 29 nodes | yes | 51 nets, 2 not filled |
| Reflow-Controller | v2, Eagle | ESP32-S2 | refused: no known chip | 39 of 84 | yes, 31 nodes | yes | 53 nets, 3 not filled |
| Reflow-Controller | v2, Eagle 7 | ESP32-S2 | refused: no known chip | 39 of 84 | yes, 31 nodes | yes | 53 nets, 3 not filled |
| ST-Link-V21-clone | rev10C, Eagle | STM32F103C8 | yes, 0 pins | 28 of 40 | yes, 30 nodes | yes | 36 nets, 2 not filled |
| ST-Link-V21-clone | rev10D, Eagle | STM32F103C8 | yes, 0 pins | 27 of 40 | yes, 29 nodes | yes | 35 nets, 2 not filled |
| ch32v003 | EVT board, Altium | CH32V003F4 | yes, 0 pins | 21 of 31 | yes, 17 nodes | yes | 32 nets |
| ch32v003 | EVT board, Altium, second copy | CH32V003F4 | yes, 0 pins | 21 of 31 | yes, 17 nodes | yes | 32 nets |
| espurna-board | espurna-h, Eagle | ESP8266 | refused: no known chip | 38 of 51 | needs its own chip | yes | 37 nets, 1 not filled |
| espurna-board | v0.6, Eagle | ESP8266 | refused: no known chip | 35 of 51 | needs its own chip | yes | 38 nets, 1 not filled |
| espurna-board | v0.7, Eagle | ESP8266 | refused: no known chip | 37 of 52 | needs its own chip | yes | 38 nets, 1 not filled |
| espurna-board | v0.8, Eagle | ESP8266 | refused: no known chip | 38 of 51 | needs its own chip | yes | 37 nets, 1 not filled |
| nodemcu-devkit-v1.0 | V1.0, Altium | ESP8266 | refused: no known chip | 24 of 34 | needs its own chip | yes | 35 nets |
| nodemcu-devkit-v1.0 | V1.0 offset, Altium | ESP8266 | refused: no known chip | 24 of 34 | needs its own chip | yes | 35 nets |
| nodemcu-devkit | ESP12, Altium | ESP8266 | refused: no known chip | 27 of 38 | needs its own chip | yes | 34 nets |
| ocreeb-mk-2 | core, Eagle | socket for a module | refused: no known chip | 12 of 47 | yes, 8 nodes | yes | 38 nets, 1 not filled |
| ocreeb-mk-2 | combo half, Eagle | ATtiny816 | refused: no known chip | 6 of 24 | yes, 3 nodes | yes | 20 nets, 1 not filled |
| ocreeb-mk-2 | dials half, Eagle | ATtiny816 | refused: no known chip | 4 of 20 | yes, 1 node | yes | 22 nets, 1 not filled |
| ocreeb-mk-2 | faders half, Eagle | ATtiny816 | refused: no known chip | 4 of 22 | yes, 1 node | yes | 18 nets, 1 not filled |
| espusb | usb_8285, after `kicad-cli pcb upgrade` | ESP8285 | refused: no known chip | 10 of 24 | yes, 10 nodes | yes | 14 nets |
| espusb | usb_8285_tiny, after `kicad-cli pcb upgrade` | ESP8285 | refused: no known chip | 6 of 23 | yes, 5 nodes | yes | 14 nets |
| nodemcu-devkit | 4 logo files, Altium | - | no parts | - | nothing to solve | yes | no nets |

## Programs that were run

| Program | Chip | Where | What was seen |
|---|---|---|---|
| ESPurna v2, its own firmware, with 230 V added | ESP32-C3 | Viewer's engine, on the board | **Works.** The voltage input swings between 0.131 and 0.839 V, average 0.485 V. ngspice gives the same |
| Blink example | ESP32-C3 | Viewer's engine, on the gate remote | Runs. +5V stays at 0 V, because the LM2596 module has no model. +3V3 is held up by the app's own source |
| esp32-web-debugger-IDF, C3 image | ESP32-C3 | Viewer's engine | **Works.** Boots ESP-IDF 5.3.1 |
| esp32-c3-mouse-jiggler | ESP32-C3 | Viewer's engine | **Works** up to the start of its Bluetooth keyboard and mouse service |
| Walkie-talkie, STM32F103 build | STM32F103C8 | Viewer's engine, on the board's circuit | Runs, and prints "walkie-talkie, volume 6, channel 1". Then "battery 0 mV" and "radio not found", because the supply and the nRF24L01 are not on the simulated board |
| Walkie-talkie, CH32V203 build | CH32V203C8 | Viewer's engine | **Stops:** "Memory access violation at 0x40003000". The chip file has no watchdog |
| Blink for the CH32V003 | CH32V003F4 | Viewer's engine, on the EVT board and Easy PD Sink | Works |
| buck50 | STM32F103C8 | Viewer's engine | Runs without printing anything. It waits for commands over USB, so this proves little |
| esp32-web-debugger-IDF, S3 image | ESP32-S3 | Refused by the viewer: "This program is for the ESP32-S3, not the ESP32-C3" | **The engine can do it.** Called directly in the browser build, it boots up to the start of Wi-Fi |
| RejsaCAN `listen_usb_v3.x`, `first_test_in_car`, `auto_off_v3.x` | ESP32-S3 | Browser engine, called directly | Reach their main program, about 10 million cycles a second. Text sent over both UART and USB comes out doubled and mixed |
| ESP32S3-DEVKIT-MINI blink example | ESP32-S3 | Browser engine, called directly | Runs, and prints "Turning the LED ON!" |
| ESP-IDF 5.5.7 `hello_world` | ESP32 | Command line, `.elf` | **Stops** in `panic_abort` before any text |
| esp32-blue-audio-puck, ESP-IDF 5.5.2 | ESP32 | Command line, `.elf` | **Stops** in `panic_abort`, no text |
| Esp32LeafInverterBridge, ESP-IDF 6.1.1 | ESP32 | Command line, `.elf` | **Stops** with exception 6 at 0x4008FD8D, no text |
| ESP-IDF 5.5.7 `hello_world` | ESP32-C6 | Command line, `.elf` | **Stops** in `panic_abort`, no text |
| RejsaCAN `dual_can_mitm_gateway_v6.x` | ESP32-C6 | Command line, `.elf` | **Stops:** aborts in `esp_rtc_get_time_us` |
| ESP-IDF 5.5.7 `hello_world` | ESP32-H2 | Command line, `.elf` | **Stops:** "Memory access violation at 0x600c2074" |
| ESP-IDF 5.5.7 `hello_world` | ESP32-S2 | Command line, `.elf` | **Not loaded:** "ELF segment vaddr 0x3f000020 is outside any mapped peripheral" |
| ESP-IDF 5.5.7 `hello_world` | ESP32-C2 | Command line, `.elf` | **Stops:** "Memory access violation at 0xc7b70ea0" |
| esp32-web-debugger-IDF images | ESP32, S2, C2, C6 | Command line, flash image | **Not loaded:** "Failed to parse ELF binary". Starting from a flash image exists for the C3 and S3 only |
| CAN-USB-STM32 | STM32F105RB | Command line | There is no STM32F105 file. On the STM32F103RB it faults for lack of memory, and with 64 KB of RAM it stops at timer 6 (0x40001000) |
| This repository's ESP8266 test program | ESP8266 | Command line | Prints "OK" and runs on. No program of a Zektopic board was tried on it |

## Programs that were not run

| Repository | Why |
|---|---|
| EsPiFF, tinyTouch, RejsaCAN `dual_can_self_test` | Their build downloads extra components, which was not done here |
| LORA-GPS-Tracker, Reflow-Controller, laptop, so-dimm-esp32-cm, ocreeb-mk-2, focus-dial, pomodoro, SDM_Energy_Meter, HN-WX9X-Battery-Emulator, bbWiFiBre | PlatformIO, Arduino or similar projects that download their libraries |
| stm32-slcan | A library it links to is not in the repository |
| Solar_nRF | Needs Nordic's SDK, and the simulator has no ATtiny402 |
| E_Card | For the CH32V208, which has no chip file. There is no board either |
| AgonLight2 | Its main processor, the eZ80, has no model |

## Commits that were tested

16-Cell-Battery-Emulator---With-Wifi- `5b3ec70`, AgonLight2 `b7f2a21`, CAN-USB-STM32 `cbc9d91`, ESP32S3-DEVKIT-MINI `3cd4fb6`, ESP32S3-mini-DATALOGGER `08d37ec`, ET--Discover-Walkie-Talkie `3bbba63`, EsPiFF `5680fd0`, Esp32LeafInverterBridge `8e3a056`, Game-Boy-Pocket-Color `8fee2c9`, LORA-GPS-Tracker `0d9e2bc`, One-Day-PCB-Project `4179616`, Pump-controller `fbeddcd`, Reflow-Controller `5d5eecb`, RejsaCAN-ESP32 `43d14ca`, ST-Link-V21-clone `34dd1f9`, Solar_nRF `678418d`, ch32v003 `4e1b743`, esp32-blue-audio-puck `d1191ab`, espurna-board `afb29e0`, espusb `0a60b98`, laptop `1329acd`, lumenpnp `64cf68d`, nodemcu-devkit `c19ce41`, nodemcu-devkit-v1.0 `3c1fd14`, not-for-airpods-repairs `002afa9`, not-for-iphone-usb-c `4acf01e`, ocreeb-mk-2 `66db78c`, so-dimm-esp32-cm `a4844b9`, stm32-slcan `f3798cd`, universal-zigbee-sensor-kicad `a6d7f7e`, vontar-x3-pcb `b011556`, wifi-gate-remote-hardware `08119de`.

esp32-unified-supermini-kicad and esp32-h2-supermini-kicad hold footprints and no board. No Zektopic repository was changed.
