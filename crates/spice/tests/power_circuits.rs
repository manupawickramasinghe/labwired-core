// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! Mains rectifiers and a power stage. Hundreds of volts on a few milliohms
//! round to picoamps, which once kept these from ever settling. The expected
//! numbers come from ngspice 42 on the same circuits.

use labwired_spice::{parse_netlist, AnalogError, Integration, Solver};

const D4007: &str = ".model D4007 D(IS=7.02767n RS=0.0341512 N=1.80803 EG=1.05743 XTI=5 \
                     BV=1000 IBV=5e-08 CJO=1e-11 VJ=0.7 M=0.5 FC=0.5 TT=1e-07)\n";

/// The lowest and highest voltage of a node over `stop` seconds.
fn range(deck: &str, node: &str, step: f64, stop: f64) -> Result<(f64, f64), AnalogError> {
    let circuit = parse_netlist(deck).expect("the deck parses");
    let mut solver = Solver::new(circuit, Integration::BackwardEuler)?;
    let at = solver.circuit().node(node).expect("the node exists");
    let (mut low, mut high) = (f64::INFINITY, f64::NEG_INFINITY);
    for _ in 0..(stop / step).round() as u32 {
        solver.advance(step)?;
        low = low.min(solver.node_voltage(at));
        high = high.max(solver.node_voltage(at));
    }
    Ok((low, high))
}

/// 230 V mains through four 1N4007 into 22 uF, with and without the filter
/// capacitor that ties the two mains wires together.
#[test]
fn a_mains_bridge_agrees_with_ngspice() {
    for filter in ["Cx l n 100n\n", ""] {
        let deck = format!(
            "V1 l n SIN(0 325 50)\nRs l a 4.7\n{filter}\
             D1 a p D4007\nD2 n p D4007\nD3 0 a D4007\nD4 0 n D4007\n\
             C1 p 0 22u\nRL p 0 10k\n{D4007}"
        );
        for step in [5e-6, 50e-6] {
            let (_, high) = range(&deck, "p", step, 40e-3).expect("the bridge runs");
            assert!((high - 323.1379).abs() < 0.15, "{step} s: {high} V");
        }
    }
}

/// Three phases and six diodes: the ripple is right too.
#[test]
fn a_three_phase_bridge_agrees_with_ngspice() {
    let deck = "VA a0 0 SIN(0 325 50)\nVB b0 0 SIN(0 325 50 -6.6666667m)\n\
                VC c0 0 SIN(0 325 50 -13.3333333m)\n\
                RA a0 a 0.1\nRB b0 b 0.1\nRC c0 c 0.1\n\
                D1 a p DR\nD2 b p DR\nD3 c p DR\nD4 n a DR\nD5 n b DR\nD6 n c DR\n\
                RL p n 50\nC1 p n 1000u\n\
                .model DR D(IS=7n RS=10m N=1.8 CJO=10p)\n";
    let (low, high) = range(deck, "p", 10e-6, 60e-3).expect("the bridge runs");
    assert!((high - 324.9266).abs() < 0.05, "{high} V");
    assert!((low - 215.6935).abs() < 0.2, "{low} V");
}

/// One diode from a 12 V winding to the mains, with soft and hard sources:
/// every one of them runs, at every step.
#[test]
fn single_diode_rectifiers_run_at_every_step() {
    for volts in [12, 24, 60, 170, 325] {
        for ohms in ["0.1", "1", "10"] {
            for model in ["IS=1e-14 N=1.8 RS=10m", "IS=2.52n N=1.752 RS=0.568"] {
                for step in [1e-6, 10e-6, 100e-6] {
                    let deck = format!(
                        "V1 in 0 SIN(0 {volts} 50)\nRS in a {ohms}\nD1 a p DX\n\
                         R2 p 0 1k\nC1 p 0 100u\n.model DX D({model})\n"
                    );
                    let (_, high) = range(&deck, "p", step, 30e-3).unwrap_or_else(|error| {
                        panic!("{volts} V, {ohms} ohm, {model}, {step} s: {error}")
                    });
                    let volts = f64::from(volts);
                    assert!(high < volts && high > 0.8 * volts, "{high} V of {volts} V");
                }
            }
        }
    }
}

/// A MOSFET whose body conducts backwards: the last bit that is lost in
/// turning its two voltages round is not a reason to go on iterating.
#[test]
fn a_mosfet_that_conducts_backwards_settles() {
    let deck = "V1 in 0 PULSE(0 48 1u 10n 10n 4u 10u)\nL1 in sw 100u\nRL sw x 0.05\n\
                Dfw 0 in DS\nC1 x 0 22u\nRO x 0 10\nM1 x g 0 0 MN\n\
                VG g 0 PULSE(0 10 200u 50n 50n 100u 400u)\n\
                .model DS D(IS=1u N=1.05 RS=20m CJO=200p)\n\
                .model MN NMOS(VTO=3 KP=10 RD=5m RS=5m LAMBDA=0.01)\n";
    let (low, high) = range(deck, "x", 20e-9, 1e-3).expect("the stage runs");
    assert!((high - 65.6355).abs() < 0.3, "{high} V");
    assert!((low + 0.9631).abs() < 0.01, "{low} V");
}

/// An equation with no answer still fails, and names the node that will not
/// settle with how far it moves, not the first node of the deck with zero.
#[test]
fn a_failure_names_the_node_that_moves() {
    let deck = "V1 in 0 5\nR1 in 0 1k\nB1 a 0 I=V(a)*V(a)+1\nR2 a 0 1meg\n";
    let error = Solver::new(parse_netlist(deck).unwrap(), Integration::BackwardEuler)
        .and_then(|mut solver| solver.solve_operating_point())
        .expect_err("v(a) squared plus one is never zero");
    match error {
        AnalogError::NoConvergence { unknown, delta, .. } => {
            assert_eq!(unknown, "v(a)");
            assert!(delta > 1e-6, "it moves by {delta}");
        }
        other => panic!("{other}"),
    }
}
