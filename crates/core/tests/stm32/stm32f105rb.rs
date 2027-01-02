// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! STM32F105RB connectivity-line descriptor, bus, dual bxCAN, USB OTG FS safe
//! window, widened RCC ENR masks, and minimal Thumb-16 blink smoke tests.

use crate::common;
use labwired_config::{Arch, ChipDescriptor, SystemManifest};
use labwired_core::bus::SystemBus;
use labwired_core::cpu::CortexM;
use labwired_core::system::cortex_m::configure_cortex_m;
use labwired_core::{Bus, Machine};

const RCC_BASE: u64 = 0x4002_1000;
const RCC_AHBENR: u64 = RCC_BASE + 0x14;
const RCC_APB2ENR: u64 = RCC_BASE + 0x18;
const RCC_APB1ENR: u64 = RCC_BASE + 0x1C;
const GPIOA_BASE: u64 = 0x4001_0800;
const GPIOA_CRL: u64 = GPIOA_BASE + 0x00;
const GPIOA_ODR: u64 = GPIOA_BASE + 0x0C;
const BXCAN1_BASE: u64 = 0x4000_6400;
const BXCAN2_BASE: u64 = 0x4000_6800;
const USB_OTG_FS_BASE: u64 = 0x5000_0000;
const PWR_CR: u64 = 0x4000_7000;
const BKP_BASE: u64 = 0x4000_6C00;
const DBGMCU_IDCODE: u64 = 0xE004_2000;
const SRAM_BASE: u64 = 0x2000_0000;

fn load_stm32f105rb() -> (ChipDescriptor, Machine<CortexM>) {
    let chip = ChipDescriptor::from_file(common::root("configs/chips/stm32f105rb.yaml"))
        .expect("load configs/chips/stm32f105rb.yaml");
    let manifest: SystemManifest =
        serde_yaml::from_str("name: stm32f105rb-smoke\nchip: stm32f105rb.yaml\n")
            .expect("parse manifest");
    let mut bus = SystemBus::from_config(&chip, &manifest).expect("build STM32F105RB bus");
    let (cpu, _) = configure_cortex_m(&mut bus);
    (chip, Machine::new(cpu, bus))
}

fn verify_bxcan_loopback(bus: &mut SystemBus, base: u64, std_id: u32, payload_lo: u32) {
    // Enter init mode and confirm INAK handshake.
    bus.write_u32(base + 0x000, 1).unwrap();
    assert_ne!(bus.read_u32(base + 0x004).unwrap() & 1, 0, "MSR.INAK");

    // Valid timing (TS1=1, TS2=1) + LBKM (bit 30), then leave init mode.
    bus.write_u32(base + 0x01C, (1 << 30) | (1 << 20) | (1 << 16))
        .unwrap();
    bus.write_u32(base + 0x000, 0).unwrap();
    assert_eq!(bus.read_u32(base + 0x004).unwrap() & 1, 0, "INAK cleared");

    // Install 32-bit mask filter bank 0 accepting `std_id` into FIFO0.
    let val = (std_id & 0x7FF) << 21;
    bus.write_u32(base + 0x200, 1).unwrap(); // FMR.FINIT = 1
    bus.write_u32(base + 0x20C, 1).unwrap(); // FS1R: 32-bit
    bus.write_u32(base + 0x204, 0).unwrap(); // FM1R: mask mode
    bus.write_u32(base + 0x214, 0).unwrap(); // FFA1R: FIFO0
    bus.write_u32(base + 0x240, val).unwrap(); // F0R1
    bus.write_u32(base + 0x244, val).unwrap(); // F0R2
    bus.write_u32(base + 0x21C, 1).unwrap(); // FA1R: active
    bus.write_u32(base + 0x200, 0).unwrap(); // FMR.FINIT = 0

    // Queue 4-byte standard-ID frame in mailbox 0 and transmit.
    bus.write_u32(base + 0x188, payload_lo).unwrap(); // TDL0R
    bus.write_u32(base + 0x18C, 0).unwrap(); // TDH0R
    bus.write_u32(base + 0x184, 4).unwrap(); // TDT0R: DLC = 4
    bus.write_u32(base + 0x180, val | 1).unwrap(); // TI0R: TXRQ

    assert_eq!(bus.read_u32(base + 0x00C).unwrap() & 0x3, 1, "FMP0 = 1");
    assert_ne!(bus.read_u32(base + 0x008).unwrap() & (1 << 1), 0, "TXOK0");
    assert_eq!(
        (bus.read_u32(base + 0x1B0).unwrap() >> 21) & 0x7FF,
        std_id,
        "RI0R std id"
    );
    assert_eq!(bus.read_u32(base + 0x1B8).unwrap(), payload_lo, "RDL0R");
}

#[test]
fn descriptor_matches_rm0008_connectivity_line_geometry() {
    let (chip, machine) = load_stm32f105rb();
    assert_eq!(chip.name, "stm32f105rb");
    assert_eq!(chip.arch, Arch::Arm);
    assert_eq!(chip.core.as_deref(), Some("cortex-m3"));
    assert_eq!(chip.cpu_hz, 72_000_000);
    assert_eq!(chip.flash.base, 0x0800_0000);
    assert_eq!(chip.flash.size, 128 * 1024);
    assert_eq!(chip.ram.base, 0x2000_0000);
    assert_eq!(chip.ram.size, 64 * 1024);
    assert_eq!(chip.pins.len(), 51);
    assert_eq!(chip.analog_pins.len(), 16);

    for id in [
        "tim1",
        "tim2",
        "tim3",
        "tim4",
        "tim5",
        "tim6",
        "tim7",
        "bxcan1",
        "bxcan2",
        "usb_otg_fs",
    ] {
        assert!(
            chip.peripherals.iter().any(|p| p.id == id),
            "missing peripheral {id}"
        );
    }

    assert_eq!(
        machine.bus.read_u32(DBGMCU_IDCODE).unwrap(),
        0x1001_6418,
        "STM32F105/107 DEV_ID 0x418"
    );
}

#[test]
fn rcc_masks_dual_bxcan_usb_otg_bkp_and_blink_smoke() {
    let (_chip, mut machine) = load_stm32f105rb();

    // Connectivity-line AHBENR (DMA2EN + OTGFSEN) and APB1ENR (TIM5..7, SPI3,
    // UART4/5, CAN1/2, BKP, PWR, DAC) must not be masked off to F103 MD bits.
    let ahb_bits = (1 << 1) | (1 << 2) | (1 << 4) | (1 << 12);
    machine.bus.write_u32(RCC_AHBENR, ahb_bits).unwrap();
    assert_eq!(machine.bus.read_u32(RCC_AHBENR).unwrap(), ahb_bits);

    let apb1_bits = (1 << 3)
        | (1 << 4)
        | (1 << 5)
        | (1 << 15)
        | (1 << 19)
        | (1 << 20)
        | (1 << 25)
        | (1 << 26)
        | (1 << 27)
        | (1 << 28)
        | (1 << 29);
    machine.bus.write_u32(RCC_APB1ENR, apb1_bits).unwrap();
    assert_eq!(machine.bus.read_u32(RCC_APB1ENR).unwrap(), apb1_bits);

    // Dual bxCAN loopback smoke.
    verify_bxcan_loopback(&mut machine.bus, BXCAN1_BASE, 0x123, 0x4433_2211);
    verify_bxcan_loopback(&mut machine.bus, BXCAN2_BASE, 0x456, 0x8877_6655);

    // USB OTG FS safe window: GRSTCTL.AHBIDL set and CSRST self-clears.
    assert_eq!(
        machine.bus.read_u32(USB_OTG_FS_BASE + 0x10).unwrap(),
        0x8000_0000
    );
    machine
        .bus
        .write_u32(USB_OTG_FS_BASE + 0x10, 0x0000_0001)
        .unwrap();
    assert_eq!(
        machine.bus.read_u32(USB_OTG_FS_BASE + 0x10).unwrap(),
        0x8000_0000
    );

    // Connectivity-line backup domain exposes DR42 at 0xBC once DBP is set.
    machine.bus.write_u32(PWR_CR, 1 << 8).unwrap();
    machine.bus.write_u32(BKP_BASE + 0xBC, 0xABCD).unwrap();
    assert_eq!(machine.bus.read_u32(BKP_BASE + 0xBC).unwrap(), 0xABCD);

    // Minimal Thumb-16 blink smoke run in SRAM: MOVS r0, #1; STR r0, [r2, #0]; B .
    machine.bus.write_u32(RCC_APB2ENR, 1 << 2).unwrap(); // IOPAEN
    machine.bus.write_u32(GPIOA_CRL, 0x4444_4442).unwrap(); // PA0 output 2 MHz
    let code: [u8; 6] = [0x01, 0x20, 0x10, 0x60, 0xFE, 0xE7];
    for (i, byte) in code.iter().enumerate() {
        machine.bus.write_u8(SRAM_BASE + i as u64, *byte).unwrap();
    }
    machine.cpu.pc = SRAM_BASE as u32;
    machine.cpu.r2 = GPIOA_ODR as u32;
    machine.step().expect("MOVS r0, #1");
    machine.step().expect("STR r0, [r2, #0]");
    let gpioa = machine
        .bus
        .find_peripheral_index_by_name("gpioa")
        .expect("gpioa");
    assert_eq!(
        machine.bus.peripherals[gpioa].dev.read_gpio_output(0),
        Some(true)
    );
}
