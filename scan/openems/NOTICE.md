# What is in the openEMS container image

| Part | Licence | Source |
|---|---|---|
| `simulate.py` and `run-openems.sh` | MIT, see `/app/LICENSE` | Original clean-room code in this repository |
| `openEMS` | GPL-3.0 | <https://github.com/thliebig/openEMS> |
| `CSXCAD` | GPL-3.0 | <https://github.com/thliebig/CSXCAD> |
| `fparser`, `AppCSXCAD` (optional build deps) | LGPL-3.0 / GPL-3.0 | <https://github.com/thliebig/openEMS-Project> |
| Ubuntu / Debian packages | Their own, in `/usr/share/doc/*/copyright` | <https://packages.ubuntu.com> |

## Licence boundary

`openEMS` and `CSXCAD` are **GPL-3.0**. They are isolated strictly inside this
container image as external programs invoked via `run-openems.sh` (or an explicit
`OPENEMS_CLI` executable). Communication with the MIT `scan/` code happens solely
through JSON spec files (`spec.json`), Touchstone files (`.s1p` / `.s2p`), and
JSON summary files (`result.json`).

No code is linked from `openEMS` or `CSXCAD` into the MIT codebase, and no code
is copied from `openEMS`, `gerber2ems`, `KiCad`, `Slabvolt`, or `Velxio`.

`boardscan` is not affiliated with or endorsed by the openEMS project.
