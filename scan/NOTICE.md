# What is in the image of boardscan

| Part | Licence | Source |
|---|---|---|
| boardscan and the simulator | MIT, see `/app/LICENSE` | <https://github.com/manupawickramasinghe/labwired-core> |
| KiCad 10.0.9, its symbols and footprints | GPL-3.0-or-later for the program, CC-BY-SA 4.0 with an exception for the libraries | <https://gitlab.com/kicad/code/kicad/-/tree/10.0.9>, libraries: <https://gitlab.com/kicad/libraries> |
| Node.js 24 | MIT and others | <https://github.com/nodejs/node> |
| Debian packages | Their own, in `/usr/share/doc/*/copyright` | <https://sources.debian.org> |

KiCad is not changed. It comes from KiCad's own image, [`kicad/kicad`](https://hub.docker.com/r/kicad/kicad), and boardscan starts it as a separate program by its command line.

boardscan is not part of KiCad and is not endorsed by its team.
