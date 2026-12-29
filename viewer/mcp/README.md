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

The server reads files only from the folder after `--root`, or from the folder it is started in. Symbolic links that lead out of it are refused. It writes no files.

## Tools

| Tool | What it does |
|---|---|
| `open_project` | Opens a board or circuit, and a program. Says what is **not** simulated. `add` holds circuit lines for what is plugged in from outside |
| `run`, `restart`, `press`, `set_control`, `set_sensor` | Let the chip run, hold a button, turn a switch, set what a sensor measures |
| `read_serial`, `pins` | What the program printed, and the levels of the pins |
| `measure`, `waveform` | Voltmeter, ammeter and oscilloscope |
| `probe` | Touches a pad: its net, voltage and current |
| `copper`, `heat` | What the tracks lose, and an estimate of how warm the parts get |
| `check` | Runs tests and says *pass*, *fail* or *not checked* |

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

- a part on the measured net has no model. Its current is missing, so the real voltage may differ. If the part does not matter, name it in `ignore`; the result then says so,
- the power or temperature of a part is not known,
- the node or wire is not recorded.

The whole is *pass* only if every test passed. It is *fail* if a test failed, or if the circuit put more voltage on the chip than it can take.

## Limits

- Only the [chips that the viewer runs](../README.md#stm32-and-wch-chips). All limits of [your own circuit](../README.md#your-own-circuit) count here too.
- One project at a time. `run` stops after 100 seconds of real time and can be called again.
- A simulation does not show that a real board works, or that it is safe on mains.
