// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! The five I²C sensors of the Arduino Nano 33 BLE Sense.
//!
//! Each test repeats the register sequence that the Arduino library for the
//! part uses and turns the counts back into units with the datasheet's
//! arithmetic, so a wrong scale, a missing calibration register or a flag that
//! never changes fails here.

use crate::common;
use common::transcript::{read_reg, run_i2c, write_reg, Step};
use labwired_core::peripherals::components::declarative_i2c::GenericI2cDevice;
use labwired_core::peripherals::i2c::I2cDevice;
use labwired_core::sim_input::SimInput;

fn dev(device_type: &str, addr: u8) -> GenericI2cDevice {
    let yaml = labwired_config::embedded_device_yaml(device_type)
        .unwrap_or_else(|| panic!("{device_type} descriptor is not embedded"));
    GenericI2cDevice::from_yaml(yaml, addr).unwrap_or_else(|e| panic!("{device_type}.yaml: {e}"))
}

fn rd(d: &mut dyn I2cDevice, ptr: u8, n: usize) -> Vec<u8> {
    run_i2c(d, &read_reg(ptr, n)).bytes
}

fn rd1(d: &mut dyn I2cDevice, ptr: u8) -> u8 {
    rd(d, ptr, 1)[0]
}

fn wr(d: &mut dyn I2cDevice, ptr: u8, value: u8) {
    run_i2c(d, &write_reg(ptr, &[value]));
}

fn wait_us(d: &mut dyn I2cDevice, us: u64) {
    run_i2c(d, &[Step::AdvanceUs(us)]);
}

fn i16s(bytes: &[u8]) -> Vec<f64> {
    bytes
        .chunks(2)
        .map(|b| f64::from(i16::from_le_bytes([b[0], b[1]])))
        .collect()
}

#[track_caller]
fn near(got: f64, want: f64, tolerance: f64) {
    assert!(
        (got - want).abs() <= tolerance,
        "got {got}, want {want} ± {tolerance}"
    );
}

#[test]
fn identity_registers() {
    for (part, addr, reg, id) in [
        ("lsm9ds1_ag", 0x6B, 0x0F, 0x68),
        ("lsm9ds1_m", 0x1E, 0x0F, 0x3D),
        ("hts221", 0x5F, 0x0F, 0xBC),
        ("lps22hb", 0x5C, 0x0F, 0xB1),
        ("apds9960", 0x39, 0x92, 0xAB),
    ] {
        assert_eq!(rd1(&mut dev(part, addr), reg), id, "{part}");
    }
}

/// FS_XL counts 0, 2, 3, 1 from the smallest range up.
#[test]
fn lsm9ds1_acceleration_follows_the_selected_range() {
    for (fs, mg_per_count) in [(0u8, 0.061), (2, 0.122), (3, 0.244), (1, 0.732)] {
        let mut d = dev("lsm9ds1_ag", 0x6B);
        d.set_input("ax", -1.5).unwrap();
        d.set_input("ay", 0.5).unwrap();
        wr(&mut d, 0x20, 0x60 | fs << 3);
        let counts = i16s(&rd(&mut d, 0x28, 6));
        for (count, g) in counts.iter().zip([-1.5, 0.5, 1.0]) {
            near(count * mg_per_count / 1000.0, g, mg_per_count / 1000.0);
        }
    }
}

#[test]
fn lsm9ds1_rotation_follows_the_selected_range_and_needs_power() {
    for (fs, mdps_per_count) in [(0u8, 8.75), (1, 17.5), (3, 70.0)] {
        let mut d = dev("lsm9ds1_ag", 0x6B);
        d.set_input("gx", 200.0).unwrap();
        d.set_input("gz", -90.0).unwrap();
        assert_eq!(rd(&mut d, 0x18, 6), [0; 6], "the gyroscope starts off");
        wr(&mut d, 0x10, 0x60 | fs << 3);
        let counts = i16s(&rd(&mut d, 0x18, 6));
        for (count, dps) in counts.iter().zip([200.0, 0.0, -90.0]) {
            near(
                count * mdps_per_count / 1000.0,
                dps,
                mdps_per_count / 1000.0,
            );
        }
    }
}

/// Start-up and polling as in Arduino_LSM9DS1.
#[test]
fn lsm9ds1_data_ready_flags_rise_and_clear_on_read() {
    let mut d = dev("lsm9ds1_ag", 0x6B);
    wr(&mut d, 0x22, 0x05);
    assert_eq!(rd1(&mut d, 0x22), 0x04, "SW_RESET clears itself");
    wait_us(&mut d, 20_000);
    assert_eq!(rd1(&mut d, 0x27) & 3, 0, "nothing runs yet");
    wr(&mut d, 0x10, 0x78);
    wr(&mut d, 0x20, 0x70);
    wait_us(&mut d, 9_000);
    assert_eq!(rd1(&mut d, 0x27) & 3, 3);
    assert_eq!(rd1(&mut d, 0x17) & 3, 3, "the same flags at 17h");
    rd(&mut d, 0x28, 6);
    assert_eq!(rd1(&mut d, 0x27) & 3, 2, "only the gyroscope is left");
    rd(&mut d, 0x18, 6);
    assert_eq!(rd1(&mut d, 0x27) & 3, 0);
    wait_us(&mut d, 9_000);
    assert_eq!(rd1(&mut d, 0x27) & 3, 3, "the next sample");
    // A software reset powers both down again.
    wr(&mut d, 0x22, 0x05);
    assert_eq!((rd1(&mut d, 0x10), rd1(&mut d, 0x20)), (0, 0));
}

#[test]
fn lsm9ds1_magnetic_field_follows_the_selected_range() {
    for (fs, mgauss_per_count) in [(0u8, 0.14), (1, 0.29), (2, 0.43), (3, 0.58)] {
        let mut d = dev("lsm9ds1_m", 0x1E);
        d.set_input("mx", 0.25).unwrap();
        d.set_input("my", -0.3).unwrap();
        d.set_input("mz", 0.45).unwrap();
        wait_us(&mut d, 200_000);
        assert_eq!(rd1(&mut d, 0x27), 0, "powered down out of reset");
        wr(&mut d, 0x21, fs << 5);
        wr(&mut d, 0x22, 0x00);
        wait_us(&mut d, 51_000);
        assert_eq!(rd1(&mut d, 0x27) & 0x08, 0x08, "ZYXDA");
        // Bit 7 of the sub-address asks for auto-increment.
        let counts = i16s(&rd(&mut d, 0x28 | 0x80, 6));
        for (count, gauss) in counts.iter().zip([0.25, -0.3, 0.45]) {
            near(
                count * mgauss_per_count / 1000.0,
                gauss,
                mgauss_per_count / 1000.0,
            );
        }
        assert_eq!(rd1(&mut d, 0x27) & 0x08, 0, "cleared by the read");
    }
}

/// Calibration, one-shot and interpolation as in Arduino_HTS221.
#[test]
fn hts221_interpolates_to_the_stimulus_over_its_whole_range() {
    for (humidity, temperature) in [(0.0, -40.0), (45.0, 22.0), (64.5, 25.5), (100.0, 120.0)] {
        let mut d = dev("hts221", 0x5F);
        d.set_input("humidity", humidity).unwrap();
        d.set_input("temperature", temperature).unwrap();

        let top = u16::from(rd1(&mut d, 0x35));
        let h0 = f64::from(rd1(&mut d, 0x30)) / 2.0;
        let h1 = f64::from(rd1(&mut d, 0x31)) / 2.0;
        let t0 = f64::from(u16::from(rd1(&mut d, 0x32)) | (top & 0x03) << 8) / 8.0;
        let t1 = f64::from(u16::from(rd1(&mut d, 0x33)) | (top & 0x0C) << 6) / 8.0;
        let word = |d: &mut GenericI2cDevice, reg: u8| i16s(&rd(d, reg | 0x80, 2))[0];
        let (h0_out, h1_out) = (word(&mut d, 0x36), word(&mut d, 0x3A));
        let (t0_out, t1_out) = (word(&mut d, 0x3C), word(&mut d, 0x3E));

        wr(&mut d, 0x20, 0x84);
        wait_us(&mut d, 200_000);
        assert_eq!(rd1(&mut d, 0x27) & 3, 0, "one-shot mode waits");
        wr(&mut d, 0x21, 0x01);
        assert_eq!(rd1(&mut d, 0x27) & 3, 0, "converting");
        wait_us(&mut d, 81_000);
        assert_eq!(rd1(&mut d, 0x27) & 3, 3);

        let h = word(&mut d, 0x28);
        assert_eq!(rd1(&mut d, 0x27) & 3, 1, "humidity read, temperature left");
        let t = word(&mut d, 0x2A);
        near(
            h0 + (h - h0_out) * (h1 - h0) / (h1_out - h0_out),
            humidity,
            0.01,
        );
        near(
            t0 + (t - t0_out) * (t1 - t0) / (t1_out - t0_out),
            temperature,
            0.02,
        );
    }
}

/// Arduino_LPS22HB writes ONE_SHOT, waits until it reads back 0 and then
/// fetches the output one byte at a time.
#[test]
fn lps22hb_one_shot_ends_and_gives_the_pressure() {
    for pressure in [260.0, 1013.25, 1260.0] {
        let mut d = dev("lps22hb", 0x5C);
        d.set_input("pressure", pressure).unwrap();
        d.set_input("temperature", -12.5).unwrap();
        wr(&mut d, 0x11, 0x01);
        assert_eq!(rd1(&mut d, 0x11) & 0x01, 0);
        let bytes: Vec<u32> = (0x28..0x2B).map(|r| u32::from(rd1(&mut d, r))).collect();
        let raw = bytes[0] | bytes[1] << 8 | bytes[2] << 16;
        near(f64::from(raw) / 4096.0, pressure, 0.001);
        near(i16s(&rd(&mut d, 0x2B, 2))[0] / 100.0, -12.5, 0.01);
    }
}

#[test]
fn lps22hb_status_follows_the_data_rate() {
    let mut d = dev("lps22hb", 0x5C);
    wait_us(&mut d, 100_000);
    assert_eq!(rd1(&mut d, 0x27) & 3, 0, "powered down out of reset");
    wr(&mut d, 0x10, 0x50);
    wait_us(&mut d, 14_000);
    assert_eq!(rd1(&mut d, 0x27) & 3, 3);
    rd(&mut d, 0x28, 5);
    assert_eq!(rd1(&mut d, 0x27) & 3, 0);
    // SWRESET restores the defaults.
    wr(&mut d, 0x11, 0x04);
    assert_eq!((rd1(&mut d, 0x10), rd1(&mut d, 0x11)), (0x00, 0x10));
}

#[test]
fn apds9960_reports_light_and_proximity_only_while_switched_on() {
    let mut d = dev("apds9960", 0x39);
    for (key, value) in [
        ("clear", 1200.0),
        ("red", 500.0),
        ("green", 400.0),
        ("blue", 300.0),
        ("proximity", 77.0),
    ] {
        d.set_input(key, value).unwrap();
    }
    wait_us(&mut d, 10_000);
    assert_eq!(rd1(&mut d, 0x93) & 3, 0, "off out of reset");
    assert_eq!(rd(&mut d, 0x94, 9), [0; 9]);

    wr(&mut d, 0x80, 0x07);
    wait_us(&mut d, 10_000);
    assert_eq!(rd1(&mut d, 0x93) & 3, 3);
    let light: Vec<u16> = rd(&mut d, 0x94, 8)
        .chunks(2)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
        .collect();
    assert_eq!(light, [1200, 500, 400, 300]);
    assert_eq!(rd1(&mut d, 0x93) & 3, 2, "light read, proximity left");
    assert_eq!(rd1(&mut d, 0x9C), 77);
    assert_eq!(rd1(&mut d, 0x93) & 3, 0);

    wr(&mut d, 0x80, 0x00);
    assert_eq!(rd(&mut d, 0x94, 9), [0; 9]);
}

/// The board file puts all five on the chip's first I²C controller. Each
/// identity register is read there the way Mbed OS does it: the TWI master
/// with byte registers (`ENABLE = 5`), a write, a repeated START and a read.
#[test]
fn the_board_answers_on_the_i2c_controller() {
    use labwired_core::Bus;
    const TWI0: u64 = 0x4000_3000;
    const SHORT_BB_STOP: u32 = 2;

    let chip = labwired_config::ChipDescriptor::from_file(common::root(
        "configs/chips/boards/nrf52840-arduino-nano-33ble.yaml",
    ))
    .unwrap();
    let board = labwired_config::SystemManifest::from_file(common::root(
        "configs/systems/arduino-nano-33-ble-sense.yaml",
    ))
    .unwrap();
    let mut bus = labwired_core::bus::SystemBus::from_config(&chip, &board).unwrap();

    let mut read_id = |address: u32, register: u32| -> Option<u32> {
        let mut event = |bus: &mut labwired_core::bus::SystemBus, offset: u64| -> bool {
            for _ in 0..100_000 {
                if bus.read_u32(TWI0 + 0x124).unwrap() == 1 {
                    return false; // EVENTS_ERROR: nothing answered
                }
                if bus.read_u32(TWI0 + offset).unwrap() == 1 {
                    bus.write_u32(TWI0 + offset, 0).unwrap();
                    return true;
                }
                bus.tick_peripherals_fully_forced();
            }
            panic!("event {offset:#x} never came");
        };
        bus.write_u32(TWI0 + 0x500, 5).unwrap(); // ENABLE
        bus.write_u32(TWI0 + 0x124, 0).unwrap();
        bus.write_u32(TWI0 + 0x588, address).unwrap(); // ADDRESS
        bus.write_u32(TWI0 + 0x200, 0).unwrap(); // SHORTS
        bus.write_u32(TWI0 + 0x008, 1).unwrap(); // STARTTX
        bus.write_u32(TWI0 + 0x51C, register).unwrap(); // TXD
        if !event(&mut bus, 0x11C) {
            bus.write_u32(TWI0 + 0x014, 1).unwrap(); // STOP
            bus.write_u32(TWI0 + 0x124, 0).unwrap();
            assert!(event(&mut bus, 0x104));
            return None;
        }
        bus.write_u32(TWI0 + 0x200, SHORT_BB_STOP).unwrap();
        bus.write_u32(TWI0 + 0x000, 1).unwrap(); // STARTRX
        assert!(event(&mut bus, 0x108)); // RXDREADY
        let value = bus.read_u32(TWI0 + 0x518).unwrap();
        assert!(event(&mut bus, 0x104)); // STOPPED
        Some(value)
    };
    for (address, register, id) in [
        (0x6B, 0x0F, 0x68),
        (0x1E, 0x0F, 0x3D),
        (0x5F, 0x0F, 0xBC),
        (0x5C, 0x0F, 0xB1),
        (0x39, 0x92, 0xAB),
    ] {
        assert_eq!(read_id(address, register), Some(id), "{address:#x}");
    }
    assert_eq!(read_id(0x77, 0xD0), None, "no BME280 on this board");
}
