#!/bin/sh
# Checks a finished image: docker/test.sh IMAGE
set -eu
image=$1; cd "$(dirname "$0")/.."
run() { docker run --rm --network none --read-only --tmpfs /tmp --cap-drop ALL -v "$PWD:/work:ro" "$image" "$@"; }

echo "== the command line runs a real ESP32-C3 program"
run test --script examples/esp32c3-blinky/test-blink.yaml --no-uart-stdout | tee /tmp/labwired-image-test
grep -q '^PASS' /tmp/labwired-image-test

echo "== ngspice solves a circuit for it, past the step that older versions missed"
circuit=$(mktemp -d); trap 'rm -rf "$circuit"' EXIT; chmod 755 "$circuit"
cat > "$circuit/near-miss.cir" <<'C'
* near miss
V1 a 0 SIN(0 10 310)
R1 a b 1k
D1 b 0 DX
C1 b 0 10n
.model DX D(IS=1e-12)
.tran 20u 1000 0 20u
.end
C
cat > "$circuit/system.yaml" <<'C'
name: near-miss
chip: esp32c3
external_devices: []
cosim_models:
  - id: near_miss
    adapter: ngspice
    model: ./near-miss.cir
    step_ns: 20000
    inputs: {}
    outputs: { v: probe.v }
    config: { input_sources: {}, output_nodes: { v: { node: b, scale: 1, offset: 0 } } }
C
docker run --rm --network none --read-only --tmpfs /tmp --cap-drop ALL -v "$circuit:/work:ro" "$image" \
  cosim-step ./system.yaml --steps 17000 | tee /tmp/labwired-image-test
grep -q 'probe.v = ' /tmp/labwired-image-test

echo "== a failing command fails"
if run test --script no-such-file.yaml >/dev/null 2>&1; then echo "it did not"; exit 1; fi
echo "ALL PASS"
