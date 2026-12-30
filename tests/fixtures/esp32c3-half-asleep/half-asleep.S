/* LabWired - Firmware Simulation Platform
 * SPDX-License-Identifier: MIT
 *
 * A program without boot ROM or bootloader for the ESP32-C3 that waits for an
 * interrupt half of the time: every millisecond the system timer wakes it, and
 * it counts for 80,000 cycles, half a millisecond at 160 MHz. Used to check the
 * current of the chip (crates/core/tests/analog/supply_chip_current.rs and
 * viewer/test-engine/current.test.js).
 *
 * The boot ROM hands over with interrupts on, so the program first turns them off
 * in mstatus: wfi ends anyway, and no handler is needed.
 * The registers are those of the ESP32-C3 Technical Reference Manual.
 *
 * Rebuild with ./build.sh (clang and lld).
 */
    .equ SYSTIMER, 0x60023000
    .equ INTERRUPT, 0x600C2000

    .section .text
    .global _start
_start:
    csrci mstatus, 8            /* interrupts off */
    li    s0, SYSTIMER
    li    s1, INTERRUPT
    li    t0, 1
    sw    t0, 0x94(s1)          /* system timer, target 0: CPU interrupt 1 */
    sw    t0, 0x118(s1)         /* priority of interrupt 1 */
    li    t0, 2
    sw    t0, 0x104(s1)         /* enable interrupt 1 */
    li    t0, (1 << 30) | 16000 /* again every 16,000 ticks of 16 MHz: 1 ms */
    sw    t0, 0x34(s0)
    li    t0, 1
    sw    t0, 0x50(s0)          /* take the new period */
    sw    t0, 0x64(s0)          /* target 0 may interrupt */
    lw    t0, 0(s0)
    li    t1, 1 << 24
    or    t0, t0, t1
    sw    t0, 0(s0)             /* target 0 runs */
1:  wfi
    li    t0, 1
    sw    t0, 0x6C(s0)          /* the interrupt is dealt with */
    li    t0, 40000
2:  addi  t0, t0, -1            /* 2 cycles each time in the simulator */
    bnez  t0, 2b
    j     1b
