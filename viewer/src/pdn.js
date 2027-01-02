// Power Delivery Network (PDN) supply impedance analyzer (F45).
// Models decoupling capacitors (package ESL/ESR + mounting via inductance),
// parallel-plate power/ground plane capacitance and spreading inductance,
// and regulator output impedance across 10 kHz to 500 MHz.
// All internal calculations use SI units (F, H, Ohm, Hz, m).

export const EPS0 = 8.8541878128e-12; // vacuum permittivity, F/m
export const MU0 = 4 * Math.PI * 1e-7; // vacuum permeability, H/m
export const DEFAULT_F_MIN_HZ = 10e3;
export const DEFAULT_F_MAX_HZ = 500e6;
export const DEFAULT_POINTS_PER_DECADE = 40;

/** Typical package parasitic defaults: ESL (H) and ESR (Ohm). */
export const PACKAGE_PARASITICS = Object.freeze({
  '0402': Object.freeze({ esl_h: 0.45e-9, esr_ohm: 0.030 }),
  '0603': Object.freeze({ esl_h: 0.60e-9, esr_ohm: 0.025 }),
  '0805': Object.freeze({ esl_h: 0.80e-9, esr_ohm: 0.020 }),
  '1206': Object.freeze({ esl_h: 1.00e-9, esr_ohm: 0.018 }),
  electrolytic: Object.freeze({ esl_h: 8.00e-9, esr_ohm: 0.150 }),
});

/** Infer a canonical package key from a package name or KiCad footprint string. */
export function inferPackage(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/electrolytic|\bcp_|\bradial\b|\btant|\belcap\b|\balu(m|min)/i.test(s)) return 'electrolytic';
  for (const pkg of ['0402', '0603', '0805', '1206']) {
    if (new RegExp(`(^|[^0-9])${pkg}([^0-9]|$)`).test(s)) return pkg;
  }
  return null;
}

/**
 * Single cylindrical mounting via inductance (Goldfarb & Pucel approximation).
 * length_mm: via barrel length in mm. drill_mm: finished hole diameter in mm.
 * -> inductance in Henries.
 */
export function viaInductance({ length_mm, drill_mm = 0.3 } = {}) {
  const h = Number(length_mm) * 1e-3;
  const d = Number(drill_mm) * 1e-3;
  if (!(h > 0 && d > 0)) return 0;
  return (MU0 / (2 * Math.PI)) * h * Math.max(0.5, Math.log((4 * h) / d) + 1);
}

/**
 * Parallel-plate capacitance C = eps0 * er * A / d (SI) and sheet spreading inductance.
 * area_mm2: overlapping plane area in mm².
 * separation_mm: dielectric gap between planes in mm.
 * er: relative permittivity (e.g. 4.4 for FR-4).
 * aspect: effective plane length/width aspect ratio for spreading inductance (default 1).
 * spreading_l_h: optional explicit spreading inductance in H.
 * loss_tangent: dielectric loss tangent tan(delta) (default 0.02).
 */
export function planeModel(plane) {
  if (!plane) return null;
  const area_mm2 = Number(plane.area_mm2);
  const separation_mm = Number(plane.separation_mm);
  const er = Number(plane.er);
  if (!(area_mm2 > 0 && separation_mm > 0 && er > 0)) {
    throw new Error('plane requires positive area_mm2, separation_mm, and er.');
  }
  const area_m2 = area_mm2 * 1e-6;
  const d_m = separation_mm * 1e-3;
  const c_f = (EPS0 * er * area_m2) / d_m;
  const aspect = Number.isFinite(plane.aspect) && plane.aspect > 0 ? plane.aspect : 1;
  const l_h = Number.isFinite(plane.spreading_l_h) && plane.spreading_l_h >= 0
    ? plane.spreading_l_h
    : MU0 * d_m * aspect;
  const loss_tangent = Number.isFinite(plane.loss_tangent) && plane.loss_tangent >= 0 ? plane.loss_tangent : 0.02;
  const srf_hz = l_h > 0 ? 1 / (2 * Math.PI * Math.sqrt(l_h * c_f)) : null;
  return { c_f, l_h, srf_hz, area_mm2, separation_mm, er, loss_tangent };
}

/** Normalize a capacitor entry with package-derived ESR/ESL and mounting via inductance. */
export function resolveCap(cap, index = 0) {
  const value_f = Number(cap?.value_f);
  if (!(value_f > 0)) throw new Error(`cap[${index}] requires positive value_f (Farads).`);
  const inferred = inferPackage(cap.package ?? cap.footprint);
  const pkg = inferred ?? '0603';
  const defaults = PACKAGE_PARASITICS[pkg];
  const esr_ohm = Number.isFinite(cap.esr_ohm) && cap.esr_ohm >= 0 ? cap.esr_ohm : defaults.esr_ohm;
  const esl_h = Number.isFinite(cap.esl_h) && cap.esl_h >= 0 ? cap.esl_h : defaults.esl_h;
  const via_count = Number.isFinite(cap.via_count) && cap.via_count > 0 ? cap.via_count : 2;
  const mount_l_h = Number.isFinite(cap.via_inductance_h) && cap.via_inductance_h >= 0
    ? cap.via_inductance_h
    : Number.isFinite(cap.via_length_mm) && cap.via_length_mm > 0
      ? via_count * viaInductance({ length_mm: cap.via_length_mm, drill_mm: cap.via_drill_mm ?? 0.3 })
      : 0;
  const total_esl_h = esl_h + mount_l_h;
  const count = Number.isFinite(cap.count) && cap.count > 0 ? cap.count : 1;
  const srf_hz = total_esl_h > 0 ? 1 / (2 * Math.PI * Math.sqrt(total_esl_h * value_f)) : null;
  return {
    ref: cap.ref || `C${index + 1}`,
    value_f,
    package: pkg,
    assumed_package: inferred === null,
    esr_ohm,
    esl_h,
    mount_l_h,
    total_esl_h,
    srf_hz,
    count,
  };
}

/** Generate a logarithmically spaced frequency grid (Hz). */
export function logFrequencies(fMin = DEFAULT_F_MIN_HZ, fMax = DEFAULT_F_MAX_HZ, pointsPerDecade = DEFAULT_POINTS_PER_DECADE) {
  if (!(fMin > 0 && fMax > fMin)) throw new Error('Frequency range requires 0 < f_min_hz < f_max_hz.');
  const ppd = Math.max(4, Math.min(200, Math.round(pointsPerDecade)));
  const decades = Math.log10(fMax / fMin);
  const steps = Math.max(1, Math.round(decades * ppd));
  const freqs = [];
  for (let i = 0; i <= steps; i++) {
    freqs.push(fMin * (fMax / fMin) ** (i / steps));
  }
  return freqs;
}

// Complex arithmetic helpers: [re, im]
const inv = (re, im) => {
  const denom = re * re + im * im;
  if (!(denom > 0)) return [1e12, 0];
  return [re / denom, -im / denom];
};

/** Evaluate complex admittance Y(w) = G + j*B of a single resolved capacitor group. */
function capAdmittance(cap, w) {
  const zRe = cap.esr_ohm;
  const zIm = w * cap.total_esl_h - 1 / (w * cap.value_f);
  const [yRe, yIm] = inv(zRe, zIm);
  return [cap.count * yRe, cap.count * yIm];
}

/** Evaluate complex admittance Y(w) = G + j*B of the parallel-plate plane pair. */
function planeAdmittance(plane, w) {
  // Complex capacitance admittance: Y_c = w * C * tan_delta + j * w * C
  const ycRe = w * plane.c_f * plane.loss_tangent;
  const ycIm = w * plane.c_f;
  const [zcRe, zcIm] = inv(ycRe, ycIm);
  const zRe = zcRe;
  const zIm = zcIm + w * plane.l_h;
  return inv(zRe, zIm);
}

/** Evaluate complex admittance Y(w) = G + j*B of the regulator output model R_out + j*w*L_out. */
function regulatorAdmittance(reg, w) {
  return inv(reg.r_out_ohm, w * reg.l_out_h);
}

/** Compute |Z_PDN(f)| magnitude array over freqs for the given subset of caps, plane, and regulator. */
function evaluateMagnitudes(freqs, caps, plane, regulator) {
  const mags = new Float64Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) {
    const w = 2 * Math.PI * freqs[i];
    let yRe = 0;
    let yIm = 0;
    if (regulator) {
      const [r, im] = regulatorAdmittance(regulator, w);
      yRe += r;
      yIm += im;
    }
    if (plane) {
      const [r, im] = planeAdmittance(plane, w);
      yRe += r;
      yIm += im;
    }
    for (let k = 0; k < caps.length; k++) {
      const [r, im] = capAdmittance(caps[k], w);
      yRe += r;
      yIm += im;
    }
    const yMag = Math.hypot(yRe, yIm);
    mags[i] = yMag > 0 ? 1 / yMag : Infinity;
  }
  return mags;
}

/** Compute full complex impedance sweep points. */
export function sweepPdn(freqs, caps, plane, regulator) {
  const points = new Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) {
    const hz = freqs[i];
    const w = 2 * Math.PI * hz;
    let yRe = 0;
    let yIm = 0;
    if (regulator) {
      const [r, im] = regulatorAdmittance(regulator, w);
      yRe += r;
      yIm += im;
    }
    if (plane) {
      const [r, im] = planeAdmittance(plane, w);
      yRe += r;
      yIm += im;
    }
    for (let k = 0; k < caps.length; k++) {
      const [r, im] = capAdmittance(caps[k], w);
      yRe += r;
      yIm += im;
    }
    const [re, im] = inv(yRe, yIm);
    const mag = Math.hypot(re, im);
    const phase_deg = (Math.atan2(im, re) * 180) / Math.PI;
    points[i] = { hz, re, im, mag, phase_deg };
  }
  return points;
}

/** Find strict local maxima (anti-resonance peaks) in a magnitude curve. */
export function findAntiResonances(freqs, mags, targetOhm = null, minProminenceRatio = 1.05) {
  const peaks = [];
  for (let i = 1; i < mags.length - 1; i++) {
    if (!(mags[i] > mags[i - 1] && mags[i] >= mags[i + 1])) continue;
    let leftMin = mags[i];
    for (let l = i - 1; l >= 0; l--) {
      if (mags[l] > mags[i]) break;
      if (mags[l] < leftMin) leftMin = mags[l];
    }
    let rightMin = mags[i];
    for (let r = i + 1; r < mags.length; r++) {
      if (mags[r] > mags[i]) break;
      if (mags[r] < rightMin) rightMin = mags[r];
    }
    const base = Math.max(leftMin, rightMin);
    if (base > 0 && mags[i] / base >= minProminenceRatio) {
      peaks.push({
        hz: freqs[i],
        mag: mags[i],
        prominence_ratio: mags[i] / base,
        over_target: targetOhm !== null ? mags[i] > targetOhm : null,
        ratio_to_target: targetOhm !== null ? mags[i] / targetOhm : null,
      });
    }
  }
  return peaks.sort((a, b) => b.mag - a.mag);
}

/** Resolve target impedance Z_target = dV / dI from options, or null if unspecified. */
export function targetImpedance({ target_z_ohm, delta_v, delta_i, voltage, ripple_pct } = {}) {
  if (Number.isFinite(target_z_ohm) && target_z_ohm > 0) return target_z_ohm;
  if (Number.isFinite(delta_v) && delta_v > 0 && Number.isFinite(delta_i) && delta_i > 0) return delta_v / delta_i;
  if (Number.isFinite(voltage) && voltage > 0 && Number.isFinite(ripple_pct) && ripple_pct > 0 && Number.isFinite(delta_i) && delta_i > 0) {
    return ((voltage * ripple_pct) / 100) / delta_i;
  }
  return null;
}

/**
 * Full PDN supply impedance analysis across [f_min_hz, f_max_hz].
 * Computes complex Z_PDN(f), target impedance, anti-resonance peaks,
 * and "What if I remove C_k?" per-capacitor sensitivity ranking.
 */
export function analyzePdn({
  caps: rawCaps = [],
  plane: rawPlane = null,
  regulator: rawRegulator = undefined,
  target_z_ohm,
  delta_v,
  delta_i,
  voltage,
  ripple_pct,
  f_min_hz = DEFAULT_F_MIN_HZ,
  f_max_hz = DEFAULT_F_MAX_HZ,
  points_per_decade = DEFAULT_POINTS_PER_DECADE,
} = {}) {
  const caps = rawCaps.map((c, i) => resolveCap(c, i));
  const plane = planeModel(rawPlane);
  const regulator = rawRegulator === null
    ? null
    : {
        r_out_ohm: Number.isFinite(rawRegulator?.r_out_ohm) && rawRegulator.r_out_ohm >= 0 ? rawRegulator.r_out_ohm : 0.05,
        l_out_h: Number.isFinite(rawRegulator?.l_out_h) && rawRegulator.l_out_h >= 0 ? rawRegulator.l_out_h : 1e-6,
      };
  if (!caps.length && !plane && !regulator) {
    throw new Error('PDN analysis requires at least one capacitor, a plane, or a regulator.');
  }

  const target = targetImpedance({ target_z_ohm, delta_v, delta_i, voltage, ripple_pct });
  const freqs = logFrequencies(f_min_hz, f_max_hz, points_per_decade);
  const sweep = sweepPdn(freqs, caps, plane, regulator);
  const mags = Float64Array.from(sweep, (p) => p.mag);

  let maxIdx = 0;
  for (let i = 1; i < mags.length; i++) if (mags[i] > mags[maxIdx]) maxIdx = i;
  const max_z = {
    hz: freqs[maxIdx],
    mag: mags[maxIdx],
    over_target: target !== null ? mags[maxIdx] > target : null,
  };

  const anti_resonances = findAntiResonances(freqs, mags, target);
  const passes_target = target !== null ? max_z.mag <= target : null;

  // "What if I remove C_k?" sensitivity ranking
  const sensitivity = caps.map((cap, idx) => {
    const subset = caps.filter((_, k) => k !== idx);
    const withoutMags = evaluateMagnitudes(freqs, subset, plane, regulator);
    let worstDelta = -Infinity;
    let worstIdx = 0;
    let withoutMaxIdx = 0;
    for (let i = 0; i < freqs.length; i++) {
      const delta = withoutMags[i] - mags[i];
      if (delta > worstDelta) {
        worstDelta = delta;
        worstIdx = i;
      }
      if (withoutMags[i] > withoutMags[withoutMaxIdx]) withoutMaxIdx = i;
    }
    const baseAtWorst = mags[worstIdx];
    const withoutMax = withoutMags[withoutMaxIdx];
    return {
      ref: cap.ref,
      value_f: cap.value_f,
      package: cap.package,
      srf_hz: cap.srf_hz,
      base_max_z_ohm: max_z.mag,
      without_max_z_ohm: withoutMax,
      delta_max_z_ohm: withoutMax - max_z.mag,
      worst_delta_ohm: worstDelta,
      worst_delta_hz: freqs[worstIdx],
      worst_delta_pct: baseAtWorst > 0 ? (worstDelta / baseAtWorst) * 100 : null,
      without_peak_hz: freqs[withoutMaxIdx],
      causes_target_violation: target !== null ? (max_z.mag <= target && withoutMax > target) : false,
    };
  }).sort((a, b) => b.worst_delta_ohm - a.worst_delta_ohm);

  const notes = [];
  if (caps.some((c) => c.assumed_package)) {
    notes.push(`Assumed 0603 package parasitics for: ${caps.filter((c) => c.assumed_package).map((c) => c.ref).join(', ')}.`);
  }
  if (!plane) notes.push('No parallel-plate plane capacitance included.');
  if (!regulator) notes.push('No regulator output impedance included.');

  return {
    f_min_hz,
    f_max_hz,
    target_z_ohm: target,
    plane,
    regulator,
    caps,
    sweep,
    max_z,
    anti_resonances,
    passes_target,
    sensitivity,
    notes,
  };
}
