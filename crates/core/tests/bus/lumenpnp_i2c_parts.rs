// LabWired - Firmware Simulation Platform
// SPDX-License-Identifier: MIT

//! The two I²C parts of the Opulo LumenPnP main board that the engine lacked:
//! the XGZP6857D vacuum sensor and the PCA9545A switch that puts two of them,
//! with the same fixed address, on one bus. The unit tests of the switch are
//! beside its model, `peripherals/components/tca9548a.rs`.

mod xgzp6857d {
    use labwired_core::peripherals::components::xgzp6857d::*;
    use labwired_core::peripherals::i2c::I2cDevice;
    use labwired_core::sim_input::SimInput;

    fn command(sensor: &mut Xgzp6857d, value: u8) {
        sensor.start();
        sensor.write(0x30);
        sensor.write(value);
        sensor.stop();
    }

    fn read_register(sensor: &mut Xgzp6857d, register: u8) -> u8 {
        sensor.start();
        sensor.write(register);
        sensor.start();
        sensor.read()
    }

    fn pressure_raw(sensor: &mut Xgzp6857d) -> i32 {
        let high = read_register(sensor, 0x06);
        let mid = sensor.read();
        let low = sensor.read();
        i32::from_be_bytes([if high & 0x80 == 0 { 0 } else { 0xff }, high, mid, low])
    }

    #[test]
    fn signed_samples_use_the_specific_parts_pressure_scale() {
        let mut sensor = Xgzp6857d::new();
        sensor.set_input("pressure_pa", -50_000.0).unwrap();
        sensor.set_input("temperature_c", -12.5).unwrap();
        command(&mut sensor, 0x0a);
        sensor.advance_time_us(20_000);
        assert_eq!(pressure_raw(&mut sensor), -1_600_000);
        let temperature = i16::from_be_bytes([sensor.read(), sensor.read()]);
        assert_eq!(temperature, -3200);
        sensor.set_input("pressure_pa", 200_000.0).unwrap();
        command(&mut sensor, 0x0a);
        sensor.advance_time_us(20_000);
        assert_eq!(pressure_raw(&mut sensor), 6_400_000);
    }

    #[test]
    fn polling_does_not_advance_time_and_samples_publish_at_completion() {
        let mut sensor = Xgzp6857d::new();
        command(&mut sensor, 0x0a);
        for _ in 0..100 {
            assert_eq!(read_register(&mut sensor, 0x30), 0x0a);
        }
        sensor.set_input("pressure_pa", -40_000.0).unwrap();
        sensor.advance_time_us(19_999);
        assert_eq!(pressure_raw(&mut sensor), 0);
        assert_eq!(read_register(&mut sensor, 0x30), 0x0a);
        sensor.advance_time_us(1);
        assert_eq!(read_register(&mut sensor, 0x30), 0x02);
        assert_eq!(pressure_raw(&mut sensor), -1_280_000);
        sensor.set_input("pressure_pa", -60_000.0).unwrap();
        assert_eq!(pressure_raw(&mut sensor), -1_280_000);
    }

    #[test]
    fn periodic_command_keeps_busy_and_sleeps_between_conversions() {
        let mut sensor = Xgzp6857d::new();
        sensor.set_input("pressure_pa", -10_000.0).unwrap();
        command(&mut sensor, 0x1b);
        sensor.advance_time_us(20_000);
        assert_eq!(pressure_raw(&mut sensor), -320_000);
        assert_eq!(read_register(&mut sensor, 0x30), 0x1b);
        sensor.set_input("pressure_pa", -20_000.0).unwrap();
        sensor.advance_time_us(62_500 + 19_999);
        assert_eq!(pressure_raw(&mut sensor), -320_000);
        sensor.advance_time_us(1);
        assert_eq!(pressure_raw(&mut sensor), -640_000);
        command(&mut sensor, 0x00);
        sensor.set_input("pressure_pa", 0.0).unwrap();
        sensor.advance_time_us(1_000_000);
        assert_eq!(pressure_raw(&mut sensor), -640_000);
    }

    #[test]
    fn range_validation_and_read_only_output_registers() {
        let mut sensor = Xgzp6857d::new();
        assert!(sensor.set_input("pressure_pa", f64::NAN).is_err());
        assert!(sensor.set_input("pressure_pa", -100_001.0).is_err());
        assert!(sensor.set_input("temperature_c", 101.0).is_err());
        assert!(sensor.set_input("unknown", 0.0).is_err());
        sensor.start();
        sensor.write(0x06);
        sensor.write(0xff);
        assert_eq!(pressure_raw(&mut sensor), 0);
    }
}

mod pca9545a {
    use labwired_core::peripherals::components::xgzp6857d::Xgzp6857d;
    use labwired_core::peripherals::components::Tca9548a;
    use labwired_core::peripherals::i2c::I2cDevice;
    use labwired_core::sim_input::SimInput;

    fn select_channels(mux: &mut Tca9548a, mask: u8) {
        mux.select_address(mux.address());
        mux.start();
        mux.write(mask);
        mux.stop();
    }

    fn command(mux: &mut Tca9548a, command: u8) {
        mux.select_address(0x6d);
        mux.start();
        mux.write(0x30);
        mux.write(command);
        mux.stop();
    }

    fn read_pressure_bytes(mux: &mut Tca9548a) -> [u8; 3] {
        mux.select_address(0x6d);
        mux.start();
        mux.write(0x06);
        mux.start();
        [mux.read(), mux.read(), mux.read()]
    }

    #[test]
    fn channel_mask_becomes_active_only_after_stop() {
        let mut mux = Tca9548a::pca9545a(0x70);
        mux.attach(0, Box::new(Xgzp6857d::new())).unwrap();
        assert!(!mux.claims_address(0x6d));
        mux.select_address(0x70);
        mux.start();
        mux.write(1);
        assert_eq!(mux.control_register(), 1);
        assert!(!mux.claims_address(0x6d));
        mux.select_address(0x6d);
        mux.start();
        assert_eq!(mux.read(), 0xff);
        mux.stop();
        assert!(mux.claims_address(0x6d));
    }

    #[test]
    fn same_address_sensors_are_independent_and_disabled_sensor_keeps_converting() {
        let mut mux = Tca9548a::pca9545a(0x70);
        for (channel, pressure) in [(0, -30_000.0), (1, -60_000.0)] {
            let mut sensor = Xgzp6857d::new();
            sensor.set_input("pressure_pa", pressure).unwrap();
            sensor.set_component_id(format!("vac{}", channel + 1));
            mux.attach(channel, Box::new(sensor)).unwrap();
        }
        select_channels(&mut mux, 1);
        command(&mut mux, 0x0a);
        select_channels(&mut mux, 2);
        command(&mut mux, 0x0a);
        mux.advance_time_us(20_000);
        let second = read_pressure_bytes(&mut mux);
        assert_eq!(second, (-1_920_000i32).to_be_bytes()[1..]);
        select_channels(&mut mux, 1);
        let first = read_pressure_bytes(&mut mux);
        assert_eq!(first, (-960_000i32).to_be_bytes()[1..]);
        select_channels(&mut mux, 3);
        let collision = read_pressure_bytes(&mut mux);
        assert_eq!(collision, std::array::from_fn(|i| first[i] & second[i]));
        let mut ids = Vec::new();
        mux.for_each_sim_input(&mut |input| {
            ids.push(input.component_id().unwrap().to_owned());
            false
        });
        assert_eq!(ids, ["vac1", "vac2"]);
    }
}

mod from_manifest {
    use labwired_core::peripherals::components::i2c_factory;

    #[test]
    fn lumenpnp_pressure_tree_preserves_fixed_addresses_and_four_channel_limit() {
        let mut manifest: labwired_config::SystemManifest = serde_yaml::from_str(
            r#"
name: lumenpnp-pressure
chip: stm32f407
external_devices:
  - id: vac_mux
    type: pca9545a
    connection: i2c1
  - id: vac1
    type: xgzp6857d
    connection: vac_mux
    channel: 0
  - id: vac2
    type: xgzp6857d
    connection: vac_mux
    channel: 1
"#,
        )
        .unwrap();
        assert_eq!(
            i2c_factory::validate_i2c_mux_topology(&manifest).unwrap(),
            ["vac1", "vac2"]
        );
        let mut device = i2c_factory::build_i2c_tree(&manifest, &manifest.external_devices[0])
            .unwrap()
            .unwrap();
        assert_eq!(device.address(), 0x70);
        assert!(!device.claims_address(0x6d));
        let mut ids = Vec::new();
        device.for_each_sim_input(&mut |input| {
            let id = input.component_id().unwrap().to_owned();
            input
                .set_input(
                    "pressure_pa",
                    if id == "vac1" { -30_000.0 } else { -60_000.0 },
                )
                .unwrap();
            ids.push(id);
            false
        });
        assert_eq!(ids, ["vac1", "vac2"]);
        for (mask, expected_raw) in [(1, -960_000i32), (2, -1_920_000i32)] {
            device.select_address(0x70);
            device.start();
            device.write(mask);
            device.stop();
            assert!(device.claims_address(0x6d));
            device.select_address(0x6d);
            device.start();
            device.write(0x30);
            device.write(0x0a);
            device.stop();
            device.advance_time_us(20_000);
            device.select_address(0x6d);
            device.start();
            device.write(0x06);
            device.start();
            assert_eq!(
                [device.read(), device.read(), device.read()],
                expected_raw.to_be_bytes()[1..]
            );
            device.stop();
        }
        manifest.external_devices[2].channel = Some(4);
        assert!(i2c_factory::validate_i2c_mux_topology(&manifest).is_err());
    }

    #[test]
    fn lumenpnp_parts_reject_incompatible_i2c_addresses() {
        let config = std::collections::HashMap::new();
        assert_eq!(
            i2c_factory::build_i2c_device("xgzp6857d", &config)
                .unwrap()
                .address(),
            0x6d
        );
        let mut config = config;
        config.insert("i2c_address".to_owned(), serde_yaml::Value::from(0x58));
        assert!(i2c_factory::build_i2c_device("xgzp6857d", &config).is_none());
        config.insert("i2c_address".to_owned(), serde_yaml::Value::from(0x74));
        assert!(i2c_factory::build_i2c_device("pca9545a", &config).is_none());
    }
}
