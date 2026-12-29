/* LabWired - Firmware Simulation Platform
 * SPDX-License-Identifier: MIT
 *
 * A program without boot ROM or bootloader for the ESP32-C3, to test what a loss
 * of supply does to it (crates/core/tests/analog/supply_elf_restart.rs). It runs
 * from IRAM, and it changes its own data and overwrites its own first
 * instructions, so it can only start again if both are loaded again.
 *
 *   0x3FC80000  data: 41 in the file, 42 once the program has started
 *   0x3FC80004  data: the stack pointer at the start
 *   0x3FC80008  not in the file: counts while the program runs
 *
 * Rebuild with ./build.sh (clang and lld).
 */
    .section .text
    .global _start
_start:
    lui   a0, 0x3FC80
    lw    a1, 0(a0)
    addi  a1, a1, 1
    sw    a1, 0(a0)
    sw    sp, 4(a0)
    la    a2, _start
    sw    zero, 0(a2)           /* 0 is not an instruction */
    sw    zero, 4(a2)
1:  lw    a1, 8(a0)
    addi  a1, a1, 1
    sw    a1, 8(a0)
    j     1b

    .section .data
    .word 41
    .word 0
