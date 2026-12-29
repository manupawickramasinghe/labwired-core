// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! A bare ELF on the ESP32-C3 has no boot ROM and no bootloader that could load
//! it again after a loss of supply. The simulator put it into memory at the
//! start, so it has to do that at every power-up.
//!
//! The firmware is `tests/fixtures/esp32c3-restart.elf`. It changes its own data
//! and overwrites its own first instructions, so it only starts again if both
//! are loaded again, and it stores the stack pointer it was given.

use crate::common::root;
use labwired_config::{ChipDescriptor, SystemManifest};
use labwired_core::session::machine::SessionMachine;
use labwired_core::system::builder::{
    build_machine, BootMode, BuildOptions, BuildRequest, FirmwareSource,
};
use labwired_core::AdvanceRequest;
use std::path::Path;

const DATA: u64 = 0x3FC8_0000;
const CYCLES_PER_MS: u64 = 160_000;

/// The supply is gone (0 V) from 2 ms to 3 ms, and too low (2.2 V) from 5 ms to 6 ms.
const TWO_DIPS: &str = "V1 vdd 0 PWL(0 3.3 2m 3.3 2.01m 0 3m 0 3.01m 3.3 5m 3.3 5.01m 2.2 6m 2.2 6.01m 3.3)\\nR1 vdd 0 1k";

#[test]
fn a_bare_elf_is_loaded_again_after_a_loss_of_supply() {
    let chip = ChipDescriptor::from_file(root("configs/chips/esp32c3.yaml")).expect("chip");
    let manifest: SystemManifest = serde_yaml::from_str(&format!(
        "name: dips\nchip: esp32c3\nexternal_devices: []\ncosim_models:\n  \
         - {{ id: supply, adapter: analog, step_ns: 10000, outputs: {{ v: board.power.vdd_volts }}, \
         config: {{ substeps: 1, probes: {{ v: \"v(vdd)\" }}, netlist_text: \"{TWO_DIPS}\" }} }}\n"
    ))
    .expect("manifest");
    let elf = std::fs::read(root("tests/fixtures/esp32c3-restart.elf")).expect("fixture");
    let mut machine = build_machine(BuildRequest {
        chip: &chip,
        system: &manifest,
        firmware: FirmwareSource::Elf(&elf),
        boot: BootMode::FastBoot,
        blobs: &Default::default(),
        options: BuildOptions::default(),
    })
    .expect("build")
    .machine;
    let mut cosim = machine
        .bind_cosim(&manifest.cosim_models, Path::new("."))
        .expect("bind")
        .expect("one model");

    let mut run = |ms: u64| {
        let end = machine.cycles() + ms * CYCLES_PER_MS;
        while machine.cycles() < end {
            let request = AdvanceRequest::run(None).with_cycle_limit(end - machine.cycles());
            machine
                .advance_cosim(&mut cosim, request)
                .expect("the program runs");
        }
        let word = |at| machine.bus_read_u32(DATA + at).expect("RAM");
        (word(0), word(4), word(8))
    };
    let (data, sp, first_count) = run(1);
    assert_eq!(data, 42);
    assert_ne!(sp, 0);
    assert!(first_count > 10_000, "it counts: {first_count}");

    for (what, ms) in [("0 V", 3), ("2.2 V", 3)] {
        // 1 ms after the supply has come back
        let (data, sp_again, count) = run(ms);
        assert_eq!(data, 42, "after {what}: .data is loaded again");
        assert_eq!(sp_again, sp, "after {what}: the same stack");
        assert!(
            count.abs_diff(first_count) < first_count / 20,
            "after {what}: it counts from zero again: {count}, first {first_count}"
        );
    }
}
