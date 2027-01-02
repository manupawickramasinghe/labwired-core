// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! The `labwired-spice` command on a real board and on a printed line. The
//! expected numbers come from ngspice 42 on the same circuits, except where a
//! test works the answer out itself.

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
