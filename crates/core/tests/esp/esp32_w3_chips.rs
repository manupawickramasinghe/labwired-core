// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! Wave 3 ESP chip fixes (F12 ESP32 classic, F14 ESP32-H2/C6, F15 ESP32-S2).

use crate::common;
use labwired_config::{ChipDescriptor, SystemManifest};
use labwired_core::bus::SystemBus;
use labwired_core::cpu::XtensaLx7;
use labwired_core::memory::ProgramImage;
use labwired_core::system::xtensa::{
    attach_esp32s2_flash, configure_xtensa_esp32, ESP32S2_DROM0_BASE,
};
use labwired_core::{Arch, Bus, Machine};

fn load_chip_bus(chip_rel: &str) -> SystemBus {
    let chip_path = common::root(chip_rel);
    let chip = ChipDescriptor::from_file(&chip_path)
        .unwrap_or_else(|e| panic!("load {chip_rel}: {e}"));
    let manifest = SystemManifest {
        chip: chip_path.to_string_lossy().into_owned(),
        ..Default::default()
    };
    SystemBus::from_config(&chip, &manifest).unwrap_or_else(|e| panic!("build bus {chip_rel}: {e}"))
}

#[test]
fn esp32s2_drom0_region_maps_0x3f000020_for_direct_elf_load() {
    let mut bus = load_chip_bus("configs/chips/esp32s2.yaml");
    bus.bit_band_enabled = false;
    let mut image = ProgramImage::new(0x4008_0000, Arch::XtensaLx7);
    image.add_segment(0x3F00_0020, b"S2RO".to_vec());
    image.add_segment(0x4008_0000, vec![0x1D, 0xF0, 0x00, 0x00]); // retw.n + nop bytes

    let mut machine = Machine::new(XtensaLx7::new(), bus);
    machine
        .load_firmware(&image)
        .expect("ESP-IDF DROM0 .rodata at 0x3F00_0020 must load cleanly");
    assert_eq!(
        machine.bus.read_u32(0x3F00_0020).expect("read DROM0"),
        u32::from_le_bytes(*b"S2RO")
    );
    // Window ends at 0x3F3F_0000 (SOC_DROM0_ADDRESS_HIGH), below UART0 at 0x3F40_0000.
    assert!(machine.bus.read_u8(0x3F3E_FFFF).is_ok());
    assert!(machine.bus.read_u8(0x3F3F_0000).is_err());
    assert!(machine.bus.read_u8(0x3F40_0000).is_ok());
}

#[test]
fn esp32s2_attach_flash_replaces_descriptor_drom0_extra_mem() {
    let mut bus = load_chip_bus("configs/chips/esp32s2.yaml");
    bus.write_u32(0x3F00_0020, 0xCAFE_BABE)
        .expect("write linear drom0");
    assert!(bus
        .extra_mem
        .iter()
        .any(|m| m.base_addr == ESP32S2_DROM0_BASE as u64));

    let _flash = attach_esp32s2_flash(&mut bus, 4 * 1024 * 1024);
    assert!(
        bus.extra_mem
            .iter()
            .all(|m| m.base_addr != ESP32S2_DROM0_BASE as u64),
        "attach_esp32s2_flash must remove linear drom0 so FlashXip owns 0x3F00_0000"
    );
    // Unmapped MMU entry reads 0 through FlashXip, never the stale linear sentinel.
    assert_eq!(
        bus.read_u32(0x3F00_0020).expect("read XIP drom0"),
        0,
        "stale extra_mem sentinel must not shadow FlashXip"
    );
}

#[test]
fn esp32h2_svd_blocks_and_assist_debug_0x600c2074_decode() {
    let mut bus = load_chip_bus("configs/chips/esp32h2.yaml");
    for (name, addr) in [
        ("timg0", 0x6000_9000u64),
        ("timg1", 0x6000_A000),
        ("systimer", 0x6000_B000),
        ("pmu", 0x600B_0000),
        ("lp_clkrst", 0x600B_0400),
        ("lp_timer", 0x600B_0C00),
        ("lp_aon", 0x600B_1000),
        ("lp_wdt", 0x600B_1C00),
        ("assist_debug_c0re_0_debug_mode", 0x600C_2074),
    ] {
        bus.read_u32(addr)
            .unwrap_or_else(|e| panic!("H2 {name} @ {addr:#010x} faulted: {e:?}"));
    }

    // Verify ASSIST_DEBUG register round-trips.
    bus.write_u32(0x600C_2074, 0x0000_0001)
        .expect("write C0RE_0_DEBUG_MODE");
    assert_eq!(bus.read_u32(0x600C_2074).unwrap(), 0x0000_0001);

    // Verify LP_TIMER UPDATE bit-28 strobe advances on H2 in both scheduler
    // and legacy-walk builds.
    let lp_idx = bus
        .find_peripheral_index_by_name("lp_timer")
        .expect("H2 lp_timer registered");
    bus.write_u32(0x600B_0C10, 1 << 28).expect("UPDATE strobe");
    let t0 = bus.read_u32(0x600B_0C14).unwrap();
    if bus.peripherals[lp_idx].dev.uses_scheduler() {
        bus.peripherals[lp_idx].dev.sync_to(250);
    } else {
        bus.peripherals[lp_idx].dev.tick_elapsed(250);
    }
    bus.write_u32(0x600B_0C10, 1 << 28).expect("UPDATE strobe");
    let t1 = bus.read_u32(0x600B_0C14).unwrap();
    assert_eq!(t1, t0 + 250);
    assert_eq!(bus.read_u32(0x600B_0C18).unwrap(), 0);
}

#[test]
fn esp32c6_lp_timer_update_strobe_advances_rtc_time() {
    let mut bus = load_chip_bus("configs/chips/esp32c6.yaml");
    let lp_idx = bus
        .find_peripheral_index_by_name("lp_timer")
        .expect("C6 lp_timer registered");

    // Mirror esp_rtc_get_time_us -> rtc_time_get -> lp_timer_hal_get_cycle_count.
    bus.write_u32(0x600B_0C10, 1 << 28).expect("UPDATE strobe");
    assert_eq!(
        bus.read_u32(0x600B_0C10).unwrap() & (1 << 28),
        0,
        "MAIN_TIMER_UPDATE must self-clear"
    );
    let b0_initial = bus.read_u32(0x600B_0C14).unwrap();

    if bus.peripherals[lp_idx].dev.uses_scheduler() {
        bus.peripherals[lp_idx].dev.sync_to(1024);
    } else {
        bus.peripherals[lp_idx].dev.tick_elapsed(1024);
    }
    bus.write_u32(0x600B_0C10, 1 << 28).expect("UPDATE strobe");
    let b0_next = bus.read_u32(0x600B_0C14).unwrap();
    let b1_prev = bus.read_u32(0x600B_0C1C).unwrap();
    assert_eq!(b0_next, b0_initial + 1024);
    assert_eq!(b1_prev, b0_initial);
}

#[test]
fn esp32_classic_image_header_reports_4mb_and_all_revs() {
    let mut bus = SystemBus::empty();
    let _cpu = configure_xtensa_esp32(&mut bus);
    let mut hdr = [0u8; 24];
    for (i, slot) in hdr.iter_mut().enumerate() {
        *slot = bus
            .read_u8(0x3F40_0000 + i as u64)
            .expect("read classic esp_image_header_t");
    }
    assert_eq!(hdr[0], 0xE9, "ESP_IMAGE_HEADER_MAGIC");
    assert_eq!(hdr[2], 0x02, "ESP_IMAGE_SPI_MODE_DIO");
    assert_eq!(hdr[3] & 0xF0, 0x20, "4 MiB flash matches flash_icache");
    assert_eq!(u16::from_le_bytes([hdr[12], hdr[13]]), 0, "ESP32 chip_id");
    assert_eq!(
        u16::from_le_bytes([hdr[17], hdr[18]]),
        0xFFFF,
        "max_chip_rev_full accepts all classic ESP32 revisions"
    );
}
