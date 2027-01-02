---
name: boardscan
description: Check a KiCad board for faults before calling it finished. Use it whenever a .kicad_pcb or .kicad_sch file was made or changed, before ordering a board, and when somebody asks whether a board is right. Finds missing protection, wrong supplies, tracks and parts with too much current, heat, and parts beyond their datasheet, which KiCad's own checks let through.
---

# A board is not finished before boardscan has looked at it

1. **Write down what is plugged in.** Put `boardscan.yaml` beside the board. Without the loads, current and heat are not checked. Ask the person if you do not know them, and do not make them up.

   ```yaml
   loads:
     - {from: NO, to: NEUTRAL, volts_ac: 230, amps: 5}   # nets of the connector, at the highest load
   air_celsius: 40
   mains: [LINE, NEUTRAL]
   ```

2. **Scan.** Use the first that is there: the tool `scan_board`, `scan/in-docker.sh BOARD --report out`, or `node scan/boardscan.js BOARD --report out`. Add the program with `--firmware FILE` as soon as there is one.

3. **Look at the exit code.**

   | Code | What to do |
   |---|---|
   | 1, faults found | Repair each fault in the schematic **and** on the board, as `fix` says. Then scan again |
   | 2, not checked | Read the important entries under `not_checked`. Add what is missing, or tell the person. This is **not** a pass |
   | 0, no fault found | Only now the check lets the board through |

   A 0 needs the loads in `boardscan.yaml` and the program. Some chips cannot run here yet: then the best answer is 2 with only `firmware` left, and you say so.

4. **Read the line with the way of each load** under *Assumed*. If the current takes another way in reality, the answer about heat is wrong.

## What you must not do

- **Never use `ignore`, a rule in `.kicad_dru` or a severity in the KiCad project to get rid of a fault.** The report shows it at the top. If a fault is right as it is, say why and let the person decide.
- Never say that a board is safe, certified or tested. It was checked on a computer. A mains board needs a measurement and a person who knows mains.
- Never call "not checked" good.

## At the end tell the person

The verdict, each fault that you repaired, each warning that is left, what was ignored and by whom, and everything important that was not checked. Give them `out/report.html`.
