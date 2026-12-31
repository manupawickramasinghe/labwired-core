//! Regulator outputs give current and never take any: what a charged or
//! fed rail does when the regulator is off, below it, or coming back.

use labwired_core::analog::{parse_netlist, Integration, Solver};

const RULES: [Integration; 2] = [Integration::BackwardEuler, Integration::Trapezoidal];

/// Each kind of regulator between `in`, `out` and `ref`, set to 5 V, and the
/// ohms its divider puts on the output.
const REGULATORS: [(&str, f64); 4] = [
    ("Xreg in out ref AMS1117-5.0", f64::INFINITY),
    ("Xreg in out ref LM2596-5.0", f64::INFINITY),
    (
        "Xreg in out ref fb MP1584\nRa out fb 52.5k\nRb fb ref 10k",
        62_500.0,
    ),
    (
        "Xreg in out adj LM317\nRa out adj 240\nRb adj ref 720",
        960.0,
    ),
];

fn start(netlist: &str, rule: Integration) -> Solver {
    let mut solver = Solver::new(parse_netlist(netlist).unwrap(), rule).unwrap();
    solver.solve_operating_point().unwrap();
    solver
}

fn volts(solver: &Solver, name: &str) -> f64 {
    solver.node_voltage(solver.circuit().node(name).unwrap())
}

/// What the output gives, in amps: from the voltage across its resistor.
fn given(solver: &Solver) -> f64 {
    let resistor = &solver.circuit().resistors[solver.circuit().one_way_outputs[0].resistor];
    (solver.node_voltage(resistor.a) - solver.node_voltage(resistor.b)) / resistor.ohms
}

#[test]
fn an_output_does_not_take_current_from_a_supply_above_it() {
    for (regulator, _) in REGULATORS {
        for base in [0.0, 2.5] {
            for input in [0.0, 12.0] {
                let solver = start(
                    &format!(
                        "* fed\nVref ref 0 {base}\nVin in ref {input}\n{regulator}\n\
                         Vfeed out ref 7\n.end\n"
                    ),
                    Integration::BackwardEuler,
                );
                assert!(
                    given(&solver).abs() < 1e-6,
                    "{regulator}: {}",
                    given(&solver)
                );
            }
        }
    }
}

/// After the input is gone, the rail falls as its capacitor empties through
/// the load, and it is back at 5 V when the input is.
#[test]
fn a_rail_without_input_empties_through_its_load_and_comes_back() {
    for rule in RULES {
        for (regulator, divider) in REGULATORS {
            for base in [0.0, 2.5] {
                let mut solver = start(
                    &format!(
                        "* off\nVref ref 0 {base}\nVin in ref 12\n{regulator}\n\
                         Rl out ref 50\nCo out ref 470u\n.end\n"
                    ),
                    rule,
                );
                let before = volts(&solver, "out") - base;
                let input = solver.voltage_source_index("Vin").unwrap();
                solver.set_voltage_source(input, 0.0);
                let seconds = 470e-6 / (1.0 / 50.0 + 1.0 / divider);
                for step in 1..=1000 {
                    solver.advance(2e-5).unwrap();
                    let expected = before * libm::exp(-2e-5 * f64::from(step) / seconds);
                    let now = volts(&solver, "out") - base;
                    // The LM317's own bias current also goes out while it is off.
                    assert!(
                        (now / expected - 1.0).abs() < 0.02,
                        "{regulator} {rule:?} step {step}: {now} V, not {expected} V"
                    );
                }
                solver.set_voltage_source(input, 12.0);
                for _ in 0..500 {
                    solver.advance(2e-5).unwrap();
                }
                let after = volts(&solver, "out") - base;
                assert!(
                    (after - before).abs() < 1e-4,
                    "{regulator} {rule:?}: {after} V"
                );
            }
        }
    }
}

/// The trapezoidal rule carries the charging current of the step before. An
/// output that takes no current would keep that surplus on the capacitor.
#[test]
fn a_rail_does_not_overshoot_when_it_comes_back() {
    for rule in RULES {
        for step in [5e-6, 1e-6, 5e-7] {
            let mut solver = start(
                "* back\nVin in 0 PULSE(9 3.6 0.1m 50u 50u 1m 10)\nXreg in out 0 AMS1117-3.3\n\
                 Co out 0 10u\nRl out 0 330\n.end\n",
                rule,
            );
            let mut highest = 0.0f64;
            while solver.time() < 2e-3 {
                solver.advance(step).unwrap();
                highest = highest.max(volts(&solver, "out"));
            }
            assert!(highest < 3.302, "{rule:?} {step}: {highest} V");
        }
    }
}

/// Input losses and overloads at many moments and step sizes: the solver finds
/// an answer for each, and no rail goes above its set voltage.
#[test]
fn input_losses_and_overloads_never_stop_the_solver() {
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    let mut random = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 11) as f64 / (1u64 << 53) as f64
    };
    for round in 0..200 {
        let mut between = |low: f64, high: f64| low * libm::pow(high / low, random());
        let (regulator, _) = REGULATORS[round % 4];
        let rule = RULES[round / 4 % 2];
        let low = [0.0, 1.0, 4.0][round % 3];
        let edge = between(1e-6, 1e-3);
        let netlist = format!(
            "* loss\nVin s 0 PULSE(12 {low} 0.5m {edge:e} {edge:e} 1m 10)\nRs s in {:e}\n\
             Ci in 0 1u\nVref ref 0 0\n{regulator}\nCo out 0 {:e}\nRl out 0 {:e}\n\
             Ix out 0 PULSE(0 {:e} 2.5m 1u 1u 0.5m 10)\n.end\n",
            between(1e-3, 10.0),
            between(1e-7, 1e-3),
            between(1.0, 1e5),
            between(5e-3, 5.0),
        );
        let step = between(1e-6, 2e-5);
        let mut solver = start(&netlist, rule);
        while solver.time() < 3.5e-3 {
            solver
                .advance(step)
                .unwrap_or_else(|e| panic!("{e} at {} s, step {step}\n{netlist}", solver.time()));
            assert!(
                volts(&solver, "out") < 5.1,
                "{} V\n{netlist}",
                volts(&solver, "out")
            );
        }
    }
}
