// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! A strip of eight WS2812 LEDs on the shipped ESP32-C3 and ESP32-C6: RMT →
//! GPIO matrix → pad → strip.
//!
//! Eight LEDs are 192 symbols, four times the channel's 48-word window. The
//! test does what ESP-IDF's `rmt_tx` driver does: it fills the window, starts,
//! and refills one half each time the threshold interrupt reaches the CPU. A
//! model that reads the window once, or that ends at once, lights two LEDs at
//! most.

#![cfg(feature = "event-scheduler")]

use labwired_config::{ChipDescriptor, SystemManifest};
use labwired_core::bus::SystemBus;
use labwired_core::peripherals::components::declarative_led_strip::GenericLedStrip;
use labwired_core::system::riscv::configure_riscv;
use labwired_core::{AdvanceRequest, BreakpointPolicy, Bus, Cpu, Machine};

fn root(rel: &str) -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(rel)
}

const LEDS: usize = 8;
const PIN: u64 = 8;
/// Green, red, blue: the order on the wire. All bytes differ.
fn colour(led: usize) -> [u8; 3] {
    let n = led as u8;
    [0x81 ^ n, 0x3C + n, 0xF0 | n]
}

const TX_START: u32 = 1 << 0;
const WRAP: u32 = 1 << 4;
const IDLE_LOW: u32 = 1 << 6;
const DIV_8: u32 = 8 << 8;
const ONE_BLOCK: u32 = 1 << 16;
const TX_END: u32 = 1 << 0;
const TX_THR: u32 = 1 << 8;

struct Chip {
    name: &'static str,
    gpio: u64,
    rmt_signal: u32,
    /// (address, value): 80 MHz into the RMT, undivided.
    clock: (u64, u32),
    /// RAM that the processor can run from.
    ram: u32,
}

const C3: Chip = Chip {
    name: "esp32c3",
    gpio: 0x6000_4000,
    rmt_signal: 51,
    clock: (0x6001_6068, 1 << 26 | 1 << 24),
    ram: 0x4038_0000,
};
const C6: Chip = Chip {
    name: "esp32c6",
    gpio: 0x6009_1000,
    rmt_signal: 71,
    clock: (0x6009_6030, 1 << 22 | 1 << 20),
    ram: 0x4080_0000,
};

/// Play the frame while the processor runs an empty loop. The peripherals tick
/// every `step` cycles. -> (the strip's bytes, cycles)
fn play(chip: &Chip, routed: bool, step: u32) -> (Vec<[u8; 3]>, u64) {
    let descriptor =
        ChipDescriptor::from_file(root(&format!("configs/chips/{}.yaml", chip.name))).unwrap();
    let manifest: SystemManifest = serde_yaml::from_str(&format!(
        "name: strip\nchip: {}\nexternal_devices:\n  - id: strip\n    type: neopixel\n    connection: gpio\n    config: {{ data_pin: GPIO{PIN}, num_pixels: {LEDS} }}\n",
        chip.name
    ))
    .unwrap();
    let mut bus = SystemBus::from_config(&descriptor, &manifest).expect("bus");
    let rmt = bus.peripherals[bus.find_peripheral_index_by_name("rmt").unwrap()].base;
    let mut cpu = configure_riscv(&mut bus);
    bus.write_u32(chip.ram.into(), 0x0000_006F).unwrap(); // j .
    cpu.set_pc(chip.ram);
    let mut machine = Machine::new(cpu, bus);
    machine.config.peripheral_tick_interval = step;
    machine.bus.config.peripheral_tick_interval = step;
    let bus = &mut machine.bus;

    bus.write_u32(chip.gpio + 0x24, 1 << PIN).unwrap(); // ENABLE_W1TS
    if routed {
        bus.write_u32(chip.gpio + 0x554 + 4 * PIN, chip.rmt_signal)
            .unwrap();
    }
    bus.write_u32(chip.clock.0, chip.clock.1).unwrap();

    // 10 MHz ticks: a 0 is 0.4 us high, a 1 is 0.8 us, each bit 1.25 us.
    let mut symbols: Vec<u32> = (0..LEDS)
        .flat_map(colour)
        .flat_map(|byte| (0..8).rev().map(move |bit| byte >> bit & 1 != 0))
        .map(|one| {
            if one {
                8 | 1 << 15 | 4 << 16
            } else {
                4 | 1 << 15 | 8 << 16
            }
        })
        .collect();
    symbols.push(0);
    let mut todo = symbols.into_iter();
    let mut fill = |bus: &mut SystemBus, from: u64| {
        for word in from..from + 24 {
            let Some(symbol) = todo.next() else { return };
            bus.write_u32(rmt + 0x400 + 4 * word, symbol).unwrap();
        }
    };
    fill(bus, 0);
    fill(bus, 24);
    bus.write_u32(rmt + 0x58, 24).unwrap(); // CH0_TX_LIM: half a window
    bus.write_u32(rmt + 0x40, TX_END | TX_THR).unwrap(); // INT_ENA
    let run = WRAP | IDLE_LOW | DIV_8 | ONE_BLOCK;
    bus.write_u32(rmt + 0x10, run).unwrap();
    bus.write_u32(rmt + 0x10, run | TX_START).unwrap();

    let started = machine.total_cycles;
    let mut half = 0;
    loop {
        assert!(
            machine.total_cycles - started < 1_000_000,
            "the transmission never ends"
        );
        machine
            .advance(
                AdvanceRequest::run(Some(step.into())).with_breakpoints(BreakpointPolicy::Ignore),
            )
            .unwrap();
        // What the interrupt handler does.
        let pending = machine.bus.read_u32(rmt + 0x3C).unwrap();
        machine.bus.write_u32(rmt + 0x44, pending).unwrap();
        if pending & TX_THR != 0 {
            fill(&mut machine.bus, 24 * half);
            half ^= 1;
        }
        if pending & TX_END != 0 {
            break;
        }
    }
    let cycles = machine.total_cycles - started;
    let strip = machine.bus.observed_of::<GenericLedStrip>().next().unwrap();
    (strip.pixels().iter().map(|p| p.wire).collect(), cycles)
}

#[test]
fn eight_leds_show_their_colours() {
    let expected: Vec<[u8; 3]> = (0..LEDS).map(colour).collect();
    for chip in [&C3, &C6] {
        for step in [1, 64, 512] {
            let (seen, cycles) = play(chip, true, step);
            assert_eq!(seen, expected, "{} in steps of {step}", chip.name);
            // 192 bits of 12 ticks, 16 cycles each at 160 MHz; seen at the end
            // of the step it falls in.
            let exact = 192 * 12 * 16;
            assert!(
                (exact..exact + 4 * u64::from(step)).contains(&cycles),
                "{}: {cycles} cycles, not {exact}",
                chip.name
            );
        }
    }
}

/// The control: the same transmission, with the pad left on the GPIO latch.
#[test]
fn a_strip_on_a_pad_without_the_signal_stays_dark() {
    for chip in [&C3, &C6] {
        assert!(play(chip, false, 1).0.is_empty(), "{}", chip.name);
    }
}
