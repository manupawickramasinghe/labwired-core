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
    the lowest, highest and last voltage of each node over time (seconds). It
    stops at every edge of a source, and halves the step until the answer holds";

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
        ["op", deck] => operating_point(load_settled(deck)?),
        ["ac", deck, node, hertz @ ..] if !hertz.is_empty() => {
            let hertz = hertz.iter().map(|f| number(f)).collect::<Result<_, _>>()?;
            response(load_settled(deck)?, node, hertz)
        }
        ["parts", deck, node, "dc"] => parts(load_settled(deck)?, node, None),
        ["parts", deck, node, hertz] => parts(load_settled(deck)?, node, Some(number(hertz)?)),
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
    let circuit = parse_netlist(&text).map_err(|e| format!("{path}: {e}"))?;
    if !circuit.ignored_parameters.is_empty() {
        let list = circuit.ignored_parameters.join(", ");
        eprintln!("note: not used, check the spelling: {list}");
    }
    Ok(circuit)
}

/// The circuit without the voltages and currents it is told to start from:
/// they belong to `run`. A circuit at rest has long left them.
fn load_settled(path: &str) -> Result<Circuit, String> {
    let mut circuit = load(path)?;
    circuit.uic = false;
    circuit.node_ic.clear();
    circuit.capacitors.iter_mut().for_each(|c| c.ic = None);
    circuit.inductors.iter_mut().for_each(|l| l.ic = None);
    Ok(circuit)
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

/// The most steps one `run` takes, all its repeats together.
const MAX_STEPS: u64 = 5_000_000;
/// A `run` is repeated with half the step until no figure moves by more than
/// this share of the node's own range.
const SETTLED: f64 = 0.005;
/// The first step after a corner or a switch, as a share of the asked step, and how much
/// longer each step after it may be. A ring that is far quicker than the asked
/// step shows itself there, where one long step would flatten it.
const FIRST_STEP: f64 = 1.0 / 65536.0;
const GROWTH: f64 = 0.25;
/// Steps in one period of a sine source, at least.
const STEPS_PER_SINE: f64 = 50.0;

/// The lowest, highest and last voltage of a node, each with its time.
type Seen = [(f64, f64); 3];

/// One pass over `stop` seconds. `fine` halves every step that many times.
/// `None` when it would take more than `budget` steps.
fn pass(
    circuit: &Circuit,
    at: &[NodeRef],
    (step, stop): (f64, f64),
    fine: u32,
    budget: &mut u64,
) -> Result<Option<Vec<Seen>>, String> {
    let waves = || {
        let volts = circuit.voltage_sources.iter().map(|source| &source.wave);
        volts.chain(circuit.current_sources.iter().map(|source| &source.wave))
    };
    let scale = 0.5f64.powi(fine as i32);
    let sine = waves()
        .map(|w| w.sine_period())
        .fold(f64::INFINITY, f64::min);
    let longest = step.min(sine / STEPS_PER_SINE) * scale;
    let corner_after = |time: f64| {
        waves()
            .map(|wave| wave.next_corner(time))
            .fold(f64::INFINITY, f64::min)
    };

    let mut solver = at_rest(circuit.clone())?;
    let mut seen: Vec<Seen> = at
        .iter()
        .map(|node| [(solver.node_voltage(*node), 0.0); 3])
        .collect();
    let mut next = longest * FIRST_STEP;
    let mut corner = corner_after(0.0);
    loop {
        let time = solver.time();
        let target = corner.min(stop);
        // A last step shorter than rounding would be no step at all.
        let left = target - time;
        if left <= target * 1e-12 {
            if target >= stop {
                return Ok(Some(seen));
            }
            next = longest * FIRST_STEP;
            corner = corner_after(time);
            continue;
        }
        if *budget == 0 {
            return Ok(None);
        }
        *budget -= 1;
        // Two even steps rather than one long and one sliver.
        let h = if next >= left {
            left
        } else if 2.0 * next > left {
            0.5 * left
        } else {
            next
        };
        solver
            .advance(h)
            .map_err(|e| format!("at {time:.6e} s: {e}"))?;
        next = if solver.move_switches() {
            longest * FIRST_STEP
        } else {
            (h * (1.0 + GROWTH * scale)).min(longest)
        };
        for (node, [low, high, last]) in at.iter().zip(&mut seen) {
            let now = (solver.node_voltage(*node), solver.time());
            if now.0 < low.0 {
                *low = now;
            }
            if now.0 > high.0 {
                *high = now;
            }
            *last = now;
        }
    }
}

fn over_time(circuit: Circuit, step: f64, stop: f64, names: &[&str]) -> Outcome {
    let steps = (stop / step).round();
    if !(1.0..=MAX_STEPS as f64).contains(&steps) {
        return Err(format!("{stop} s in steps of {step} s is {steps} steps"));
    }
    let at: Vec<NodeRef> = names
        .iter()
        .map(|name| node(&circuit, name))
        .collect::<Result<_, _>>()?;

    let mut budget = MAX_STEPS;
    let times = (step, stop);
    let mut seen = pass(&circuit, &at, times, 0, &mut budget)?.ok_or_else(|| {
        format!(
            "{stop} s take more than {MAX_STEPS} steps with these sources: ask for a shorter time"
        )
    })?;
    // How far each node's figures still moved when the step was halved.
    let mut moved = vec![f64::INFINITY; at.len()];
    let mut fine = 0;
    while moved.iter().any(|share| *share > SETTLED) {
        fine += 1;
        let Some(finer) = pass(&circuit, &at, times, fine, &mut budget)? else {
            break;
        };
        for ((share, old), new) in moved.iter_mut().zip(&seen).zip(&finer) {
            let range = (new[1].0 - new[0].0).max(1e-6);
            let change = (0..3).map(|i| (new[i].0 - old[i].0).abs());
            *share = change.fold(0.0, f64::max) / range;
        }
        seen = finer;
    }

    let mut text = String::new();
    for ((name, [low, high, last]), share) in names.iter().zip(&seen).zip(&moved) {
        text += &format!(
            "{name} lowest {:.6} V at {:.6e} s, highest {:.6} V at {:.6e} s, last {:.6} V\n",
            low.0, low.1, high.0, high.1, last.0
        );
        if share.is_infinite() {
            eprintln!("note: {name} was not checked with a shorter step: ask for a shorter time");
        } else if *share > SETTLED {
            eprintln!(
                "note: {name} still moved by {:.1}% of its range when the step was halved: \
                 do not trust it, ask for a shorter time",
                share * 100.0
            );
        }
    }
    Ok(text)
}
