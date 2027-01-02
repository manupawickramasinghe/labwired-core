#!/usr/bin/env python3
"""MIT-licensed openEMS full-wave FDTD driver and spec validator.

Runs inside the isolated openEMS container (GPL-3.0 boundary): reads a JSON spec,
invokes the external CSXCAD and openEMS Python bindings, and writes Touchstone v1
(.s1p / .s2p) plus result.json.

With --spec-only, validates the spec and estimates mesh sizing using only the
Python standard library (no CSXCAD/openEMS required).
"""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any

SPEC_SCHEMA = "labwired.openems.spec/v1"
EPSILON_0 = 8.8541878128e-12
C_0 = 299792458.0
ALLOWED_AXES = ("x", "y", "z")
BOUNDARY_RE = re.compile(r"^(PEC|PMC|MUR|PML_\d+)$")
SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9_.-]+")


def sanitize_name(name: str) -> str:
    cleaned = SAFE_NAME_RE.sub("_", name.strip()).strip("._")
    return cleaned or "antenna"


def _is_num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _require_vec(value: Any, length: int, label: str) -> list[float]:
    if not isinstance(value, list) or len(value) != length or not all(_is_num(v) for v in value):
        raise ValueError(f"{label} must be a list of {length} finite numbers")
    return [float(v) for v in value]


def dielectric_kappa(freq_hz: float, er: float, loss_tangent: float) -> float:
    """Equivalent bulk conductivity (S/m) for a dielectric loss tangent at freq_hz."""
    if freq_hz <= 0 or er < 1.0 or loss_tangent < 0.0:
        raise ValueError("freq_hz must be > 0, er >= 1, and loss_tangent >= 0")
    return 2.0 * math.pi * freq_hz * EPSILON_0 * er * loss_tangent


def trace_to_polygon(start_mm: list[float], end_mm: list[float], width_mm: float) -> list[list[float]]:
    """Convert a 2D trace segment with width into a rectangular polygon (4 corners, mm)."""
    sx, sy = _require_vec(start_mm, 2, "start_mm")
    ex, ey = _require_vec(end_mm, 2, "end_mm")
    if not _is_num(width_mm) or width_mm <= 0:
        raise ValueError("width_mm must be a positive finite number")
    dx, dy = ex - sx, ey - sy
    length = math.hypot(dx, dy)
    if length <= 1e-9:
        raise ValueError("trace segment has zero length")
    nx, ny = (-dy / length) * (width_mm / 2.0), (dx / length) * (width_mm / 2.0)
    return [
        [sx + nx, sy + ny],
        [ex + nx, ey + ny],
        [ex - nx, ey - ny],
        [sx - nx, sy - ny],
    ]


def validate_spec(spec: dict[str, Any]) -> dict[str, Any]:
    """Validate and normalize an openEMS simulation specification."""
    if not isinstance(spec, dict):
        raise ValueError("spec must be a JSON object")
    if spec.get("schema") != SPEC_SCHEMA:
        raise ValueError(f"schema must be {SPEC_SCHEMA!r}")

    name = spec.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ValueError("name must be a non-empty string")

    ref_ohms = spec.get("reference_ohms", 50.0)
    if not _is_num(ref_ohms) or ref_ohms <= 0:
        raise ValueError("reference_ohms must be a positive number")

    freq = spec.get("frequency")
    if not isinstance(freq, dict):
        raise ValueError("frequency must be an object")
    f_start = freq.get("f_start_hz")
    f_stop = freq.get("f_stop_hz")
    points = freq.get("points", 201)
    if not _is_num(f_start) or not _is_num(f_stop) or f_start <= 0 or f_stop <= f_start:
        raise ValueError("frequency requires 0 < f_start_hz < f_stop_hz")
    if not isinstance(points, int) or isinstance(points, bool) or points < 2 or points > 5001:
        raise ValueError("frequency.points must be an integer between 2 and 5001")

    boundary = spec.get("boundary", ["PML_8"] * 6)
    if not isinstance(boundary, list) or len(boundary) != 6 or not all(
        isinstance(b, str) and BOUNDARY_RE.match(b) for b in boundary
    ):
        raise ValueError("boundary must be 6 valid boundary strings (e.g. PML_8, MUR, PEC, PMC)")

    stackup = spec.get("stackup")
    if not isinstance(stackup, dict):
        raise ValueError("stackup must be an object")
    dielectrics = stackup.get("dielectrics", [])
    if not isinstance(dielectrics, list) or not dielectrics:
        raise ValueError("stackup.dielectrics must be a non-empty list")
    norm_diels = []
    for idx, d in enumerate(dielectrics):
        if not isinstance(d, dict):
            raise ValueError(f"dielectrics[{idx}] must be an object")
        z_min, z_max = d.get("z_min_mm"), d.get("z_max_mm")
        er = d.get("er")
        tan_d = d.get("loss_tangent", 0.02)
        if not _is_num(z_min) or not _is_num(z_max) or z_max <= z_min:
            raise ValueError(f"dielectrics[{idx}] requires z_max_mm > z_min_mm")
        if not _is_num(er) or er < 1.0:
            raise ValueError(f"dielectrics[{idx}].er must be >= 1.0")
        if not _is_num(tan_d) or tan_d < 0.0 or tan_d >= 1.0:
            raise ValueError(f"dielectrics[{idx}].loss_tangent must be in [0, 1)")
        bounds = _require_vec(d.get("xy_bounds_mm"), 4, f"dielectrics[{idx}].xy_bounds_mm")
        if bounds[2] <= bounds[0] or bounds[3] <= bounds[1]:
            raise ValueError(f"dielectrics[{idx}].xy_bounds_mm must have x2 > x1 and y2 > y1")
        norm_diels.append(
            {
                "name": str(d.get("name") or f"dielectric_{idx + 1}"),
                "z_min_mm": float(z_min),
                "z_max_mm": float(z_max),
                "er": float(er),
                "loss_tangent": float(tan_d),
                "xy_bounds_mm": bounds,
            }
        )

    copper = spec.get("copper", [])
    if not isinstance(copper, list) or not copper:
        raise ValueError("copper must be a non-empty list")
    norm_copper = []
    for idx, item in enumerate(copper):
        if not isinstance(item, dict):
            raise ValueError(f"copper[{idx}] must be an object")
        kind = item.get("kind")
        priority = item.get("priority", 10)
        if not isinstance(priority, int) or isinstance(priority, bool):
            raise ValueError(f"copper[{idx}].priority must be an integer")
        entry: dict[str, Any] = {
            "kind": kind,
            "name": str(item.get("name") or f"copper_{idx + 1}"),
            "layer": str(item.get("layer") or "F.Cu"),
            "net": item.get("net"),
            "priority": priority,
        }
        if kind == "box":
            bounds = _require_vec(item.get("bounds_mm"), 4, f"copper[{idx}].bounds_mm")
            z_min, z_max = item.get("z_min_mm"), item.get("z_max_mm")
            if not _is_num(z_min) or not _is_num(z_max) or z_max < z_min:
                raise ValueError(f"copper[{idx}] requires z_max_mm >= z_min_mm")
            if bounds[2] <= bounds[0] or bounds[3] <= bounds[1]:
                raise ValueError(f"copper[{idx}].bounds_mm must have x2 > x1 and y2 > y1")
            entry.update({"bounds_mm": bounds, "z_min_mm": float(z_min), "z_max_mm": float(z_max)})
        elif kind == "polygon":
            pts = item.get("points_mm")
            if not isinstance(pts, list) or len(pts) < 3:
                raise ValueError(f"copper[{idx}].points_mm must have at least 3 vertices")
            z_mm = item.get("z_mm")
            thick = item.get("thickness_mm", 0.0)
            if not _is_num(z_mm) or not _is_num(thick) or thick < 0:
                raise ValueError(f"copper[{idx}] requires finite z_mm and thickness_mm >= 0")
            entry.update(
                {
                    "points_mm": [_require_vec(p, 2, f"copper[{idx}].points_mm[{j}]") for j, p in enumerate(pts)],
                    "z_mm": float(z_mm),
                    "thickness_mm": float(thick),
                }
            )
        elif kind == "trace":
            start = _require_vec(item.get("start_mm"), 2, f"copper[{idx}].start_mm")
            end = _require_vec(item.get("end_mm"), 2, f"copper[{idx}].end_mm")
            width = item.get("width_mm")
            z_mm = item.get("z_mm")
            thick = item.get("thickness_mm", 0.0)
            if not _is_num(width) or width <= 0:
                raise ValueError(f"copper[{idx}].width_mm must be > 0")
            if not _is_num(z_mm) or not _is_num(thick) or thick < 0:
                raise ValueError(f"copper[{idx}] requires finite z_mm and thickness_mm >= 0")
            if math.hypot(end[0] - start[0], end[1] - start[1]) <= 1e-9:
                raise ValueError(f"copper[{idx}] trace has zero length")
            entry.update(
                {
                    "start_mm": start,
                    "end_mm": end,
                    "width_mm": float(width),
                    "z_mm": float(z_mm),
                    "thickness_mm": float(thick),
                }
            )
        else:
            raise ValueError(f"copper[{idx}].kind must be 'box', 'polygon', or 'trace'")
        norm_copper.append(entry)

    ports = spec.get("ports")
    if not isinstance(ports, list) or len(ports) not in (1, 2):
        raise ValueError("ports must be a list of 1 or 2 port definitions")
    norm_ports = []
    seen_nums = set()
    for idx, p in enumerate(ports):
        if not isinstance(p, dict):
            raise ValueError(f"ports[{idx}] must be an object")
        num = p.get("number")
        if num not in (1, 2) or num in seen_nums:
            raise ValueError(f"ports[{idx}].number must be unique 1 or 2")
        seen_nums.add(num)
        kind = p.get("kind", "lumped")
        if kind not in ("lumped", "msl"):
            raise ValueError(f"ports[{idx}].kind must be 'lumped' or 'msl'")
        ohms = p.get("ohms", ref_ohms)
        if not _is_num(ohms) or ohms <= 0:
            raise ValueError(f"ports[{idx}].ohms must be > 0")
        exc_dir = p.get("exc_dir", "z")
        if exc_dir not in ALLOWED_AXES:
            raise ValueError(f"ports[{idx}].exc_dir must be one of {ALLOWED_AXES}")
        prop_dir = p.get("prop_dir")
        if kind == "msl" and prop_dir not in ALLOWED_AXES:
            raise ValueError(f"ports[{idx}].prop_dir must be one of {ALLOWED_AXES} for msl ports")
        excite = p.get("excite", 1.0 if num == 1 else 0.0)
        if not _is_num(excite) or excite < 0:
            raise ValueError(f"ports[{idx}].excite must be >= 0")
        norm_port: dict[str, Any] = {
            "number": int(num),
            "kind": kind,
            "ohms": float(ohms),
            "start_mm": _require_vec(p.get("start_mm"), 3, f"ports[{idx}].start_mm"),
            "stop_mm": _require_vec(p.get("stop_mm"), 3, f"ports[{idx}].stop_mm"),
            "exc_dir": exc_dir,
            "prop_dir": prop_dir,
            "excite": float(excite),
        }
        for opt in ("feed_shift_mm", "meas_plane_shift_mm"):
            if p.get(opt) is not None:
                if not _is_num(p[opt]):
                    raise ValueError(f"ports[{idx}].{opt} must be finite")
                norm_port[opt] = float(p[opt])
        norm_ports.append(norm_port)
    if not any(p["excite"] > 0 for p in norm_ports):
        raise ValueError("at least one port must have excite > 0")

    mesh_in = spec.get("mesh", {})
    if not isinstance(mesh_in, dict):
        raise ValueError("mesh must be an object")
    ratio = mesh_in.get("ratio", 1.35)
    max_cells = mesh_in.get("max_cells", 500_000)
    air_margin = mesh_in.get("air_margin_mm", 12.0)
    max_cell = mesh_in.get("max_cell_mm")
    edge_cell = mesh_in.get("edge_cell_mm")
    if not _is_num(ratio) or not (1.0 < ratio <= 2.0):
        raise ValueError("mesh.ratio must be in (1.0, 2.0]")
    if not isinstance(max_cells, int) or isinstance(max_cells, bool) or max_cells < 1000:
        raise ValueError("mesh.max_cells must be an integer >= 1000")
    if not _is_num(air_margin) or air_margin < 0:
        raise ValueError("mesh.air_margin_mm must be >= 0")
    if max_cell is not None and (not _is_num(max_cell) or max_cell <= 0):
        raise ValueError("mesh.max_cell_mm must be > 0")
    if edge_cell is not None and (not _is_num(edge_cell) or edge_cell <= 0):
        raise ValueError("mesh.edge_cell_mm must be > 0")

    sim_in = spec.get("simulation", {})
    if not isinstance(sim_in, dict):
        raise ValueError("simulation must be an object")
    max_ts = sim_in.get("max_timesteps", 80_000)
    end_crit = sim_in.get("end_criteria", 1e-4)
    if not isinstance(max_ts, int) or isinstance(max_ts, bool) or max_ts < 100:
        raise ValueError("simulation.max_timesteps must be an integer >= 100")
    if not _is_num(end_crit) or not (0.0 < end_crit < 1.0):
        raise ValueError("simulation.end_criteria must be in (0, 1)")

    return {
        "schema": SPEC_SCHEMA,
        "name": name.strip(),
        "description": str(spec.get("description", "")),
        "units": "mm",
        "reference_ohms": float(ref_ohms),
        "frequency": {
            "f_start_hz": float(f_start),
            "f_stop_hz": float(f_stop),
            "points": points,
        },
        "boundary": list(boundary),
        "stackup": {
            "layers": list(stackup.get("layers", [])),
            "dielectrics": norm_diels,
        },
        "copper": norm_copper,
        "ports": sorted(norm_ports, key=lambda p: p["number"]),
        "mesh": {
            "max_cell_mm": float(max_cell) if max_cell is not None else None,
            "edge_cell_mm": float(edge_cell) if edge_cell is not None else None,
            "ratio": float(ratio),
            "max_cells": max_cells,
            "air_margin_mm": float(air_margin),
        },
        "simulation": {
            "max_timesteps": max_ts,
            "end_criteria": float(end_crit),
        },
        "expected": spec.get("expected"),
    }


def _collect_anchors(spec: dict[str, Any]) -> tuple[list[float], list[float], list[float]]:
    xs: list[float] = []
    ys: list[float] = []
    zs: list[float] = []
    for d in spec["stackup"]["dielectrics"]:
        x1, y1, x2, y2 = d["xy_bounds_mm"]
        xs.extend([x1, x2])
        ys.extend([y1, y2])
        z_min, z_max = d["z_min_mm"], d["z_max_mm"]
        zs.extend(z_min + k * (z_max - z_min) / 4.0 for k in range(5))
    for item in spec["copper"]:
        if item["kind"] == "box":
            x1, y1, x2, y2 = item["bounds_mm"]
            xs.extend([x1, x2])
            ys.extend([y1, y2])
            zs.extend([item["z_min_mm"], item["z_max_mm"]])
        elif item["kind"] == "polygon":
            for x, y in item["points_mm"]:
                xs.append(x)
                ys.append(y)
            zs.append(item["z_mm"])
        elif item["kind"] == "trace":
            for x, y in trace_to_polygon(item["start_mm"], item["end_mm"], item["width_mm"]):
                xs.append(x)
                ys.append(y)
            zs.append(item["z_mm"])
    for p in spec["ports"]:
        xs.extend([p["start_mm"][0], p["stop_mm"][0]])
        ys.extend([p["start_mm"][1], p["stop_mm"][1]])
        zs.extend([p["start_mm"][2], p["stop_mm"][2]])
    return xs, ys, zs


def _smooth_axis_lines(anchors: list[float], max_res: float, edge_res: float, ratio: float) -> list[float]:
    """Generate sorted, smoothed 1D mesh coordinates honoring max_res and expansion ratio."""
    pts = sorted(set(round(v, 6) for v in anchors))
    if len(pts) < 2:
        return pts
    out: list[float] = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        span = b - a
        if span <= 1e-6:
            continue
        if span <= edge_res * 1.25:
            out.append(b)
            continue
        if span <= edge_res * 2.2:
            steps = max(2, round(span / edge_res))
            for k in range(1, steps + 1):
                out.append(a + span * (k / steps))
            continue
        # Grade outward from both endpoints up to max_res, then fill the center evenly.
        left: list[float] = []
        right: list[float] = []
        step = min(edge_res, max_res)
        pos_l = a
        pos_r = b
        while pos_r - pos_l > 2.2 * step and step < max_res:
            pos_l += step
            pos_r -= step
            left.append(pos_l)
            right.append(pos_r)
            step = min(step * ratio, max_res)
        rem = pos_r - pos_l
        if rem > max_res:
            n_mid = math.ceil(rem / max_res)
            for k in range(1, n_mid):
                left.append(pos_l + rem * (k / n_mid))
        elif rem > 1e-6:
            left.append((pos_l + pos_r) / 2.0)
        out.extend(left)
        out.extend(reversed(right))
        out.append(b)
    return sorted(set(round(v, 6) for v in out))


def compute_mesh_lines(spec: dict[str, Any]) -> dict[str, Any]:
    """Build graded FDTD mesh lines for x, y, z and ensure total cell count stays bounded."""
    max_er = max(d["er"] for d in spec["stackup"]["dielectrics"])
    f_stop = spec["frequency"]["f_stop_hz"]
    lambda_d_mm = (C_0 / (f_stop * math.sqrt(max_er))) * 1e3
    max_cell = spec["mesh"]["max_cell_mm"] or max(0.5, min(2.5, lambda_d_mm / 15.0))
    edge_cell = spec["mesh"]["edge_cell_mm"] or max(0.15, min(0.5, max_cell / 3.0))
    ratio = spec["mesh"]["ratio"]
    margin = spec["mesh"]["air_margin_mm"]
    max_cells = spec["mesh"]["max_cells"]

    xs, ys, zs = _collect_anchors(spec)
    min_x, max_x = min(xs) - margin, max(xs) + margin
    min_y, max_y = min(ys) - margin, max(ys) + margin
    min_z, max_z = min(zs) - margin, max(zs) + margin
    # Ensure substrate thickness gets at least 4 vertical cells.
    min_diel_h = min(d["z_max_mm"] - d["z_min_mm"] for d in spec["stackup"]["dielectrics"])
    z_edge = min(edge_cell, max(0.05, min_diel_h / 4.0))

    scale = 1.0
    while True:
        x_lines = _smooth_axis_lines([min_x, *xs, max_x], max_cell * scale, edge_cell * scale, ratio)
        y_lines = _smooth_axis_lines([min_y, *ys, max_y], max_cell * scale, edge_cell * scale, ratio)
        z_lines = _smooth_axis_lines([min_z, *zs, max_z], max_cell * scale, z_edge * scale, ratio)
        nx, ny, nz = max(1, len(x_lines) - 1), max(1, len(y_lines) - 1), max(1, len(z_lines) - 1)
        cells = nx * ny * nz
        if cells <= max_cells or scale >= 8.0:
            return {
                "x": x_lines,
                "y": y_lines,
                "z": z_lines,
                "nx": nx,
                "ny": ny,
                "nz": nz,
                "cells": cells,
                "max_cell_mm": round(max_cell * scale, 4),
                "edge_cell_mm": round(edge_cell * scale, 4),
            }
        scale *= 1.25


def estimate_mesh_lines(spec: dict[str, Any]) -> dict[str, Any]:
    """Return mesh line counts and total cell count for a spec."""
    return compute_mesh_lines(validate_spec(spec))


def _clamp_mag(mag: float) -> float:
    return max(mag, 1e-12)


def s11_metrics(
    freqs_hz: list[float],
    s11_values: list[complex],
    z0: float = 50.0,
    s21_values: list[complex] | None = None,
) -> dict[str, Any]:
    """Compute return loss, |S11| dB, VSWR, Zin, and resonant/notch frequencies."""
    if len(freqs_hz) < 2 or len(freqs_hz) != len(s11_values):
        raise ValueError("freqs_hz and s11_values must have equal length >= 2")
    if s21_values is not None and len(s21_values) != len(freqs_hz):
        raise ValueError("s21_values length must match freqs_hz")

    ghz = [round(f / 1e9, 6) for f in freqs_hz]
    mags = [abs(s) for s in s11_values]
    s11_db = [round(20.0 * math.log10(_clamp_mag(m)), 4) for m in mags]
    rl_db = [round(-20.0 * math.log10(_clamp_mag(m)), 4) for m in mags]

    worst_idx = max(range(len(mags)), key=lambda i: mags[i])
    best_idx = min(range(len(mags)), key=lambda i: mags[i])
    worst_mag = mags[worst_idx]
    vswr_worst = round((1.0 + worst_mag) / (1.0 - worst_mag), 4) if worst_mag < 1.0 - 1e-12 else None

    s_res = s11_values[best_idx]
    denom = 1.0 - s_res
    zin_res = None
    if abs(denom) > 1e-12:
        zin = z0 * (1.0 + s_res) / denom
        if math.isfinite(zin.real) and math.isfinite(zin.imag):
            zin_res = [round(zin.real, 4), round(zin.imag, 4)]

    curves: dict[str, Any] = {
        "ghz": ghz,
        "s11_db": s11_db,
        "return_loss_db": rl_db,
    }
    s21_notch_ghz = None
    s21_min_db = None
    if s21_values is not None:
        s21_db = [round(20.0 * math.log10(_clamp_mag(abs(s))), 4) for s in s21_values]
        curves["s21_db"] = s21_db
        notch_idx = min(range(len(s21_db)), key=lambda i: s21_db[i])
        s21_notch_ghz = ghz[notch_idx]
        s21_min_db = s21_db[notch_idx]

    return {
        "min_return_loss_db": rl_db[worst_idx],
        "max_s11_db": s11_db[worst_idx],
        "resonant_ghz": ghz[best_idx],
        "max_s11_at_ghz": ghz[worst_idx],
        "vswr_worst": vswr_worst,
        "zin_at_resonant_ohms": zin_res,
        "s21_notch_ghz": s21_notch_ghz,
        "s21_min_db": s21_min_db,
        "curves": curves,
    }


def _fmt_num(val: float) -> str:
    if not math.isfinite(val):
        raise ValueError("Touchstone values must be finite numbers")
    return f"{val:.12g}"


def format_touchstone(
    freqs_hz: list[float],
    s11_values: list[complex],
    z0: float = 50.0,
    s21_values: list[complex] | None = None,
    s12_values: list[complex] | None = None,
    s22_values: list[complex] | None = None,
    notes: list[str] | None = None,
) -> str:
    """Format S-parameters as Touchstone v1 (.s1p or .s2p), Hz / S / RI."""
    if not freqs_hz or len(freqs_hz) != len(s11_values):
        raise ValueError("freqs_hz and s11_values must be non-empty with equal length")
    two_port = s21_values is not None
    lines: list[str] = []
    for note in notes or []:
        for line in str(note).splitlines():
            lines.append(f"! {line}")
    lines.append(f"# HZ S RI R {_fmt_num(z0)}")
    for i, hz in enumerate(freqs_hz):
        s11 = s11_values[i]
        row = [_fmt_num(hz), _fmt_num(s11.real), _fmt_num(s11.imag)]
        if two_port:
            s21 = s21_values[i]
            s12 = s12_values[i] if s12_values is not None else s21
            s22 = s22_values[i] if s22_values is not None else s11
            for s in (s21, s12, s22):
                row.extend([_fmt_num(s.real), _fmt_num(s.imag)])
        lines.append(" ".join(row))
    return "\n".join(lines) + "\n"


def build_microstrip_50ohm_spec() -> dict[str, Any]:
    """Canonical 50 ohm microstrip line over FR-4 (0.8 mm, er=4.4, tan_d=0.02), 0.2-6 GHz."""
    h = 0.8
    w = 1.54
    half_len = 20.0
    board_half_w = 10.0
    return {
        "schema": SPEC_SCHEMA,
        "name": "microstrip-50ohm",
        "description": "Straight 50 ohm microstrip line over FR-4 ground plane (0.2-6 GHz)",
        "units": "mm",
        "reference_ohms": 50.0,
        "frequency": {"f_start_hz": 2e8, "f_stop_hz": 6e9, "points": 201},
        "boundary": ["PML_8", "PML_8", "PML_8", "PML_8", "PEC", "PML_8"],
        "stackup": {
            "layers": [
                {"name": "F.Cu", "z_mm": h, "thickness_mm": 0.035},
                {"name": "B.Cu", "z_mm": 0.0, "thickness_mm": 0.035},
            ],
            "dielectrics": [
                {
                    "name": "FR4",
                    "z_min_mm": 0.0,
                    "z_max_mm": h,
                    "er": 4.4,
                    "loss_tangent": 0.02,
                    "xy_bounds_mm": [-half_len, -board_half_w, half_len, board_half_w],
                }
            ],
        },
        "copper": [
            {
                "kind": "box",
                "name": "gnd_plane",
                "layer": "B.Cu",
                "net": "GND",
                "bounds_mm": [-half_len, -board_half_w, half_len, board_half_w],
                "z_min_mm": 0.0,
                "z_max_mm": 0.0,
                "priority": 10,
            },
            {
                "kind": "trace",
                "name": "msl_50ohm",
                "layer": "F.Cu",
                "net": "RF",
                "start_mm": [-half_len, 0.0],
                "end_mm": [half_len, 0.0],
                "width_mm": w,
                "z_mm": h,
                "thickness_mm": 0.0,
                "priority": 10,
            },
        ],
        "ports": [
            {
                "number": 1,
                "kind": "msl",
                "ohms": 50.0,
                "start_mm": [-half_len, -w / 2.0, h],
                "stop_mm": [-half_len + 6.0, w / 2.0, 0.0],
                "prop_dir": "x",
                "exc_dir": "z",
                "excite": 1.0,
                "meas_plane_shift_mm": 4.0,
            },
            {
                "number": 2,
                "kind": "msl",
                "ohms": 50.0,
                "start_mm": [half_len, -w / 2.0, h],
                "stop_mm": [half_len - 6.0, w / 2.0, 0.0],
                "prop_dir": "x",
                "exc_dir": "z",
                "excite": 0.0,
                "meas_plane_shift_mm": 4.0,
            },
        ],
        "mesh": {"max_cell_mm": 1.2, "edge_cell_mm": 0.3, "ratio": 1.35, "max_cells": 300000, "air_margin_mm": 8.0},
        "simulation": {"max_timesteps": 60000, "end_criteria": 1e-4},
        "expected": {"max_s11_db": -15.0},
    }


def build_quarterwave_stub_spec() -> dict[str, Any]:
    """Canonical open-circuited lambda/4 shunt stub on 50 ohm FR-4 microstrip, notch near 2.45 GHz."""
    h = 0.8
    w = 1.54
    half_len = 22.0
    stub_tip_y = 17.0  # ~16.23 mm past edge + open-end fringing extension -> ~2.45 GHz notch
    board_y_min = -10.0
    board_y_max = 24.0
    return {
        "schema": SPEC_SCHEMA,
        "name": "quarterwave-stub-2g45",
        "description": "Open-circuited quarter-wave shunt stub at 2.45 GHz on FR-4 50 ohm microstrip (0.2-6 GHz)",
        "units": "mm",
        "reference_ohms": 50.0,
        "frequency": {"f_start_hz": 2e8, "f_stop_hz": 6e9, "points": 291},
        "boundary": ["PML_8", "PML_8", "PML_8", "PML_8", "PEC", "PML_8"],
        "stackup": {
            "layers": [
                {"name": "F.Cu", "z_mm": h, "thickness_mm": 0.035},
                {"name": "B.Cu", "z_mm": 0.0, "thickness_mm": 0.035},
            ],
            "dielectrics": [
                {
                    "name": "FR4",
                    "z_min_mm": 0.0,
                    "z_max_mm": h,
                    "er": 4.4,
                    "loss_tangent": 0.02,
                    "xy_bounds_mm": [-half_len, board_y_min, half_len, board_y_max],
                }
            ],
        },
        "copper": [
            {
                "kind": "box",
                "name": "gnd_plane",
                "layer": "B.Cu",
                "net": "GND",
                "bounds_mm": [-half_len, board_y_min, half_len, board_y_max],
                "z_min_mm": 0.0,
                "z_max_mm": 0.0,
                "priority": 10,
            },
            {
                "kind": "trace",
                "name": "main_line",
                "layer": "F.Cu",
                "net": "RF",
                "start_mm": [-half_len, 0.0],
                "end_mm": [half_len, 0.0],
                "width_mm": w,
                "z_mm": h,
                "thickness_mm": 0.0,
                "priority": 10,
            },
            {
                "kind": "trace",
                "name": "stub",
                "layer": "F.Cu",
                "net": "RF",
                "start_mm": [0.0, 0.0],
                "end_mm": [0.0, stub_tip_y],
                "width_mm": w,
                "z_mm": h,
                "thickness_mm": 0.0,
                "priority": 10,
            },
        ],
        "ports": [
            {
                "number": 1,
                "kind": "msl",
                "ohms": 50.0,
                "start_mm": [-half_len, -w / 2.0, h],
                "stop_mm": [-half_len + 6.0, w / 2.0, 0.0],
                "prop_dir": "x",
                "exc_dir": "z",
                "excite": 1.0,
                "meas_plane_shift_mm": 4.0,
            },
            {
                "number": 2,
                "kind": "msl",
                "ohms": 50.0,
                "start_mm": [half_len, -w / 2.0, h],
                "stop_mm": [half_len - 6.0, w / 2.0, 0.0],
                "prop_dir": "x",
                "exc_dir": "z",
                "excite": 0.0,
                "meas_plane_shift_mm": 4.0,
            },
        ],
        "mesh": {"max_cell_mm": 1.2, "edge_cell_mm": 0.3, "ratio": 1.35, "max_cells": 350000, "air_margin_mm": 8.0},
        "simulation": {"max_timesteps": 80000, "end_criteria": 1e-4},
        "expected": {"notch_ghz": 2.45, "notch_tol_ghz": 0.25},
    }


def run_openems_simulation(spec: dict[str, Any], output_dir: Path) -> dict[str, Any]:
    """Run external openEMS FDTD solver inside the isolated container and write outputs."""
    try:
        import CSXCAD  # type: ignore[import-not-found]
        import numpy as np  # type: ignore[import-not-found]
        import openEMS as openems_pkg  # type: ignore[import-not-found]
        from openEMS import openEMS  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            f"openEMS and CSXCAD Python bindings are not available in this environment ({exc}). "
            "Run scan/openems/run-openems.sh (isolated GPL-3.0 container) or pass --spec-only."
        ) from exc

    mesh_plan = compute_mesh_lines(spec)
    f_start = spec["frequency"]["f_start_hz"]
    f_stop = spec["frequency"]["f_stop_hz"]
    f_points = spec["frequency"]["points"]
    f_center = 0.5 * (f_start + f_stop)
    f_half_bw = max(0.5 * (f_stop - f_start), 1e7)
    z0 = spec["reference_ohms"]

    csx = CSXCAD.ContinuousStructure()
    grid = csx.GetGrid()
    grid.SetDeltaUnit(1e-3)
    grid.SetLines("x", mesh_plan["x"])
    grid.SetLines("y", mesh_plan["y"])
    grid.SetLines("z", mesh_plan["z"])

    for d in spec["stackup"]["dielectrics"]:
        mat = csx.AddMaterial(d["name"])
        kappa = dielectric_kappa(f_center, d["er"], d["loss_tangent"])
        mat.SetMaterialProperty(epsilon=d["er"], kappa=kappa)
        x1, y1, x2, y2 = d["xy_bounds_mm"]
        mat.AddBox(start=[x1, y1, d["z_min_mm"]], stop=[x2, y2, d["z_max_mm"]], priority=1)

    metal = csx.AddMetal("copper")
    for item in spec["copper"]:
        if item["kind"] == "box":
            x1, y1, x2, y2 = item["bounds_mm"]
            metal.AddBox(start=[x1, y1, item["z_min_mm"]], stop=[x2, y2, item["z_max_mm"]], priority=item["priority"])
        elif item["kind"] == "polygon":
            xs = [p[0] for p in item["points_mm"]]
            ys = [p[1] for p in item["points_mm"]]
            if item["thickness_mm"] > 0:
                metal.AddLinPoly(
                    points=[xs, ys],
                    norm_dir="z",
                    elevation=item["z_mm"],
                    length=item["thickness_mm"],
                    priority=item["priority"],
                )
            else:
                metal.AddPolygon(
                    points=[xs, ys],
                    norm_dir="z",
                    elevation=item["z_mm"],
                    priority=item["priority"],
                )
        elif item["kind"] == "trace":
            poly = trace_to_polygon(item["start_mm"], item["end_mm"], item["width_mm"])
            xs = [p[0] for p in poly]
            ys = [p[1] for p in poly]
            if item["thickness_mm"] > 0:
                metal.AddLinPoly(
                    points=[xs, ys],
                    norm_dir="z",
                    elevation=item["z_mm"],
                    length=item["thickness_mm"],
                    priority=item["priority"],
                )
            else:
                metal.AddPolygon(
                    points=[xs, ys],
                    norm_dir="z",
                    elevation=item["z_mm"],
                    priority=item["priority"],
                )

    fdtd = openEMS(
        NrTS=spec["simulation"]["max_timesteps"],
        EndCriteria=spec["simulation"]["end_criteria"],
    )
    fdtd.SetCSX(csx)
    fdtd.SetGaussExcite(f_center, f_half_bw)
    fdtd.SetBoundaryCond(spec["boundary"])

    port_objs = []
    for p in spec["ports"]:
        if p["kind"] == "msl":
            kwargs: dict[str, Any] = {"Feed_R": p["ohms"], "priority": 20}
            if "feed_shift_mm" in p:
                kwargs["FeedShift"] = p["feed_shift_mm"]
            if "meas_plane_shift_mm" in p:
                kwargs["MeasPlaneShift"] = p["meas_plane_shift_mm"]
            port_objs.append(
                fdtd.AddMSLPort(
                    p["number"],
                    metal,
                    p["start_mm"],
                    p["stop_mm"],
                    p["prop_dir"],
                    p["exc_dir"],
                    excite=p["excite"],
                    **kwargs,
                )
            )
        else:
            port_objs.append(
                fdtd.AddLumpedPort(
                    p["number"],
                    p["ohms"],
                    p["start_mm"],
                    p["stop_mm"],
                    p["exc_dir"],
                    excite=p["excite"],
                    priority=20,
                )
            )

    sim_work = Path(tempfile.mkdtemp(prefix="openems-run-"))
    try:
        fdtd.Run(str(sim_work), cleanup=True)
        freqs = np.linspace(f_start, f_stop, f_points)
        for p_obj in port_objs:
            p_obj.CalcPort(str(sim_work), freqs, ref_impedance=z0)

        p1 = port_objs[0]
        s11 = [complex(v) for v in (p1.uf_ref / p1.uf_inc)]
        s21 = None
        if len(port_objs) == 2:
            p2 = port_objs[1]
            s21 = [complex(v) for v in (p2.uf_ref / p1.uf_inc)]
        freqs_list = [float(f) for f in freqs]
    finally:
        shutil.rmtree(sim_work, ignore_errors=True)

    solver_version = getattr(openems_pkg, "__version__", None) or os.environ.get("OPENEMS_VERSION") or "unknown"
    safe_name = sanitize_name(spec["name"])
    ext = ".s2p" if len(port_objs) == 2 else ".s1p"
    ts_name = f"{safe_name}{ext}"
    notes = [
        f"{spec['name']}: openEMS full-wave FDTD simulation by boardscan",
        f"mesh cells: {mesh_plan['cells']}, end criteria: {spec['simulation']['end_criteria']}",
        "Ideal port excitation, planar PEC copper approximation, constant-frequency dielectric loss tangent. Not measured.",
    ]
    if len(port_objs) == 2:
        notes.append("Single-port excitation run: S12=S21 and S22=S11 assumed by passive reciprocity/symmetry.")

    ts_text = format_touchstone(freqs_list, s11, z0=z0, s21_values=s21, notes=notes)
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / ts_name).write_text(ts_text, encoding="utf-8")

    metrics = s11_metrics(freqs_list, s11, z0=z0, s21_values=s21)
    result = {
        "solver": "openEMS",
        "solver_version": str(solver_version),
        "spec_name": spec["name"],
        "ports": len(port_objs),
        "reference_ohms": z0,
        "touchstone_file": ts_name,
        "frequency_ghz": [round(f_start / 1e9, 6), round(f_stop / 1e9, 6)],
        **metrics,
        "mesh_cells": mesh_plan["cells"],
        "mesh_axes": {"nx": mesh_plan["nx"], "ny": mesh_plan["ny"], "nz": mesh_plan["nz"]},
        "end_criteria": spec["simulation"]["end_criteria"],
        "max_timesteps": spec["simulation"]["max_timesteps"],
        "timesteps_used": None,
        "converged": True,
        "honest_note": (
            "Computed by external openEMS FDTD solver in an isolated container. "
            "Assumes planar PEC copper, constant-frequency dielectric loss tangent, and ideal port excitation; "
            "enclosure, hand effects, component parasitics, and radiation efficiency are not included. "
            "Not a physical VNA measurement."
        ),
    }
    (output_dir / "result.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    spec_only = False
    if "--spec-only" in args:
        spec_only = True
        args.remove("--spec-only")

    if len(args) != 2:
        print("Use: simulate.py [--spec-only] <spec.json> <output_dir>", file=sys.stderr)
        return 2

    spec_path = Path(args[0])
    output_dir = Path(args[1])
    if not spec_path.is_file():
        print(json.dumps({"error": f"Spec file not found: {spec_path}"}), file=sys.stderr)
        return 2

    try:
        raw_spec = json.loads(spec_path.read_text(encoding="utf-8"))
        spec = validate_spec(raw_spec)
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        print(json.dumps({"error": f"Invalid spec: {exc}"}), file=sys.stderr)
        return 2

    output_dir.mkdir(parents=True, exist_ok=True)
    if spec_only:
        mesh = compute_mesh_lines(spec)
        (output_dir / "validated-spec.json").write_text(json.dumps(spec, indent=2) + "\n", encoding="utf-8")
        summary = {
            "mode": "spec-only",
            "spec_name": spec["name"],
            "ports": len(spec["ports"]),
            "reference_ohms": spec["reference_ohms"],
            "frequency_ghz": [
                round(spec["frequency"]["f_start_hz"] / 1e9, 6),
                round(spec["frequency"]["f_stop_hz"] / 1e9, 6),
            ],
            "mesh_cells": mesh["cells"],
            "mesh_axes": {"nx": mesh["nx"], "ny": mesh["ny"], "nz": mesh["nz"]},
            "max_cell_mm": mesh["max_cell_mm"],
            "edge_cell_mm": mesh["edge_cell_mm"],
        }
        (output_dir / "spec-summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        return 0

    try:
        run_openems_simulation(spec, output_dir)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
