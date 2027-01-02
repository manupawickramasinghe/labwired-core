# Features to build, for a coding agent

Each entry is a small piece of work with a test that decides whether it is done. They come from [running all Zektopic boards](BOARD-TESTS.md), the [checklist](CHECKLIST.md) and the [comparison with commercial tools](COMPARISON.md). [BACKLOG.md](BACKLOG.md) and [PHYSICS.md](PHYSICS.md) keep their own plans; entries that belong to one of them say so.

## Rules for every feature

1. **One feature, one branch, one pull request.** An L is split first. Never push to `main`, and never open a pull request at upstream `w1ne/labwired-core`.
2. **Read the "Files" before writing.** They are where the work most likely goes, not a limit. New work goes in its own files where it can, so that merges from upstream stay easy.
3. **Write the acceptance test first** and see it fail. Then build. The routine is in [FORK.md](../FORK.md#continuous-integration): `npm test`, `npm run test:engine`, `npm run build` and `npm run e2e` in `viewer/`, and for Rust the two workflows, once for a batch.
4. **Board files stay in their own repositories.** Tests fetch them at the commit in the manifest of F01. A copy in this repository is allowed only for a board whose licence permits it, with its source stated.
5. **Never claim more than was calculated.** A part without a model, a pin that is not connected or a value that was guessed is shown as such. "Not checked" is a result; "pass" without a model is a bug.
6. **No code, models or artwork from GPL, AGPL or commercial tools.** Ideas may be rebuilt. GPL programs such as KiCad, ngspice and openEMS run as separate programs. Every part model states its source and licence.
7. When it is merged, tick its line in [CHECKLIST.md](CHECKLIST.md), and move it to "Done" below with its pull request.

**Size:** S is one small pull request. M is two or three. L needs a short design note first and several pull requests.

## What comes first

**[REVIEW.md](REVIEW.md) sets the goal:** a review of boards that AI agents design, with a report. So F34, F50, F52, F02, F04, F40, F41 and F42 come before the new chips of step 2, and F44 to F46 follow in their simplest form. The table below keeps the older order for everything else.

## Order

The entries below stand in this order, so their numbers jump.

| Step | Features | What it gives |
|---|---|---|
| 1. Open every board | F01, F02, F04, F03, F05, F06 | All 95 files open and are measured, instead of 5 |
| 2. Run their programs | F13, F10, F11, F12, F14, F15, F17, F16 | 27 board files with an ESP32, ESP32-S3 or ESP8266, then the rest |
| 3. Know their parts | F20, F22, F21, F23, F24, F25, F26 | Boards run from their real supply, with their real sensors |
| 4. Check like a production tool | F40, F41, F34, F42, F43, F50, F52 | A report with pass, fail and not checked for each board |
| 5. Bigger and faster | F30, F31 | mobo, vontar and everything that grows |
| 6. Deeper analysis | F32, F33, F44, F45, F46, F35 | What designers buy PSpice, Sigrity and SIwave for, for simple boards |
| 7. Later | F18, F27, F28, F29, F47, F51, F53, F54, F55 | |

F27 to F29 can move up when a board needs them. Nothing in steps 4 to 6 depends on step 2, so two agents can work side by side.

## Step 1: open every board

### F01 Test every board with one command (M)

- **Why:** the results on [BOARD-TESTS.md](BOARD-TESTS.md) were made by hand. Every later feature needs to show which boards it improves, and that none got worse.
- **Build:** a manifest with repository, commit, file and expected result for each board, and a command that fetches the files into a cache outside git, runs reader, circuit, solver, 3D shape and copper on each, and writes JSON and a Markdown table. It compares with the stored result: fewer connected pins, fewer parts with a model or a new error is a failure. Each step has a time limit.
- **Not now:** firmware runs (F52).
- **Files:** new `viewer/boards/manifest.json`, `viewer/boards/run.js`, `viewer/boards/expected.json`; `viewer/package.json` (`npm run boards`); the calls to make are in `viewer/mcp/session.js` and `viewer/src/programs.js`.
- **Done when:** `npm run boards` gives the 70 KiCad rows of BOARD-TESTS.md at the commits listed there: 5 with a chip, 61 without, 4 refused as KiCad 5. `npm run boards -- espurna-v2` runs one board.
- **Needs:** nothing.

### F02 Open a board without a known chip (M)

- **Why:** 61 of 70 KiCad files are refused, although 3D, copper and circuit work for nearly all of them. One change opens them.
- **Build:** without a chip, the board opens in 3D with copper, probe, circuit, buttons and heat. "Run" runs the circuit alone, from supplies that the user sets. The page says which chip it found and why no program can run. The MCP server does the same.
- **How:** `circuitOfBoard()` and `Session.open()` throw `whyNoChip()`; make that a note. `connectCircuit()` needs a chip for its pins and clock, so add a "no chip" entry with no pins. The engine always wants a processor: the Blink program of an ESP32-C3 that is connected to nothing is enough at first, but no name of it may show.
- **Files:** `viewer/src/programs.js`, `chips.js`, `circuit.js`, `kicad-parts.js`, `main.js`, `machine.js`, `viewer/mcp/session.js`, tests `kicad.test.js`, `own-board.test.js`, `mcp-session.test.js`.
- **Done when:** all 66 KiCad files that can be read open in the app. `One-Day-PCB-Project/buck-converter` shows its 3D board and copper. On `esp32-blue-audio-puck` the probe reads a voltage that was set on its supply. A board without an outline (`laptop/haptic`) says so and still shows its list of parts.
- **Needs:** F01 for the count.

### F04 Say what is connected and what is not (S)

- **Why:** the walkie-talkie opens, runs and shows nothing, because 0 of its pins are connected. Nothing tells you.
- **Build:** after opening, one line with connected pins, parts with a model and supplies found. A clear warning at 0 pins, with the likely reason. A list of the parts without a model, those on a supply or a chip pin first. Correct the example line for a supply: its voltage comes from the name of the net, so `+3V3` gets 3.3 V, and a net that cannot be read gets no number.
- **Files:** `viewer/src/programs.js`, `kicad-parts.js`, `own-board.js`, `main.js`, `viewer/mcp/tools.js` (`open_project` returns the same numbers).
- **Done when:** the walkie-talkie says that 0 pins are connected or, after F03, 17. Its example line no longer puts 5 V on +3V3. ESPurna v2 shows 6 pins and no warning.
- **Needs:** nothing.

### F03 Pin names from the schematic beside the board (M)

- **Why:** 40 of 70 KiCad files hold no pin names, so a chip whose pads are only numbered connects to nothing.
- **Build:** when a `.kicad_sch` with the same name is opened together with the board, or lies next to it on GitHub or for the MCP server, take the pin names from it: symbol, pin number, pin name, pin type. Sub-sheets too. Then use them for the chip and for parts whose pins are unknown.
- **How:** `sexpr.js` already parses KiCad files. A pin belongs to a pad by reference and number. Names in the board file win. Say in one line where the names came from. A number table for each package is the fallback when there is no schematic (`numbering()` in `kicad-chip.js`).
- **Files:** new `viewer/src/kicad-sch.js`; `kicad.js`, `kicad-chip.js`, `programs.js`, `main.js` (more than one file at once), `import.js`, `viewer/mcp/session.js`.
- **Done when:** the walkie-talkie connects 17 pins and the CH32V003 EVT board 6. No board of F01 loses a pin.
- **Needs:** F01.

### F05 Open Eagle, Altium and older KiCad files (M)

- **Why:** 25 Eagle and Altium files and 4 of KiCad 5. All 29 worked after conversion.
- **Build:** the MCP server and the Docker image convert with `kicad-cli pcb import` or `pcb upgrade` when it is installed, and say so. The browser cannot run KiCad, so there the page names the file type and shows the one command to run. Say that copper areas may need to be filled again: all 16 converted Eagle boards had unfilled areas.
- **How:** KiCad is GPL-3.0 and stays a separate program. `kicad-cli` 10 also reads PADS, CADSTAR, Fabmaster, P-CAD and SolidWorks PCB, so take its format list and test only the ones above.
- **Files:** new `viewer/mcp/convert.js`; `viewer/src/programs.js` (`isBoard`), `firmware.js` (the message), `kicad.js` (`TOO_OLD`), the Dockerfile of the viewer.
- **Done when:** `ST-Link-V21-clone/HW/rev10D` (Eagle), `nodemcu-devkit-v1.0/altium` (Altium) and `AgonLight2 Rev B` (KiCad 5) open through the MCP server with the parts and nets of BOARD-TESTS.md. In the page, a `.brd` file no longer mentions the ESP32-C3.
- **Needs:** F02.

### F06 Choose the chip and correct a part (M)

- **Why:** the walkie-talkie takes a CH32V203 or an STM32F103 on the same pads. Other boards have values such as `R_0805` or `STM32-BARE`.
- **Build:** a small file next to the board, `<board>.labwired.json`, and a panel that edits it: chip of the board, value or model of a part, "not fitted", state of a jumper, supply of a net. The page offers chips with the same pins. A program for the other chip asks "This board also takes an STM32F103C8. Use it?" instead of refusing.
- **Files:** new `viewer/src/overrides.js`; `programs.js`, `kicad-parts.js`, `kicad-chip.js`, `firmware.js` (`programFor`), `main.js`, `viewer/mcp/tools.js`.
- **Done when:** the walkie-talkie runs its STM32F103 program on its own board after one click. `stm32-slcan` opens as an STM32F103C8. Opening the board again keeps the choices.
- **Needs:** F03.

## Step 2: run their programs

For each chip, "in the viewer" means: an entry in `viewer/src/chips.js` with pins, drive strength and pull resistors from the datasheet, its programs recognised in `firmware.js`, its pads found in `kicad-chip.js`, a small open test program and a test in `viewer/test-engine/chips.test.js`. Chips from the backlog follow the same list.

### F13 The rest of the CH32V203 (S)

- **Why:** the walkie-talkie's program for this chip dies at 0x40003000, the watchdog. `configs/chips/ch32v203c8t6.yaml` also lacks the flash controller, PWR, RTC, BKP, CRC, the window watchdog, USB and CAN.
- **Build:** add the units that the engine already has as types for the STM32F1, after a look at the CH32V203 reference manual for differences. The watchdog must reset the chip when it is not fed.
- **Files:** `configs/chips/ch32v203c8t6.yaml`, `viewer/test-engine/chips.test.js`.
- **Done when:** the walkie-talkie's CH32V203 build prints "walkie-talkie, volume 6, channel 1" and runs for one second. A test program that stops feeding the watchdog is reset.
- **Needs:** nothing.

### F10 ESP32-S3 in the viewer (M)

- **Why:** 6 board files of 5 repositories, among them ESP32S3-DEVKIT-MINI and two dataloggers. **The browser engine already boots S3 flash images** up to the start of Wi-Fi, at about 10 million cycles a second.
- **Build:** the chip entry, GPIO0 to 21 and 26 to 48 without those used by flash and PSRAM, both processor cores as the engine has them, starting from the boot ROM. `identify()` takes images with chip number 9.
- **How:** `new_from_config` takes `esp32s3_flash`, `esp32s3_irom` and `esp32s3_drom`; the ROM files are in `crates/core/roms/esp32s3`. Text written to UART and to the USB console arrives in one stream today, doubled and mixed. Keep the two apart and show the one that the program uses.
- **Files:** `viewer/src/chips.js`, `firmware.js`, `kicad-chip.js` (S3-MINI-1, S3-WROOM-1), `machine.js`, `engine.worker.js`, `serial.js`, `viewer/mcp/session.js`; `crates/wasm/src/lib.rs` for the two streams.
- **Done when:** ESP32S3-DEVKIT-MINI opens, runs its own `led_strip` blink example and prints each line once. RejsaCAN v3.4 runs `auto_off_v3.x`, and its pins switch the circuit. The page says how slow it is compared with real time.
- **Needs:** F03 for the pins.

### F11 ESP8266 in the viewer (M)

- **Why:** 13 board files of 4 repositories. The engine has the chip, and its small test program runs. FORK.md step 11 plans it too.
- **Build:** the chip entry, the ESP-12 and ESP-07 modules and the bare chip in `kicad-chip.js`, pins that drive the circuit, the ADC with its 0 to 1 V range, and the rules for GPIO0, 2 and 15 at the start.
- **How:** `new_from_config` already takes this chip through `esp8266_arduino::boot_elf`, so an `.elf` comes first. A `.bin` for flash address 0 second.
- **Files:** `viewer/src/chips.js`, `firmware.js`, `kicad-chip.js`, `kicad-parts.js` (`OTHER_CHIP`), `crates/core/src/boot/esp8266_arduino.rs`, `system/xtensa/esp8266.rs`.
- **Done when:** an Arduino Blink for GPIO2 lights the LED of `nodemcu-devkit`. On ESPurna v0.8 the relay pin switches the relay.
- **Needs:** F03.

### F12 ESP32: programs of ESP-IDF 5.5 and later start (L)

- **Why:** 8 board files of 7 repositories. Arduino programs of the test suite run. The stock `hello_world` of ESP-IDF 5.5.7 ends in `panic_abort` before any text, and so does the audio puck. The Leaf bridge, ESP-IDF 6.1.1, stops with exception 6.
- **Build:** first find which `abort()` or assert it is, with a trace of the calls before `panic_abort`, and write it down in the pull request. Then the missing unit or register. After that, starting from a flash image with the boot ROM as on the C3 and S3 (`crates/core/roms/esp32` is there), and the chip in the viewer.
- **Split:** (a) `hello_world` 5.5.7 as `.elf`; (b) flash image and boot ROM; (c) viewer entry with WROOM-32, WROVER and PICO-D4 modules; (d) ESP-IDF 6.1.
- **Files:** `crates/core/src/system/xtensa/`, `crates/core/src/boot/`, `configs/chips/esp32.yaml`, `crates/wasm/src/lib.rs`, then as in F10.
- **Done when:** `hello_world` prints "Hello world!" and restarts. `esp32-blue-audio-puck` prints its first log lines. RejsaCAN v2.5 opens and drives its circuit.
- **Needs:** nothing for (a) and (b).

### F14 ESP32-C6 and ESP32-H2: start-up and flash images (M)

- **Why:** RejsaCAN v6.0 and universal-zigbee-sensor-kicad. Stock ESP-IDF 5.5.7 programs stop: the C6 in `panic_abort` (RejsaCAN's gateway inside `esp_rtc_get_time_us`), the H2 at 0x600C2074, where its chip file has nothing.
- **Build:** the missing timer and register blocks, then starting from flash images with the boot ROM, then both chips in the viewer. CAN of the C6 can follow with F27, Zigbee is out of scope.
- **Files:** `configs/chips/esp32c6.yaml`, `esp32h2.yaml`, `crates/core/src/system/`, `crates/core/roms/esp32c6`, `crates/wasm/src/lib.rs`, then as in F10.
- **Done when:** `hello_world` 5.5.7 prints on both. RejsaCAN `dual_can_mitm_gateway_v6.x` reaches `app_main`.
- **Needs:** nothing.

### F15 ESP32-S2: load and start its programs (M)

- **Why:** LORA-GPS-Tracker and Reflow-Controller. The `.elf` is refused, because the chip's data segment at 0x3F000020 is not mapped, and the boot from flash asks for an ESP32-S3 file.
- **Build:** the S2's own memory map, start from `.elf` and flash image, a message that names the right chip, the viewer entry.
- **Files:** `configs/chips/esp32s2.yaml`, `crates/core/src/system/xtensa/`, `crates/cli/src/lib.rs` (`LABWIRED_ESP32S3_FLASH`), `crates/core/roms/esp32s2`.
- **Done when:** `hello_world` 5.5.7 prints. LORA-GPS-Tracker, converted by F05, opens with connected pins.
- **Needs:** F12 (b) shares most of the boot code.

### F17 Chips that the engine knows: STM32F407VE, RP2040, nRF52840, CH32V003J (M)

- **Why:** lumenpnp mobo, EsPiFF, the laptop's keyboard and its audio board. Chip files exist for all four. The other chips of [BACKLOG.md](BACKLOG.md), "More chips", follow the same way.
- **Build:** one pull request for each chip, with the list at the top of this step. **Check first that the browser build runs the chip:** that was not tested.
- **Files:** `viewer/src/chips.js`, `kicad-chip.js`, `firmware.js` (UF2 files for the RP2040), `viewer/test-engine/chips.test.js`.
- **Done when:** a blink program for each chip switches a pin of its board: mobo, EsPiFF, laptop keyboard, laptop audio.
- **Needs:** F03, and F30 for the circuit of the mobo.

### F16 STM32F105 (M)

- **Why:** CAN-USB-STM32, three files. FORK.md step 11 names it. On the STM32F103RB file its program faults for lack of memory; with 64 KB it stops at timer 6.
- **Build:** a chip file for the connectivity line: 64 KB RAM, timers 5 to 7, two CAN units with shared filters, the USB OTG registers as far as a program needs them to start, and its different clock tree with PLL2.
- **Files:** new `configs/chips/stm32f105rb.yaml` next to `stm32f103rb.yaml`, `viewer/src/chips.js`, `kicad-chip.js` (LQFP64).
- **Done when:** the repository's own firmware reaches its main loop, and a CAN frame that it sends is seen on CAN1.
- **Needs:** nothing.

## Step 3: know their parts

### F20 Part library in files (M)

- **Why:** parts are a list of search patterns in `kicad-parts.js`. That does not scale to the more than 450 part values that are unknown on these boards, and nobody can see where a number came from. PSpice's strength is its library of more than 35,000 models; ours must at least be easy to extend.
- **Build:** one small file for each part or family: names it answers to, pins by name and number for each package, the model as text, limits (F34), source with page and figure, licence, and a confidence of *Modeled*, *Smoke-tested* or *Hardware-compared*. A test for each: a small circuit and the voltage expected. Move the existing parts over without changing a result.
- **Also:** a model file of the user's own (`.lib`, `.mod`, `.subckt`) can be named in F06. Makers' models usually may not be passed on, so they are read from the user's disk and never stored here.
- **Files:** new `viewer/parts/*.yaml` and `viewer/src/parts.js`; `kicad-parts.js`, `circuit.js`; `npm test` checks every file.
- **Done when:** ESPurna v2 gives the same readings as before, and one new part takes one file and no code. An unknown part says which file name to add.
- **Needs:** F01.

### F22 Small parts and wrong names (S)

- **Why:** many cheap wins, and three mistakes.
- **Build:** potentiometers as two resistors with a slider in the page, **instead of "varistor"**. Jumpers, solder jumpers and slide switches with a state that can be changed. Crystals, test points and mounting holes as known parts that do nothing. Common-mode chokes, NTC and resistor arrays. `AMS1117CD-5.0`, SS26, SK36A, MBR0520, AO3401A, IRLML6402, S8050 with a reference like `VT1`. Values such as `R_0805` or `R` are "value missing", with a field to fill in (F06).
- **Files:** `viewer/parts/`, `viewer/src/kicad-parts.js` (`LETTERS`, `RV`), `press.js` for the switches.
- **Done when:** the CAN_TERMINATION jumper of RejsaCAN adds its resistor. The potentiometers of One-Day-PCB-Project's buck converter move its output, once F24 is in. No crystal is listed as unknown on any board.
- **Needs:** F20.

### F21 Linear regulators (S)

- **Why:** 15 repositories. Without the regulator, a board gets a supply that the app adds, and drop-out or overload stays hidden.
- **Build:** one family model with output voltage, drop-out, current limit, own current and enable pin, then the parts: AP2112K, SPX3819, NCP1117, LM1117, ME2807, ME6239, 6219P33, RT9193, AMS1117CD-5.0. Fixed voltages are read from the part number.
- **Files:** `viewer/parts/`, tests against the datasheet's table for each part.
- **Done when:** CAN-USB-STM32 and esp32-blue-audio-puck make their own 3.3 V from 5 V. With 3.4 V at the input the output falls by the drop-out of the datasheet.
- **Needs:** F20.

### F23 Surge protection (S)

- **Why:** 17 repositories, more than any other kind of part.
- **Build:** TVS diodes and arrays as a clamp with stand-off and clamping voltage, resistance and capacitance from the datasheet. Varistors and fuses with their real curve, and a fuse that opens after enough energy. A ready-made pulse to apply at a connector: 24 V load dump for the car boards, 8 kV contact discharge as a current pulse.
- **Honest limit:** a discharge also couples through space. This tests the parts, not the standard.
- **Done when:** on RejsaCAN v3.4 a 40 V pulse at the 12 V input is clamped by its SMF30A to the voltage of its datasheet, and the chip's pins stay within their limits.
- **Needs:** F20, F34 for the limits.

### F24 The whole power supply (L)

- **Why:** the second point of [BACKLOG.md](BACKLOG.md). The gate remote's +5V stays at 0 V, because its LM2596 module has no model.
- **Split:** (a) switching regulators as averaged models with efficiency, current limit and soft start: LM2596, BD9G101G, LMR14006, MT3608, MT3410B, SY8113B, TPS564257. (b) Load switches and ideal diodes: TPS25200, MT9700, LM66100, SY6280. (c) USB socket with its current limit, lithium cell with charge and resistance, chargers TP4056 and BL4054B, protection DW01A with FS8205A. (d) Isolated modules: HLK-5M05, B0505S. (e) Ripple of the switching itself, as an option, because it is slow.
- **Files:** `viewer/parts/`, `viewer/src/supply.js`, `circuit.js`.
- **Done when:** the gate remote runs from the supply at its socket J2, through its own rectifier and regulator. The walkie-talkie runs from its battery, shows the battery voltage in its own program, and switches off when the cell is empty. Checked against ngspice for one board of each kind.
- **Needs:** F20, F21.

### F25 I2C sensors and displays on every chip (M)

- **Why:** the dataloggers, the audio puck, LORA-GPS-Tracker and Reflow-Controller have them. Today they work on the ESP32-C3 alone.
- **Build:** `board-devices.js` asks the chip entry which I2C unit reaches which pins, instead of `i2c0`. Sensor sockets with a name such as "MPU6050" or "OLED" on a connector count as the device, with a note.
- **Files:** `viewer/src/board-devices.js`, `chips.js`, `viewer/test-engine/devices.test.js`.
- **Done when:** a BME680 on datalogger 2 gives its values to an ESP32-S3 program, and one on the Blue Pill circuit to an STM32 program.
- **Needs:** F10.

### F26 LEDs with a chip inside (M)

- **Why:** 6 repositories.
- **Done already:** the RMT unit of the ESP32-C3 and C6 sends its data, and chains of WS2812 and SK6812 show their colours on the 3D board and in the panel (`viewer/src/strips.js`), on the ESP32-C3.
- **Build:** the same for the S3, the APA102 with its clock line, and a current for the supply that follows the colour.
- **Files:** `crates/core/src/peripherals/` (RMT), `configs/devices/ws2812.yaml`, `viewer/src/kicad-parts.js`, `own-board.js`, `heat.js`.
- **Done when:** ESP32S3-DEVKIT-MINI's blink example lights its LED on the 3D board. lumenpnp's ring light shows all its LEDs and their total current.
- **Needs:** F10 for the S3.

## Step 4: check like a production tool

### F40 Checks before the start, in plain language (M)

- **Done already:** five rules in `viewer/mcp/problems.js`, shown under *Messages* and by the MCP tool `find_problems`: LED without a resistor, I2C without pull-ups, enable and boot pins, too much voltage on a pin, data level of WS2812 LEDs.
- **Why:** a mistake should be found before anything runs. Schematic auditing in Allegro X and the rule checks of kicad-happy do this.
- **Build:** rules that need no simulation: an LED without a resistor, I2C without pull-ups, a chip supply without a capacitor near it, an enable or boot pin that floats, a start-up pin held at the wrong level, two outputs on one net, 5 V on a 3.3 V pin, a MOSFET gate without a resistor to a known level, a regulator with too little headroom. Each result names the parts, says why it matters and how to fix it, and can be silenced with a reason.
- **Files:** new `viewer/src/rules/*.js`, one for each rule with its test; `main.js`, `viewer/mcp/tools.js`.
- **Done when:** a copy of ESPurna v2 with one pull-up removed and one LED resistor bridged gives exactly those two findings. The redesigned boards give no false alarm that was not looked at and explained.
- **Needs:** F02, F03.

### F41 KiCad's own checks beside ours (S)

- **Why:** KiCad already checks clearances and connections well. Rebuilding that makes no sense.
- **Build:** the MCP server and the Docker image run `kicad-cli sch erc` and `pcb drc` with JSON output and put the findings into the same list, marked "KiCad". A set of rules of a board maker can be chosen, as a `.kicad_dru` file of the user.
- **Files:** `viewer/mcp/convert.js` or a file beside it, `viewer/mcp/tools.js` (`check`).
- **Done when:** the numbers for `nodemcu-devkit-v1.0` and `Pump-controller` are those of BOARD-TESTS.md. Without KiCad the result is "not checked".
- **Needs:** F05.

### F34 Stress: each part against its limits (M)

- **Why:** PSpice calls it Smoke. It finds the burnt resistor before it burns.
- **Build:** the highest voltage, current, power and temperature of each part during a run, compared with its limits after derating (80 % of the voltage and 50 % of the power by default, changeable). Limits come from F20, for resistors from their size, for capacitors from the value field. A part without limits is "not checked".
- **Files:** new `viewer/src/stress.js`; `limits.js`, `own-heat.js`, `viewer/mcp/tools.js` (`check`).
- **Done when:** ESPurna v2 lists every part with its load in per cent. A resistor changed to a tenth of its value on purpose fails, by name.
- **Needs:** F20.

### F42 Voltage drop and current density with limits (M)

- **Why:** the copper calculation exists. Altium's Power Analyzer, SIwave and Sigrity add limits, a map of the whole net and a verdict.
- **Build:** for each supply: sources, loads with their current from the simulation or by hand, a map of the voltage lost and of the current density, narrow places marked, vias with their current, and pass or fail against limits. Temperature rise of a track by IPC-2221 as a second opinion, marked as a rule of thumb.
- **Files:** `viewer/src/copper-loss.js`, `copper-panel.js`, `flow.js`, `viewer/mcp/tools.js` (`copper`).
- **Done when:** the 16 A path of ESPurna v2 gives the 0.74 W of PHYSICS.md, with its narrowest place named. RejsaCAN v3.4 shows the drop from the 12 V socket to its regulator. One board is compared with padne or KiPI, run separately, within 5 %.
- **Needs:** F02, F31 for large boards.

### F43 Creepage on mains boards (M)

- **Why:** ESPurna and the dataloggers carry 230 V. Altium has a rule for creepage distance. A mistake here is dangerous.
- **Build:** nets marked as mains, by hand or from their connector and names. The shortest way over the surface to any low-voltage copper, round slots and board edges, on both sides, shown on the 3D board. The needed distance is a table that the user picks and that names its standard.
- **Honest limit:** a help for finding mistakes, not a safety approval. The page must say so.
- **Files:** new `viewer/src/creepage.js`, `kicad-shape.js` (slots), `main.js`, `viewer/mcp/tools.js`.
- **Done when:** the shortest distance on ESPurna v2 agrees with a hand measurement in KiCad within 0.1 mm. A made-up board with a slot gives the longer way round it.
- **Needs:** F02.

### F50 A report for each board (M)

- **Why:** commercial tools end in a document that can be handed over.
- **Build:** one HTML file, printable, made from the same data as the page: board and commit, what was run, results with pass, fail and **not checked**, parts without a model, how sure each result is, pictures of the board and the traces. Also as JSON.
- **Files:** new `viewer/src/report.js`, `viewer/mcp/tools.js` (`report`), and `npm run boards` can write one for each board.
- **Done when:** the report of ESPurna v2 can be read without the app and holds the readings of BOARD-TESTS.md. No wording says "certified" or "safe".
- **Needs:** F04.

### F52 Tests with firmware that are written down once (M)

- **Why:** the MCP server's `check` tests a board already. The tests are not kept. Wokwi and Renode show how useful it is to run them for each change. [BACKLOG.md](BACKLOG.md) plans recorded tests.
- **Build:** a file `<board>.test.json` with board, firmware, what is plugged in, button presses, times and expected values. A command that runs it and ends with an error code. The page saves the clicks and meters of a session as such a file.
- **Files:** `viewer/mcp/tools.js`, new `viewer/boards/test.js`, `viewer/src/main.js`.
- **Done when:** the ESPurna v2 test (0.131 to 0.839 V at the voltage input) runs in one command and fails when R values are changed. FORK.md's rule stays: nothing runs by itself on GitHub.
- **Needs:** F01.

## Step 5: bigger and faster

### F30 Circuits with more than 128 unknowns (L)

- **Why:** lumenpnp mobo needs 150 and vontar-x3-pcb 170, and every new part model adds more.
- **There already:** the limit is a setting of the circuit, 128 if not given and 1024 at most. The viewer asks for 512. A diode and resistor network of 1,000 unknowns agrees with ngspice within 0.05 %, but 500 steps of it take 16 seconds.
- **Split:** (a) Cut the circuit into islands that share only ground and fixed supplies, and solve each alone. That is small and helps speed everywhere. (b) A sparse solver with a fixed order of elimination, next to the dense one, and a higher limit. Results stay bit-identical from run to run, as `mna.rs` promises.
- **How:** faer (MIT) is one candidate for sparse LU in Rust, KLU (LGPL) is not to be linked in. Check licence, WebAssembly and determinism first.
- **Files:** `crates/core/src/analog/mna.rs` (`MAX_UNKNOWNS`), `netlist.rs`, `mod.rs`.
- **Done when:** mobo and vontar find their steady state. A made-up network of 1,000 nodes agrees with ngspice within 0.1 %. ESPurna v2 is not slower.
- **Needs:** F01.

### F31 Faster copper (M)

- **Why:** vontar did not finish one net in 90 seconds; mobo, the laptop's motherboard and the walkie-talkie took 22 to 31 seconds.
- **Build:** measure first where the time goes. Then: only the nets that are looked at, a coarse grid far from the pads and a fine one near them, a better preconditioner or multigrid, and results kept for the next time. Progress and a way to stop.
- **Files:** `viewer/src/copper-net.js`, `copper-loss.js`, `plane.js`, `copper.worker.js`.
- **Done when:** the ground net of vontar takes under 20 seconds on a normal computer and the walkie-talkie under 5 for all nets, with every resistance within 1 % of the old result.
- **Needs:** F01.

## Step 6: deeper analysis

### F32 Frequency response (M)

- **There already:** `cargo run -p labwired-spice -- ac` ([crates/spice](../crates/spice/README.md)) gives size and phase from a circuit file. The viewer does not use it yet.
- **Why:** PSpice and Altium's simulator have an AC sweep. Filters, amplifiers and regulators are judged by it.
- **Build:** a small-signal sweep around the working point, a Bode plot, and from it bandwidth, gain and phase margin.
- **Files:** `crates/core/src/analog/mna.rs` (complex numbers), `crates/wasm/src/lib.rs`, new `viewer/src/bode.js`, `viewer/mcp/tools.js`.
- **Done when:** the filter in front of ESPurna v2's voltage input has the corner frequency that its R and C give, within 1 %, and ngspice's `.ac` agrees. The walkie-talkie's audio path shows its bandwidth.
- **Needs:** nothing.

### F33 Spread, worst case and sensitivity (M)

- **There already:** `cargo run -p labwired-spice -- parts` ([crates/spice](../crates/spice/README.md)) lists the parts that move a voltage most. No spread and no worst case yet.
- **Why:** PSpice has Monte Carlo, worst case and sensitivity, and Altium has Monte Carlo and sweeps. A board that works with exact values can fail with 5 % parts.
- **Build:** a tolerance for each part, from its value field or a default that is shown. N runs from a seed, a histogram, the share that passes a test, the two extremes, and the parts that matter most.
- **Files:** new `viewer/src/spread.js`, `viewer/mcp/tools.js`; the engine runs in several workers.
- **Done when:** with 1 % resistors the spread of ESPurna v2's voltage reading agrees with the hand calculation, and the divider comes first in the list.
- **Needs:** F20.

### F44 Impedance, length and matching of tracks (L)

- **Why:** Altium, SIwave, Sigrity and Allegro all have it. vontar-x3-pcb has memory, HDMI and Ethernet, and the S3 boards have USB pairs.
- **Split:** (a) Layers and materials from the board file; "not checked" when they are missing. (b) A small 2D field solver for the cross-section of a track or pair, checked against published formulas and gerber2ems. (c) A table for each net: impedance along its way, length with vias, delay, and difference inside a pair or group. (d) Colours on the 3D board.
- **Files:** new `viewer/src/lines/`, `kicad.js` (stack-up), a worker.
- **Done when:** a 50 ohm microstrip with a known answer is within 3 %. The USB pair of ESP32S3-DEVKIT-MINI and the memory groups of vontar-x3-pcb show their length differences, which agree with KiCad's own net inspector.
- **Needs:** F02.

**Radio and tracks, in eleven steps.** The plan for F44, for antennas and for radio range has steps of its own, R1 to R11. R1 to R5 are built, in `scan/` and `viewer/src/lines/`. (d), the colours on the 3D board, is R10 and open, so F44 is not done.

| Step | What | State |
|---|---|---|
| R1 | Rules for radio modules: copper under the antenna, place on the board | In boardscan |
| R2 | Layers, material and drawn copper from the board file | In boardscan |
| R3 | Impedance of a cross-section from its field | In boardscan |
| R4 | Impedance, length, pairs and plane along each fast net | In boardscan. The simple half of F46 is in it |
| R5 | Lines and parts as a chain, Touchstone files | Lines in boardscan. Parts and reading of files are ready for R9 |
| R6 | openEMS as a separate program (GPL-3.0), proved on a dipole and a patch | Open |
| R7 | A piece cut out of a board, as a model for it | Open |
| R8 | The first antenna on a real board. Uncertain: two calculations of it were 9 % apart | Open |
| R9 | Values for the matching parts, from R8 or a measured `.s1p` | Open |
| R10 | Impedance on the 3D board and in the MCP server | Done ([#102](https://github.com/manupawickramasinghe/labwired-core/pull/102)) |
| R11 | Loss of the antenna in the simulated radio link | Open |

### F45 Supply impedance over frequency (L)

- **Why:** SIwave and Sigrity are bought for this. Small boards fail for the same reason: a missing or badly placed capacitor.
- **Build:** capacitors with resistance and inductance by size, the inductance of vias and planes from simple formulas, the regulator's output as a resistance and inductance, and the curve at each chip against a target. "What if I remove C7?" as a list.
- **How:** FastHenry2's licence is still open (see PHYSICS.md), so formulas come first. Inductance of any shape of copper stays step 5 of that plan.
- **Files:** new `viewer/src/pdn/`, on top of F32.
- **Done when:** a plate with known sides gives the capacitance and first resonance of the textbook. so-dimm-esp32-cm shows its curve, and removing its largest capacitor moves it as calculated by hand.
- **Needs:** F32, F20.

### F46 Tracks over gaps and other causes of interference (M)

- **Why:** SIwave's EMI scanner and Altium's return-path rule look for it. It needs geometry, not a field solver.
- **Build:** rules on the board's shape: a fast track that crosses a gap in the copper below it, that changes layer without a ground via beside it, that runs along the edge, a switching node with a large area, a crystal far from its chip. Fast nets by name, by chip pin or by hand.
- **Files:** new `viewer/src/rules/layout-*.js`, `plane.js`.
- **Done when:** a made-up board with one gap gives one finding at the right place. The list for vontar-x3-pcb and RejsaCAN v6.0 was looked at, and false alarms are explained.
- **Needs:** F40.

### F35 Heat fed back into the circuit (M)

- **Why:** planned in [PHYSICS.md](PHYSICS.md), step 6. Icepak does it with moving air; here still air is the aim.
- **Build:** temperature changes resistance, diode voltage and MOSFET resistance; repeat until it settles. Then a simple enclosure and a heat sink as resistances.
- **Files:** `viewer/src/board-heat.js`, `heat.js`, `own-heat.js`, `circuit.js`.
- **Done when:** the 16 A track of ESPurna v2 settles hotter than without the feedback, by the amount calculated by hand. A regulator that runs away is reported.
- **Needs:** F34.

## Step 7: later

### F18 ATtiny402 and ATtiny816 (M)

- **Why:** Solar_nRF and the three ocreeb modules, five files. The engine has the ATmega4809, whose units are close relatives.
- **Files:** new `configs/chips/attiny402.yaml` and `attiny816.yaml` next to `atmega4809.yaml`, then as in F17.
- **Done when:** a blink program runs on both, and the ocreeb faders module answers on its I2C bus as a peripheral.
- **Needs:** F05 for the ocreeb boards.

### F27 Buses between boards (L)

- **Why:** CAN-USB, stm32-slcan, three RejsaCAN boards, the Leaf bridge and three dataloggers exist to talk to another device. The engine can already join several machines (`examples/gpio-net-two-boards`, `ci-two-c3-link`).
- **Split:** (a) CAN and RS-485 drivers as circuit parts: TJA1051, TJA1055, SN65HVD230, ISO1050, THVD1410, with termination. (b) A partner that sends and answers frames from a list. (c) Two boards in one project. (d) USB-to-serial chips that connect the serial window through the board's own CH340C or CP2102, and its automatic reset.
- **Done when:** RejsaCAN v3.4 reads frames sent by the partner. Without the termination jumper the bus voltage shows it. CAN-USB-STM32 and stm32-slcan exchange a frame in one project.
- **Needs:** F10, F16, F22.

### F28 Mains metering, relays and light (M)

- **Why:** five ESPurna boards have an HLW8012 and a relay, and Solar_nRF has 35 photodiodes.
- **Build:** HLW8012 with its two pulse outputs, a load that can be set (lamp, motor, heater), and photodiodes and small solar cells whose light is a slider.
- **Done when:** ESPurna v0.8 measures a 100 W load within 2 % of the value set. Solar_nRF's array charges its store faster when the light goes up.
- **Needs:** F20, F11.

### F29 SPI devices and audio (M)

- **Why:** the walkie-talkie needs its radio and its sound. LORA-GPS-Tracker, Reflow-Controller and RejsaCAN have other SPI parts. [BACKLOG.md](BACKLOG.md) plans SPI sensors and displays too.
- **Build:** SPI in `board-devices.js` like I2C, with chip select. Then nRF24L01, SX1276, MAX6675, SD card (an image file) and ST7789, most of which the engine has. For sound: a microphone fed from a sound file, and a speaker that writes one.
- **Done when:** the walkie-talkie's program no longer prints "radio not found", and two of them exchange speech from a file.
- **Needs:** F06, F24; F27 (c) for two boards.

### F47 Reflections and crosstalk (L)

- **Why:** Altium's Signal Analyzer and Sigrity show them. It is the last step here, because it needs F44 and driver models.
- **Build:** a loss-free transmission line in the circuit solver, coupled pairs, drivers from IBIS files that the user has, an eye diagram. No statement about DDR4 or PCI Express.
- **Done when:** a line with a wrong termination overshoots by the amount of the textbook formula, and ngspice agrees.
- **Needs:** F30, F44.

### F51 Compare two versions of a board (M)

- **Why:** RejsaCAN has v2.5, v3.4 and v6.0, ESPurna v0.6 to v2.0. "Did this change make anything worse?" is the question before each order.
- **Build:** parts, values, nets and tracks that differ, and the results of F34 and F42 side by side.
- **Done when:** ESPurna v0.7 against v0.8 lists its changed parts, checked by hand.
- **Needs:** F05, F50.

### F53 Schematic beside the board (M)

- **Why:** every production tool links the two. A voltage is easier to understand in the schematic.
- **Build:** the schematic next to the 3D board. A click on a part or net marks it in both, and the voltages of the simulation show on the wires.
- **How:** KiCanvas is MIT and draws KiCad schematics, so it may be built in with its notice.
- **Done when:** a click on R1 in ESPurna v2's schematic marks it on the board and the other way round.
- **Needs:** F03.

### F54 Supply tree (S)

- **Why:** one picture says which regulator feeds what and how much is left. KiPI and kisi show the idea.
- **Build:** a tree from inputs through regulators to loads, with voltage, current, efficiency and headroom from the simulation.
- **Done when:** datalogger 2 shows mains, 5 V, the isolated supplies and 3.3 V in the right order.
- **Needs:** F24.

### F55 Export for other tools (S)

- **Why:** whoever outgrows this tool should not start again.
- **Build:** the circuit as a netlist that ngspice and LTspice run without changes, waveforms as CSV and VCD, copper resistances as a table, S-parameters once F45 exists.
- **Done when:** the exported ESPurna v2 circuit runs in ngspice and gives the same average within 1 %.
- **Needs:** nothing.

## Done

- **F02, F04** — Any KiCad board opens without a known MCU, with smart supply inference and honest empty/unconnected summaries: [#88](https://github.com/manupawickramasinghe/labwired-core/pull/88)
- **F03** — Pin names and types read from sibling `.kicad_sch` files and hierarchical sub-sheets: [#89](https://github.com/manupawickramasinghe/labwired-core/pull/89)
- **F05** — Eagle, Altium, and KiCad 5 format hints in the browser and external `kicad-cli` converter for CLI/MCP: [#90](https://github.com/manupawickramasinghe/labwired-core/pull/90)
- **F06** — `<board>.labwired.json` overrides (chip swap, part value/model/fitted/wiper/jumper, supplies, custom `.subckt`), editor panel, MCP `get_overrides`/`set_override`, and `CH32V203C8 <-> STM32F103C8` / `STM32-BARE` compatibility hints: [#98](https://github.com/manupawickramasinghe/labwired-core/pull/98)
- **F10** — ESP32-S3 in the viewer with separated UART and USB-Serial-JTAG console streams: [#93](https://github.com/manupawickramasinghe/labwired-core/pull/93)
- **F11, F17** — ESP8266, STM32F407VE, RP2040 (with UF2 parser/extractor), nRF52840, and CH32V003J added to the viewer: [#102](https://github.com/manupawickramasinghe/labwired-core/pull/102)
- **F12 (partial), F14 (partial), F15** — ESP32-S2 `drom0` (`0x3F000000`, `4032KB`) + `LABWIRED_ESP32S2_FLASH` CLI fix, ESP32-H2 SVD-verified peripherals including `ASSIST_DEBUG` (`0x600C2074`), ESP32-C6 `lp_timer` audit, and classic ESP32 image header fix (`4 MiB` / `max_chip_rev_full = 0xFFFF`): [#107](https://github.com/manupawickramasinghe/labwired-core/pull/107)
- **F13 (partial)** — CH32V203 `iwdg` watchdog and `bxcan1` added: [#75](https://github.com/manupawickramasinghe/labwired-core/pull/75) (remaining peripherals still planned)
- **F16, F18** — `STM32F105RB`, `ATtiny402`, and `ATtiny816` L0 descriptors (`AvrModel::Attiny816`, 8 embedded `stm32f103/*` descriptors, `validation/bus_proof/*.json`, `NON_KIB_RAM_PARTS`) and viewer entries (15 chips total): [#108](https://github.com/manupawickramasinghe/labwired-core/pull/108)
- **F20, F21, F22, F23, F24** — Declarative JSON parts library (`viewer/parts/{regulators,tvs,semiconductors,passives,power-supplies}.json`, `viewer/src/parts-db.js`), potentiometer 2-resistor divider fix, `AMS1117CD-5.0`, F21 LDOs (`ME2807` supervisor datasheet caveat in `source`), F22 small parts, F23 TVS clamps, and F24 18 averaged power-supply models (switching regs, load switches/ideal diodes, Li-ion/chargers/protection, isolated `HLK-5M05`/`B0505S`): [#97](https://github.com/manupawickramasinghe/labwired-core/pull/97), [#106](https://github.com/manupawickramasinghe/labwired-core/pull/106) (sensors F25, addressable LEDs F26, buses/metering/SPI F27–F29 remain open)
- **F30** — Deterministic pure-Rust Gilbert–Peierls sparse LU solver (`crates/core/src/analog/sparse.rs`) + electrical island decomposition, raising `HARD_MAX_UNKNOWNS` to `4096` (`MAX_UNKNOWNS = 128` default unchanged): [#105](https://github.com/manupawickramasinghe/labwired-core/pull/105)
- **F31** — Spatial geometry indexing, zero-fill-in reduction, and deterministic batched AMG-PCG over CSR typed arrays in `viewer/src/copper-net.js` + caching/progress/cancellation in `copper.worker.js` (`~1.3–1.5 s` on 100×80 mm 40-pad plane, max relative error `3.955e-10`): [#109](https://github.com/manupawickramasinghe/labwired-core/pull/109)
- **F32, F33** — `labwired-spice` AC sweep, Bode plot, sensitivity, noise, `.subckt`, and transmission lines in Rust crate, CLI (`--json`/`--sweep`), MCP tools, and browser WASM UI: [#77](https://github.com/manupawickramasinghe/labwired-core/pull/77), [#91](https://github.com/manupawickramasinghe/labwired-core/pull/91), [#92](https://github.com/manupawickramasinghe/labwired-core/pull/92)
- **F34, F40, F41, F42, F50** — `boardscan` CLI, KiCad ERC/DRC integration, protection rules, current/heat & part-limit checks, firmware run (step 7), HTML/JSON/SARIF reports, Docker image, MCP `scan_board`, skill, and GitHub Action: [#59](https://github.com/manupawickramasinghe/labwired-core/pull/59), [#68](https://github.com/manupawickramasinghe/labwired-core/pull/68), [#69](https://github.com/manupawickramasinghe/labwired-core/pull/69), [#85](https://github.com/manupawickramasinghe/labwired-core/pull/85)
- **F35, F45** — Coupled electro-thermal fixed-point feedback solver with runaway detection (`viewer/src/thermal-feedback.js`, MCP `thermal_feedback`) and complex `Z_PDN(f)` supply impedance analysis (10 kHz–500 MHz, ESL/ESR + via L, anti-resonances, cap-removal ranking in `viewer/src/pdn.js`, `scan/pdn.js`, MCP `pdn_impedance`): [#101](https://github.com/manupawickramasinghe/labwired-core/pull/101)
- **F43** — Exact 2D air clearance and 2-layer obstacle-aware surface creepage around Edge.Cuts milled slots/cutouts and board edges across 5 standards (with non-certification disclaimer) in `viewer/src/creepage.js`, `scan/creepage.js`, and MCP `check_creepage`: [#99](https://github.com/manupawickramasinghe/labwired-core/pull/99)
- **F44 (R1–R6, R10), F46 (partial)** — RF antenna keep-out, fast-track impedance/length/return-path checks (R1–R5) in `boardscan`, GPL-3.0-isolated OpenEMS FDTD container (122 MB headless, microstrip `-22.01 dB` / `49.98 Ω`, quarter-wave stub notch `2.50 GHz` / `-28.80 dB`) and inline SVG S11 report chart, plus 3D track `Z0` overlay and MCP `impedance_map` (R10): [#72](https://github.com/manupawickramasinghe/labwired-core/pull/72), [#94](https://github.com/manupawickramasinghe/labwired-core/pull/94), [#102](https://github.com/manupawickramasinghe/labwired-core/pull/102)
- **F51, F54, F55** — Board diff (`viewer/src/board-diff.js`, `boardscan diff`, MCP `compare_boards`), supply tree (`viewer/src/supply-tree.js`, MCP `supply_tree`), and `.cir` / CSV / IEEE 1364 VCD / copper resistance CSV export (`viewer/src/export.js`, MCP `export_circuit`): [#100](https://github.com/manupawickramasinghe/labwired-core/pull/100)
- **F52, F53** — Recorded firmware tests (`<board>.test.json`, `SessionRecorder`, `npm run test:board`, MCP `run_board_test`/`export_board_test`) and pure-MIT linked `.kicad_sch` SVG view beside the 3D board with live net voltage badges: [#104](https://github.com/manupawickramasinghe/labwired-core/pull/104)
- **Physics & upstream sync** — Regulator reverse-current block ([#73](https://github.com/manupawickramasinghe/labwired-core/pull/73)), 512 unknowns ([#74](https://github.com/manupawickramasinghe/labwired-core/pull/74)), LumenPnP I2C parts ([#76](https://github.com/manupawickramasinghe/labwired-core/pull/76)), op-amp `VMIN`/`VMAX` supply limits ([#87](https://github.com/manupawickramasinghe/labwired-core/pull/87)), Nano 33 BLE Sense 3.3 V ([#95](https://github.com/manupawickramasinghe/labwired-core/pull/95)), and sync with upstream `v0.29.0` ([#86](https://github.com/manupawickramasinghe/labwired-core/pull/86)).
