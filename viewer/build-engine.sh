#!/bin/sh
# Build the simulator for the browser into viewer/engine.
# Needs Rust with the wasm32-unknown-unknown target, wasm-pack 0.13.1, and several GB of free memory.
set -eu
cd "$(dirname "$0")"
rm -rf engine
wasm-pack build ../crates/wasm --release --target web --out-dir "$PWD/engine" -- --locked
rm -f engine/.gitignore engine/package.json engine/README.md
ls -l engine/labwired_wasm_bg.wasm
