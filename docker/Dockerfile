# syntax=docker/dockerfile:1
# Everything in one image: the board viewer, the labwired command, and ngspice.
#   docker compose up            the viewer on http://localhost:8080
#   docker run --rm IMAGE test --script my-test.yaml    the command line
# Building it needs about 8 GB of memory. The published image needs none of that.

FROM rust:1.95-slim-bookworm AS rust
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates pkg-config libssl-dev python3 git \
 && rm -rf /var/lib/apt/lists/*
RUN rustup target add wasm32-unknown-unknown \
 && curl -fsSL --retry 5 https://github.com/rustwasm/wasm-pack/releases/download/v0.13.1/wasm-pack-v0.13.1-x86_64-unknown-linux-musl.tar.gz \
  | tar xz -C /usr/local/bin --strip-components=1 --wildcards '*/wasm-pack'
WORKDIR /src
COPY . .

FROM rust AS cli
RUN cargo build --locked --release -p labwired-cli && strip -o /labwired target/release/labwired

FROM rust AS engine
RUN viewer/build-engine.sh

FROM node:24-slim AS viewer
WORKDIR /src
COPY viewer viewer
COPY models3d models3d
# every file outside viewer/ that the page is made of: viewer/test/docker.test.js compares this list
COPY configs/chips configs/chips
COPY configs/devices configs/devices
COPY tests/fixtures/stm32f103-blinky.elf tests/fixtures/stm32f401-blinky.elf tests/fixtures/ch32v203c8t6-blink.elf tests/fixtures/ch32v003f4p6-blink.elf tests/fixtures/
COPY examples/esp32c3-blinky examples/esp32c3-blinky
COPY crates/core/roms/esp32c3 crates/core/roms/esp32c3
COPY crates/core/roms/esp32s3 crates/core/roms/esp32s3
COPY --from=engine /src/viewer/public viewer/public
RUN cd viewer && npm ci --no-audit --no-fund && npm run build \
 && find dist -type f \( -name '*.wasm' -o -name '*.js' -o -name '*.css' -o -name '*.glb' -o -name '*.bin' \) -exec gzip -9k {} +

FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libngspice0 nginx-light python3 \
 && rm -rf /var/lib/apt/lists/* /etc/nginx/sites-enabled
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/entrypoint.sh /usr/local/bin/entrypoint
COPY --from=cli /labwired /usr/local/bin/labwired
COPY --from=viewer /src/viewer/dist /srv/viewer
COPY LICENSE /usr/share/doc/labwired/LICENSE
COPY models3d/parts/LICENSE /usr/share/doc/labwired/LICENSE.part-models
# "nginx -t" leaves files of root in /tmp, which would keep the ordinary user from starting it
RUN labwired --version && nginx -t && rm -rf /tmp/*
USER nobody
WORKDIR /work
EXPOSE 8080
ENTRYPOINT ["entrypoint"]
CMD ["viewer"]
