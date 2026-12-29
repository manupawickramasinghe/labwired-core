// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! `board.chip.current_a`: what the ESP32-C3 draws from its supply follows the
//! CPU, with the datasheet's 28 mA running, 21 mA waiting for an interrupt and
//! 1 uA in reset.
//!
//! `tests/fixtures/esp32c3-half-asleep.elf` wakes every millisecond and counts
//! for half a millisecond. By hand: (28 + 21) / 2 = 24.5 mA.

use crate::common::root;
use labwired_config::{ChipDescriptor, SystemManifest};
use labwired_core::cosim::{CosimSession, CosimSignalValue, RoutingError};
use labwired_core::session::machine::SessionMachine;
use labwired_core::system::builder::{
    build_machine, BootMode, BuildOptions, BuildRequest, FirmwareSource,
};
use labwired_core::AdvanceRequest;
use std::path::Path;

const ROUTE: &str = "board.chip.current_a";
const CYCLES_PER_US: u64 = 160;

/// A model that reads the current every `step_us`, a faster model beside it,
/// and a supply that is 0 V from 5 ms to 7 ms.
fn rig(
    chip: &ChipDescriptor,
    step_us: u64,
    extra: &str,
) -> (Box<dyn SessionMachine>, CosimSession) {
    let manifest: SystemManifest = serde_yaml::from_str(&format!(
        r#"
name: current
chip: esp32c3
external_devices: []
{extra}
cosim_models:
  - id: reader
    adapter: analog
    step_ns: {}
    inputs: {{ amps: {ROUTE} }}
    config: {{ substeps: 1, sources: {{ amps: Vamps }}, probes: {{ a: "v(a)" }}, netlist_text: "Vamps a 0 dc 0\nR1 a 0 1k" }}
  - id: supply
    adapter: analog
    step_ns: 10000
    outputs: {{ v: board.power.vdd_volts }}
    config: {{ substeps: 1, probes: {{ v: "v(vdd)" }}, netlist_text: "V1 vdd 0 PWL(0 3.3 5m 3.3 5.001m 0 7m 0 7.001m 3.3)\nR1 vdd 0 1k" }}
"#,
        step_us * 1000
    ))
    .expect("manifest");
    let elf = std::fs::read(root("tests/fixtures/esp32c3-half-asleep.elf")).expect("fixture");
    // With the ROM, interrupts go through the chip's interrupt matrix.
    let rom = |name| std::fs::read(root("crates/core/roms/esp32c3").join(name)).expect("ROM");
    let blobs = [
        ("esp32c3_irom".to_string(), rom("esp32c3_rom.bin")),
        ("esp32c3_drom".to_string(), rom("esp32c3_drom.bin")),
    ]
    .into_iter()
    .collect();
    let machine = build_machine(BuildRequest {
        chip,
        system: &manifest,
        firmware: FirmwareSource::Elf(&elf),
        boot: BootMode::FastBoot,
        blobs: &blobs,
        options: BuildOptions::default(),
    })
    .expect("build")
    .machine;
    let session = machine
        .bind_cosim(&manifest.cosim_models, Path::new("."))
        .expect("bind")
        .expect("models");
    (machine, session)
}

fn chip() -> ChipDescriptor {
    ChipDescriptor::from_file(root("configs/chips/esp32c3.yaml")).expect("chip")
}

/// The value the reading model gets at each of its steps, in mA.
fn readings(step_us: u64, fast: bool, until_us: u64) -> Vec<f64> {
    let (mut machine, mut session) = rig(&chip(), step_us, "");
    assert_eq!(session.binding_errors(), &[] as &[RoutingError]);
    machine.set_optimized_execution(fast);
    (1..=until_us / step_us)
        .map(|step| {
            let end = step * step_us * CYCLES_PER_US;
            while machine.cycles() < end {
                let request = AdvanceRequest::run(None).with_cycle_limit(end - machine.cycles());
                machine.advance_cosim(&mut session, request).expect("run");
            }
            match session.signals().get(ROUTE) {
                Some(CosimSignalValue::F64(amps)) => amps * 1000.0,
                other => panic!("no current: {other:?}"),
            }
        })
        .collect()
}

#[test]
fn a_program_that_waits_half_of_the_time_draws_the_average() {
    for fast in [false, true] {
        // One step holds a whole period, although the model beside it steps
        // 100 times as often.
        let each_ms = readings(1000, fast, 12_000);
        for ms in [1, 2, 3, 4, 8, 9, 10, 11] {
            assert!(
                (each_ms[ms] - 24.5).abs() < 0.05,
                "fast {fast}, ms {ms}: {} mA",
                each_ms[ms]
            );
        }
        // Without a supply from 5 ms to 7 ms.
        assert!((each_ms[6] - 0.001).abs() < 1e-6, "{} mA", each_ms[6]);
    }
}

#[test]
fn short_steps_see_the_cpu_run_and_wait() {
    let steps = readings(10, true, 4_000);
    let near = |ma: f64| {
        steps[100..]
            .iter()
            .filter(|s| (*s - ma).abs() < 1e-9)
            .count()
    };
    let (running, waiting) = (near(28.0), near(21.0));
    assert!((146..=151).contains(&running), "{running} steps at 28 mA");
    assert!((146..=151).contains(&waiting), "{waiting} steps at 21 mA");
    let mean = steps[100..].iter().sum::<f64>() / 300.0;
    assert!((mean - 24.5).abs() < 0.05, "{mean} mA");
}

#[test]
fn what_the_descriptor_does_not_say_is_refused() {
    let mut silent = chip();
    silent.supply_monitor.as_mut().expect("monitor").current = None;
    for (chip, extra) in [(silent, ""), (chip(), "cpu_hz: 40000000")] {
        let (_, session) = rig(&chip, 10, extra);
        assert!(
            matches!(
                session.binding_errors(),
                [RoutingError::NoChipCurrent { .. }]
            ),
            "{:?}",
            session.binding_errors()
        );
    }
}
