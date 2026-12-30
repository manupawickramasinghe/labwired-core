# For AI agents that use the simulator

You can open a KiCad board or a circuit with an ESP32-C3, an STM32 or a CH32V, run its real program, press its buttons, measure, and look at heat and current. There are two ways, with the same words for the same things:

| | How | Guide |
|---|---|---|
| Without a browser | The MCP server: `node viewer/mcp/server.js --root FOLDER` | [Setting it up](mcp/README.md#setting-it-up), then the steps below |
| In the browser | `window.labwired` on the page | [In the browser](#in-the-browser) |

This page is for agents that *use* the simulator. To change its code, read [fork/DESIGN.md](../fork/DESIGN.md) and [README.md](README.md).

## The way to work

| Step | Tool | What you learn |
|---|---|---|
| 1. Open | `open_project` with `board` or `circuit` and `firmware`, or `{"example":"blue-pill"}` | Whether it takes the files, and what is not simulated |
| 2. Describe | `describe`; `list_parts` and `list_nets` with a `filter` for more | What is on each pin of the chip, and the names to use later |
| 3. Find problems | `find_problems` | Mistakes that can be seen without running |
| 4. Run | `run` with `ms`, and `until_text` to stop when the program has started | What the program prints |
| 5. Measure | `measure`, `probe`, `waveform`, `pins`, `strips`; act with `press`, `set_control`, `set_sensor`, and run again | Voltages, currents and signals |
| 6. Analyse | `result` for numbers, `picture` to see where | Heat and current in the copper |
| 7. Check | `check` with limits that you chose before | *pass*, *fail* or *not checked* |

**A KiCad board is not finished before `scan_board` has looked at it.** It needs no open project. Repair every fault and scan again. Tell the person everything that is *not checked*, and never hide a fault with `ignore`.

- Everything stands still between two calls. After `press`, `set_control` or `set_sensor`, call `run`, or the program has no time to react.
- The chip runs slower than real time: 100 ms can take some seconds. A call stops after 50 seconds, and `finished` is then `false`. Call `run` again, it goes on from there.
- An ESP-IDF or Arduino program needs about 300 ms to start. A program without an operating system starts at once.
- A net at 0 V often means that nothing feeds the board. Open it again with a line for the plug in `add`, such as `VPLUG VBUS 0 5`. `open_project` says which supply is missing.
- Names of nets, nodes, pins and pads all work in `measure`: `+3V3`, `GPIO4`, `R1.1`. Mains reads about 0 V in `dc`, so use `ac`.
- A short peak does not show in an average. The modes `min` and `max` look at every step since the start, or since a time in `since`, and say when it was. After a relay or motor was switched off, test its transistor with `max`.
- Heat uses the average power of the last 0.2 s, as if it went on for minutes. For an LED that blinks slowly, it matters when you ask.
- An error says what to do next. The tool `help` has this guide and more, by topic.

## Rules for an honest answer

1. *Not checked*, `null` and *not simulated* mean that the simulator cannot tell. Report them as that, never as a pass, and never as zero.
2. Say which parts were not simulated if they are on a net that you measured. The tools name them.
3. Heat, copper losses and the chip's current are estimates. Say so when you give the numbers.
4. "Nothing found" by `find_problems` means that seven plain rules found nothing.
5. A simulation does not show that a real board works, and never that a board is safe on mains.

## A whole session

The example board has an STM32F103C8 that blinks a red LED on PA5. These are the real answers, shortened at `…`.

`open_project` `{"example":"blue-pill"}`

```
Opened, with the chip STM32F103C8. Pins that are connected: PA5 (LED).
Nodes: LED, LED_A, +3V3. The names of the nets on the board work too.
Currents can be measured in the wires D1, V3V3.
NOT simulated: J1 3V3 supply (connector: add what is plugged in here).
…
```

`describe` `{}`

```
Blue Pill example: a board of 26 x 26 mm with U1, STM32F103C8. 4 of 5 parts are simulated.
Pins of the chip:
- 3V3: net +3V3, with J1 3V3 supply, C1 100n
- PA5: net LED, with R1 330
LEDs: D1 (red).
…
```

`find_problems` `{}`

```
Nothing found.
Looked for: LEDs without a resistor, pull-up resistors of the I2C bus, enable and boot pins, too much voltage on a pin, data level of WS2812 LEDs, parts without a supply, values and part numbers.
Not checked:
- too much voltage on a pin: what the pins of the STM32F103C8 can take is not known here
…
```

`run` `{"ms":500,"until_text":"LED ON"}`, then `run` `{"ms":20}` so that there is something to measure

```
"LED ON" was printed.
The chip has run 5 ms.
…
```

`measure` `{"red":"PA5"}`, `measure` `{"wire":"D1"}` and `probe` `{"pad":"D1.2"}`

```
3.111 V (dc)
3.773 mA (dc)
D1 pad 2 (A): net LED_A, 1.866 V DC, 0.00 V AC, 3.773 mA RMS.
```

By hand: (3.111 V - 1.866 V) / 330 ohm = 3.77 mA. The pin gives less than 3.3 V because it has a resistance of its own.

`result` `{"show":"parts-temperature"}`

```
Temperature of the parts: 25.0 °C to 26.6 °C, highest at R1.
…
- R1: 5 mW, board under it up to 26.1 °C, average 26.1 °C; the part alone: 26 to 27 °C
- D1: 7 mW, board under it up to 26.2 °C, average 26.2 °C; the part alone: not known
Power not known, so not counted: U1. The real board may be warmer.
```

`check`

```json
{ "tests": [
  { "type": "serial_contains", "text": "LED OFF", "within_ms": 1000 },
  { "type": "level", "pin": "PA5", "is": "low", "within_ms": 20 },
  { "type": "amps", "wire": "D1", "max": 0.0001, "within_ms": 20 },
  { "type": "degrees_below", "ref": "D1", "max": 60 }
] }
```

```
NOT CHECKED: 3 pass, 0 fail, 1 not checked.
- pass: serial_contains "LED OFF" (LED OFF)
- pass: level PA5 (low)
- pass: amps D1 (0.00 A)
- not checked: degrees_below D1 (only the power of D1 is known, not its temperature: the board under it gets 26 °C, by estimate without the heat of U1, and how much warmer the part is than its board is not known)
```

A good report: "In the simulation the LED blinks: 3.8 mA when on, dark when off, and the program prints LED ON and LED OFF. R1 stays below 27 °C by estimate. Not checked: the temperature of D1, because no figure for its size is known, and the heat of the chip."

## In the browser

The page puts `window.labwired` on itself. Every answer is plain JSON, and a call that fails rejects with a sentence that says what to do.

| Call | Gives |
|---|---|
| `labwired.help()` | This, as one short text |
| `labwired.commands()`, `labwired.commands('heat')` | Everything that can be done, or what fits the words: `id`, `title`, `args`, and `disabled` with the reason |
| `await labwired.run('result.temperature')` | Runs a command, as the toolbar, menus and keys do |
| `labwired.state()` | `project`, `simulation`, `selection`, `result` with its `range`, `readings` with their `unit`, `serial`, `messages` |
| `await labwired.waitFor({ serial: 'ready' }, 30000)` | Waits for text in the console, for `chip_ms`, or for a `reading` within `min` and `max` |

```js
await labwired.run('sim.run');
await labwired.waitFor({ serial: 'LED ON' });
await labwired.run('result.temperature');
labwired.state().result;
```

Controls have `data-command` with the name of their command, and docks and lists have `data-region`, so you need not guess from a picture.

## What it cannot tell

- **Parts without a model** are left out and listed. Their current is missing in every measurement on their nets.
- **Sensors, displays and LEDs with a chip inside** are simulated by their data only. Their current is missing too.
- **The I2C bus** counts as pulled up. A missing resistor is only found by `find_problems`.
- **Wi-Fi, Bluetooth and sleep modes** are not simulated. `wifi_burst` stands in for the current of the radio.
- **STM32 and CH32V:** their own current, a reset by a low supply and too much voltage on a pin are not simulated yet.
- **Mains:** surges, insulation, distances and relay contacts are not simulated. No result here says that a board is safe.
