// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! ATtiny402 (tinyAVR 0-series, SOIC-8) and ATtiny816 (tinyAVR 1-series,
//! SOIC-20) descriptor, AVRxt geometry, GPIO blink, and TWI0 smoke tests.

use crate::common;
use labwired_config::{Arch, ChipDescriptor, SystemManifest};
use labwired_core::bus::SystemBus;
use labwired_core::cpu::{Avr, AvrModel};
use labwired_core::{Bus, Machine};

const TWI0_MSTATUS: u64 = 0x0001_0815;
const SPI0_CTRLA: u64 = 0x0001_0820;
const USART0_STATUS: u64 = 0x0001_0804;
const TCA0_CTRLA: u64 = 0x0001_0A00;

fn load_tinyavr(yaml_rel: &str, name: &str, expected_model: AvrModel) -> (ChipDescriptor, Machine<Avr>) {
    let chip = ChipDescriptor::from_file(common::root(yaml_rel))
        .unwrap_or_else(|e| panic!("load {yaml_rel}: {e}"));
    let manifest_yaml = format!("name: {name}-smoke\nchip: {name}.yaml\n");
    let manifest: SystemManifest = serde_yaml::from_str(&manifest_yaml).expect("parse manifest");
    let bus = SystemBus::from_config(&chip, &manifest)
        .unwrap_or_else(|e| panic!("build {name} bus: {e}"));
    let cpu = Avr::for_chip_name(&chip.name);
    assert_eq!(cpu.model, expected_model);
    assert!(cpu.model.uses_avrxt_data_map());
    (chip, Machine::new(cpu, bus))
}

fn smoke_gpio_and_twi0(machine: &mut Machine<Avr>) {
    // LDI r16, 0x40        (PA6 bit mask)
    // STS 0x0400, r16      (PORTA.DIR = 0x40)
    // STS 0x0404, r16      (PORTA.OUT = 0x40)
    // LDI r17, 0x01        (ENABLE / BUSSTATE_IDLE)
    // STS 0x0813, r17      (TWI0.MCTRLA = ENABLE)
    // STS 0x0815, r17      (TWI0.MSTATUS = BUSSTATE_IDLE)
    // RJMP .
    machine.cpu.load_words(
        0,
        &[
            0xE400, 0x9300, 0x0400, 0x9300, 0x0404, 0xE011, 0x9310, 0x0813, 0x9310, 0x0815, 0xCFFF,
        ],
    );
    for _ in 0..6 {
        machine.step().expect("step tinyAVR smoke");
    }

    let porta = machine
        .bus
        .find_peripheral_index_by_name("porta")
        .expect("porta");
    assert_eq!(
        machine.bus.peripherals[porta].dev.read_gpio_output(6),
        Some(true),
        "PA6 driven high (pin_count must not mask bit 6)"
    );
    assert_eq!(
        machine.bus.read_u8(TWI0_MSTATUS).unwrap() & 0x03,
        0x01,
        "TWI0 transitions to BUSSTATE_IDLE"
    );

    // Confirm tinyAVR 0/1-series peripheral base addresses respond.
    assert_ne!(machine.bus.read_u8(USART0_STATUS).unwrap() & (1 << 5), 0); // DREIF
    machine.bus.write_u8(SPI0_CTRLA, 0x21).unwrap(); // MASTER | ENABLE
    assert_eq!(machine.bus.read_u8(SPI0_CTRLA).unwrap(), 0x21);
    machine.bus.write_u8(TCA0_CTRLA, 0x01).unwrap(); // ENABLE
    assert_eq!(machine.bus.read_u8(TCA0_CTRLA).unwrap(), 0x01);
}

#[test]
fn attiny402_geometry_gpio_and_twi0_smoke() {
    let (chip, mut machine) =
        load_tinyavr("configs/chips/attiny402.yaml", "attiny402", AvrModel::Attiny402);
    assert_eq!(chip.arch, Arch::Avr);
    assert_eq!(chip.core.as_deref(), Some("avr8"));
    assert_eq!(chip.cpu_hz, 20_000_000);
    assert_eq!(chip.flash.size, 4 * 1024);
    assert_eq!(chip.ram.base, 0x3F00);
    assert_eq!(chip.ram.size, 256);
    assert_eq!(chip.pins.len(), 6);
    for absent in ["PA4", "PA5", "PB0", "PC0"] {
        assert!(!chip.pins.contains_key(absent), "SOIC-8 omits {absent}");
    }
    assert_eq!(machine.cpu.flash.len(), 4 * 1024);
    assert_eq!(machine.cpu.sram.len(), 256);
    assert_eq!(machine.cpu.sp, 0x3FFF);
    smoke_gpio_and_twi0(&mut machine);
}

#[test]
fn attiny816_geometry_gpio_and_twi0_smoke() {
    let (chip, mut machine) =
        load_tinyavr("configs/chips/attiny816.yaml", "attiny816", AvrModel::Attiny816);
    assert_eq!(chip.arch, Arch::Avr);
    assert_eq!(chip.core.as_deref(), Some("avr8"));
    assert_eq!(chip.cpu_hz, 20_000_000);
    assert_eq!(chip.flash.size, 8 * 1024);
    assert_eq!(chip.ram.base, 0x3E00);
    assert_eq!(chip.ram.size, 512);
    assert_eq!(chip.pins.len(), 18);
    assert_eq!(machine.cpu.flash.len(), 8 * 1024);
    assert_eq!(machine.cpu.sram.len(), 512);
    assert_eq!(machine.cpu.sp, 0x3FFF);
    smoke_gpio_and_twi0(&mut machine);

    // Verify PORTB (0x0420) and PORTC (0x0440) drive outputs on 20-pin package.
    machine.bus.write_u8(0x0001_0420, 0x01).unwrap(); // PORTB.DIR
    machine.bus.write_u8(0x0001_0424, 0x01).unwrap(); // PORTB.OUT
    let portb = machine
        .bus
        .find_peripheral_index_by_name("portb")
        .expect("portb");
    assert_eq!(
        machine.bus.peripherals[portb].dev.read_gpio_output(0),
        Some(true)
    );

    machine.bus.write_u8(0x0001_0440, 0x08).unwrap(); // PORTC.DIR
    machine.bus.write_u8(0x0001_0444, 0x08).unwrap(); // PORTC.OUT
    let portc = machine
        .bus
        .find_peripheral_index_by_name("portc")
        .expect("portc");
    assert_eq!(
        machine.bus.peripherals[portc].dev.read_gpio_output(3),
        Some(true)
    );
}
