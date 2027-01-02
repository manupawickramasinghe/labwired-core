// Mains creepage and clearance check adapter for boardscan.
import { DEFAULT_STANDARD, DISCLAIMER, checkCreepage } from '../viewer/src/creepage.js';

const RULE_BASIS = (std) => `${std.name} (${std.minClearanceMm} mm clearance / ${std.minCreepageMm} mm creepage). ${DISCLAIMER}`;

/**
 * Run mains creepage & clearance check for boardscan.
 * Returns `{ findings, notChecked, assumptions, replaces, creepage }`.
 */
export function creepageChecks(text, { mains = [], standard = DEFAULT_STANDARD, gridStepMm } = {}) {
  const res = checkCreepage(text, { mains, standard, gridStepMm });

  if (!res.checked) {
    return {
      findings: [],
      notChecked: [{ check: 'mains-spacing', why: `${res.reason} ${DISCLAIMER}`, important: false }],
      assumptions: [],
      replaces: ['mains-spacing'],
      creepage: res,
    };
  }

  // Group violations by (mainsNet, lvNet) keeping the worst layer pair for each
  const worstByPair = new Map();
  for (const v of res.violations) {
    const key = `${v.mainsNet}\0${v.lvNet}`;
    const prev = worstByPair.get(key);
    if (!prev || v.creepageMm < prev.creepageMm || (v.creepageMm === prev.creepageMm && v.clearanceMm < prev.clearanceMm)) {
      worstByPair.set(key, v);
    }
  }

  const findings = [];
  const basis = RULE_BASIS(res.standard);
  for (const v of worstByPair.values()) {
    const sides = v.sameSide ? `on ${v.mainsLayer}` : `between ${v.mainsLayer} and ${v.lvLayer} (around board edge/slot)`;
    if (!v.passesClearance) {
      findings.push({
        rule: 'mains/clearance',
        result: 'fail',
        severity: 'high',
        parts: [],
        nets: [v.mainsNet, v.lvNet].sort(),
        found: `Air clearance between ${v.mainsNet} and ${v.lvNet} ${sides} is ${v.clearanceMm} mm, below ${res.standard.minClearanceMm} mm.`,
        limit: `${res.standard.minClearanceMm} mm`,
        why: `Insufficient air clearance increases the risk of dielectric breakdown or arcing across mains isolation.`,
        fix: `Increase spacing between ${v.mainsNet} and ${v.lvNet} to at least ${res.standard.minClearanceMm} mm, or consult a compliance engineer for the target voltage and pollution degree.`,
        basis,
        places: v.airLine.length ? [{ x_mm: v.airLine[0].x, y_mm: v.airLine[0].y, what: `${v.mainsNet} to ${v.lvNet}`, ref: '' }] : [],
        image: null,
        count: 1,
      });
    } else if (!v.passesCreepage) {
      findings.push({
        rule: 'mains/creepage',
        result: 'fail',
        severity: 'high',
        parts: [],
        nets: [v.mainsNet, v.lvNet].sort(),
        found: `Surface creepage between ${v.mainsNet} and ${v.lvNet} ${sides} is ${v.creepageMm} mm, below ${res.standard.minCreepageMm} mm.`,
        limit: `${res.standard.minCreepageMm} mm`,
        why: `Insufficient surface creepage increases the risk of tracking along the PCB surface under humidity or dust.`,
        fix: `Increase surface distance between ${v.mainsNet} and ${v.lvNet} to at least ${res.standard.minCreepageMm} mm, or mill a slot/cutout on Edge.Cuts between them to lengthen the surface path.`,
        basis,
        places: v.path.length ? [{ x_mm: v.path[0].x, y_mm: v.path[0].y, what: `${v.mainsNet} to ${v.lvNet}`, ref: '' }] : [],
        image: null,
        count: 1,
      });
    }
  }

  return {
    findings,
    notChecked: [],
    assumptions: [`Checked mains spacing for ${res.mainsNets.join(', ')} against ${res.lowVoltageNets.length} low-voltage net(s) using ${res.standard.name} (${res.standard.minCreepageMm} mm). ${DISCLAIMER}`],
    replaces: ['mains-spacing'],
    creepage: res,
  };
}
