// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! `TRNOISE` sources: what the numbers look like, that they repeat, and what
//! a circuit makes of them.
//!
//! Every limit on a random quantity is four or more standard errors, worked
//! out from the number of samples, so no seed was picked to pass.

use labwired_config::CosimModelConfig;
use labwired_core::analog::{
    parse_netlist, AnalogCosimAdapter, Circuit, Integration, Solver, Waveform,
};
use labwired_core::cosim::{CosimAdapter, CosimSignalValue, CosimStep};
use std::collections::BTreeMap;
use std::path::Path;

const NT: f64 = 20e-6;
const COUNT: usize = 100_000;

fn circuit(netlist: &str, seed: u64) -> Circuit {
    let mut circuit = parse_netlist(netlist).expect("netlist parses");
    circuit.seed_noise(seed);
    circuit
}

/// The first samples of source `index`, without the one at `t = 0`.
fn samples(circuit: &Circuit, index: usize) -> Vec<f64> {
    let wave = &circuit.voltage_sources[index].wave;
    (1..=COUNT).map(|k| wave.at(k as f64 * NT)).collect()
}

fn mean(values: impl ExactSizeIterator<Item = f64>) -> f64 {
    let count = values.len() as f64;
    values.sum::<f64>() / count
}

fn rms(values: &[f64]) -> f64 {
    mean(values.iter().map(|v| v * v)).sqrt()
}

/// How alike two series are: 0 when they have nothing in common, 1 when equal.
fn correlation(a: &[f64], b: &[f64]) -> f64 {
    mean(
        a.iter()
            .zip(b)
            .map(|(a, b)| a * b)
            .collect::<Vec<_>>()
            .into_iter(),
    ) / (rms(a) * rms(b))
}

const TWO: &str = "Va a 0 DC 0 TRNOISE(1 20u 0 0)\nVb b 0 TRNOISE(1 20u)\nR1 a 0 1k\nR2 b 0 1k\n";

#[test]
fn samples_are_gaussian_with_the_given_rms_and_do_not_depend_on_each_other() {
    let values = samples(&circuit(TWO, 0), 0);
    let error = 1.0 / (COUNT as f64).sqrt(); // of a mean, and of a correlation
    assert!(mean(values.iter().copied()).abs() < 4.0 * error);
    assert!((rms(&values) - 1.0).abs() < 4.0 * error / 2f64.sqrt());
    for lag in 1..=5 {
        let found = correlation(&values[lag..], &values[..COUNT - lag]);
        assert!(found.abs() < 4.0 * error, "lag {lag}: {found}");
    }
    // the share of a normal distribution beyond 1, 2 and 3 times its RMS
    for (limit, share) in [(1.0, 0.317_311), (2.0, 0.045_500), (3.0, 0.002_700)] {
        let found = values.iter().filter(|v| v.abs() > limit).count() as f64 / COUNT as f64;
        let error = (share * (1.0 - share) / COUNT as f64).sqrt();
        assert!((found - share).abs() < 4.0 * error, "{limit}: {found}");
    }
}

#[test]
fn a_time_always_has_the_same_value_and_lies_on_a_line_between_two_samples() {
    let circuit = circuit("V1 a 0 DC 2.5 TRNOISE(5m 20u 0 0)\nR1 a 0 1k\n", 3);
    let wave = &circuit.voltage_sources[0].wave;
    assert_eq!(wave.at(0.0), 2.5, "the operating point has no noise");
    assert_eq!(circuit.voltage_sources[0].dc, 2.5);
    let times: Vec<f64> = (0..500).map(|k| f64::from(k) * 7.3e-6).collect();
    let forward: Vec<u64> = times.iter().map(|&t| wave.at(t).to_bits()).collect();
    let mut backward: Vec<u64> = times.iter().rev().map(|&t| wave.at(t).to_bits()).collect();
    backward.reverse();
    assert_eq!(forward, backward);
    let (from, to) = (wave.at(41.0 * NT), wave.at(42.0 * NT));
    assert!(from != to);
    assert!((wave.at(41.25 * NT) - (from + 0.25 * (to - from))).abs() < 1e-12);
}

#[test]
fn the_seed_and_the_name_choose_the_numbers() {
    let first = circuit(TWO, 0);
    let (a, b) = (samples(&first, 0), samples(&first, 1));
    assert_eq!(a, samples(&circuit(TWO, 0), 0), "same seed, same numbers");
    let error = 1.0 / (COUNT as f64).sqrt();
    assert!(correlation(&a, &b).abs() < 4.0 * error, "Va and Vb");
    let other = samples(&circuit(TWO, 1), 0);
    assert!(correlation(&a, &other).abs() < 4.0 * error, "seeds 0 and 1");
    // neither a source in front of it nor capitals change what Vb gives
    let more = "Vnew c 0 TRNOISE(1 20u)\nR3 c 0 1k\nVB b 0 TRNOISE(1 20u)\nR2 b 0 1k\n";
    assert_eq!(b, samples(&circuit(more, 0), 1));
    // parsing alone gives seed 0
    assert_eq!(a, samples(&parse_netlist(TWO).unwrap(), 0));
}

#[test]
fn only_white_noise_is_accepted() {
    let source = |text: &str| {
        parse_netlist(&format!("I1 a 0 {text}\nR1 a 0 1k\n"))
            .map(|c| c.current_sources[0].wave.clone())
    };
    let spellings = [
        "TRNOISE(5m 20u)",
        "dc 0 trnoise (5m, 20u, 0, 0)",
        "0 TRNOISE( 5m 20u 0 0 0 0 0 )",
    ];
    for text in spellings {
        assert_eq!(source(text), source(spellings[0]), "{text}");
        assert!(matches!(source(text), Ok(Waveform::Noise { .. })), "{text}");
    }
    // as in ngspice, a zero switches it off, and what is left is a plain source
    for text in ["DC 2 TRNOISE(0 20u 0 0)", "2 TRNOISE(5m 0 0 0)"] {
        assert_eq!(source(text), Ok(Waveform::Dc(2.0)), "{text}");
    }
    for (text, why) in [
        ("TRNOISE(5m 20u 1.1 12p)", "1/f"),
        ("TRNOISE(5m 20u 0 0 15m 22u 50u)", "telegraph"),
        ("TRNOISE(-5m 20u)", "negative"),
        ("TRNOISE(5m)", "expected"),
        ("TRNOISE(5m 20u 0 0 0 0 0 0)", "expected"),
        ("TRNOISE(5m 20u", "expected"),
        ("AC 1 TRNOISE(5m 20u)", "expected"),
        ("TRNOISE(5m oops)", "oops"),
    ] {
        let error = source(text).expect_err(text).to_string();
        assert!(error.starts_with("netlist line 1:"), "{error}");
        assert!(error.contains(why), "{text}: {error}");
    }
}

/// The ACS712's output filter, 1.7 kohm and 47 nF. By hand, for straight lines
/// between samples and r = NT / RC: the output follows
/// `y' = a·y + b0·x + b1·x'` with `a = e^-r`, `b1 = 1 - (1 - a)/r` and
/// `b0 = (1 - a)/r - a`, so its mean square is
/// `(b0² + b1² + 2·a·b0·b1) / (1 - a²)` of the noise's: 1.664 mV from 5 mV.
/// ngspice 44.2 gave 1.659 to 1.679 mV for this deck over one second.
#[test]
fn a_filter_leaves_the_rms_calculated_by_hand() {
    let r = NT / (1700.0 * 47e-9);
    let a = (-r).exp();
    let (b0, b1) = ((1.0 - a) / r - a, 1.0 - (1.0 - a) / r);
    let expected = 5e-3 * ((b0 * b0 + b1 * b1 + 2.0 * a * b0 * b1) / (1.0 - a * a)).sqrt();
    assert!((expected - 1.664e-3).abs() < 1e-6, "{expected}");
    for (rule, substeps) in [
        (Integration::BackwardEuler, 1),
        (Integration::Trapezoidal, 1),
        (Integration::Trapezoidal, 4),
    ] {
        let deck = "V1 n 0 DC 0 TRNOISE(5m 20u 0 0)\nR1 n f 1.7k\nC1 f 0 47n\n";
        let mut solver = Solver::new(circuit(deck, 0), rule).expect("solver builds");
        let node = solver.circuit().node("f").expect("node f");
        let mut seen = Vec::new();
        for _ in 0..COUNT / 2 {
            for _ in 0..substeps {
                solver
                    .advance(NT / f64::from(substeps))
                    .expect("step solves");
            }
            seen.push(solver.node_voltage(node));
        }
        // One second is 12500 time constants, so the mean square is known to
        // sqrt(2/12500) = 1.3 % and the RMS to 0.6 %.
        let error = (rms(&seen) / expected - 1.0).abs();
        assert!(error < 0.026, "{rule:?} / {substeps}: {} V", rms(&seen));
    }
}

/// A capacitor straight across the noise takes `C·dv/dt`. The trapezoidal rule
/// would carry an old slope along and drift away; a corner at each sample
/// keeps the current right.
#[test]
fn a_capacitor_across_the_noise_draws_the_current_of_its_slope() {
    let deck = "V1 n 0 DC 0 TRNOISE(5m 20u 0 0)\nC1 n 0 47n\nR1 n 0 1k\n";
    let circuit = circuit(deck, 0);
    let wave = circuit.voltage_sources[0].wave.clone();
    let mut solver = Solver::new(circuit, Integration::Trapezoidal).expect("solver builds");
    for step in 1..=5000 {
        solver.advance(NT).expect("step solves");
        let (from, to) = (
            wave.at(f64::from(step - 1) * NT),
            wave.at(f64::from(step) * NT),
        );
        let expected = -(47e-9 * (to - from) / NT + to / 1e3);
        let found = solver.branch_current(0);
        assert!(
            (found - expected).abs() < 1e-9,
            "step {step}: {found} A, not {expected} A"
        );
    }
}

fn adapter(config: &str) -> Result<AnalogCosimAdapter, String> {
    let yaml = format!(
        "id: board\nadapter: analog\nstep_ns: 20000\noutputs: {{ n: board.analog.gpio4_volts }}\n\
         config:\n  probes: {{ n: \"v(n)\" }}\n  substeps: 1\n{config}"
    );
    let config: CosimModelConfig = serde_yaml::from_str(&yaml).expect("manifest parses");
    AnalogCosimAdapter::from_manifest_config(&config, Path::new(".")).map_err(|e| e.to_string())
}

fn run(config: &str) -> Vec<f64> {
    let mut adapter = adapter(config).expect("adapter builds");
    (1..=200)
        .map(|step| {
            let result = adapter
                .step(CosimStep {
                    time_ns: step * 20_000,
                    dt_ns: 20_000,
                    inputs: BTreeMap::new(),
                })
                .expect("step solves");
            match result.outputs["n"] {
                CosimSignalValue::F64(volts) => volts,
                ref other => panic!("{other:?}"),
            }
        })
        .collect()
}

#[test]
fn a_manifest_chooses_the_seed() {
    let deck = "  netlist_text: \"V1 n 0 DC 1 TRNOISE(5m 20u 0 0)\\nR1 n 0 1k\\n\"\n";
    let plain = run(deck);
    assert!(plain.iter().any(|&v| v != 1.0));
    assert_eq!(plain, run(deck));
    assert_eq!(plain, run(&format!("{deck}  noise_seed: 0\n")));
    let seven = run(&format!("{deck}  noise_seed: 7\n"));
    assert_ne!(plain, seven);
    assert_eq!(seven, run(&format!("{deck}  noise_seed: 7\n")));
    let error = adapter(&format!("{deck}  noise_seed: -1\n")).unwrap_err();
    assert!(error.contains("noise_seed"), "{error}");
}

#[test]
fn a_manifest_that_would_skip_samples_or_drive_the_noise_is_refused() {
    let deck =
        |nt: &str| format!("  netlist_text: \"V1 n 0 TRNOISE(5m {nt} 0 0)\\nR1 n 0 1k\\n\"\n");
    let error = adapter(&deck("10u")).unwrap_err();
    assert!(
        error.contains("`V1`") && error.contains("substeps"),
        "{error}"
    );
    assert!(adapter(&deck("20u")).is_ok());
    let error = adapter(&format!("{}  sources: {{ x: V1 }}\n", deck("20u"))).unwrap_err();
    assert!(error.contains("transient function"), "{error}");
}
