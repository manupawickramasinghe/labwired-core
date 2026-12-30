# Board review: the check that AI-designed boards are missing

More and more boards are drawn by AI agents. They pass ERC and DRC and still fail on the bench: a track carries more than it can, a relay has no diode, a transistor sees 700 V, a supply has no protection. ERC and DRC do not know what flows where. This project does: it runs the board, with its program if there is one.

**The goal:** an agent, a person or a CI job gives us a KiCad board, and gets a report that says what is wrong, where, why, how to fix it, and what could not be checked. With pictures. Free, open source, on their own computer.

```sh
npx labwired-review board.kicad_pcb --firmware firmware.bin --out report    # or the Docker image, or the MCP tool "review"
```

## What it must never do

1. **Never pass what was not checked.** Every part, net and rule is *checked* or *not checked*, and the report counts both. "No problems found" is only said together with what was looked at.
2. **Never look away.** Limits are watched at every step of the whole run, not in the last moments of it.
3. **Never invent a number.** A limit has a source: datasheet, revision, page. Without one the part is *not checked*.
4. **Never say that a board is safe** or certified, least of all on mains.

## What it does

| Stage | Looks at | Needs |
|---|---|---|
| 1. Files | KiCad's own ERC and DRC, if `kicad-cli` is there; what could be read, what not | Board, better with schematic |
| 2. Rules | Mistakes that need no simulation: protection, supplies, pull-ups, gate resistors, capacitors, names of nets that nearly match, values that disagree with the part number | Board |
| 3. Power-up | Every supply rail, in steps and at its real speed | Board and its input voltage |
| 4. Exercise | The program runs, buttons are pressed, outputs switch on and off. Without a program every output pin of the chip is switched in turn | Better with program |
| 5. Limits | Each part's highest voltage, current and power at every step, against its datasheet | Part limits |
| 6. Copper | Current density, voltage drop, narrow places and vias against IPC-2221 | Currents from stage 3 and 4 |
| 7. Heat | Board and parts | Losses |
| 8. Layout | Matching and impedance of fast tracks, loops with a high di/dt, distances to mains. Formulas first, each with its limits of use | Board, layers |
| 9. Report | HTML with pictures, JSON for agents, Markdown for a pull request, and an exit code | All of it |

## A finding

```json
{ "id": "limit.voltage", "severity": "error", "parts": ["Q1"], "nets": ["REL_D"], "at_mm": [31.2, 18.4],
  "title": "Q1 sees 717 V, its limit is 30 V",
  "why": "The relay coil K1 has no path for its current when Q1 switches off.",
  "fix": "Fit a diode across K1.1 and K1.2, cathode to +5V.",
  "basis": "AO3400A datasheet Rev 3.1, VDS 30 V; simulated, at 640.2 ms, step 20 µs",
  "confidence": "simulated" }
```

`severity`: *error* (it will fail or break), *warning* (it may), *note*. `confidence`: *measured on the file*, *simulated*, *estimated*, *rule of thumb*. The same finding has the same `id`, so it can be silenced with a reason.

## How we know that it works

**Planted mistakes.** Thirteen copies of a real board have one mistake each. Three numbers count: how many are found by the review alone, with no hint; how many broken boards pass (must be zero); how many findings on the good board are false alarms.

| | Found | Broken boards that passed |
|---|---|---|
| Release 0.2.0, with checks written by hand | 8 of 13 | 1 |
| KiCad's ERC alone | 1 of 13 | |
| ngspice alone, with checks written by hand | 7 of 13 | |
| **Goal of the first version, by itself** | **10 of 13** | **0** |

After that: two new boards before they are ordered, and one board that is built and measured.

## Order of work

1. No false pass: limits of every part at every step (F34).
2. The command, the report and the exit code (F50, F52).
3. Any board, also without a chip that we know (F02, F04), then pin names from the schematic (F03).
4. Rules before the start, and KiCad's own findings in the same list (F40, F41).
5. Copper against limits (F42), then matching, impedance and loops (F44 to F46), simplest formulas first.
