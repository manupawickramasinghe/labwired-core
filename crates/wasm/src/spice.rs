// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! Browser WASM exports for `labwired-spice` operating point (`.op`),
//! small-signal AC sweep (`.ac`), and passive part sensitivity (`.sens`).
//!
//! All solver logic lives in `labwired_spice`; this module validates inputs,
//! caps sweep sizes identically to `crates/spice/src/main.rs`, and emits
//! deterministic JSON matching `labwired-spice --json`.

use labwired_spice::{
    parse_netlist, parse_spice_value, AcSweep, AcSweepKind, Circuit, Integration, NodeRef, Solver,
    TransferOutput,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

const MAX_SWEEP_POINTS: usize = 10_000;
const MAX_SWEEP_FREQS: usize = 100_000;

#[derive(Serialize)]
struct OpJson {
    command: &'static str,
    nodes: BTreeMap<String, Option<f64>>,
}

#[derive(Serialize)]
struct AcPointJson {
    hz: Option<f64>,
    mag: Option<f64>,
    db: Option<f64>,
    phase_deg: Option<f64>,
}

#[derive(Serialize)]
struct AcJson {
    command: &'static str,
    node: String,
    points: Vec<AcPointJson>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum FreqJson {
    Dc(&'static str),
    Hz(Option<f64>),
}

#[derive(Serialize)]
struct SensitivityJson {
    part: String,
    delta_pct: Option<f64>,
}

#[derive(Serialize)]
struct PartsJson {
    command: &'static str,
    node: String,
    frequency: FreqJson,
    base_value: Option<f64>,
    sensitivities: Vec<SensitivityJson>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SweepSpec {
    kind: String,
    start_hz: f64,
    stop_hz: f64,
    points: usize,
}

fn clean_num(v: f64) -> Option<f64> {
    if !v.is_finite() {
        None
    } else if v == 0.0 {
        Some(0.0)
    } else {
        Some(v)
    }
}

fn parse_settled(netlist: &str) -> Result<Circuit, String> {
    if netlist.trim().is_empty() {
        return Err("netlist text is empty".into());
    }
    let mut circuit = parse_netlist(netlist).map_err(|e| e.to_string())?;
    circuit.uic = false;
    circuit.node_ic.clear();
    circuit.capacitors.iter_mut().for_each(|c| c.ic = None);
    circuit.inductors.iter_mut().for_each(|l| l.ic = None);
    Ok(circuit)
}

fn find_node(circuit: &Circuit, name: &str) -> Result<NodeRef, String> {
    circuit
        .node(name)
        .ok_or_else(|| format!("the circuit has no node '{name}'"))
}

fn at_rest(circuit: Circuit) -> Result<Solver, String> {
    let mut solver = Solver::new(circuit, Integration::BackwardEuler).map_err(|e| e.to_string())?;
    solver.solve_operating_point().map_err(|e| e.to_string())?;
    Ok(solver)
}

fn parse_freqs_json(freqs_json: &str) -> Result<Vec<f64>, String> {
    let value: serde_json::Value =
        serde_json::from_str(freqs_json).map_err(|e| format!("invalid frequencies JSON: {e}"))?;
    match value {
        serde_json::Value::Array(items) => {
            if items.is_empty() {
                return Err("frequency list must not be empty".into());
            }
            if items.len() > MAX_SWEEP_FREQS {
                return Err(format!(
                    "frequency list has {} entries (limit is {MAX_SWEEP_FREQS})",
                    items.len()
                ));
            }
            items
                .into_iter()
                .map(|item| {
                    item.as_f64()
                        .filter(|v| *v > 0.0 && v.is_finite())
                        .ok_or_else(|| format!("{item} is not a number above zero"))
                })
                .collect()
        }
        serde_json::Value::Object(_) => {
            let spec: SweepSpec = serde_json::from_value(value)
                .map_err(|e| format!("invalid sweep specification: {e}"))?;
            expand_sweep(spec)
        }
        _ => Err("frequencies JSON must be an array of Hz numbers or a sweep object".into()),
    }
}

fn expand_sweep(spec: SweepSpec) -> Result<Vec<f64>, String> {
    let kind = match spec.kind.to_ascii_lowercase().as_str() {
        "dec" => AcSweepKind::Decade,
        "oct" => AcSweepKind::Octave,
        "lin" => AcSweepKind::Linear,
        _ => {
            return Err(format!(
                "'{}' is not a sweep kind (use dec, oct or lin)",
                spec.kind
            ))
        }
    };
    if !(spec.start_hz > 0.0 && spec.start_hz.is_finite()) {
        return Err(format!("'{}' is not a number above zero", spec.start_hz));
    }
    if !(spec.stop_hz > 0.0 && spec.stop_hz.is_finite()) {
        return Err(format!("'{}' is not a number above zero", spec.stop_hz));
    }
    if spec.stop_hz < spec.start_hz {
        return Err(format!(
            "sweep stop {} is below start {}",
            spec.stop_hz, spec.start_hz
        ));
    }
    if !(1..=MAX_SWEEP_POINTS).contains(&spec.points) {
        return Err(format!(
            "'{}' is not a whole number from 1 to {MAX_SWEEP_POINTS}",
            spec.points
        ));
    }
    let estimated = match kind {
        AcSweepKind::Linear => spec.points as f64,
        AcSweepKind::Decade => (spec.stop_hz / spec.start_hz).log10() * spec.points as f64 + 1.0,
        AcSweepKind::Octave => (spec.stop_hz / spec.start_hz).log2() * spec.points as f64 + 1.0,
    };
    if !estimated.is_finite() || estimated > MAX_SWEEP_FREQS as f64 + 2.0 {
        return Err(format!("sweep exceeds {MAX_SWEEP_FREQS} frequencies"));
    }
    let freqs = AcSweep {
        kind,
        points: spec.points,
        start_hz: spec.start_hz,
        stop_hz: spec.stop_hz,
    }
    .frequencies();
    if freqs.is_empty() {
        return Err("sweep produced no frequencies".into());
    }
    if freqs.len() > MAX_SWEEP_FREQS {
        return Err(format!(
            "sweep produces {} frequencies (limit is {MAX_SWEEP_FREQS})",
            freqs.len()
        ));
    }
    Ok(freqs)
}

fn serialize<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|e| format!("failed to encode JSON: {e}"))
}

fn op_json(netlist: &str) -> Result<String, String> {
    let circuit = parse_settled(netlist)?;
    let names: Vec<String> = (0..circuit.node_count())
        .map(|i| circuit.node_name(i).to_string())
        .filter(|name| !name.contains('#'))
        .collect();
    let solver = at_rest(circuit)?;
    let mut nodes = BTreeMap::new();
    for name in names {
        if let Some(at) = solver.circuit().node(&name) {
            nodes.insert(name, clean_num(solver.node_voltage(at)));
        }
    }
    serialize(&OpJson {
        command: "op",
        nodes,
    })
}

fn ac_json(netlist: &str, node: &str, freqs_json: &str) -> Result<String, String> {
    let circuit = parse_settled(netlist)?;
    let at = find_node(&circuit, node)?;
    let hertz = parse_freqs_json(freqs_json)?;
    let ac = at_rest(circuit)?
        .ac_analysis(&hertz)
        .map_err(|e| e.to_string())?;
    let points = hertz
        .iter()
        .enumerate()
        .map(|(point, f)| {
            let v = ac.node_voltage(point, at);
            AcPointJson {
                hz: clean_num(*f),
                mag: clean_num(v.magnitude()),
                db: clean_num(v.db()),
                phase_deg: clean_num(v.phase_degrees()),
            }
        })
        .collect();
    serialize(&AcJson {
        command: "ac",
        node: node.to_string(),
        points,
    })
}

fn parts_json(netlist: &str, node: &str, freq_or_dc: &str) -> Result<String, String> {
    let trimmed = freq_or_dc.trim();
    let hertz = if trimmed.eq_ignore_ascii_case("dc") {
        None
    } else {
        Some(
            parse_spice_value(trimmed)
                .filter(|value| *value > 0.0 && value.is_finite())
                .ok_or_else(|| format!("'{freq_or_dc}' must be \"dc\" or a number above zero"))?,
        )
    };
    let circuit = parse_settled(netlist)?;
    let at = find_node(&circuit, node)?;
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
        node: node.to_string(),
        reference: None,
    };
    let mut solver = at_rest(circuit)?;
    let (value, slopes): (f64, Vec<(String, f64)>) = match hertz {
        None => {
            let value = solver.node_voltage(at);
            if value.abs() < 1e-12 {
                return Err(format!(
                    "'{node}' is at zero, so nothing moves it by a share"
                ));
            }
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
            if size.abs() < 1e-12 {
                return Err(format!(
                    "'{node}' is at zero, so nothing moves it by a share"
                ));
            }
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
    let mut rows: Vec<(f64, &str)> = values
        .iter()
        .filter_map(|(part, size)| {
            let (_, slope) = slopes.iter().find(|(n, _)| n.eq_ignore_ascii_case(part))?;
            Some((slope * size / value, part.as_str()))
        })
        .collect();
    rows.sort_by(|a, b| b.0.abs().total_cmp(&a.0.abs()).then_with(|| a.1.cmp(b.1)));
    let frequency = match hertz {
        None => FreqJson::Dc("dc"),
        Some(f) => FreqJson::Hz(clean_num(f)),
    };
    let sensitivities = rows
        .into_iter()
        .map(|(share, part)| SensitivityJson {
            part: part.to_string(),
            delta_pct: clean_num(share),
        })
        .collect();
    serialize(&PartsJson {
        command: "parts",
        node: node.to_string(),
        frequency,
        base_value: clean_num(value),
        sensitivities,
    })
}

/// Compute the DC operating point of every external node in a SPICE netlist.
#[wasm_bindgen]
pub fn spice_op(netlist: &str) -> Result<String, JsValue> {
    op_json(netlist).map_err(|e| JsValue::from_str(&e))
}

/// Run a small-signal AC sweep at a JSON array of Hz values or a sweep object
/// `{ "kind": "dec"|"oct"|"lin", "start_hz": ..., "stop_hz": ..., "points": ... }`.
#[wasm_bindgen]
pub fn spice_ac(netlist: &str, node: &str, freqs_json: &str) -> Result<String, JsValue> {
    ac_json(netlist, node, freqs_json).map_err(|e| JsValue::from_str(&e))
}

/// Rank resistors, capacitors, and inductors by how much +1% of each part
/// moves a node voltage (at `"dc"`) or AC magnitude (at a frequency in Hz).
#[wasm_bindgen]
pub fn spice_parts(netlist: &str, node: &str, freq_or_dc: &str) -> Result<String, JsValue> {
    parts_json(netlist, node, freq_or_dc).map_err(|e| JsValue::from_str(&e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const RC_DECK: &str = "V1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n";
    const MAINS_SENSOR_DECK: &str =
        include_str!("../../spice/tests/fixtures/boards/mains-sensor.cir");

    fn close(got: f64, want: f64, rel: f64) {
        assert!(
            (got / want - 1.0).abs() < rel,
            "expected {got} within {:.3}% of {want}",
            rel * 100.0
        );
    }

    #[test]
    fn op_json_parses_sorted_nodes_and_matches_dc_values() {
        let div: Value =
            serde_json::from_str(&op_json("V1 in 0 5\nR1 in out 1k\nR2 out 0 1k\n").unwrap())
                .expect("valid JSON");
        assert_eq!(div["command"], "op");
        let nodes = div["nodes"].as_object().expect("nodes object");
        close(nodes["in"].as_f64().unwrap(), 5.0, 1e-6);
        close(nodes["out"].as_f64().unwrap(), 2.5, 1e-6);
        let keys: Vec<&str> = nodes.keys().map(String::as_str).collect();
        let mut sorted = keys.clone();
        sorted.sort();
        assert_eq!(keys, sorted);

        let mains: Value = serde_json::from_str(&op_json(MAINS_SENSOR_DECK).unwrap()).unwrap();
        let mains_nodes = mains["nodes"].as_object().expect("nodes object");
        close(mains_nodes["AD"].as_f64().unwrap(), 0.485_289_2, 1e-5);
        assert!(mains_nodes.keys().all(|k| !k.contains('#')));
    }

    #[test]
    fn rc_low_pass_corner_frequency_matches_theory() {
        let fc = 1.0 / (2.0 * std::f64::consts::PI * 1000.0 * 1e-6);
        let exact: Value =
            serde_json::from_str(&ac_json(RC_DECK, "out", &format!("[{fc}]")).unwrap())
                .expect("valid JSON");
        assert_eq!(exact["command"], "ac");
        assert_eq!(exact["node"], "out");
        let pt = &exact["points"][0];
        close(pt["hz"].as_f64().unwrap(), fc, 1e-9);
        close(
            pt["mag"].as_f64().unwrap(),
            std::f64::consts::FRAC_1_SQRT_2,
            1e-3,
        );
        close(pt["db"].as_f64().unwrap(), -3.010_299_956_639_812, 1e-3);
        close(pt["phase_deg"].as_f64().unwrap(), -45.0, 1e-3);

        let sweep = r#"{"kind":"dec","start_hz":10,"stop_hz":10000,"points":100}"#;
        let swept: Value =
            serde_json::from_str(&ac_json(RC_DECK, "out", sweep).unwrap()).expect("valid JSON");
        let pts = swept["points"].as_array().expect("points array");
        assert_eq!(pts.len(), 301);
        let target_db = -3.010_299_956_639_812;
        let pair = pts
            .windows(2)
            .find(|w| {
                w[0]["db"].as_f64().unwrap() >= target_db
                    && w[1]["db"].as_f64().unwrap() <= target_db
            })
            .expect("-3 dB crossing");
        let (f0, d0) = (
            pair[0]["hz"].as_f64().unwrap(),
            pair[0]["db"].as_f64().unwrap(),
        );
        let (f1, d1) = (
            pair[1]["hz"].as_f64().unwrap(),
            pair[1]["db"].as_f64().unwrap(),
        );
        let crossed = f0 * (f1 / f0).powf((target_db - d0) / (d1 - d0));
        close(crossed, fc, 1e-3);
    }

    #[test]
    fn mains_sensor_and_divider_sensitivity_order() {
        let ac: Value =
            serde_json::from_str(&parts_json(MAINS_SENSOR_DECK, "AD", "50").unwrap()).unwrap();
        assert_eq!(ac["command"], "parts");
        assert_eq!(ac["node"], "AD");
        close(ac["frequency"].as_f64().unwrap(), 50.0, 1e-9);
        close(ac["base_value"].as_f64().unwrap(), 0.354_115_6, 1e-5);
        let sens = ac["sensitivities"].as_array().expect("sensitivities array");
        let top4: Vec<&str> = sens
            .iter()
            .take(4)
            .map(|row| row["part"].as_str().unwrap())
            .collect();
        assert_eq!(top4, ["CA", "C2A", "RF", "RFB"]);

        let dc: Value = serde_json::from_str(
            &parts_json("V1 in 0 5\nR1 in out 1k\nR2 out 0 1k\n", "out", "dc").unwrap(),
        )
        .unwrap();
        assert_eq!(dc["frequency"], "dc");
        close(dc["base_value"].as_f64().unwrap(), 2.5, 1e-6);
        assert_eq!(dc["sensitivities"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn invalid_sweep_and_node_return_clean_err() {
        assert!(ac_json(RC_DECK, "missing", "[100]").is_err());
        assert!(ac_json(RC_DECK, "out", "[]").is_err());
        assert!(ac_json(RC_DECK, "out", "[-10]").is_err());
        assert!(ac_json(RC_DECK, "out", "not-json").is_err());
        assert!(ac_json(
            RC_DECK,
            "out",
            r#"{"kind":"bogus","start_hz":10,"stop_hz":100,"points":5}"#
        )
        .is_err());
        assert!(ac_json(
            RC_DECK,
            "out",
            r#"{"kind":"dec","start_hz":100,"stop_hz":10,"points":5}"#
        )
        .is_err());
        assert!(ac_json(
            RC_DECK,
            "out",
            r#"{"kind":"dec","start_hz":10,"stop_hz":100,"points":0}"#
        )
        .is_err());
        assert!(ac_json(
            RC_DECK,
            "out",
            &format!(
                r#"{{"kind":"dec","start_hz":10,"stop_hz":100,"points":{}}}"#,
                MAX_SWEEP_POINTS + 1
            )
        )
        .is_err());
        assert!(ac_json(
            RC_DECK,
            "out",
            r#"{"kind":"dec","start_hz":1,"stop_hz":1e20,"points":10000}"#
        )
        .is_err());
        assert!(parts_json(RC_DECK, "out", "not-a-freq").is_err());
        assert!(parts_json(RC_DECK, "0", "dc").is_err());
        assert!(op_json("").is_err());
    }
}
