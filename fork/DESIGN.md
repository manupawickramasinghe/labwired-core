# Design of the viewer

One design for the whole program, so that every part looks and works like the others. It is an engineering tool: calm, dense, exact. The board and the numbers are the only things that may stand out.

Ideas come from tools that engineers know (docked panels, a results tree, a colour bar with a unit, a status bar). Nothing is copied from them: no icons, pictures, names or layouts of a maker.

## How people use it

| Step | What they want to know | Where it happens |
|---|---|---|
| 1. **Open** | Does it take my board and my program? What is left out? | Start page, *File*, drop a file anywhere |
| 2. **Run** | Does the program start? What does it print? | *Simulation* tools, *Console* |
| 3. **Look** | What does this part, pin or net do now? | Click it on the board or in the *Explorer*: the *Inspector* shows everything about it |
| 4. **Measure** | What is the voltage here, the current there, the shape of the signal? | *Probe*, *Instruments*, *Oscilloscope* |
| 5. **Analyse** | Where does it get warm, where is voltage lost, which way does current go? | One *Results* choice, shown on the board with a legend |
| 6. **Change** | What if the supply dips, the button is held, the sensor says 40 °C? | *Controls*, *Edit circuit* |

Three rules follow:

1. **Select once, see everything.** A click on the board, in the Explorer or in a table selects the same thing everywhere.
2. **One result at a time.** Temperature, heat flow, current density, current flow and voltage drop are choices of one control, never two at once, and never a checkbox here and a button there.
3. **Problems are never hidden.** What is not simulated, estimated or beyond a limit is counted in the status bar and listed in *Messages*.

## Layout

```
+--------------------------------------------------------------------------------------+
| Title bar 36   LabWired | File  View  Simulation  Results  Help |  search (Ctrl+K)   |
+--------------------------------------------------------------------------------------+
| Toolbar 44     Simulation: run, restart, speed | Results v | Measure | View          |
+-----------+------------------------------------------------------------+-------------+
| Explorer  |  Viewport                                                  | Inspector   |
| 264       |   result title, top left          legend, right            | 320         |
|  Parts    |                                                            |  Selection  |
|  Nets     |                                                            |  Instruments|
|  Pins     |   axes, bottom left               scale, bottom right      |  Controls   |
|           +------------------------------------------------------------+             |
|           |  Console | Oscilloscope | Messages                     220 |             |
+-----------+------------------------------------------------------------+-------------+
| Status bar 24  state | chip time | x real time | selection | x, y mm | messages      |
+--------------------------------------------------------------------------------------+
```

- The three docks fold away and can be resized by dragging their edge. Sizes stay on this device. A dock never covers the board.
- Below 860 px the docks become tabs under the board. Everything stays reachable by touch.

## Look

All values are variables in `viewer/src/css/tokens.css`. No other file holds a colour, a size of text or a radius of its own.

| | Dark (default) | Light |
|---|---|---|
| Viewport | `#23282f` to `#14171b`, from top to bottom | `#f4f6f8` to `#cfd6dd` |
| Surfaces 1, 2, 3 | `#1b1f24`, `#22272e`, `#2b313a` | `#f3f5f7`, `#ffffff`, `#e6eaee` |
| Lines | `#343b45` | `#d0d6dd` |
| Text 1, 2, 3 | `#e6e9ed`, `#aab3be`, `#959fab` | `#1a1f25`, `#4b5661`, `#5c6773` |
| Accent: fill, text | `#1f6fd6`, `#6aa9ff` | `#1f6fd6`, `#1a5fb8` |
| Good, warning, bad | `#4cb782`, `#e0a030`, `#f4837b` | `#19724a`, `#8f5b00`, `#b3261e` |

- **Text:** IBM Plex Sans, and IBM Plex Mono for every measured value and for code (OFL, served from this project, never from another server). Sizes 11, 12, 13, 15 and 20 px; 13 is normal. Weights 400 and 600. Numbers are tabular and right-aligned, with the unit in *Text 2*.
- **Space:** steps of 4 px. Controls are 28 px high, 36 px on touch screens. Corners 3 px. No shadows, except on menus and dialogs. Panels are separated by lines, not by cards in cards.
- **Accent** means "selected" or "the main action", nothing else. Red, yellow and green only mean bad, warning and good.
- **Icons:** one set, `icons.js`: 16 px grid, 1.5 px lines, drawn for this project. An icon alone always has a tooltip with its name and key.
- **Contrast:** at least 4.5 to 1 for text. Everything works with the keyboard, and the focus is always visible. `prefers-reduced-motion` stops moving arrows and turning views.
- **Words:** short and plain. A control says what it does ("Fit to view"), an error says what to do next. No full sentence where a label will do; explanations sit behind an info button, not under every control.

## The 3D view

- **Real parts.** Every package comes from CAD in its true size: from KiCad's library where it has the footprint, else a proper package built from the footprint's own pads and outline (body, leads, pin 1, marking). Never a plain block.
- **Looks:** solder mask, copper, tin, silkscreen and plastics have their own materials. Even, soft light from an environment, with a contact shadow. No coloured spotlights, no glow except from lit LEDs.
- **Views:** fit, top, bottom and a three-quarter view, by button and key. The axes show how the board lies, the scale how large it is.

## Results on the board

Every result uses the same frame:

- **Title block**, top left: name, unit, what it shows and when ("Temperature, °C. Steady state, still air. Estimate").
- **Legend**, right: a vertical colour bar with 5 to 9 round values, the unit on top, and a mark at the place of the pointer. The range is automatic or set by hand; colours can be smooth or in steps.
- **Highest and lowest** are flagged on the board, with value and place.
- **The pointer** reads the value under it.
- Colours are even to the eye and work for colour-blind people: *viridis*-like for amounts, a warm one for temperature. No rainbow.
- Parts that hide the result turn to glass.

What each one shows, on the page and in the MCP server alike:

| Name | Shows | Unit |
|---|---|---|
| `temperature` | How warm each place of the board gets | °C |
| `heat-flow` | The same, with arrows where the heat goes | °C, arrows in W/mm |
| `parts-temperature` | How warm each part gets, from datasheet figures | °C |
| `parts-heat` | The power that each part turns into heat | W |
| `current-density` | Current for the size of the copper | A/mm² |
| `current-flow` | The same, with arrows from plus to minus | A/mm² |
| `voltage-drop` | Voltage lost on the way through the copper | V |

The two temperatures are two estimates: the board as a whole, and each part by itself. They can differ, and the notes say why.

## The same for people and for agents

`viewer/src/commands.js` holds everything that can be done, once. Toolbar, menus, keys, the search and agents run the same commands.

| For | How |
|---|---|
| People | Menus, toolbar, keys, search with Ctrl+K |
| Agents in the browser | `window.labwired.commands()`, `.run('result.temperature')`, `.state()`: plain JSON |
| Agents without a browser | The MCP server, with the same words for the same things |

- Every control has `data-command` with the name of its command, and every dock and list a fixed `data-region`, so an agent finds them without guessing from the picture.
- `state()` says what a person sees: project, simulation, selection, result with its range, readings with units, messages.

Names of commands:

| Group | Commands |
|---|---|
| `file.` | `open`, `import`, `edit-circuit`, `start-page` |
| `sim.` | `run` (Space), `restart`, `speed` |
| `result.` | `none`, `temperature`, `heat-flow`, `parts-temperature`, `parts-heat`, `current-density`, `current-flow`, `voltage-drop`, `impedance` |
| `measure.` | `probe` (P), `voltmeter`, `ammeter`, `scope-channel`, `clear` |
| `view.` | `fit` (F), `top`, `bottom`, `three-quarter`, `turn-over`, `pin-names`, `explorer`, `inspector`, `console`, `theme` |
| `select.` | `part`, `net`, `pin`, `nothing` (Escape) |
| `app.` | `search` (Ctrl+K), `settings`, `keys`, `help` |

## Is it done?

A change to the page is finished when

1. it uses the variables and components here, and adds none for itself,
2. it works with the mouse, the keyboard and touch, in dark and light, at 1440, 1024 and 390 px,
3. somebody looked at pictures of all of these,
4. its commands are in the list, so that agents have them too,
5. tests cover it, and no test was weakened.
