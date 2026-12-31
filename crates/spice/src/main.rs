// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! `labwired-spice`: checks one circuit file from the command line. Plain
//! text, one value per line, so that a script or an agent can read it.

use labwired_spice::{parse_netlist, Circuit, Integration, NodeRef, Solver, TransferOutput};
use std::process::ExitCode;

const USAGE: &str = "\
labwired-spice op    <circuit.cir>
    the voltage of every node at rest
labwired-spice ac    <circuit.cir> <node> <hertz>...
    size and phase of a node at each frequency (sources with an AC value drive it)
labwired-spice parts <circuit.cir> <node> <dc|hertz>
    how far one per cent more of each resistor, capacitor and inductor moves the node
labwired-spice run   <circuit.cir> <step> <stop> <node>...
    the lowest, highest and last voltage of each node over time (seconds)";

type Outcome = Result<String, String>;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(text) => {
            print!("{text}");
            ExitCode::SUCCESS
        }
        Err(text) => {
            eprintln!("{text}");
            ExitCode::from(2)
        }
    }
}

fn run(args: &[String]) -> Outcome {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["op", deck] => operating_point(load(deck)?),
        ["ac", deck, node, hertz @ ..] if !hertz.is_empty() => {
            let hertz = hertz.iter().map(|f| number(f)).collect::<Result<_, _>>()?;
            response(load(deck)?, node, hertz)
        }
        ["parts", deck, node, "dc"] => parts(load(deck)?, node, None),
        ["parts", deck, node, hertz] => parts(load(deck)?, node, Some(number(hertz)?)),
        ["run", deck, step, stop, nodes @ ..] if !nodes.is_empty() => {
            over_time(load(deck)?, number(step)?, number(stop)?, nodes)
        }
        _ => Err(USAGE.into()),
    }
}

fn number(text: &str) -> Result<f64, String> {
    labwired_spice::parse_spice_value(text)
        .filter(|value| *value > 0.0 && value.is_finite())
        .ok_or_else(|| format!("'{text}' is not a number above zero"))
}

fn load(path: &str) -> Result<Circuit, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    parse_netlist(&text).map_err(|e| format!("{path}: {e}"))
}

fn node(circuit: &Circuit, name: &str) -> Result<NodeRef, String> {
    circuit
        .node(name)
        .ok_or_else(|| format!("the circuit has no node '{name}'"))
}

fn at_rest(circuit: Circuit) -> Result<Solver, String> {
    let mut solver = Solver::new(circuit, Integration::BackwardEuler).map_err(|e| e.to_string())?;
    solver.solve_operating_point().map_err(|e| e.to_string())?;
    Ok(solver)
}

fn operating_point(circuit: Circuit) -> Outcome {
    let names: Vec<String> = (0..circuit.node_count())
        .map(|i| circuit.node_name(i).to_string())
        .filter(|name| !name.contains('#')) // inside a part's model
        .collect();
    let solver = at_rest(circuit)?;
    Ok(names
        .iter()
        .filter_map(|name| Some((name, solver.circuit().node(name)?)))
        .map(|(name, at)| format!("{name} {:.6} V\n", solver.node_voltage(at)))
        .collect())
}

fn response(circuit: Circuit, name: &str, hertz: Vec<f64>) -> Outcome {
    let at = node(&circuit, name)?;
    let ac = at_rest(circuit)?
        .ac_analysis(&hertz)
        .map_err(|e| e.to_string())?;
    Ok(hertz
        .iter()
        .enumerate()
        .map(|(point, f)| {
            let v = ac.node_voltage(point, at);
            format!(
                "{f} Hz {:.6e} V {:.3} deg\n",
                v.magnitude(),
                v.phase_degrees()
            )
        })
        .collect())
}

fn parts(circuit: Circuit, name: &str, hertz: Option<f64>) -> Outcome {
    let at = node(&circuit, name)?;
    let values: Vec<(String, f64)> = circuit
        .resistors
        .iter()
        .map(|r| (r.name.clone(), r.ohms))
        .chain(
            circuit
                .capacitors
                .iter()
                .map(|c| (c.name.clone(), c.farads)),
        )
        .chain(
            circuit
                .inductors
                .iter()
                .map(|l| (l.name.clone(), l.henries)),
        )
        .collect();
    let output = TransferOutput::Voltage {
        node: name.to_string(),
        reference: None,
    };
    let mut solver = at_rest(circuit)?;
    // The node's value, and what one unit more of a part adds to it.
    let (value, slopes): (f64, Vec<(String, f64)>) = match hertz {
        None => {
            let value = solver.node_voltage(at);
            let sens = solver
                .sensitivity_analysis(&output)
                .map_err(|e| e.to_string())?;
            (value, sens.entries)
        }
        Some(f) => {
            let v = solver
                .ac_analysis(&[f])
                .map_err(|e| e.to_string())?
                .node_voltage(0, at);
            let size = v.magnitude();
            let sens = solver
                .ac_sensitivity_analysis(&output, &[f])
                .map_err(|e| e.to_string())?;
            let slopes = sens
                .entries
                .into_iter()
                .map(|(part, d)| (part, (v.re * d[0].re + v.im * d[0].im) / size))
                .collect();
            (size, slopes)
        }
    };
    if value.abs() < 1e-12 {
        return Err(format!(
            "'{name}' is at zero, so nothing moves it by a share"
        ));
    }
    let mut rows: Vec<(f64, &str)> = values
        .iter()
        .filter_map(|(part, size)| {
            let (_, slope) = slopes.iter().find(|(n, _)| n.eq_ignore_ascii_case(part))?;
            Some((slope * size / value, part.as_str()))
        })
        .collect();
    rows.sort_by(|a, b| b.0.abs().total_cmp(&a.0.abs()));
    let mut text = format!("{name} {value:.6} V\n");
    for (share, part) in rows {
        text += &format!("{part} +1% moves it {share:+.4}%\n");
    }
    Ok(text)
}

fn over_time(circuit: Circuit, step: f64, stop: f64, names: &[&str]) -> Outcome {
    let steps = (stop / step).round();
    if !(1.0..=5e6).contains(&steps) {
        return Err(format!("{stop} s in steps of {step} s is {steps} steps"));
    }
    let at: Vec<NodeRef> = names
        .iter()
        .map(|name| node(&circuit, name))
        .collect::<Result<_, _>>()?;
    let mut solver = at_rest(circuit)?;
    let start = |n: &NodeRef| (solver.node_voltage(*n), 0.0);
    let mut seen: Vec<[(f64, f64); 3]> = at.iter().map(|n| [start(n); 3]).collect();
    for _ in 0..steps as u64 {
        solver
            .advance(step)
            .map_err(|e| format!("at {:.6e} s: {e}", solver.time()))?;
        for (n, [low, high, last]) in at.iter().zip(&mut seen) {
            let now = (solver.node_voltage(*n), solver.time());
            if now.0 < low.0 {
                *low = now;
            }
            if now.0 > high.0 {
                *high = now;
            }
            *last = now;
        }
    }
    Ok(names
        .iter()
        .zip(&seen)
        .map(|(name, [low, high, last])| {
            format!(
                "{name} lowest {:.6} V at {:.6e} s, highest {:.6} V at {:.6e} s, last {:.6} V\n",
                low.0, low.1, high.0, high.1, last.0
            )
        })
        .collect())
}
