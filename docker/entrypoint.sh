#!/bin/sh
# "viewer" serves the web page. Anything else goes to the labwired command.
set -eu
case "${1:-viewer}" in
  viewer)
    echo "LabWired viewer: http://localhost:8080 (or the port you mapped)"
    exec nginx
    ;;
  labwired) shift; exec labwired "$@" ;;
  *) exec labwired "$@" ;;
esac
