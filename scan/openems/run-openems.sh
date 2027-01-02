#!/bin/sh
# scan/openems/run-openems.sh SPEC.json OUTPUT_DIR
# Runs openEMS inside an isolated, read-only, network-disabled container.
# Matches scan/in-docker.sh security posture so GPL-3.0 openEMS never links into MIT code.
set -eu
image=${OPENEMS_IMAGE:-labwired/openems:latest}
limit=${OPENEMS_LIMIT:-300}
full() { d=$(cd "$(dirname "$1")" && pwd) && echo "$d/$(basename "$1")"; }

[ $# -eq 2 ] && [ -f "$1" ] || { echo "Use: $0 SPEC.json OUTPUT_DIR" >&2; exit 2; }
spec=$(full "$1")
spec_dir=$(dirname "$spec")
spec_name=$(basename "$spec")
mkdir -p "$2"
out_dir=$(cd "$2" && pwd)

exec timeout "$limit" docker run --rm --init \
  --network none \
  --read-only \
  --tmpfs /tmp:size=512m \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --cpus 2 \
  --memory 2g \
  --pids-limit 128 \
  --user "$(id -u):$(id -g)" \
  -v "$spec_dir:/input:ro" \
  -v "$out_dir:/output:rw" \
  "$image" "/input/$spec_name" /output
