# MCP server: let an AI agent test a board

An AI agent can open a KiCad board or a SPICE circuit with an ESP32-C3, an STM32 or a CH32V, load a real program into it, run it, press its buttons, and measure. It is the simulator of the viewer, without the page. Everything stays on your computer.

LabWired itself also offers a hosted MCP server, with other tools and more chips. This one needs no account and no network.

## Setting it up

You need Node 22 or newer and the simulator engine, see [The simulator engine](../README.md#the-simulator-engine). There is nothing else to install.

```sh
claude mcp add labwired-local -- node /path/to/viewer/mcp/server.js --root /path/to/your/project
```

Any other client, such as Gemini CLI, Cursor or VS Code, takes the same command:

```json
{ "mcpServers": { "labwired-local": { "command": "node", "args": ["/path/to/viewer/mcp/server.js", "--root", "/path/to/your/project"] } } }
```

The server reads files only from the folder after `--root`, or from the folder it is started in. Symbolic links that lead out of it are refused. The examples come with the server. It writes no files.

Then ask your agent to test a board. It starts best with the prompt *Test this board* (`test_this_board`), or with [the guide for agents](../AGENTS.md), which has a whole session with real answers. The server gives that guide to the agent too, as the tool `help` and as resources.

## Tools

| Tool | What it does |
|---|---|
| `help` | This guide, by topic |
| `open_project` | Opens a board, a circuit or an example, and a program. Says what is **not** simulated, and which supply is missing |
| `describe` | All about the open project in one answer: what is on each pin, LEDs, buttons, sensors, what is not simulated |
| `find_problems` | [Looks for mistakes](#finding-problems) without running |
| `list_parts`, `list_nets` | Parts and nets, all or those that fit a `filter` |
| `run`, `restart` | Let the chip run, also until the program prints something |
| `press`, `set_control`, `set_sensor` | Hold a button, turn a switch, set what a sensor measures |
| `read_serial`, `pins`, `strips` | What the program printed, the levels of the pins, and the colours of WS2812 LEDs |
| `measure`, `waveform` | Voltmeter, ammeter and oscilloscope |
| `probe` | Touches a pad: its net, voltage and current |
| `result` | `temperature`, `heat-flow`, `parts-temperature`, `parts-heat`, `current-density`, `current-flow` or `voltage-drop`, as on the page, in numbers |
| `picture` | The board from above or below as PNG or SVG, also in the colours of a result |
| `check` | Runs [tests](#checks) and says *pass*, *fail* or *not checked* |

![A picture of the example board, with its current](../docs/agent-picture.png)

Each tool describes its arguments and its answer (`inputSchema`, `outputSchema`), and answers with a short text and with the same as data. A wrong argument gives an error that says how to do it right. The older names `heat` and `copper` still work.

## What is plugged in

What is outside the board goes into `add`, as lines of a SPICE circuit. The names are the nodes that `open_project` and `list_nets` show: the nets of the board, with `_` for characters such as `/` and `(`.

| Plugged in | Line |
|---|---|
| 5 V from USB | `VPLUG VBUS 0 5` |
| A battery with some resistance | `VBAT cell 0 3.7` and `RBAT cell BAT 0.2` |
| Mains | `VMAINS LINE NEUTRAL SIN(0 325 50)` |
| A load of 100 ohm | `RLOAD OUT 0 100` |
| A button to ground, for `press` | `S1 IN 0 press_IN ron=0.05 roff=1e9` |

## Finding problems

`find_problems` follows five plain rules. Each finding says what it rests on, such as a table in a datasheet.

| Rule | Found if | Nothing is said if |
|---|---|---|
| LED without a resistor | Less than 10 ohm between the LED and a supply, ground or pin on both sides, also for LEDs in a row | A part without a model is next to it |
| I2C without pull-up | No resistor of 1 k to 100 k from SDA or SCL to a supply | A resistor there has no known value |
| Enable and boot pins of the ESP32-C3 | Nothing pulls up EN, or something pulls GPIO9 low. As advice: nothing pulls up GPIO2 or GPIO8 | The chip is on a small board such as the SuperMini, or an unknown part is on the pin |
| 5 V on a pin | A pin of the ESP32-C3 is on a supply above 3.6 V, or is pulled above 3.6 V by resistors | An unknown part is on the pin |
| Data of WS2812 LEDs | They are supplied with more than 4.7 V, and get their data straight from the chip: that is less than 0.7 times the supply | Their supply is not known, or the LED is another type |

Where a rule could not look, the answer says so under `not_checked`. "Nothing found" is not a review of the board.

## Checks

```json
{ "tests": [
  { "type": "serial_contains", "text": "WiFi ready", "within_ms": 3000 },
  { "type": "volts", "red": "3V3", "min": 3.2, "max": 3.4 },
  { "type": "level", "pin": "GPIO10", "is": "high" },
  { "type": "degrees_below", "ref": "U2", "max": 85 }
] }
```

*Not checked* means that the simulator cannot tell. That is the case if

- a part on the measured net has no model, or only its data is simulated, as for sensors and WS2812 LEDs. Its current is missing, so the real voltage may differ. If the part does not matter, name it in `ignore`; the result then says so,
- the power or temperature of a part is not known,
- the node or wire is not recorded,
- the time `within_ms` was too long for one call. Call `check` again, the chip goes on from there.

The whole is *pass* only if every test passed. It is *fail* if a test failed, or if the circuit put more voltage on the chip than it can take.

## Limits

- Only the [chips that the viewer runs](../README.md#stm32-and-wch-chips). All limits of [your own circuit](../README.md#your-own-circuit) count here too.
- One project at a time. A call stops after 50 seconds of real time, because many clients give up after a minute, and can be repeated.
- `current-density` is the average over the whole width of a track, or over a straight cut along or across the board through an area. An area that runs diagonally counts up to 1.4 times too wide, so its density is up to 30 % too low. Peaks of single cells next to pads are given as `local_peak`.
- The pictures are flat: no 3D models, and only the copper on the outside.
- A simulation does not show that a real board works, or that it is safe on mains.
