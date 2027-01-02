"""Unit tests for scan/openems/simulate.py pure-Python validation, math, and formatting."""

import json
import math
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import simulate  # noqa: E402


class SimulateHelpersTest(unittest.TestCase):
    def test_validate_spec_accepts_benchmarks(self):
        for name in ("microstrip-50ohm.json", "quarterwave-stub-2g45.json"):
            spec_path = HERE / "benchmarks" / name
            spec = json.loads(spec_path.read_text(encoding="utf-8"))
            validated = simulate.validate_spec(spec)
            self.assertEqual(validated["schema"], "labwired.openems.spec/v1")
            self.assertGreaterEqual(len(validated["ports"]), 1)
            self.assertLessEqual(len(validated["ports"]), 2)
            self.assertGreater(validated["frequency"]["f_stop_hz"], validated["frequency"]["f_start_hz"])

    def test_validate_spec_rejects_bad_inputs(self):
        base = simulate.build_microstrip_50ohm_spec()
        cases = [
            {**base, "schema": "wrong/v0"},
            {**base, "reference_ohms": 0},
            {**base, "frequency": {"f_start_hz": 5e9, "f_stop_hz": 2e9, "points": 51}},
            {**base, "frequency": {"f_start_hz": 1e9, "f_stop_hz": 2e9, "points": 1}},
            {**base, "ports": []},
            {**base, "ports": base["ports"] + [dict(base["ports"][0], number=3)]},
            {**base, "boundary": ["PML_8", "PML_8"]},
        ]
        for bad in cases:
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    simulate.validate_spec(bad)

        bad_er = simulate.build_microstrip_50ohm_spec()
        bad_er["stackup"]["dielectrics"][0]["er"] = 0.5
        with self.assertRaises(ValueError):
            simulate.validate_spec(bad_er)

        bad_loss = simulate.build_microstrip_50ohm_spec()
        bad_loss["stackup"]["dielectrics"][0]["loss_tangent"] = 1.2
        with self.assertRaises(ValueError):
            simulate.validate_spec(bad_loss)

    def test_dielectric_kappa(self):
        kappa = simulate.dielectric_kappa(3.1e9, 4.4, 0.02)
        expected = 2.0 * math.pi * 3.1e9 * 8.8541878128e-12 * 4.4 * 0.02
        self.assertAlmostEqual(kappa, expected, places=12)
        self.assertEqual(simulate.dielectric_kappa(2.4e9, 4.4, 0.0), 0.0)

    def test_trace_to_polygon_geometry(self):
        poly = simulate.trace_to_polygon([0.0, 0.0], [10.0, 0.0], 2.0)
        self.assertEqual(len(poly), 4)
        ys = [p[1] for p in poly]
        self.assertAlmostEqual(min(ys), -1.0)
        self.assertAlmostEqual(max(ys), 1.0)
        diag = simulate.trace_to_polygon([0.0, 0.0], [3.0, 4.0], 1.0)
        self.assertEqual(len(diag), 4)
        with self.assertRaises(ValueError):
            simulate.trace_to_polygon([1.0, 1.0], [1.0, 1.0], 1.0)

    def test_s11_metrics_and_vswr_zin_math(self):
        freqs = [1e9, 2e9, 2.45e9, 3e9]
        # |S11|: 0.5 (-6.02 dB), 0.2 (-13.98 dB), 0.05 (-26.02 dB), 0.1 (-20 dB)
        s11 = [complex(0.5, 0.0), complex(0.0, 0.2), complex(0.05, 0.0), complex(-0.1, 0.0)]
        s21 = [complex(0.8, 0.0), complex(0.95, 0.0), complex(0.98, 0.0), complex(0.9, 0.0)]
        metrics = simulate.s11_metrics(freqs, s11, z0=50.0, s21_values=s21)

        self.assertAlmostEqual(metrics["min_return_loss_db"], -20.0 * math.log10(0.5), places=4)
        self.assertAlmostEqual(metrics["max_s11_db"], 20.0 * math.log10(0.5), places=4)
        self.assertAlmostEqual(metrics["resonant_ghz"], 2.45, places=6)
        self.assertAlmostEqual(metrics["max_s11_at_ghz"], 1.0, places=6)
        self.assertAlmostEqual(metrics["vswr_worst"], 3.0, places=5)
        # Zin at resonant point (S11 = 0.05): 50 * 1.05 / 0.95
        self.assertAlmostEqual(metrics["zin_at_resonant_ohms"][0], 50.0 * 1.05 / 0.95, places=4)
        self.assertAlmostEqual(metrics["zin_at_resonant_ohms"][1], 0.0, places=6)
        self.assertEqual(len(metrics["curves"]["s21_db"]), 4)

    def test_s11_metrics_handles_perfect_reflection_and_zero(self):
        metrics = simulate.s11_metrics([1e9, 2e9], [complex(1.0, 0.0), complex(0.0, 0.0)], z0=50.0)
        self.assertIsNone(metrics["vswr_worst"])
        self.assertIsNone(metrics["zin_at_resonant_ohms"][1] if metrics["zin_at_resonant_ohms"] is None else None)
        self.assertAlmostEqual(metrics["min_return_loss_db"], 0.0, places=6)
        self.assertAlmostEqual(metrics["resonant_ghz"], 2.0, places=6)
        self.assertAlmostEqual(metrics["zin_at_resonant_ohms"][0], 50.0, places=4)

    def test_format_touchstone_1port_and_2port(self):
        freqs = [1e9, 2e9]
        s11 = [complex(0.1, -0.2), complex(-0.05, 0.03)]
        s1p = simulate.format_touchstone(freqs, s11, z0=50.0, notes=["openEMS test\nline 2"])
        lines = [ln for ln in s1p.strip().splitlines()]
        self.assertEqual(lines[0], "! openEMS test")
        self.assertEqual(lines[1], "! line 2")
        self.assertEqual(lines[2], "# HZ S RI R 50")
        self.assertEqual(len(lines[3].split()), 3)
        self.assertEqual(len(lines[4].split()), 3)

        s21 = [complex(0.9, -0.1), complex(0.85, 0.1)]
        s2p = simulate.format_touchstone(freqs, s11, z0=50.0, s21_values=s21)
        data_lines = [ln for ln in s2p.strip().splitlines() if not ln.startswith(("!", "#"))]
        self.assertEqual(len(data_lines[0].split()), 9)
        self.assertEqual(float(data_lines[0].split()[3]), 0.9)

    def test_estimate_mesh_lines_graded_and_bounded(self):
        spec = simulate.build_microstrip_50ohm_spec()
        mesh = simulate.estimate_mesh_lines(spec)
        self.assertGreater(mesh["nx"], 10)
        self.assertGreater(mesh["ny"], 10)
        self.assertGreater(mesh["nz"], 5)
        self.assertEqual(mesh["cells"], mesh["nx"] * mesh["ny"] * mesh["nz"])
        self.assertLessEqual(mesh["cells"], spec["mesh"]["max_cells"])
        full = simulate.compute_mesh_lines(spec)
        sub_z = [z for z in full["z"] if 0.0 - 1e-6 <= z <= 0.8 + 1e-6]
        self.assertGreaterEqual(len(sub_z), 5, f"expected >=4 substrate z-cells, got {sub_z}")
        for port in spec["ports"]:
            self.assertEqual(port["start_mm"][2], 0.8)
            self.assertEqual(port["stop_mm"][2], 0.0)

    def test_quarterwave_stub_benchmark_length_near_2g45(self):
        spec = json.loads((HERE / "benchmarks" / "quarterwave-stub-2g45.json").read_text(encoding="utf-8"))
        self.assertEqual(spec["expected"]["notch_ghz"], 2.45)
        # Ensure stub extends roughly quarter-wavelength in FR-4 (~15 to 18 mm)
        stub = [c for c in spec["copper"] if c.get("name") == "stub"][0]
        length_mm = math.hypot(stub["end_mm"][0] - stub["start_mm"][0], stub["end_mm"][1] - stub["start_mm"][1])
        self.assertGreater(length_mm, 14.5)
        self.assertLess(length_mm, 19.0)

    def test_cli_spec_only_mode(self):
        spec_path = HERE / "benchmarks" / "microstrip-50ohm.json"
        with tempfile.TemporaryDirectory() as tmp:
            proc = subprocess.run(
                [sys.executable, str(HERE / "simulate.py"), "--spec-only", str(spec_path), tmp],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            summary = json.loads((Path(tmp) / "spec-summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["spec_name"], "microstrip-50ohm")
            self.assertEqual(summary["mode"], "spec-only")
            self.assertGreater(summary["mesh_cells"], 0)
            self.assertTrue((Path(tmp) / "validated-spec.json").exists())


if __name__ == "__main__":
    unittest.main()
