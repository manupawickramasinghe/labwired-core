// LabWired - Firmware Simulation Platform
//
// This software is released under the MIT License.
// See the LICENSE file in the project root for full license information.

//! ngspice must stop at every co-simulation boundary, also when its own time
//! step happens to end about a nanosecond before one. With ngspice's default
//! `minbreak` this circuit ran past step 16941 to the `.tran` end, and the CLI
//! reported "co-sim exchange deadline exceeded" after 20 s.

use std::process::Command;

const NETLIST: &str = "* near miss
V1 a 0 SIN(0 10 310)
R1 a b 1k
D1 b 0 DX
C1 b 0 10n
.model DX D(IS=1e-12)
.tran 20u 1000 0 20u
.end
";

const SYSTEM: &str = "name: ngspice-missed-boundary
chip: esp32c3
external_devices: []
cosim_models:
  - id: near_miss
    adapter: ngspice
    model: ./near-miss.cir
    step_ns: 20000
    inputs: {}
    outputs: { v: probe.v }
    config:
      input_sources: {}
      output_nodes: { v: { node: b, scale: 1, offset: 0 } }
";

#[test]
fn ngspice_does_not_run_past_a_boundary_it_lands_just_short_of() {
    if !ngspice_available() {
        assert!(
            std::env::var_os("LABWIRED_REQUIRE_NGSPICE").is_none(),
            "LABWIRED_REQUIRE_NGSPICE is set but python3 cannot load libngspice"
        );
        eprintln!("skipped: python3 cannot load libngspice");
        return;
    }
    let dir = labwired_cli::test_support::unique_temp_dir("labwired-ngspice-missed-boundary");
    std::fs::create_dir_all(&dir).expect("create test dir");
    std::fs::write(dir.join("near-miss.cir"), NETLIST).expect("write netlist");
    std::fs::write(dir.join("system.yaml"), SYSTEM).expect("write system");

    let output = Command::new(env!("CARGO_BIN_EXE_labwired"))
        .current_dir(&dir)
        .args(["cosim-step", "./system.yaml", "--steps", "17000"])
        .output()
        .expect("run labwired");
    let _ = std::fs::remove_dir_all(&dir);

    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        output.status.success() && stdout.contains("probe.v = "),
        "exit {:?}\n--- stdout ---\n{stdout}\n--- stderr ---\n{}",
        output.status.code(),
        String::from_utf8_lossy(&output.stderr),
    );
}

fn ngspice_available() -> bool {
    Command::new("python3")
        .args(["-c", "import ctypes, ctypes.util as u; ctypes.CDLL(u.find_library('ngspice') or 'libngspice.so.0')"])
        .output()
        .is_ok_and(|o| o.status.success())
}
