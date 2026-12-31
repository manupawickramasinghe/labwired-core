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
