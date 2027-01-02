# boardscan with KiCad and the simulator: docker build -f scan/Dockerfile -t boardscan .
# KiCad is a program of its own in here (GPL-3.0), started by its command line. boardscan is MIT.
FROM node:24-trixie-slim AS parts
WORKDIR /app
COPY viewer/package.json viewer/fetch-engine.js viewer/
COPY viewer/src viewer/src
COPY viewer/mcp viewer/mcp
RUN node viewer/fetch-engine.js
COPY scan scan
COPY LICENSE ./
COPY scan/NOTICE.md ./
COPY configs/chips configs/chips
COPY configs/devices configs/devices
COPY examples/esp32c3-blinky/firmware/esp32c3_blinky.elf examples/esp32c3-blinky/firmware/
COPY crates/core/roms/esp32c3 crates/core/roms/esp32c3

FROM kicad/kicad:10.0.9@sha256:a76312572fee46b01e877c387935de542c5715d5c538ae7a6b3557663e92cc10
COPY --from=parts /usr/local/bin/node /usr/local/bin/node
COPY --from=parts /app /app
# any user may run it, with nothing but /tmp to write to
USER root
RUN cp -r /home/kicad/.config/kicad /app/kicad-config && chmod -R a+rX /app && chmod a+x /app/scan/docker-entry.sh
USER kicad
WORKDIR /work
ENTRYPOINT ["/app/scan/docker-entry.sh"]
