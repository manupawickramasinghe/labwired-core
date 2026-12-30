#!/bin/sh
# Gives KiCad a home of its own in /tmp with its list of libraries, for the rest of the image cannot be written to.
set -eu
export HOME=/tmp/home KICAD_CONFIG_HOME=/tmp/home/kicad
mkdir -p "$HOME"
[ -e "$KICAD_CONFIG_HOME" ] || cp -r /app/kicad-config "$KICAD_CONFIG_HOME"
exec node /app/scan/boardscan.js "$@"
