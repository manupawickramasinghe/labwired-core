// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! The analog solver of upstream's branch `codex/analog-stm32-v2-adc`
//! (commit c03d758477) on its own, without the firmware simulator.
//!
//! `labwired_core::analog` runs circuits together with firmware. This newer
//! copy adds what a board check needs: frequency response (`.ac`), noise,
//! how far each part moves a voltage (`.sens`), transmission lines and SPICE
//! macro-models. The two are kept apart until upstream merges its own; then
//! this crate can go.

pub mod behavioural;
pub mod device;
mod eigen;
pub mod mna;
pub mod netlist;
mod numparam;

pub use behavioural::{BehaviouralKind, BehaviouralSource, Expression};
pub use mna::{
    AcResponse, AcSensitivityResponse, DcResponse, Integration, NoiseMechanism, NoiseResponse,
    NoiseSource, Phasor, PoleZeroResponse, SensitivityResponse, Solver, TransferResponse,
    MAX_STEP_CUTS, MAX_UNKNOWNS,
};
pub use netlist::{
    parse_netlist, parse_netlist_with_files, parse_spice_value, AcStimulus, AcSweep, AcSweepKind,
    AnalogError, Bjt, BjtModel, Capacitor, Cccs, Ccvs, Circuit, ComparatorModel, ComparatorOutput,
    CurrentSource, DcSweep, DcSweepSource, Diode, DiodeModel, Inductor, ModelCard,
    MosChannelChargeModel, MosModel, Mosfet, MutualInductor, NodeRef, NoiseSweep, NtcModel,
    OpAmpModel, Polarity, PoleZero, PoleZeroFind, PoleZeroInput, PowerSink, RegulatorKind,
    RegulatorModel, Resistor, ResistorTemperatureModel, Sensitivity, Switch, SwitchModel,
    SwitchSense, ThresholdSwitchControl, TransferFunction, TransferOutput, TransmissionLine, Vccs,
    Vcvs, VoltageSource, VoltageSwitchControl, Waveform, COMPARATOR_PP_GAIN, MACRO_CLAMP_DIODE,
    MACRO_GAIN_RESISTANCE, POWER_SINK_VMIN, REGULATOR_LIMIT_DIODE, REGULATOR_LIMIT_GAIN,
};
