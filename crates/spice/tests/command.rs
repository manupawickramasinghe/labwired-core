// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! The `labwired-spice` command on a real board and on a printed line. The
//! expected numbers come from ngspice 42 on the same circuits, except where a
//! test works the answer out itself.

use serde_json::Value;
use std::process::Command;

fn board(name: &str) -> String {
    format!(
        "{}/tests/fixtures/boards/{name}.cir",
        env!("CARGO_MANIFEST_DIR")
    )
}

/// A circuit written for one test, and removed after it.
struct Deck(std::path::PathBuf);

impl Deck {
    fn new(name: &str, circuit: &str) -> Self {
        let file = format!("labwired-spice-{}-{name}.cir", std::process::id());
        let path = std::env::temp_dir().join(file);
        std::fs::write(&path, circuit).unwrap();
        Self(path)
    }

    fn path(&self) -> &str {
        self.0.to_str().unwrap()
    }
}

impl Drop for Deck {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// What the command says beside its answer.
fn notes(args: &[&str]) -> String {
    let out = Command::new(env!("CARGO_BIN_EXE_labwired-spice"))
        .args(args)
        .output()
        .expect("the command starts");
    String::from_utf8(out.stderr).unwrap()
}

fn tool(args: &[&str]) -> (bool, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_labwired-spice"))
        .args(args)
        .output()
        .expect("the command starts");
    let text = if out.status.success() {
        out.stdout
    } else {
        out.stderr
    };
    (out.status.success(), String::from_utf8(text).unwrap())
}

/// The number after `label` on the line that starts with `start`.
fn value(text: &str, start: &str, label: &str) -> f64 {
    let line = text
        .lines()
        .find(|l| l.split(' ').next() == Some(start))
        .unwrap_or_else(|| panic!("no line for {start} in:\n{text}"));
    let rest = &line[line.find(label).expect("label") + label.len()..];
    let word = rest.split_whitespace().next().expect("number");
    word.trim_end_matches(['%', ',']).parse().expect("number")
}

fn close(got: f64, want: f64, share: f64) {
    assert!((got / want - 1.0).abs() < share, "{got} is not {want}");
}

/// The mains sensor of ESPurna v2. At rest the chip's pin sits at 0.4853 V;
/// 230 V at 50 Hz put 0.3541 V peak on it, and 1 kHz a little less.
#[test]
fn the_mains_sensor_agrees_with_ngspice() {
    let deck = board("mains-sensor");
    let (ok, rest) = tool(&["op", &deck]);
    assert!(ok, "{rest}");
    close(value(&rest, "AD", " "), 0.485_289_2, 1e-5);
    assert!(!rest.contains('#'), "nodes inside a part stay out:\n{rest}");

    let (ok, ac) = tool(&["ac", &deck, "AD", "50", "1k"]);
    assert!(ok, "{ac}");
    close(value(&ac, "50", "Hz "), 0.354_115_6, 1e-5);
    close(value(&ac, "50", "V "), 0.163_543_8, 1e-2);
    close(value(&ac, "1000", "Hz "), 0.323_898_2, 1e-5);
    close(value(&ac, "1000", "V "), -23.9036, 1e-4);
}

/// `parts` names the parts that decide the reading, and its figure is the
/// change that a really changed part gives.
#[test]
fn parts_agrees_with_a_changed_part() {
    let deck = board("mains-sensor");
    let (ok, text) = tool(&["parts", &deck, "AD", "50"]);
    assert!(ok, "{text}");
    let first: Vec<&str> = text
        .lines()
        .skip(1)
        .take(4)
        .map(|l| l.split(' ').next().unwrap())
        .collect();
    assert_eq!(first, ["CA", "C2A", "RF", "RFB"]);

    let circuit = std::fs::read_to_string(&deck).unwrap();
    for (part, from, to) in [
        ("C2A", "C2A P1 0 27n", "C2A P1 0 27.027n"),
        ("RF", "RF OUT AD 24k", "RF OUT AD 24.024k"),
    ] {
        assert!(circuit.contains(from));
        let path =
            std::env::temp_dir().join(format!("labwired-spice-{}-{part}.cir", std::process::id()));
        std::fs::write(&path, circuit.replace(from, to)).unwrap();
        let (_, before) = tool(&["ac", &deck, "AD", "50"]);
        let (_, after) = tool(&["ac", path.to_str().unwrap(), "AD", "50"]);
        std::fs::remove_file(&path).unwrap();
        // The part went up by 0.1 %, and `parts` speaks of 1 %.
        let moved = (value(&after, "50", "Hz ") / value(&before, "50", "Hz ") - 1.0) * 100.0 * 10.0;
        close(moved, value(&text, part, "moves it "), 5e-3);
    }
}

/// A 1.8 V output of 20 ohm on a 50 ohm line with an open end rings up to
/// 2.571 V. With 50 ohm at the start it does not ring.
#[test]
fn an_unmatched_line_rings_and_a_matched_one_does_not() {
    let deck = board("line-50-ohm");
    let (ok, text) = tool(&["run", &deck, "0.01n", "12n", "b"]);
    assert!(ok, "{text}");
    close(value(&text, "b", "highest "), 2.5713, 1e-3);

    let matched = std::fs::read_to_string(&deck)
        .unwrap()
        .replace("RS in a 20", "RS in a 50");
    let path = std::env::temp_dir().join(format!("labwired-spice-{}-line.cir", std::process::id()));
    std::fs::write(&path, matched).unwrap();
    let (_, text) = tool(&["run", path.to_str().unwrap(), "0.01n", "12n", "b"]);
    std::fs::remove_file(&path).unwrap();
    close(value(&text, "b", "highest "), 1.8, 1e-3);
}

/// A 100 ns pulse is ten times shorter than the step, and still seen whole.
#[test]
fn a_pulse_shorter_than_the_step_is_not_missed() {
    let deck = Deck::new(
        "narrow",
        "V1 in 0 PULSE(0 5 1u 1n 1n 100n 10u)\nR1 in out 1k\nR2 out 0 1k\n",
    );
    for step in ["100n", "1u", "10u"] {
        let (ok, text) = tool(&["run", deck.path(), step, "10u", "in", "out"]);
        assert!(ok, "{text}");
        close(value(&text, "in", "highest "), 5.0, 1e-9);
        close(value(&text, "out", "highest "), 2.5, 1e-9);
        assert_eq!(value(&text, "out", "last "), 0.0);
    }
}

/// A supply that rings at 16 kHz peaks at 5.8084 V, whatever step is asked.
#[test]
fn a_ringing_supply_shows_its_peak_at_any_step() {
    let deck = Deck::new(
        "ring",
        "V1 in 0 PULSE(0 5 0 1n 1n 1 2)\nR1 in a 1\nL1 a out 10u\nC1 out 0 10u\nR2 out 0 1k\n",
    );
    for step in ["1u", "5u", "100u"] {
        let (ok, text) = tool(&["run", deck.path(), step, "500u", "out"]);
        assert!(ok, "{text}");
        close(value(&text, "out", "highest "), 5.8084, 5e-3);
    }
}

/// A switch that a slow ramp closes starts a ring a thousand times quicker
/// than the step. ngspice at 1 ns steps peaks at 5.8085 V.
#[test]
fn a_ring_that_a_switch_starts_is_not_missed() {
    let deck = Deck::new(
        "switch",
        "V1 in 0 5\nVR r 0 PWL(0 0 10m 10)\nS1 in a r 0 SX\n\
         .model SX SW(VT=3.33 VH=0.01 RON=1 ROFF=1meg)\n\
         L1 a out 10n\nRL a 0 10k\nC1 out 0 10n\nR2 out 0 1k\n",
    );
    for step in ["10u", "100u"] {
        let (ok, text) = tool(&["run", deck.path(), step, "10m", "out"]);
        assert!(ok, "{text}");
        close(value(&text, "out", "highest "), 5.8085, 1e-2);
    }
}

/// A sine quicker than the step is followed. Too many steps are refused, and
/// an answer that could not be checked says so.
#[test]
fn run_follows_a_quick_sine_or_says_that_it_cannot() {
    let deck = Deck::new("sine", "V1 in 0 SIN(0 1 1meg)\nR1 in 0 1k\n");
    let (ok, text) = tool(&["run", deck.path(), "1u", "100u", "in"]);
    assert!(ok, "{text}");
    close(value(&text, "in", "highest "), 1.0, 2e-3);
    assert_eq!(notes(&["run", deck.path(), "1u", "100u", "in"]), "");

    let (ok, text) = tool(&["run", deck.path(), "1u", "1", "in"]);
    assert!(!ok && text.contains("ask for a shorter time"), "{text}");
    let text = notes(&["run", deck.path(), "1u", "60m", "in"]);
    assert!(text.contains("in was not checked"), "{text}");
}

/// A voltage that `run` starts from is not where the circuit rests.
#[test]
fn a_start_voltage_belongs_to_run_only() {
    for start in [".ic v(out)=0\n", ".tran 1u 1m uic\n.ic v(out)=0\n"] {
        let deck = Deck::new(
            "start",
            &format!("V1 in 0 DC 5 AC 1\nR1 in out 1k\nR2 out 0 1k\nC1 out 0 1u ic=1\n{start}"),
        );
        let (_, rest) = tool(&["op", deck.path()]);
        close(value(&rest, "out", " "), 2.5, 1e-6);
        let (ok, text) = tool(&["parts", deck.path(), "out", "dc"]);
        assert!(ok, "{text}");
        close(value(&text, "R1", "moves it "), -0.5, 1e-3);
        let (_, text) = tool(&["run", deck.path(), "10u", "10m", "out"]);
        assert!(value(&text, "out", "lowest ") < 1.1, "{text}");
        close(value(&text, "out", "last "), 2.5, 1e-3);
    }
}

/// A model value that is not used is named, so that a slip shows.
#[test]
fn an_unused_model_value_is_named() {
    let deck = |value| format!("V1 in 0 1\nR1 in k 1k\nD1 k 0 DX\n.model DX D(IS=1e-14 {value})\n");
    let wrong = Deck::new("slip", &deck("CJOO=5p LEVEL=3"));
    assert_eq!(
        notes(&["op", wrong.path()]),
        "note: not used, check the spelling: .model DX: CJOO, .model DX: LEVEL\n"
    );
    let right = Deck::new("right", &deck("CJ0=5p LEVEL=1"));
    assert_eq!(notes(&["op", right.path()]), "");
}

#[test]
fn a_wrong_question_fails_in_plain_words() {
    let deck = board("line-50-ohm");
    assert_eq!(
        tool(&["ac", &deck, "nothing", "50"]),
        (false, "the circuit has no node 'nothing'\n".into())
    );
    assert_eq!(
        tool(&["ac", &deck, "b", "-1"]),
        (false, "'-1' is not a number above zero\n".into())
    );
    assert!(tool(&["dance"]).1.starts_with("labwired-spice op "));
    assert!(!tool(&["op", "no-such-file.cir"]).0);
}

fn tool_json(args: &[&str]) -> Value {
    let (ok, text) = tool(args);
    assert!(ok, "{text}");
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("bad JSON ({e}):\n{text}"))
}

#[test]
fn json_op_matches_mains_sensor_and_sorts_keys() {
    let deck = board("mains-sensor");
    let before = tool_json(&["--json", "op", &deck]);
    let after = tool_json(&["op", &deck, "--json"]);
    assert_eq!(before, after);
    assert_eq!(before["command"], "op");
    let nodes = before["nodes"].as_object().expect("nodes object");
    close(nodes["AD"].as_f64().unwrap(), 0.485_289_2, 1e-5);
    assert!(nodes.keys().all(|k| !k.contains('#')));
    let keys: Vec<&str> = nodes.keys().map(String::as_str).collect();
    let mut sorted = keys.clone();
    sorted.sort();
    assert_eq!(keys, sorted);
}

#[test]
fn json_ac_rc_filter_corner_and_sweep() {
    let deck = Deck::new("rc", "V1 in 0 AC 1\nR1 in out 1k\nC1 out 0 1u\n");
    let fc = 1.0 / (2.0 * std::f64::consts::PI * 1000.0 * 1e-6);
    let fc_text = format!("{fc}");

    let exact = tool_json(&["--json", "ac", deck.path(), "out", &fc_text]);
    assert_eq!(exact["command"], "ac");
    assert_eq!(exact["node"], "out");
    let p = &exact["points"][0];
    close(p["hz"].as_f64().unwrap(), fc, 1e-9);
    close(p["mag"].as_f64().unwrap(), std::f64::consts::FRAC_1_SQRT_2, 1e-3);
    close(p["db"].as_f64().unwrap(), -3.010_299_956_639_812, 1e-3);
    close(p["phase_deg"].as_f64().unwrap(), -45.0, 1e-3);

    // Leading and trailing --json produce identical output on sweeps too.
    let dec = tool_json(&[
        "ac",
        deck.path(),
        "out",
        "--sweep",
        "dec",
        "10",
        "10k",
        "100",
        "--json",
    ]);
    let pts = dec["points"].as_array().expect("points array");
    assert_eq!(pts.len(), 301);
    let target_db = -3.010_299_956_639_812;
    let pair = pts
        .windows(2)
        .find(|w| w[0]["db"].as_f64().unwrap() >= target_db && w[1]["db"].as_f64().unwrap() <= target_db)
        .expect("-3 dB crossing");
    let (f0, d0) = (pair[0]["hz"].as_f64().unwrap(), pair[0]["db"].as_f64().unwrap());
    let (f1, d1) = (pair[1]["hz"].as_f64().unwrap(), pair[1]["db"].as_f64().unwrap());
    let t = (target_db - d0) / (d1 - d0);
    let crossed = f0 * (f1 / f0).powf(t);
    close(crossed, fc, 1e-3);

    let lin = tool_json(&["--json", "ac", deck.path(), "out", "--sweep", "lin", "10", "100", "10"]);
    let lin_pts = lin["points"].as_array().expect("lin points");
    assert_eq!(lin_pts.len(), 10);
    close(lin_pts[0]["hz"].as_f64().unwrap(), 10.0, 1e-9);
    close(lin_pts[9]["hz"].as_f64().unwrap(), 100.0, 1e-9);

    assert!(!tool(&["ac", deck.path(), "out", "--sweep", "bogus", "10", "100", "5"]).0);
    assert!(!tool(&["ac", deck.path(), "out", "--sweep", "dec", "100", "10", "5"]).0);
    assert!(!tool(&["ac", deck.path(), "out", "--sweep", "dec", "10", "100", "0"]).0);
}

#[test]
fn json_parts_mains_sensor_order_and_dc() {
    let deck = board("mains-sensor");
    let ac = tool_json(&["--json", "parts", &deck, "AD", "50"]);
    assert_eq!(ac["command"], "parts");
    assert_eq!(ac["node"], "AD");
    close(ac["frequency"].as_f64().unwrap(), 50.0, 1e-9);
    close(ac["base_value"].as_f64().unwrap(), 0.354_115_6, 1e-5);
    let sens = ac["sensitivities"].as_array().expect("sensitivities array");
    let first: Vec<&str> = sens.iter().take(4).map(|s| s["part"].as_str().unwrap()).collect();
    assert_eq!(first, ["CA", "C2A", "RF", "RFB"]);

    let (ok, plain) = tool(&["parts", &deck, "AD", "50"]);
    assert!(ok, "{plain}");
    for row in sens.iter().take(4) {
        let part = row["part"].as_str().unwrap();
        close(row["delta_pct"].as_f64().unwrap(), value(&plain, part, "moves it "), 5e-3);
    }

    let dc_deck = Deck::new("div", "V1 in 0 5\nR1 in out 1k\nR2 out 0 1k\n");
    let dc = tool_json(&["parts", dc_deck.path(), "out", "dc", "--json"]);
    assert_eq!(dc["frequency"], "dc");
    close(dc["base_value"].as_f64().unwrap(), 2.5, 1e-6);
    assert_eq!(dc["sensitivities"].as_array().unwrap().len(), 2);
}

#[test]
fn json_run_reports_min_max_last() {
    let deck = Deck::new(
        "pulse-json",
        "V1 in 0 PULSE(0 5 1u 1n 1n 2u 10u)\nR1 in out 1k\nR2 out 0 1k\n",
    );
    let data = tool_json(&["--json", "run", deck.path(), "100n", "10u", "out"]);
    assert_eq!(data["command"], "run");
    close(data["step"].as_f64().unwrap(), 100e-9, 1e-9);
    close(data["stop"].as_f64().unwrap(), 10e-6, 1e-9);
    let out = &data["nodes"]["out"];
    assert_eq!(out["min"].as_f64().unwrap(), 0.0);
    close(out["max"].as_f64().unwrap(), 2.5, 1e-9);
    assert_eq!(out["last"].as_f64().unwrap(), 0.0);
}
