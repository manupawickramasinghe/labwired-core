// Board-level PDN supply impedance check (F45) for boardscan.
// Non-breaking: reports notChecked when stackup dielectric data or decoupling caps are missing,
// and never reports a false pass.
import { analyzePdn, inferPackage, viaInductance } from '../viewer/src/pdn.js';
import { readBoard } from '../viewer/src/kicad.js';
import { readShape } from '../viewer/src/kicad-shape.js';
import { areaOf } from '../viewer/src/plane.js';
import { readStackup } from '../viewer/src/stackup.js';
import { Parts, isGround, isRail } from './parts.js';

const DEFAULT_REGULATOR = { r_out_ohm: 0.05, l_out_h: 1e-6 };
const round = (v, digits = 3) => Number(v.toPrecision(digits));

/** Select the tightest dielectric gap with known thickness and er, preferring board stackup then settings.stackup. */
function selectGap(stackup, settingsStackup) {
  const candidates = [];
  for (const g of stackup.gaps ?? []) {
    if (g.thickness > 0 && g.er > 0) {
      candidates.push({ separation_mm: g.thickness, er: g.er, loss_tangent: g.loss ?? 0.02, source: 'board stackup' });
    }
  }
  if (!candidates.length && settingsStackup?.gaps_mm?.length && settingsStackup?.er?.length) {
    for (let i = 0; i < settingsStackup.gaps_mm.length; i++) {
      const thickness = settingsStackup.gaps_mm[i];
      const er = settingsStackup.er[i];
      if (thickness > 0 && er > 0) {
        candidates.push({
          separation_mm: thickness,
          er,
          loss_tangent: settingsStackup.loss?.[i] ?? 0.02,
          source: `settings (${settingsStackup.source})`,
        });
      }
    }
  }
  if (!candidates.length) return null;
  return candidates.sort((a, b) => a.separation_mm - b.separation_mm)[0];
}

/** Board outline area minus cutout holes, in mm². */
function boardAreaMm2(text) {
  try {
    const shape = readShape(text);
    const outer = areaOf(shape.outline);
    const holes = (shape.holes ?? []).reduce((sum, h) => sum + areaOf(h), 0);
    return outer > holes ? outer - holes : null;
  } catch {
    return null;
  }
}

/**
 * text: KiCad .kicad_pcb file contents.
 * options: { stackup, marks, target_z_ohm, delta_v, delta_i, regulator }
 * -> { findings, notChecked, assumptions, pdn }
 */
export function pdnChecks(text, { stackup: settingsStackup = null, marks, target_z_ohm, delta_v, delta_i, regulator = DEFAULT_REGULATOR } = {}) {
  const findings = [];
  const notChecked = [];
  const assumptions = [];
  const analyses = [];

  const stackup = readStackup(text);
  const gap = selectGap(stackup, settingsStackup);
  if (stackup.layers.length < 2 || !gap) {
    notChecked.push({
      check: 'pdn',
      why: stackup.layers.length < 2
        ? 'the board has fewer than two copper layers, so no plane pair exists for PDN analysis'
        : `stackup dielectric thickness or permittivity is missing (${stackup.missing.join(', ') || 'not stated'})`,
      important: false,
    });
    return { findings, notChecked, assumptions, pdn: analyses };
  }

  const read = readBoard(text);
  const b = new Parts(read, marks);
  const byRef = new Map(read.parts.map((p) => [p.ref, p]));
  const area = boardAreaMm2(text);
  if (!area) {
    notChecked.push({
      check: 'pdn',
      why: 'the board outline area could not be determined for parallel-plate plane capacitance',
      important: false,
    });
    return { findings, notChecked, assumptions, pdn: analyses };
  }

  // Group decoupling capacitors by supply rail (connected between a supply rail and ground).
  const byRail = new Map();
  for (const cap of b.of('capacitor')) {
    if (cap.unread || !(cap.value > 0)) continue;
    const [a, c] = [cap.a, cap.b];
    const rail = isGround(a) && isRail(c) && !isGround(c) ? c : isGround(c) && isRail(a) && !isGround(a) ? a : null;
    if (!rail) continue;
    if (!byRail.has(rail)) byRail.set(rail, []);
    const fp = byRef.get(cap.ref)?.footprint ?? '';
    byRail.get(rail).push({
      ref: cap.ref,
      value_f: cap.value,
      package: inferPackage(fp) ?? undefined,
      footprint: fp,
      via_length_mm: gap.separation_mm,
      via_drill_mm: 0.3,
      via_count: 2,
    });
  }

  if (!byRail.size) {
    notChecked.push({
      check: 'pdn',
      why: 'no decoupling capacitors with known values were found between a supply rail and ground',
      important: false,
    });
    return { findings, notChecked, assumptions, pdn: analyses };
  }

  const planeSpec = {
    area_mm2: area,
    separation_mm: gap.separation_mm,
    er: gap.er,
    loss_tangent: gap.loss_tangent,
  };
  const viaEstNh = 2 * viaInductance({ length_mm: gap.separation_mm, drill_mm: 0.3 }) * 1e9;

  for (const [rail, caps] of byRail) {
    const analysis = analyzePdn({
      caps,
      plane: planeSpec,
      regulator,
      target_z_ohm,
      delta_v,
      delta_i,
    });
    analyses.push({ rail, ...analysis });

    const topSens = analysis.sensitivity[0];
    const capRefs = caps.map((c) => c.ref);
    const place = (ref) => byRef.get(ref);
    const places = capRefs.slice(0, 5).map(place).filter(Boolean).map((p) => ({
      x_mm: p.at[0],
      y_mm: p.at[1],
      what: `${p.ref} ${p.value}`,
      ref: p.ref,
    }));

    if (analysis.target_z_ohm !== null && analysis.max_z.mag > analysis.target_z_ohm) {
      findings.push({
        rule: 'pdn/target-impedance',
        result: 'fail',
        severity: 'medium',
        parts: topSens ? [topSens.ref] : capRefs.slice(0, 1),
        nets: [rail],
        found: `PDN impedance on ${rail} peaks at ${round(analysis.max_z.mag)} ohm at ${round(analysis.max_z.hz / 1e6)} MHz, above target ${round(analysis.target_z_ohm)} ohm.`,
        limit: `${round(analysis.target_z_ohm)} ohm`,
        why: 'Excessive supply impedance causes voltage droop and ringing during fast load transients.',
        fix: `Add lower-ESL decoupling near ${round(analysis.max_z.hz / 1e6)} MHz or reduce plane spacing.${topSens ? ` Removing ${topSens.ref} has the largest effect (+${round(topSens.worst_delta_ohm)} ohm at ${round(topSens.worst_delta_hz / 1e6)} MHz).` : ''}`,
        basis: `analytic RLC decoupling + parallel-plate model (${gap.source})`,
        image: null,
        count: 1,
        places,
      });
    } else if (analysis.anti_resonances.length) {
      const peak = analysis.anti_resonances[0];
      if (peak.mag > 0.5 && peak.prominence_ratio >= 2) {
        findings.push({
          rule: 'pdn/anti-resonance',
          result: 'warning',
          severity: 'medium',
          parts: topSens ? [topSens.ref] : capRefs.slice(0, 1),
          nets: [rail],
          found: `Anti-resonance peak on ${rail} reaches ${round(peak.mag)} ohm at ${round(peak.hz / 1e6)} MHz (${round(peak.prominence_ratio)}x above nearby minimum).`,
          limit: 'No target impedance given (advisory peak check)',
          why: 'Parallel decoupling capacitors with different SRFs can form a high-impedance anti-resonant tank.',
          fix: `Add damping (slightly higher ESR) or intermediate capacitance values near ${round(peak.hz / 1e6)} MHz.${topSens ? ` ${topSens.ref} is the most sensitive capacitor (+${round(topSens.worst_delta_ohm)} ohm if removed).` : ''}`,
          basis: `analytic RLC decoupling + parallel-plate model (${gap.source})`,
          image: null,
          count: 1,
          places,
        });
      }
    }
  }

  assumptions.push(
    `PDN impedance analyzed for ${[...byRail.keys()].join(', ')} using ${gap.separation_mm} mm / er=${gap.er} gap (${gap.source}), board area ${round(area)} mm², mounting via pair ~${round(viaEstNh)} nH, and default regulator R_out=${regulator.r_out_ohm} ohm, L_out=${round(regulator.l_out_h * 1e6)} uH. Package ESR/ESL are typical estimates, not measured.`,
  );

  return { findings, notChecked, assumptions, pdn: analyses };
}
