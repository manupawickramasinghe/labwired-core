# Board viewer

Shows a real board in 3D in the browser, runs a real program on it, and lights its LEDs from its pins.

![The ESP32-C3 SuperMini with its blue LED lit](docs/viewer.jpg)

```sh
cd viewer
npm ci
npm run dev        # open the address it prints
npm test           # board logic
npx playwright install chromium && npm run build && npm run e2e   # the page itself
```

Drag to turn the board, *Turn over* for its other side, scroll to zoom, point at a part to see its name. While a program runs, press and hold the buttons of the board with the mouse or a finger, or reach them with Tab and hold Space.

The start page lists your recent projects, the examples and the boards. Each has its own address, such as `#/espurna-v2` or `#/board/esp32-s3-supermini`. Programs run on the ESP32-C3 and on [a few STM32 and WCH chips](#stm32-and-wch-chips); on the other boards you can look around and set pins by hand. 
## Finding your way

The design and its rules are in [DESIGN.md](../fork/DESIGN.md).

| Place | What is there |
|---|---|
| Menus and toolbar | Everything that can be done. An icon tells its name and key if you point at it. What is not possible now says why |
| Search (Ctrl+K) | Commands, and the parts, nets and pins of the project, by a few letters |
| *Explorer*, left | All parts, nets with their voltage, and pins with their level. Type in the filter to find one. While no program runs, point at a pin to set it by hand |
| *Inspector*, right | *Selection*: everything about what you clicked. *Instruments*: probe and meters. *Controls*: buttons, supply, sensors, displays, LED strips |
| Below the board | *Console*: what the program prints. *Oscilloscope*. *Tables*: temperature and power of the parts, and what the copper of each net loses. *Messages*: voltages beyond a limit, mistakes found in the circuit before it runs, parts that are not simulated with the reason, and how far the estimates go |
| Status bar | State, chip time, how fast the chip runs compared with a real one, the selection, the place of the pointer, and the number of messages |

Click a part, a track or a header pin on the board, or a row in a list: it is selected everywhere, with a frame around the part or the copper of the net in blue.

Drag the edge of a dock to resize it, or double-click it for the usual size. The docks fold away with E, I and C. Sizes, the look (dark, light, or as the device has it) and the recent projects stay on this device. On a narrow screen the docks are tabs under the board. All keys are under *Help > Keys and mouse*, or press `?`.

**Run** starts a real ESP32-C3 program in LabWired's simulator, inside the page. Its serial output appears as it is sent, and its pins drive the LEDs. *Slow motion* makes fast programs visible. Without a program running, you can set the pins by hand.

### Results on the board

*Results* chooses what the board shows, one thing at a time:

| Result | Shows | For |
|---|---|---|
| Temperature of the board | How warm each place gets | KiCad boards |
| Heat flow | The same, with arrows where the heat goes | KiCad boards |
| Temperature of the parts | How warm each part gets by its own power, from datasheet figures | Boards with a circuit |
| Heat of the parts | The power that each part turns into heat | Boards with a circuit |
| Current density | How much current the copper carries for its size | KiCad boards |
| Current flow | The same, with arrows from plus to minus | KiCad boards |
| Voltage drop | What is lost on the way through the copper | KiCad boards |

The title says what is shown and when, and the info button what it rests on. The legend has round values; a mark shows the value under the pointer. *Range* sets its ends by hand, colours in steps, and the temperature of the air. Two flags show the highest and the lowest place.

**Why two temperatures?** They answer two questions and can differ by tens of degrees. The temperature of the board adds up the heat of all parts and of the copper, and shows the warmest spot. The figure of a part knows only its own heat, in free air. For the relay of the ESPurna board with a heater of 4 A on, the board gets 85 °C at its warmest spot under the relay and about 60 °C on average there, while the relay by itself would be at about 50 °C. The board map also lets all heat of a part leave through the board, and none from the part itself, so under tall parts such as a relay it is on the high side. The MCP server gives both for each part, and its tests take the higher one.

## Running your own program

Press **Open file…** (Ctrl+O) or drop the file on the page. It never leaves your browser.

| Made with | Open this file |
|---|---|
| Arduino IDE (ESP32 core 3) | Sketch > Export Compiled Binary, then the file ending in `.merged.bin` |
| ESP-IDF | Run `idf.py merge-bin`, then `build/merged-binary.bin` |
| Zephyr | `build/zephyr/zephyr.bin`, if it was built without MCUboot. Its start-up was seen to work, no more than that |
| No operating system | The `.elf` file |

It has to be built for the ESP32-C3. ESP-IDF and Arduino programs start from Espressif's own boot ROM, which takes about a quarter of a second of chip time, or some seconds here.

Without a circuit, only the chip and the two buttons of the ESP32-C3 SuperMini are simulated. *BOOT* pulls GPIO9 low. *RST* stops the chip as long as you hold it, and then starts it afresh. Holding BOOT during a reset does not start the chip's download mode here. A pin that nothing drives reads low, so a button that needs an outside pull-up looks pressed, and the analog inputs give fixed values. The next section adds a circuit.

## STM32 and WCH chips

Besides the ESP32-C3, your own program, circuit or KiCad board can use one of these:

| Chip | Known from | Pins |
|---|---|---|
| STM32F103C8 | Blue Pill | PA0 to PA15, PB0 to PB15, PC13 to PC15 |
| STM32F401CC and CE | Black Pill | The same without PB11 |
| CH32V203C8 | WCH, RISC-V | PA0 to PA15, PB0 to PB15, PC13 to PC15, PD0, PD1 |
| CH32V003F4 | WCH, about ten cents | PA1, PA2, PC0 to PC7, PD0 to PD7 |

*Blue Pill* and *CH32V003* on the start page are examples. Open an `.elf`, `.hex` or `.bin` file: a program goes to the chip it was built for. A `.bin` for a CH32V does not say which one, so open its board or circuit first.

- **A circuit** says its chip in a line such as `* chip STM32F103C8`, and calls pins by their names, `PA5`.
- **A KiCad board** connects by the names that KiCad gives the pads of the symbol, never by pad numbers.

Pins have pull resistors and a drive strength from the datasheets: 40 kohm (45 kohm on the CH32V003), and 50 ohm for an output. That is the worst case that the makers guarantee, 0.4 V lost at 8 mA; PC13 to PC15 of the STM32 are weaker, 133 ohm. ADC pins measure the circuit.

Not simulated for these chips yet: their own current, a reset by a low supply, a warning about too much voltage on a pin, a supply other than 3.3 V, NRST and BOOT0 as pins, and sensors and displays on the board. The import from GitHub looks for ESP32-C3 projects only. A program runs slower than life: roughly 5 million clock cycles a second on a desktop computer, while the chips run 48 to 144 million.

## Importing a project from GitHub

On the start page, under **Import from GitHub**, paste a link to a public repository with a KiCad board, and a second one if the program is somewhere else. `owner/repository` is enough, and a link to a branch, a folder or a file works too. If there is one board and one program for the ESP32-C3, they open by themselves. If there are more, you choose. The page looks into up to 8 boards and offers those with an ESP32-C3 first.

![Choosing a board and a program from two repositories](docs/import.jpg)

- **A program is recognised by its contents**, not by its name. If a repository holds what a PlatformIO or ESP-IDF build leaves behind, the page joins the bootloader, the partition table and the app into the one file that the chip needs.
- **Source code is not compiled here.** The page says what kind of project it is and shows the commands that make the right file on your own computer, with the Docker images of ESP-IDF and ESPHome, PlatformIO or arduino-cli. Then open that file, and the board that was found is kept. These commands run the project's own build scripts, so use them only for a project that you trust.
- **Files of a release** are listed as links. GitHub does not let other pages read them, so you download and open them yourself.
- **The address can be shared.** It names the files and their exact commit, such as `#/import?hw=owner/repo/board.kicad_pcb@<commit>&fw=…`, so it opens the same files later. If you change the circuit, it is your own project and has no such address.
- **A `.zip` or a folder** from your computer works the same way, also for a private project. Nothing of it leaves your browser.

What leaves your browser: requests to `api.github.com` for the list of files and releases, and to `raw.githubusercontent.com` for the files themselves. They name the repository and nothing about you, but GitHub sees your IP address, as when you visit its site. The page sends nothing else, and asks nothing before you press *Import* or open such an address.

Limits: GitHub answers 60 questions an hour without an account, and an import takes two or three for each repository. An address that names the files takes none. Of many programs, only the 24 likeliest are looked into. Files kept in Git LFS, boards over 64 MB and private repositories have to come from your computer.

## Your own circuit

Press **New circuit…** on the start page or in the *File* menu, or open a `.cir`, `.ckt`, `.net`, `.sp`, `.spi` or `.spice` file. Open a circuit and a program together, or one after the other. *Edit circuit* changes the circuit as text, and saves it to a file.

![A blink signal and the same signal after a filter](docs/own-circuit.jpg)

It is a SPICE circuit, one part a line. The page connects it to the chip:

| In the circuit | Means |
|---|---|
| A node `GPIO8` | Pin GPIO8 of the chip. GPIO0 to 4 are also analog inputs |
| A node `3V3` (also `+3V3`, `V33`) | The chip's supply. Below about 2.51 V the chip is held in reset |
| Node `0` or `GND` | Ground |
| `* pin GPIO8 = RELAY` | For other node names. If a circuit has such lines, only they count |
| `* pin EN = RESET` | The chip's enable pin. Below a quarter of the supply it switches the chip off, and above three quarters the chip starts from its boot ROM. It needs a pull-up resistor in the circuit |
| `* device U2 = bme280 sda=GPIO6 scl=GPIO7 address=0x76` | A sensor or display on the I2C bus. Without an address it has its usual one |
| `* leds D1 D2 D3 = ws2812 data=GPIO8` | A chain of [LEDs with a chip inside](#led-strips), the first one first |
| `S1 GPIO9 0 press_BOOT ron=0.05 roff=1e9` | A button *Press BOOT* on the page |
| `S2 a b heavy_load ron=10 roff=1e9` | A switch *heavy_load* that stays on until the next click |
| `V2 a b 0` | A wire whose current you can measure |
| `V3 a b DC 0 TRNOISE(5m 20u 0 0)` | Noise of 5 mV RMS, with a new value every 20 µs |
| `.tran 20u` | The time between two calculations: 1 to 100 µs, else 10 µs |

A pin drives through a resistance and takes its current from the supply node, so a weak supply sags. The resistance is worked out from the ESP32-C3 datasheet for the strength each pin starts with: 68 ohm for GPIO2 to 5, 17 ohm for GPIO18 and 19, and 34 ohm for the others. A program that sets another strength is not followed. The internal pull resistors are 45 kohm, the datasheet's typical value.

**From a KiCad board.** Open the `.kicad_pcb` file of a board with an ESP32-C3. The page reads the parts, their values and what they are connected to, and turns them into such a circuit. The pins of the chip connect by themselves. The editor then lists the parts that are *not* simulated, with the reason, and you add what is plugged in from outside, such as `VMAINS LINE NEUTRAL SIN(0 325 50)`.

**Which pin is which.** The names of the pins in the board file decide. Many files have none. Then the page goes by the pad numbers of the XIAO ESP32-C3, the ESP32-C3-WROOM-02, the ESP32-C3-MINI-1 and the bare chip, from the makers' own tables (named in `src/kicad-chip.js`), but only if ground is where the table has it and no name says otherwise. A SuperMini is numbered in many ways. Ground and 3.3 V show how the row with GPIO0 to GPIO4 runs, and for the row with GPIO5 to GPIO21 the board file has to name at least one of its pins. A pin that is not certain stays unconnected.

The value of a part says which chip it is, not its footprint. Files of KiCad 5 have to be opened and saved in a newer KiCad first.

It knows resistors, capacitors, coils, ferrite beads, fuses, push buttons, common diodes, LEDs and small transistors, and AMS1117, MCP1700, MCP6001, BAV199DW, ACS712, HLK-PM01 and SRD-05VDC. Anything else is left out and listed, never guessed. To teach it a part, add it to `src/kicad-parts.js`. Part models are typical values from datasheets, not the makers' own models. The tracks count as perfect wires until you ask for their [copper](#the-copper).

The board itself is shown in 3D: its real outline, holes, tracks, pads and lettering on both sides. Vias lie under the solder mask, unless the file says otherwise, and the mask, the lettering and the pads have the colours that the file asks the board house for (green, white and gold if it does not). Point at a part for its name. Parts that are not fitted are not shown.

**Its parts** look like the real ones, in their true size:

1. **CAD models** of 406 common packages, from [KiCad's own library](../models3d/parts/README.md) (CC BY-SA 4.0). The page takes the model that the file names, with its shift and turn, or finds one by the name of the footprint: KiCad's old and new names, those of IPC-7351 and EasyEDA, or only a size such as `0603`. Then it compares the pads. A model whose leads would not stand on them is turned, or not used. A tested limit: in KiCad's own footprints each lead is on its pad or at most 0.15 mm beside it.
2. **A package built from its own pads and outline** for every other footprint: leads, metal ends, pins, a shield or a shell. Its outline is that of the file, but its height is only the usual one for such a part, because a footprint does not say it.
3. **Nothing** for test points, mounting holes, marks and pads for wires.

The text on a part is its value from the file, and on resistors and coils the usual three-digit code (`331` for 330 ohm). It is not a photograph: the real part may say something else, or nothing. If a model file cannot be loaded, the part is built from its pads.

![The ESPurna-H v2 board, opened from its KiCad file, with its heater on](docs/own-board.jpg)

**Its LEDs, buttons and temperatures.**

![A small KiCad board with three lit LEDs and a button held down](docs/own-parts.jpg)

- **LEDs** light from the simulated current through them, not from a pin, so an LED the wrong way round stays dark. *Controls* shows the current. The colour comes from a word such as *red* in the value, a colour field, the footprint or the description; otherwise the LED is white, and the page says that its colour is not known. The brightness follows the average current since the last picture, so fast PWM looks dim. 20 mA is full brightness, and the curve below that is a choice for the screen, not a measurement. Plain RGB LEDs with four pins stay dark; LEDs with a chip inside have [their own part](#led-strips).
- **Push buttons** (`SW1`) can be pressed and held on the 3D board, or clicked under *Controls*. A button between `EN` and ground resets the chip if the board has a pull-up resistor on EN.
- **Results > Temperature of the parts** colours a part by its estimated temperature. The power comes from the simulated voltage and current; the degrees per watt come from datasheets, listed in [own-heat.js](src/own-heat.js). It knows chip resistors from 0402 to 2512, LEDs in 0603, diodes in SOD-123 and SMA, AMS1117, MCP1700, the coil of the SRD-05VDC relay and ACS712. For the chip, and for LEDs and diodes of other sizes, only the power is shown. Transistors, fuses, capacitors and all other parts stay grey, because their losses are not known.

**Its sensors and displays.**

![A display and sensors on a small KiCad board, read by a real program](docs/board-sensors.jpg)

The page follows SDA and SCL of a known part through the nets of the board to the pins of the chip, also through a small resistor, reads its address from its address pin, and adds LabWired's model of it. It writes that as a line in the circuit, where you can change it. *Sensors and displays* has a control for every measured value and the picture of each display, which is also on the part in 3D. Which way up the picture is there is taken from the way the part is turned.

- **Known:** BME280, BMP280, BME680, SHT30, SHT31, SHT4x, AHT20, DHT20, SCD40, SCD41, SGP40, SGP41, SPS30, ENS160, MPU-6050, MPU-9250, ICM-42688, ICM-20948, BMI160, BMI270, BNO055, ADXL345, BH1750, VEML7700, TSL2591, VL53L0X, MLX90614, AS5600, DS3231, TMP117, and displays with SSD1306, SSD1309 or SH1107. With real programs, seven of them were tested: BME280, SCD41, SGP41, SPS30, VEML7700, MLX90614 and SSD1306.
- **What fails here as on the real board:** SDA and SCL swapped, connected to other pins than the program uses, or another address. The program does not find the part.
- **What the simulator cannot notice:** missing pull-up resistors, a part without supply, and a short on the bus. The page says when it finds no pull-up resistor on SDA or SCL.
- **Not simulated:** parts connected by SPI, also LEDs with a clock line such as APA102; and parts without a model, such as LIS3DH and SHTC3. They stay in the list of parts that are not simulated, with the reason.

The *Console* shows UART0, and also what a program says only on the chip's own USB port, as most Arduino sketches for small ESP32-C3 boards do.

The ESPurna-H v2 board opened this way gives the same readings as the circuit drawn by hand, within 1 %. A test checks this with the board's real file and firmware.

**Noise.** A sensor or a supply is never perfectly still. Put a noise source in its wire:

```
V1 sensor 0 1.65
V2 GPIO3 sensor DC 0 TRNOISE(5m 20u 0 0)
```

The two numbers are how strong the noise is, as an RMS value in volts, and the time between two random values. Datasheets often give noise *peak to peak*: divide that by 6.6. The time has to be at least that of `.tran`. Only even (white) noise is simulated, so the last two numbers must be 0. The noise is the same in every run, so a result can be repeated.

To switch it off and on from the page, let a switch called `quiet` cut it: the page then has a button *Sensor noise*.

```
V1 sensor 0 1.65
V2 noisy sensor DC 0 TRNOISE(5m 20u 0 0)
S1 noisy GPIO3 quiet ron=1e12 roff=1
S2 sensor GPIO3 quiet ron=1 roff=1e12
```

An ACS712 from a KiCad board comes with the typical noise from its datasheet. The other parts have none.

### LED strips

![Eight WS2812 LEDs on a small board show the colours of a rainbow](docs/led-strip.jpg)

WS2812, WS2811, WS2813, WS2815, SK6805 and SK6812 ("NeoPixel") have a chip inside and get their colours over one wire. The page follows that wire from a pin of the ESP32-C3 to the first LED and on from each output to the next input, also through a resistor of up to 1 kohm. *LED strips* shows the colours, and so do the LEDs on the 3D board. *Rainbow on eight WS2812 LEDs* on the start page is an example.

The program really sends the bits: the RMT unit of the chip makes pulses of 0.4 and 0.8 µs, and the LEDs tell a 0 from a 1 by their length. So pulses that are too long, or a chain on another pin than the program uses, go wrong here too.

- **SK6812 with white** is known by *RGBW* in its name, or a *W* after SK6812.
- **Not simulated:** the current of these LEDs, their supply, and whether 3.3 V is enough for the data input of an LED on 5 V. The datasheet of the WS2812B wants 0.7 times its supply, which is 3.5 V.
- Two LEDs on the same wire would show the same: only the first is simulated.
- This works with the ESP32-C3 only for now.

### Probing the board

Press **Probe** (or P) and touch the 3D board as with a multimeter. Under the pointer you see the net, what is there, and its voltage. A click places the red lead, Shift and a click the black one; without it, everything is measured against ground. Drag still turns the board, and Escape puts the probe away.

| Red lead on | Shows |
|---|---|
| A pad | Voltage, and the current into that pad of the part |
| A track | Voltage, and the current through that track with its density |
| A filled area | Voltage, and the current density at that place |
| A header pin of a ready-made 3D model | Voltage only. These models have no copper data |

Currents are RMS values over the last period, from the same calculation as [the copper](#the-copper). The current of a single via is not worked out. If the simulator does not show the current of a part on the net, the panel names that part. A net counts as one point, so between two places on it the probe shows 0 V.

### Current flow

**Results > Current flow** shows the copper of a KiCad board with arrows that run the way the current goes, from plus to minus. Colours show the density, and larger, faster arrows a denser current. *Current density* shows the colours alone, and *Voltage drop* colours each net by how much is lost since its highest place. Turn the board over for the other side; inner layers count, but cannot be seen. The highest value is the average over a whole track, or over a straight cut across an area. Next to a pad single places can show more; the legend says so.

Current that never turns is shown as its average. Alternating current is shown at the moment when it is strongest, the same moment for all nets. A net on which some current is not known has no arrows; the *Copper* list says why. If your device asks for less motion, the arrows stand still.

### Heat flow

**Results > Heat flow** colours a KiCad board by its temperature, with lines of equal temperature and arrows that show where the heat goes; *Temperature of the board* is the same without arrows. The parts turn to glass, so that the place stays visible. The title gives the power that was counted and the parts that are missing because their power is not known.

The board counts as one layer of cells, at most 120 along its longer side. Heat flows between them through the copper of all layers (390 W/(m K)) and the glass fibre (0.3), and leaves on both sides to the air: 10 W for each m² and degree in still air, 25 in a light draught. These are usual round figures. The heat comes from the parts and from the losses in the copper.

What it does not know: a case, a heat sink, other warm things nearby, and parts that give their heat to the air by themselves, which would make the board cooler. It shows the state after some minutes, not the way there. The *Temperature* list and the result *Temperature of the parts* are another estimate, of the parts themselves, with figures from datasheets that already contain a board. The two are not added up. Neither has been compared with a measured board.

### The copper

For a board from a KiCad file, *Tables* lists what its tracks, vias and filled areas resist, and while a program runs also the voltage and power they lose. Choose *Results > Current density* to see where the current is: the parts step aside, and the copper takes the colour of its current for each mm² of its cross-section.

![The copper of the ESPurna-H v2 board with a 4 A heater on](docs/copper.jpg)

| | How it is worked out |
|---|---|
| Tracks and arcs | Length over width and thickness, in copper at 20 °C (1.724 µΩ cm). The thickness is that of the board's stackup, or 35 µm if the file has none, and the page says so |
| Vias | A tube 20 µm thick, as long as the board between two layers |
| Filled areas | The polygons saved in the file, on a grid of squares of 0.1 mm, or larger ones for a large area. On the ground area of the ESPurna board, with squares of 0.16 mm, that is within 7 % of a grid four times as dense. An area that is not filled in the file is reported, not guessed: press B in KiCad and save |
| Pads | Perfect conductors, and so is the copper under them. Pads of one part on one net count as joined inside the part, except in a connector or a part that is not simulated |
| Currents | From the simulator for sources, coils and diodes, from the voltage for resistors and capacitors, and otherwise because the currents at a node add up to zero. A net with a current that does not follow says so |
| What you added to the circuit | Counts as on the connector of the net: the first line on its first pin, the next on its next |
| Warming | IPC-2221, for the place with the most current for its size. A rule of thumb for one long track in still air: a short narrow place stays cooler, two warm layers above each other get warmer |

*Put this copper into the circuit* adds the resistances to the simulation from the next start. The simulator solves at most 128 unknowns, and each part on a net costs one, so only nets that have lost 1 mV or more so far go in, the largest loss first, as long as there is room. The page names them. So run the program once with everything switched on, tick the box and press *Restart*.

Checked against hand calculations: a track, two side by side, a via, a square sheet, the published 0.559 squares for the corner of an L, and the path of the load current through the ESPurna-H v2 board, plug to sensor to relay to plug and back. At 16 A that path loses 0.74 W both ways; its four parts agree within 8 %.

Left out: solder on the copper, warm copper (0.4 % more for each degree), etching, the skin effect, parts and their contacts, and the way current spreads inside a pad, a via or a wide track where a narrow one meets it. None of this shows that a board is safe on mains.

**The chip's own current** flows from the supply node too, so you can see whether a regulator, cable or capacitor is good enough. The ammeter calls it *The chip*. *Wi-Fi burst* adds what the radio takes while it sends. Try this circuit with an ESP-IDF or Arduino program: the burst resets the chip. Then add `C1 3V3 0 1000u ic=3.2`, and it survives.

```
V1 battery 0 3.3
R1 battery 3V3 3
R2 GPIO8 0 1meg
```

| | Current at 3.3 V | From the ESP32-C3 datasheet v2.5 |
|---|---|---|
| The processor runs | 28 mA | Table 5-8, 160 MHz, all peripherals on |
| It waits for an interrupt (`wfi`) | 21 mA | Table 5-8, "CPU is idle" |
| Wi-Fi burst, 1 ms | 335 mA more | Table 5-7, 802.11b at 21 dBm, the highest of all |
| Below the reset voltage | 1 µA | Table 5-9, switched off |

The current follows the program: the simulator counts for how long the processor ran and waited in each calculation step, and takes the average. A program that waits half of the time draws (28 + 21) / 2 = 24.5 mA. FreeRTOS lets the processor wait whenever no task has work, so an ESP-IDF or Arduino program that only sits in `delay()` draws about 21 mA.

It is an estimate:

- The simulator does not model light sleep, deep sleep or a changed processor clock, so they do not lower the current. The processor always runs at 160 MHz here.
- The figures are for all peripherals switched on. What a program switches off makes no difference.
- The button stands in for the radio, which is not simulated.

**Too much voltage.** If the circuit puts more than 3.6 V or less than -0.3 V on the chip's supply or on a connected pin, a warning appears above the board, and *Messages* names the pin, the voltage and for how long. It stays until the program starts again. This also works for KiCad boards and for the ESPurna project.

![The warning about 5 V on GPIO3](docs/too-much-voltage.jpg)

- The limits come from the ESP32-C3 datasheet v2.5: Table 5-1 for the supply. That table has no line for the other pins, so they get Table 5-4's limit for an input: 0.3 V above the supply, which is 3.6 V for a chip on 3.3 V. With a lower supply the real limit is lower too, and that is not checked.
- The voltage must be too high for three calculation steps in a row, 30 µs at the usual 10 µs. A wrong value of the calculation lasts one step, and ringing changes sides at every step. A real spike shorter than that can harm a chip too, but is not reported.
- Protection inside the chip is not simulated. A weak source, such as 5 V through 100 kohm, shows its full 5 V here.

Limits:

- The parts are [those of LabWired's own solver](../crates/core/src/analog/netlist.rs). `.subckt` and `.include` need ngspice, which only the command line has. The page says which line is the problem.
- At most 128 unknowns: nodes, plus voltage sources and coils.
- When the supply returns, a program from a bare `.elf` file is loaded and started again by the simulator. On a real chip such a program needs a boot loader for that. Settings of the chip's timers and other units survive the restart here, unlike on a real chip.

## Circuits

**ESPurna v2** on the start page runs firmware and circuit together: the solver and the chip advance side by side, 20 µs at a time. The firmware prints what *it* measures, and the instruments show what the circuit does, so you can compare. See [its folder](projects/espurna-v2/README.md).

**Instruments.** Add as many voltmeters and ammeters as you like. A voltmeter has a red and a black lead to put on any two points, and reads AC (RMS), DC (average) or peak to peak, with the lowest, highest and average value since the start. The meters are ideal: they don't load the circuit.

**Oscilloscope.** Up to four channels, each with its own scale, 50 µs to 20 ms per division, and a trigger on a rising or falling edge. *Cursors* measures time and value between two places, *Freeze* holds the picture while the program goes on, and *CSV* and *PNG* save what is on the screen. Under each channel are peak to peak, mean, RMS, frequency and duty. In most projects there is a sample every 20 µs, so nothing faster than about 10 kHz has its true shape.

![Instruments on the ESPurna circuit](docs/instruments.jpg)

**Supply.** Set the 3.3 V rail yourself, or let it dip to 2.2 V for 5 ms. Below about 2.51 V, the level that ESP-IDF sets by default, the chip is held in reset and its pins let go, so the relay drops out. When the voltage is back, the chip starts again from its boot ROM.

![The chip held in reset](docs/supply.jpg)

**Sensor noise.** The current sensor has the typical noise of its datasheet. With the heater off, the firmware therefore prints about 0.02 A instead of 0.000 A, much as a real board would. The button *Sensor noise* takes it away.

**Temperature.** For four parts of the ESPurna board, the page works out the power from the running circuit and the datasheets, and from that the temperature the part settles at. Set the air temperature yourself, in *Tables* or at the legend. The figures and their sources are in [heat.js](projects/espurna-v2/heat.js). They are estimates: "or more" means that a cause of heat has no figure, or that the figure is for a board that cools better. The parts don't warm each other. Choose *Results > Temperature of the parts* to see them as colours; parts without a figure stay grey. Your own KiCad board has the same view.

![Heat view](docs/heat.jpg)

A press of the wall button lasts 80 ms on the chip's clock, however long you click, because the chip runs slower than life.

| File | Job |
|---|---|
| `src/board.js` | What the board does: pin levels in, lit LEDs out. No drawing |
| `src/scene.js` | Draws the board with [three.js](https://threejs.org). Told which LEDs are lit |
| `src/machine.js` | One simulated chip: run it, then see what it printed and which pins changed |
| `src/engine.worker.js` | Runs the chip off the page's own thread, at the chosen speed |
| `src/programs.js` | The example, and files that people open |
| `src/circuit.js` | Reads a circuit file and connects it to the chip's pins |
| `src/kicad.js`, `src/kicad-parts.js`, `src/sexpr.js` | Turn a KiCad board into a circuit |
| `src/kicad-chip.js` | Finds the ESP32-C3 on a KiCad board, and which pin is behind which pad |
| `src/kicad-shape.js`, `src/kicad-draw.js`, `src/board-face.js`, `src/kicad-model.js` | Turn a KiCad board into a 3D model |
| `src/part-models.js` | Finds the CAD model for a footprint and lays it on the pads. No drawing, so it is easy to test |
| `src/part-library.js`, `src/part-build.js`, `src/part-marks.js` | Load CAD models when a board needs them, build packages from pads, and write on parts |
| `src/materials.js` | What gold, tin, plastic and solder mask look like, and the light of the studio |
| `src/view-aids.js` | A cross of axes and a scale to lay over the 3D view |
| `src/own-board.js`, `src/own-heat.js` | What the LEDs, buttons and warm parts of a KiCad board are |
| `src/board-devices.js` | Finds the sensors and displays of a board, and their place on the I2C bus |
| `src/display.js` | Draws the picture of a display |
| `src/press.js` | Which buttons of the 3D board can be pressed, and what a press does |
| `src/kicad-copper.js`, `src/copper-net.js`, `src/plane.js` | Read the copper of a KiCad board, and work out its resistance between pads |
| `src/copper-loss.js`, `src/copper.worker.js` | What currents lose in the copper, off the page's own thread |
| `src/copper-circuit.js` | Which current flows into which pad, and the circuit with the copper in it |
| `src/copper-panel.js` | The list of nets in *Tables*, and questions about the copper |
| `src/firmware.js` | Tells what kind of file it is, or what to do instead. Joins the parts of a program |
| `src/import.js` | The import on the start page |
| `src/github.js` | Checks links and addresses, and gets files from public repositories |
| `src/files.js` | The same for a `.zip` or a folder |
| `src/candidates.js` | Finds the boards, the programs and the source code in a list of files |
| `src/instruments.js`, `src/trend.js` | The meters |
| `src/oscilloscope.js`, `src/scope-maths.js` | The oscilloscope |
| `src/limits.js` | Finds voltages that a real chip could not take |
| `src/supply.js` | What the supply does to the chip, in words |
| `src/heat.js` | Where part temperatures settle, from their power |
| `src/waves.js` | The circuit's last 100 ms, and what a meter and a scope show for it |
| `src/serial.js` | Removes terminal colour codes from the serial text |
| `src/start.js` | The shell: start page, menus, dialogs, keys. Loads the rest when a project is opened |
| `src/main.js` | The workbench: joins the board, the program and the instruments |
| `src/actions.js`, `src/commands.js` | The table of all commands, and how they are run |
| `src/controls.js`, `src/menu.js`, `src/search.js`, `src/docks.js` | Buttons, menus, the search and the docks. They only run commands |
| `src/contents.js`, `src/explorer.js` | The parts, nets and pins of a project, and the Explorer |
| `src/selection.js`, `src/inspector.js`, `src/highlight.js` | What is selected, what is known about it, and how the board shows it |
| `src/controls-panel.js`, `src/presses.js` | The Controls tab, and the buttons of the 3D board |
| `src/results.js`, `src/result-kinds.js`, `src/legend.js`, `src/flags.js`, `src/colour-scales.js` | One result at a time: its numbers, its names, its legend, the highest and lowest value, its colours |
| `src/messages.js`, `src/messages-panel.js`, `src/check-circuit.js`, `src/explain.js` | The list of messages, mistakes in a circuit, and the longer explanations |
| `src/pin-names.js` | The names of the header pins next to their pads |
| `src/pace.js`, `src/levels.js` | How fast the chip runs, and the voltage of every net |
| `src/page-state.js` | What the page shows, as plain data |
| `src/settings.js` | Choices kept on the device |
| `src/icons.js`, `src/css/`, `src/fonts/` | Icons, styles and IBM Plex (OFL, see its licence there) |

## For AI agents

An agent can do the same as a person, with the same words. [AGENTS.md](AGENTS.md) is its guide, with a whole session and real answers.

- **Without a browser:** [mcp/](mcp/README.md) has a small MCP server with the same simulator. An agent such as Claude Code opens a board and a program with it, asks what is on it, looks for mistakes, runs and probes it, sees pictures of heat and current, and gets *pass*, *fail* or *not checked* for its tests. It runs on your computer, without an account and without the network.
- **In the browser:** `window.labwired` on the page lists and runs the commands of the page, tells what it shows as plain JSON, and waits for text, time or a reading. `llms.txt` next to the page says so.

| File | Job |
|---|---|
| `src/agent-api.js` | `window.labwired`, and the shape of the page's state |
| `src/schema.js` | Checks what an agent sends, and says what is wrong in sentences |
| `mcp/server.js`, `mcp/protocol.js` | Start the MCP server, and speak MCP |
| `mcp/session.js`, `mcp/examples.js` | One open project, run in Node, and the projects that come with it |
| `mcp/tools.js`, `mcp/checks.js` | What each tool takes and answers, and the tests |
| `mcp/board-info.js`, `mcp/problems.js` | What is on a board, and the plain checks before running |
| `mcp/results.js` | Heat and current on the board, in numbers and to paint |
| `mcp/picture.js`, `mcp/png.js` | A flat picture of the board, without a browser |
| `mcp/guide.js` | The guide, prompts and resources |

## The simulator engine

The engine is LabWired's Rust simulator, built for the browser. Without it the board still shows and the pins work by hand, but programs do not run.

The quick way takes it from the newest release, a download of 13 MB, and checks it against the release's SHA-256:

```sh
npm run fetch-engine            # or a certain one: npm run fetch-engine 0.2.0
npm run test:engine             # runs real programs in it
```

If you change the Rust code, or need something newer than the release, `./build-engine.sh` builds it into `viewer/public/engine`. That takes several GB of memory.

Boards come from [`models3d`](../models3d/README.md).
