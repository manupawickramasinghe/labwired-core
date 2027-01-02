#!/bin/sh
# scan/in-docker.sh BOARD [--firmware FILE] [--settings FILE] [--report FOLDER]: boardscan from its image, for boards from strangers.
# No network, nothing of the computer to write to but the report, and a limit for time, memory and processes.
set -eu
image=${BOARDSCAN_IMAGE:-ghcr.io/manupawickramasinghe/boardscan:edge}
full() { d=$(cd "$(dirname "$1")" && pwd) && echo "$d/$(basename "$1")"; }
[ $# -ge 1 ] && [ -e "$1" ] || { echo "Use: $0 BOARD [--firmware FILE] [--settings FILE] [--report FOLDER]" >&2; exit 2; }
board=$(full "$1"); shift
if [ -d "$board" ]; then folder=$board name=; else folder=$(dirname "$board") name=/$(basename "$board"); fi
# where the board is as seen from here, so that a pull request can show the lines
case $folder/ in "$PWD/"*) from=${folder#"$PWD"}; from=${from#/}; from=${from:-.} ;; *) from= ;; esac
flags=; set -- "$@" --end--
while [ "$1" != --end-- ]; do
  [ "$2" != --end-- ] || { echo "$1 needs a value" >&2; exit 2; }
  case $1 in
    --report) mkdir -p "$2"; set -- "$@" -v "$(full "$2"):/report"; flags="$flags --report /report" ;;
    --firmware) ext=$(echo "${2##*.}" | tr -cd 'a-zA-Z0-9'); set -- "$@" -v "$(full "$2"):/firmware/app.$ext:ro"; flags="$flags --firmware /firmware/app.$ext" ;;
    --settings) set -- "$@" -v "$(full "$2"):/settings.yaml:ro"; flags="$flags --settings /settings.yaml" ;;
    *) echo "$1 is not known" >&2; exit 2 ;;
  esac
  shift 2
done
shift
# shellcheck disable=SC2086 # the flags are made above, and nothing in them comes from a file name
exec timeout "${BOARDSCAN_LIMIT:-600}" docker run --rm --init --network none --read-only --tmpfs /tmp:size=512m --cap-drop ALL --security-opt no-new-privileges --memory 2g --cpus 2 --pids-limit 256 \
  --user "$(id -u):$(id -g)" -e "BOARDSCAN_FOLDER=$from" -v "$folder:/board:ro" "$@" "$image" "/board$name" $flags
