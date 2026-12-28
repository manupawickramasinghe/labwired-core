#!/bin/sh
# Build the simulator for the browser into viewer/public/engine.
# Needs Rust with the wasm32-unknown-unknown target, wasm-pack 0.13.1, and several GB of free memory.
set -eu
cd "$(dirname "$0")"
mkdir -p public && rm -rf public/engine
wasm-pack build ../crates/wasm --release --target web --out-dir "$PWD/public/engine" -- --locked
cd public && rm -f engine/.gitignore engine/package.json engine/README.md
ls -l engine/labwired_wasm_bg.wasm
