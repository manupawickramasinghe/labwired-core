#!/bin/sh
# Rebuild the committed ELF. Needs clang with RISC-V support, and lld.
set -eu
cd "$(dirname "$0")"
clang --target=riscv32 -march=rv32imc -mno-relax -nostdlib -fuse-ld=lld -Wl,-T,link.ld -Wl,--build-id=none -s -o ../esp32c3-half-asleep.elf half-asleep.S
