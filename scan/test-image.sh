#!/bin/sh
# Checks a finished image: scan/test-image.sh IMAGE
set -eu
here=$(cd "$(dirname "$0")" && pwd); export BOARDSCAN_IMAGE=$1
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
fail() { echo "FAILED: $1"; exit 1; }

echo "== a small board: KiCad, the simulator and the report all work, and it is not let through"
cp -r "$here/test/boards/lamp" "$out/lamp"
code=0; "$here/in-docker.sh" "$out/lamp" --report "$out/report" > "$out/text" || code=$?
head -n 2 "$out/text"
[ "$code" != 0 ] || fail "it was let through"
for file in report.html report.json report.sarif images/3d.png; do [ -s "$out/report/$file" ] || fail "no $file"; done
grep -q '"kicad": "10\.' "$out/report/report.json" || fail "KiCad did not run"
grep -q 'Simulated without a program\|limits of the parts were watched' "$out/report/report.json" || fail "the simulator did not run"

echo "== a short circuit is a fault, exit code 1"
sed -i '$ d' "$out/lamp/lamp.kicad_pcb"
echo '  (segment (start 103.5 102) (end 106.5 102) (width 0.3) (layer "F.Cu") (net "LAMP") (uuid "00000000-0000-4000-8000-000000000001")))' >> "$out/lamp/lamp.kicad_pcb"
code=0; "$here/in-docker.sh" "$out/lamp" > "$out/text" || code=$?
[ "$code" = 1 ] && grep -q 'kicad/drc/shorting_items' "$out/text" || { cat "$out/text"; fail "the short circuit was not found, exit code $code"; }

echo "== it can neither write nor reach a network"
docker run --rm --network none --read-only --tmpfs /tmp --cap-drop ALL --entrypoint sh "$1" -c '! touch /app/x 2>/dev/null && ! node -e "fetch(\"http://1.1.1.1\").then(() => process.exit(0), () => process.exit(1))" && test -s /app/NOTICE.md' || fail "it is not shut off"
echo "The image works."
