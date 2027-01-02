// Turns the parts of a KiCad board into a SPICE circuit. A part that is not known for certain is left out and listed.

import { C3, NO_CHIP, S3 } from './chips.js';
import { voltsOfNet } from './net-names.js';
import { chipIn, isNamedTwice, namesOf, pinByName, pinByNumber, pinOfOther } from './kicad-chip.js';
import {
  findPowerSupply,
  findRegulator,
  findSemiconductor,
  findTvs,
  parseRegulatorVoltage,
  regulatorModelCard,
  resolveEntryPins,
  resolveOptionalPin,
  spiceModelName,
  voltageKey,
} from './parts-db.js';

const SCALES = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

// sizes of parts, which people also write in front of the value or in its place: "0402 100n", "1206"
const SIZE = /^(0\d+|1206|1210|1812|2010|2512)$/;

/** "4k7", "100n C0G", "4.7M", "0.1uf", "10k_1%" or "10 µF" as a number, else null. Here M is mega, unlike in SPICE */
export function readValue(text) {
  const said = text.trim().replace(/^(\d+),(\d)/, '$1.$2')
    .replace(/^([\d.]+\s*)([UNP])(?=([FH]?|\d\d?)(?![A-Z\d]))/i, (_, digits, scale) => digits + scale.toLowerCase()); // 10UF and 4U7, not 1N4148
  const end = String.raw`([FHfhΩΩ]|R|[oO]hms?)?(?=$|[\s/;@(_,±])`;
  const inside = new RegExp(String.raw`^(\d+)([fpnuµμmkKMGR])(\d{1,3})${end}`).exec(said);
  const [whole, digits, scale = '', unit = ''] = inside
    ? [inside[0], `${inside[1]}.${inside[3]}`, inside[2], inside[4]]
    : new RegExp(String.raw`^(\d+\.?\d*|\.\d+)\s*([fpnuµμmkKMG])?${end}`).exec(said) ?? [];
  if (digits === undefined) return null;
  if (/[kKMG]/.test(scale) && /[fh]/i.test(unit)) return null; // no part has a thousand farad
  if (!scale && !unit && (SIZE.test(digits) || /[_,]/.test(said[whole.length]))) return null;
  return Number((Number(digits) * (SCALES[scale] ?? 1)).toPrecision(12));
}

const MODELS = {
  D4148: 'D(IS=2.52e-9 N=1.752 RS=0.568 CJO=4e-12)',
  D4007: 'D(IS=7.0e-9 N=1.8 RS=0.034)',
  SCHOTTKY: 'D(IS=3e-6 N=1.05 RS=0.06)',
  LED: 'D(IS=1e-18 N=2 RS=3)',
  BAV199: 'D(IS=3e-12 N=1.6 RS=1 CJO=2e-12)',
  BODY: 'D(IS=1e-12 N=1)',
  NPN_SMALL: 'NPN(IS=6.7e-15 BF=200)',
  PNP_SMALL: 'PNP(IS=6.7e-15 BF=200)',
  AO3400: 'NMOS(VTO=1.05 KP=20)',
  N7002: 'NMOS(VTO=2.0 KP=0.3)',
  BSS138: 'NMOS(VTO=1.2 KP=0.6)',
  // Microchip MCP6001 datasheet DS20001733L (Rev L, supersedes DS21733J), page 3: VDD operating range 1.8 V to 6.0 V
  MCP6001: 'OPAMP(AOL=4e5 GBW=1e6 ROUT=300 VMIN=1.8 VMAX=6)',
  // the coil pulls in at 75 % of 5 V and lets go at 10 %, as the SRD relay's datasheet says
  MAKE: 'SW(VT=2.125 VH=1.625 RON=0.05 ROFF=1e9)',
  BREAK: 'SW(VT=2.125 VH=1.625 RON=1e9 ROFF=0.05)',
};

// role: [pad number, names the pad may have]. The numbers only count in the package that is named with them.
const SOT23 = /SOT-?23(-3)?(?![-\d])/i;
const PINS = {
  diode: { package: /./, a: ['2', 'A', 'ANODE'], k: ['1', 'K', 'CATHODE'] },
  bipolar: { package: SOT23, b: ['1', 'B'], e: ['2', 'E'], c: ['3', 'C'] },
  mosfet: { package: SOT23, g: ['1', 'G'], s: ['2', 'S'], d: ['3', 'D'] },
  ams1117: { package: /SOT-?223/i, gnd: ['1', 'GND', 'VSS'], out: ['2', 'VO', 'OUT', 'VOUT'], in: ['3', 'VI', 'IN', 'VIN'] },
  mcp1700: { package: SOT23, gnd: ['1', 'GND', 'VSS'], out: ['2', 'VO', 'OUT', 'VOUT'], in: ['3', 'VI', 'IN', 'VIN'] },
  mcp6001: { package: /SOT-?23-5/i, out: ['1', 'OUT', '~'], low: ['2', 'V-', 'VSS'], plus: ['3', '+', 'IN+'], minus: ['4', '-', 'IN-'], high: ['5', 'V+', 'VDD'] },
  bav199: { package: /SOT-?363|SC-?88/i, a1: ['1'], k1: ['2'], m1: ['3'], a2: ['4'], k2: ['5'], m2: ['6'] },
  acs712: { package: /SO(IC)?-?8/i, in1: ['1'], in2: ['2'], out1: ['3'], out2: ['4'], gnd: ['5'], filter: ['6'], out: ['7'], vcc: ['8'] },
  relay: { package: /SRD/i, com: ['1', 'COM'], coil1: ['2', 'A1'], no: ['3', 'NO'], nc: ['4', 'NC'], coil2: ['5', 'A2'] },
  hlk: { package: /HLK/i, ac1: ['1'], ac2: ['2'], minus: ['3', '-VO'], plus: ['4', '+VO'] },
};

/** The nodes of a part by role, or null if its pins are not certain */
export function pinsOf(part, kind) {
  const { package: known, ...roles } = PINS[kind];
  const named = Object.entries(roles).map(([role, [, ...names]]) => [role, part.pads.find((p) => p.name && names.includes(p.name.toUpperCase()))]);
  const found = named.every(([, pad]) => pad) ? named
    : known.test(part.footprint) ? Object.entries(roles).map(([role, [number]]) => [role, part.pads.find((p) => p.number === number)]) : [];
  return found.length && found.every(([, pad]) => pad?.node) ? Object.fromEntries(found.map(([role, pad]) => [role, pad.node])) : null;
}

const UNKNOWN_PINS = 'pins not known';
const between = (part) => (part.pads.length === 2 && part.pads.every((p) => p.node) ? part.pads.map((p) => p.node).join(' ') : null);
/** A part with two pins and one value */
const simple = (letter, least = 0) => (part, add) => {
  const value = readValue(part.value);
  const nodes = between(part);
  if (!nodes) return UNKNOWN_PINS;
  if (value === null || value < least) return 'value not known';
  add(letter, '', nodes, value || 0.001);
};
/** build may return why the part has to be left out */
const withPins = (kind, build) => (part, add, register) => {
  const pins = pinsOf(part, kind);
  return pins ? build(pins, add, part, register) : UNKNOWN_PINS;
};
const diode = (model) => withPins('diode', ({ a, k }, add) => void add('D', '', a, k, model));
const bipolar = (model) => withPins('bipolar', ({ b, e, c }, add) => void add('Q', '', c, b, e, model));
const mosfet = (model) => withPins('mosfet', ({ g, s, d }, add) => {
  add('M', '', d, g, s, s, model);
  add('D', '', s, d, 'BODY');
});
const pmosfet = (model, card) => withPins('mosfet', ({ g, s, d }, add, part, register) => {
  if (card) register(model, card);
  add('M', '', d, g, s, s, model);
  add('D', '', d, s, 'BODY');
});
const regulator = (kind, model) => withPins(kind, (p, add) => void add('X', '', p.in, p.out, p.gnd, model));

const CONNECTOR_HINT = /TERMINAL|SCREW|HEADER|PINHD|CONN|SOCKET|JST/i;
const CRYSTAL_HINT = /(?:8|12|16|24|25|26|40)\s*MHz|32\.?768\s*kHz|XTAL|CRYSTAL|ABM|FA-?\d|HC-?49/i;
const JUMPER_HINT = /CAN_TERMINATION|^TERM(?:INATION)?$|ALWAYS_ON|^SLEEP$|5V[_\s-]?LINK|SOLDER[_\s-]?JUMPER|^JUMPER$/i;
const CMC_HINT = /\bCMC\b|CM[_\s-]?CHOKE|COMMON[_\s-]?MODE|\bDLW\d|\bACT45|\bCMF\d/i;
const POT_HINT = /POT|TRIM/i;

function buildPotentiometer(part, add) {
  const value = readValue(part.value);
  const byName = (names) => part.pads.find((p) => p.name && names.includes(p.name.toUpperCase()));
  const byNum = (n) => part.pads.find((p) => p.number === n);
  let a = byName(['A', 'CCW']);
  let w = byName(['W', 'WIPER', 'S']);
  let b = byName(['B', 'CW']);
  if (!a || !w || !b) {
    a = byNum('1') ?? part.pads[0];
    w = byNum('2') ?? part.pads[1];
    b = byNum('3') ?? part.pads[2];
  }
  if (part.pads.length !== 3 || !a?.node || !w?.node || !b?.node) return UNKNOWN_PINS;
  if (value === null || value <= 0) return 'value not known';
  const rawAlpha = part.fields?.Alpha ?? part.fields?.alpha;
  const parsedAlpha = rawAlpha !== undefined ? Number(rawAlpha) : NaN;
  const alpha = Number.isFinite(parsedAlpha) ? Math.min(1, Math.max(0, parsedAlpha)) : 0.5;
  add('R', '_A', a.node, w.node, Math.max(Number((value * alpha).toPrecision(12)), 0.001));
  add('R', '_B', w.node, b.node, Math.max(Number((value * (1 - alpha)).toPrecision(12)), 0.001));
  return undefined;
}

function buildCrystal(part, add) {
  add('*', `${part.ref} ${part.value} crystal (passive, open at DC)`);
  return undefined;
}

function buildJumper(part, add) {
  const text = `${part.value} ${part.footprint}`;
  const isOpen = /(?:^|[^a-z])(?:OPEN|NO_?CONN|OFF)(?:$|[^a-z])/i.test(text);
  const rClosed = 0.01;
  const rOpen = 1e9;
  const pads = part.pads.filter((p) => p.node);
  if (pads.length === 2) {
    add('R', '', pads[0].node, pads[1].node, isOpen ? rOpen : rClosed);
    return undefined;
  }
  if (pads.length === 3) {
    const byNum = (n) => pads.find((p) => p.number === n);
    const p1 = byNum('1') ?? pads[0];
    const p2 = byNum('2') ?? pads[1];
    const p3 = byNum('3') ?? pads[2];
    const pick23 = /2[-_]?3/.test(text);
    add('R', '_12', p1.node, p2.node, isOpen || pick23 ? rOpen : rClosed);
    add('R', '_23', p2.node, p3.node, !isOpen && pick23 ? rClosed : rOpen);
    return undefined;
  }
  return UNKNOWN_PINS;
}

function buildResistorArray(part, add) {
  const cleaned = part.value.replace(/^\s*\d+\s*x\s*/i, '');
  const value = readValue(cleaned);
  if (value === null || value < 0) return 'value not known';
  const sorted = [...part.pads].sort((a, b) => Number(a.number) - Number(b.number) || a.number.localeCompare(b.number));
  if (sorted.length < 4 || sorted.length % 2 !== 0 || sorted.some((p) => !p.node)) return UNKNOWN_PINS;
  const half = sorted.length / 2;
  for (let i = 0; i < half; i++) {
    add('R', `_${i + 1}`, sorted[i].node, sorted[sorted.length - 1 - i].node, value || 0.001);
  }
  return undefined;
}

function buildCmc(part, add) {
  const sorted = [...part.pads].sort((a, b) => Number(a.number) - Number(b.number) || a.number.localeCompare(b.number));
  if (sorted.some((p) => !p.node)) return UNKNOWN_PINS;
  if (sorted.length === 4) {
    add('R', '_1', sorted[0].node, sorted[1].node, 0.2);
    add('R', '_2', sorted[2].node, sorted[3].node, 0.2);
    return undefined;
  }
  if (sorted.length === 2) {
    add('R', '', sorted[0].node, sorted[1].node, 0.2);
    return undefined;
  }
  return UNKNOWN_PINS;
}

function buildTvs(entry) {
  const modelName = spiceModelName(entry.id);
  const { model } = entry;
  return (part, add, register) => {
    if (model.type === 'tvs_uni') {
      const pins = pinsOf(part, 'diode');
      if (!pins) return UNKNOWN_PINS;
      register(modelName, model.spice);
      add('D', '', pins.a, pins.k, modelName);
      return undefined;
    }
    if (model.type === 'tvs_bi') {
      const nodes = between(part);
      if (!nodes) return UNKNOWN_PINS;
      const [a, k] = nodes.split(' ');
      const mid = `${part.ref}_MID`;
      register(modelName, model.spice);
      add('D', '_1', a, mid, modelName);
      add('D', '_2', k, mid, modelName);
      return undefined;
    }
    if (model.type === 'tvs_dual_bi') {
      const p = resolveEntryPins(part, entry);
      if (!p) return UNKNOWN_PINS;
      register(modelName, model.spice);
      add('D', '_1A', p.io1, `${part.ref}_M1`, modelName);
      add('D', '_1B', p.gnd, `${part.ref}_M1`, modelName);
      add('D', '_2A', p.io2, `${part.ref}_M2`, modelName);
      add('D', '_2B', p.gnd, `${part.ref}_M2`, modelName);
      return undefined;
    }
    if (model.type === 'tvs_dual_asym') {
      const p = resolveEntryPins(part, entry);
      if (!p) return UNKNOWN_PINS;
      const mLow = `${modelName}_7V`;
      const mHigh = `${modelName}_12V`;
      register(mLow, model.low);
      register(mHigh, model.high);
      add('D', '_1A', p.io1, `${part.ref}_M1`, mLow);
      add('D', '_1B', p.gnd, `${part.ref}_M1`, mHigh);
      add('D', '_2A', p.io2, `${part.ref}_M2`, mLow);
      add('D', '_2B', p.gnd, `${part.ref}_M2`, mHigh);
      return undefined;
    }
    if (model.type === 'esd_usb_array') {
      const p = resolveEntryPins(part, entry);
      if (!p) return UNKNOWN_PINS;
      const mSteer = `${modelName}_STEER`;
      const mClamp = `${modelName}_TVS`;
      register(mSteer, model.steer);
      register(mClamp, model.clamp);
      add('D', '_G1', p.gnd, p.io1, mSteer);
      add('D', '_V1', p.io1, p.vbus, mSteer);
      add('D', '_G2', p.gnd, p.io2, mSteer);
      add('D', '_V2', p.io2, p.vbus, mSteer);
      add('D', '_TVS', p.gnd, p.vbus, mClamp);
      return undefined;
    }
    return 'type of diode not known';
  };
}

function buildCatalogRegulator(entry, partText) {
  return (part, add, register) => {
    if (/(?:^|[-_\s])ADJ\b/i.test(partText)) return 'output voltage not known';
    const volts = parseRegulatorVoltage(partText, entry) ?? entry.model.vout_default;
    if (volts === null) return 'output voltage not known';
    const pins = resolveEntryPins(part, entry);
    if (!pins) return UNKNOWN_PINS;
    const spec = regulatorModelCard(entry, volts);
    if (!spec) return 'output voltage not known';
    if (spec.card) register(spec.modelName, spec.card);
    add('X', '', pins.in, pins.out, pins.gnd, spec.modelName);
    return undefined;
  };
}

/**
 * Optionally gate `vin` through a voltage-controlled switch controlled by `en`.
 * Active-low parts skip the switch when `en` is grounded (or for LM66100 when tied to `out` for auto-ORing).
 * Active-high parts skip the switch when `en` is tied to `vin`.
 */
function gateEnablePin(part, entry, pins, add, register) {
  const { model } = entry;
  if (!model.en_active) return pins.in;
  const en = resolveOptionalPin(part, entry, 'en');
  if (!en) return pins.in;
  const isLow = model.en_active === 'low';
  if (isLow && (en === pins.gnd || (entry.id === 'lm66100' && en === pins.out))) return pins.in;
  if (!isLow && en === pins.in) return pins.in;
  const enNode = `${part.ref}_VIN`;
  const vt = model.en_vt ?? 1.2;
  const vh = model.en_vh ?? 0.2;
  const swModel = `${spiceModelName(entry.id)}_${isLow ? 'ENN' : 'EN'}`;
  const card = isLow
    ? `SW(VT=${vt} VH=${vh} RON=1e9 ROFF=0.01)`
    : `SW(VT=${vt} VH=${vh} RON=0.01 ROFF=1e9)`;
  register(swModel, card);
  add('S', '_EN', pins.in, enNode, en, pins.gnd, swModel);
  add('R', '_VINK', enNode, pins.gnd, 1e9);
  return enNode;
}

function buildPowerSupply(entry, partText) {
  const { model } = entry;
  const prefix = spiceModelName(entry.id);
  return (part, add, register) => {
    const pins = resolveEntryPins(part, entry);
    if (!pins) return UNKNOWN_PINS;

    if (model.type === 'buck') {
      const p = model.params;
      const fb = resolveOptionalPin(part, entry, 'fb');
      const wantsAdj = Boolean(model.adjustable) || /(?:^|[-_\s])ADJ\b/i.test(partText);
      const vin = gateEnablePin(part, entry, pins, add, register);
      if (wantsAdj) {
        if (!fb) return model.adjustable ? UNKNOWN_PINS : 'output voltage not known';
        const builtin = model.builtin_adj;
        const modelName = builtin ?? `${prefix}_ADJ`;
        if (!builtin) {
          register(modelName, `BUCK(VREF=${p.vref} VDO=${p.vdo} ILIM=${p.ilim} IQ=${p.iq} ROUT=${p.rout} EFF=${p.eff})`);
        }
        add('X', '', vin, pins.out, pins.gnd, fb, modelName);
        return undefined;
      }
      const volts = parseRegulatorVoltage(partText, entry) ?? model.vout_default;
      if (volts === null) return 'output voltage not known';
      const key = voltageKey(volts);
      const builtin = model.builtin?.[key];
      const modelName = builtin ?? `${prefix}-${key}`;
      if (!builtin) {
        const eff = p.eff_by_vout?.[key] ?? p.eff;
        register(modelName, `BUCK(VOUT=${volts} VDO=${p.vdo} ILIM=${p.ilim} IQ=${p.iq} ROUT=${p.rout} EFF=${eff})`);
      }
      add('X', '', vin, pins.out, pins.gnd, modelName);
      return undefined;
    }

    if (model.type === 'boost') {
      const p = model.params;
      const fb = resolveOptionalPin(part, entry, 'fb');
      const vin = gateEnablePin(part, entry, pins, add, register);
      const inner = (s) => `${part.ref}_${s}`;
      const isAdj = Boolean(fb && fb !== pins.out && fb !== pins.gnd);
      const voutNom = model.vout_default ?? 5.0;
      const a = inner('A');
      add('R', '_RA', a, pins.gnd, 1e6);
      if (isAdj) {
        const gm = 0.01; // AOL=1e4 / Ra=1e6
        add('I', '_IREF', pins.gnd, a, Number((gm * p.vref).toPrecision(12)));
        add('G', '_GERR', a, pins.gnd, fb, pins.gnd, gm);
      } else {
        add('I', '_ISET', pins.gnd, a, Number((voutNom / 1e6).toPrecision(12)));
      }
      const clampModel = `${prefix}_CLAMP`;
      register(clampModel, 'D(IS=1e-12 N=0.05)');
      const limModel = `${prefix}_LIM`;
      register(limModel, 'D(IS=1e-12 N=1)');
      const uvloModel = `${prefix}_UVLO`;
      register(uvloModel, `SW(VT=${p.vin_min} VH=0.1 RON=0.01 ROFF=1e9)`);

      add('V', '_MAX', inner('MAX'), pins.gnd, p.vmax);
      add('D', '_DMAX', a, inner('MAX'), clampModel);
      add('D', '_DMIN', pins.gnd, a, clampModel);

      const eo = add('E', '_VO', inner('OI'), pins.gnd, a, pins.gnd, 1);
      add('S', '_UVLO', inner('OI'), inner('OL'), vin, pins.gnd, uvloModel);
      add('R', '_OLK', inner('OL'), pins.gnd, 1e9);
      add('R', '_RO', inner('OL'), pins.out, p.rout);

      // Current limit clamp (mirrors core RegulatorModel lowering)
      const kLim = 100;
      add('H', '_HM', inner('M'), pins.gnd, eo, kLim);
      add('E', '_EL', inner('L0'), inner('M'), a, pins.gnd, 1);
      add('V', '_VL', inner('L1'), inner('L0'), kLim * p.ilim);
      add('D', '_DL', a, inner('L1'), limModel);

      // Approximate nominal power-balance input current and quiescent draw
      const ratio = Number((-voutNom / (p.vin_nom * p.eff)).toPrecision(6));
      add('F', '_PIN', vin, pins.gnd, eo, ratio);
      if (p.iq > 0) add('R', '_IQ', vin, pins.gnd, Number((p.vin_nom / p.iq).toPrecision(6)));
      add('*', `${part.ref} ${entry.id.toUpperCase()} averaged behavioral boost (no switching ripple or off-state Schottky bypass)`);
      return undefined;
    }

    if (model.type === 'load_switch' || model.type === 'ideal_diode') {
      const p = model.params;
      const vin = gateEnablePin(part, entry, pins, add, register);
      const modelName = `${prefix}_SW`;
      register(modelName, `LDO(VOUT=${p.vclamp} VDO=0 ILIM=${p.ilim} IQ=${p.iq} ROUT=${p.ron} LINE=0)`);
      add('X', '', vin, pins.out, pins.gnd, modelName);
      return undefined;
    }

    if (model.type === 'charger') {
      const p = model.params;
      const vin = gateEnablePin(part, entry, pins, add, register);
      const modelName = `${prefix}_CHG`;
      register(modelName, `LDO(VOUT=${p.vout} VDO=${p.vdo} ILIM=${p.ilim} IQ=${p.iq} ROUT=${p.rout} LINE=${p.line})`);
      add('X', '', vin, pins.out, pins.gnd, modelName);
      return undefined;
    }

    if (model.type === 'battery_protection') {
      const p = model.params;
      const inner = (s) => `${part.ref}_${s}`;
      const odHi = `${prefix}_OD`;
      const odLo = `${prefix}_OD_N`;
      const ocHi = `${prefix}_OC`;
      const ocLo = `${prefix}_OC_N`;
      register(odHi, `SW(VT=${p.uv_vt} VH=${p.uv_vh} RON=${p.r_drv} ROFF=1e9)`);
      register(odLo, `SW(VT=${p.uv_vt} VH=${p.uv_vh} RON=1e9 ROFF=${p.r_drv})`);
      register(ocHi, `SW(VT=${p.ov_vt} VH=${p.ov_vh} RON=1e9 ROFF=${p.r_drv})`);
      register(ocLo, `SW(VT=${p.ov_vt} VH=${p.ov_vh} RON=${p.r_drv} ROFF=1e9)`);
      add('S', '_ODH', pins.vcc, inner('OD'), pins.vcc, pins.gnd, odHi);
      add('S', '_ODL', inner('OD'), pins.gnd, pins.vcc, pins.gnd, odLo);
      add('R', '_OD', inner('OD'), pins.od, 1);
      add('S', '_OCH', pins.vcc, inner('OC'), pins.vcc, pins.gnd, ocHi);
      add('S', '_OCL', inner('OC'), pins.gnd, pins.vcc, pins.gnd, ocLo);
      add('R', '_OC', inner('OC'), pins.oc, 1);
      if (p.iq > 0) add('R', '_IQ', pins.vcc, pins.gnd, Number((3.7 / p.iq).toPrecision(6)));
      return undefined;
    }

    if (model.type === 'dual_nmos_common_drain') {
      register(model.name, model.spice);
      add('M', '_1', pins.d, pins.g1, pins.s1, pins.s1, model.name);
      add('D', '_1', pins.s1, pins.d, 'BODY');
      add('M', '_2', pins.d, pins.g2, pins.s2, pins.s2, model.name);
      add('D', '_2', pins.s2, pins.d, 'BODY');
      return undefined;
    }

    if (model.type === 'battery_cell') {
      const p = model.params;
      add('V', '', `${part.ref}_CELL`, pins.minus, p.vnom);
      add('R', '_INT', `${part.ref}_CELL`, pins.plus, p.rint);
      return undefined;
    }

    if (model.type === 'isolated_acdc') {
      const p = model.params;
      add('*', `${part.ref} ${entry.id.toUpperCase()} averaged isolated AC-DC: always gives ${p.vout} V here`);
      add('R', '_AC', pins.ac1, pins.ac2, p.r_ac);
      add('V', '', `${part.ref}_VO`, pins.minus, p.vout);
      add('R', '_VO', `${part.ref}_VO`, pins.plus, p.rout);
      return undefined;
    }

    if (model.type === 'isolated_dcdc') {
      const p = model.params;
      const eo = add('E', '_VO', `${part.ref}_VO`, pins.minus, pins.in, pins.gnd, p.gain);
      add('R', '_VO', `${part.ref}_VO`, pins.plus, p.rout);
      add('F', '_PIN', pins.in, pins.gnd, eo, Number((-p.gain / p.eff).toPrecision(6)));
      if (p.iq > 0) add('R', '_IQ', pins.in, pins.gnd, Number((p.vin_nom / p.iq).toPrecision(6)));
      if (pins.gnd !== pins.minus) add('R', '_ISO', pins.gnd, pins.minus, p.r_iso);
      return undefined;
    }

    return 'type of power supply not known';
  };
}

function buildCatalogSemiconductor(entry) {
  const { model } = entry;
  if (!model || model.type === 'limits_only' || !model.name) return null;
  if (model.type === 'schottky') {
    return withPins('diode', ({ a, k }, add, part, register) => {
      if (!MODELS[model.name] && model.spice) register(model.name, model.spice);
      add('D', '', a, k, model.name);
    });
  }
  if (model.type === 'pmos') return pmosfet(model.name, model.spice);
  if (model.type === 'nmos') return mosfet(model.name);
  if (model.type === 'npn' || model.type === 'pnp') return bipolar(model.name);
  if (model.type === 'diode') return diode(model.name);
  return null;
}

// Datasheet ACS712-DS Rev. 22, typical at 25 degC: volts per ampere, and the noise at the output, in volts peak to peak,
// with 47 nF on the FILTER pin, which gives 2 kHz.
const ACS712 = { '05B': [0.185, 0.021], '20A': [0.1, 0.011], '30A': [0.066, 0.007] };
// Peak to peak is 6.6 times the RMS (Allegro AN296282). A new random value every 20 us, seen through 1.7 kohm and 47 nF,
// keeps 0.333 of its RMS. So with another capacitor on the FILTER pin the noise changes as it should.
const NOISE_BEFORE_FILTER = 1 / 6.6 / 0.333;

const reference = (part) => /^[A-Z]*/i.exec(part.ref)[0].toUpperCase();
/** Is this part an LED? By its reference, or a diode that says so */
export const isLed = (part) => reference(part) === 'LED' || (reference(part) === 'D' && /LED/i.test(`${part.value} ${part.footprint}`));
/** Is this part a push button? */
export const isButton = (part) => reference(part) === 'SW';
/** With more pads than two, such as an RGB LED or one with a chip inside, only named pins tell what is what */
const led = (part, add) => (part.pads.length > 2 && !part.pads.some((p) => PINS.diode.a.slice(1).includes(p.name?.toUpperCase())) ? UNKNOWN_PINS : diode('LED')(part, add));

/** [what the value or part number says, how to build it]. The first that fits wins; then the letters of the reference */
const KNOWN = [
  [/AMS1117-3\.3/i, regulator('ams1117', 'AMS1117-3.3')], // these three models are built into the simulator
  [/AMS1117-5\.0/i, regulator('ams1117', 'AMS1117-5.0')],
  [/MCP1700(-3\.3|T-3302)/i, regulator('mcp1700', 'MCP1700-3.3')],
  [/MCP6001/i, withPins('mcp6001', (p, add) => void add('X', '', p.plus, p.minus, p.high, p.low, p.out, 'MCP6001'))],
  [/BAV199DW/i, withPins('bav199', (p, add) => [[p.a1, p.m1], [p.m1, p.k1], [p.a2, p.m2], [p.m2, p.k2]].forEach(([a, k], i) => add('D', `_${i + 1}`, a, k, 'BAV199')))],
  [/ACS712/i, withPins('acs712', (p, add, part) => {
    const [gain, noise] = ACS712[/(05B|20A|30A)/i.exec(part.id)?.[1].toUpperCase()] ?? [];
    if (!gain) return 'current range not known';
    const inner = (name) => `${part.ref}_${name}`;
    const meter = add('V', '', p.in1, inner('IP'), 0);
    if (p.in1 !== p.in2) add('R', '_IN2', p.in2, p.in1, 1e-4);
    if (p.out1 !== p.out2) add('R', '_OUT2', p.out2, p.out1, 1e-4);
    add('R', '_IP', inner('IP'), p.out1, 0.0012);
    add('E', '_MID', inner('MID'), p.gnd, p.vcc, p.gnd, 0.5);
    add('H', '_I', inner('IDEAL'), inner('MID'), meter, gain);
    add('V', '_NOISE', inner('NOISE'), inner('IDEAL'), `DC 0 TRNOISE(${Number((noise * NOISE_BEFORE_FILTER).toPrecision(3))} 20u 0 0)`);
    add('S', '_NOISE', inner('NOISE'), inner('NOISY'), 'quiet', 'ron=1e12', 'roff=1');
    add('S', '_QUIET', inner('IDEAL'), inner('NOISY'), 'quiet', 'ron=1', 'roff=1e12');
    add('R', '_F', inner('NOISY'), p.filter, 1700);
    add('E', '_OUT', inner('BUF'), p.gnd, p.filter, p.gnd, 1);
    add('R', '_OUT', inner('BUF'), p.out, 1);
  })],
  [/SRD-05VDC/i, withPins('relay', (p, add, part) => {
    add('R', '_COIL', p.coil1, `${part.ref}_COIL`, 70);
    add('L', '_COIL', `${part.ref}_COIL`, p.coil2, 0.1);
    // two of each, because the coil works either way round
    add('S', '_NO1', p.com, p.no, p.coil1, p.coil2, 'MAKE');
    add('S', '_NO2', p.com, p.no, p.coil2, p.coil1, 'MAKE');
    add('S', '_NC1', p.com, `${part.ref}_NC`, p.coil1, p.coil2, 'BREAK');
    add('S', '_NC2', `${part.ref}_NC`, p.nc, p.coil2, p.coil1, 'BREAK');
  })],
  [/HLK-PM01/i, withPins('hlk', (p, add, part) => {
    add('*', `${part.ref} always gives 5 V here, with or without mains`);
    add('R', '_AC', p.ac1, p.ac2, 1e5);
    add('V', '', `${part.ref}_VO`, p.minus, 5);
    add('R', '_VO', `${part.ref}_VO`, p.plus, 0.1);
  })],
  [/1N4148/i, diode('D4148')],
  [/1N400[1-7]|^M7\b/i, diode('D4007')],
  [/SS[13]4|B5819W?|1N5819/i, diode('SCHOTTKY')],
  [/MMBT3904|MMBT2222|S8050|BC8[14]7/i, bipolar('NPN_SMALL')],
  [/MMBT3906|S8550|BC8[05]7/i, bipolar('PNP_SMALL')],
  [/AO3400|SI2302/i, mosfet('AO3400')],
  [/2N7002/i, mosfet('N7002')],
  [/BSS138/i, mosfet('BSS138')],
];
const LETTERS = {
  R: simple('R'),
  RN: buildResistorArray,
  C: simple('C', 1e-18),
  L: (part, add) => (part.pads.length === 4 || CMC_HINT.test(part.id) ? buildCmc(part, add) : simple('L', 1e-18)(part, add)),
  CMC: buildCmc,
  FB: (part, add) => (between(part) ? void add('R', '', between(part), 0.1) : UNKNOWN_PINS),
  F: (part, add) => (between(part) ? void add('R', '', between(part), 0.05) : UNKNOWN_PINS),
  Y: buildCrystal,
  XTAL: buildCrystal,
  SJ: buildJumper,
  JP: (part, add) => (CONNECTOR_HINT.test(`${part.value} ${part.footprint}`) && !JUMPER_HINT.test(`${part.value} ${part.footprint}`)
    ? 'connector: add what is plugged in here'
    : buildJumper(part, add)),
  POT: buildPotentiometer,
  LED: led,
  D: (part, add) => (isLed(part) ? led(part, add) : 'type of diode not known'),
  SW: (part, add) => {
    const nodes = [...new Set(part.pads.map((p) => p.node).filter(Boolean))];
    if (nodes.length !== 2) return UNKNOWN_PINS;
    add('S', '', ...nodes, `press_${part.ref}`, 'ron=0.05', 'roff=1e9');
  },
  VT: () => 'type of transistor not known',
  RV: (part, add) => (part.pads.length === 3 || POT_HINT.test(part.id)
    ? buildPotentiometer(part, add)
    : 'varistor: does nothing at normal voltage'),
  J: () => 'connector: add what is plugged in here',
};
Object.assign(LETTERS, { MOV: LETTERS.RV, P: LETTERS.J, CN: LETTERS.J });
/** A connector: what is plugged in there is outside the board, and nothing joins its pins */
export const isPlug = (ref) => LETTERS[/^[A-Z]*/i.exec(ref)[0].toUpperCase()] === LETTERS.J;
/** What each part joins without the board's copper, see terminalsOf() in copper-net.js. left: from circuitFromBoard() */
export const joinsOf = (parts, left) => ({
  ...Object.fromEntries(parts.map(({ ref }) => [ref, isPlug(ref) ? 'pin' : 'net'])),
  ...Object.fromEntries(left.map(({ ref, fitted }) => [ref, fitted ? 'pin' : 'none'])),
});
/** A net that is ground by its name. The plain names come first, and of the others the one with the most pads */
const GROUNDS = [/^\/?GND$/, /^(.*\/)?(GND|GROUND|VSS)$/i, /^(.*\/)?([ADP]GND|GND[ADP]?|GND_?\w+|0V?)$/i];
function groundOf(nets) {
  for (const name of GROUNDS) {
    const count = Map.groupBy(nets.filter((net) => name.test(net ?? '')), (net) => net);
    if (count.size) return [...count].sort(([, a], [, b]) => b.length - a.length)[0][0];
  }
  return undefined;
}
const NOT_A_PART = /^(TP|MH|MTG|FID|LOGO)([_-]?[\w]*)?$|^(H|G)\d*$/i;

// ---- the chip ----
const OTHER_CHIP = /ESP-?(01|07|12)|ESP8266|ESP32|STM32|CH32|GD32|RP2040|RP2350|NRF5|ATMEGA|ATTINY/i;

/** 'GPIO10' or 'PA5', '3V3', 'EN', 'GND' or undefined: from the pin's name, else the name KiCad gives an unused pin, else the number of the pad */
function chipPin(chip, pad) {
  const kind = chipIn(chip);
  if (kind !== C3 && kind !== S3) return pinOfOther(kind, chip, pad);
  for (const said of namesOf(chip, pad)) {
    const pin = pinByName(chip, said, kind);
    if (pin) return isNamedTwice(chip, pad, pin, kind) ? undefined : pin;
    if (/^\+?3(V3|\.3V)$|^VDD3P3/i.test(said)) return '3V3';
    if (/^(CHIP_)?(EN|PU)$/i.test(said)) return 'EN';
    if (/^GND$/i.test(said)) return 'GND';
  }
  return pinByNumber(chip, pad, kind);
}

/**
 * board: from readBoard(). chip: the reference of the chip to use, if there are more, or false for none; refused: then why not
 * -> { kind: see chips.js, NO_CHIP if there is none, text, left: [{ ref, value, why, fitted: is it on the board? }], chip: its reference or null, chips: [reference],
 *      made: Map(reference -> [names of its parts in the circuit]), wired: Map(net -> the chip's pin on it),
 *      nodes: { net: node }, owners: { name of a line in lower case: reference of its part } }
 */
export function circuitFromBoard(board, { chip: wanted, refused } = {}) {
  const parts = board.parts
    .map((p) => ({ ...p, id: `${p.value} ${p.fields.MPN ?? ''} ${p.footprint}`, pads: p.pads.map((pad) => ({ ...pad })) }))
    .filter((p) => !NOT_A_PART.test(p.ref) && p.pads.some((pad) => pad.net));
  const isChip = (p) => /^[UMA]/i.test(p.ref);
  const chips = parts.filter(chipIn).sort((a, b) => isChip(b) - isChip(a)); // U1 before a socket
  const chip = wanted === false ? undefined : chips.find((p) => p.ref === wanted) ?? chips[0];

  // nets become nodes: without the characters that SPICE uses itself, and no two alike
  const nets = parts.flatMap((p) => p.pads.map((pad) => pad.net));
  const ground = nets.find((net) => /^\/?GND$/.test(net)) ?? chip?.pads.find((pad) => chipPin(chip, pad) === 'GND')?.net ?? groundOf(nets);
  const nodes = new Map([[null, null], [ground, '0']]);
  const taken = new Set(['0', 'gnd', 'ground']);
  const newNode = (name) => {
    const clean = name.replace(/[^\w+-]/g, '_');
    let node = clean;
    for (let n = 2; taken.has(node.toLowerCase()); n++) node = `${clean}_${n}`;
    taken.add(node.toLowerCase());
    return node;
  };
  for (const net of nets) if (!nodes.has(net)) nodes.set(net, newNode(net));
  for (const p of parts) for (const pad of p.pads) pad.node = nodes.get(pad.net);

  const lines = [];
  const left = [];
  const models = new Set();
  const dynamicModels = new Map();
  const register = (name, card) => {
    if (card && !MODELS[name]) dynamicModels.set(name, card);
  };
  const made = new Map(chip ? [[chip.ref, ['Vlw_chip']]] : []); // see chipParts() in circuit.js
  const owners = {}; // the names that are taken, and by which part
  /** Why a part is not on this board at all */
  const absent = (p) => {
    if (!chip && !p.dnp && (chipIn(p) || (isChip(p) && OTHER_CHIP.test(p.id)))) return undefined;
    if (chipIn(p) || (isChip(p) && OTHER_CHIP.test(p.id))) return 'another chip, not used here';
    if (p.dnp) return 'not fitted (DNP)';
    const fits = p.fields['Fit with'];
    const fitChip = chip && chipIn(chip);
    const fitsChip = fitChip === C3 ? /C3/i : fitChip === S3 ? /S3/i : /$^/;
    return chip && fits && OTHER_CHIP.test(fits) && !fitsChip.test(fits) ? `only for ${fits.replace(/ only$/i, '')}` : undefined;
  };
  /** Picks a builder from existing KNOWN rules, parts-db catalogs, or reference letter */
  const builderFor = (p, letters, partText) => {
    const existing = KNOWN.find(([name]) => name.test(partText))?.[1];
    if (existing) return existing;
    const reg = findRegulator(partText);
    if (reg) return buildCatalogRegulator(reg, partText);
    const pwr = findPowerSupply(partText);
    if (pwr) return buildPowerSupply(pwr, partText);
    const tvsEntry = findTvs(partText);
    if (tvsEntry) return buildTvs(tvsEntry);
    const semi = findSemiconductor(partText);
    if (semi) {
      const semiBuild = buildCatalogSemiconductor(semi);
      if (semiBuild) return semiBuild;
    }
    if (letters === 'X' && CRYSTAL_HINT.test(partText)) return buildCrystal;
    if (JUMPER_HINT.test(partText) && !CONNECTOR_HINT.test(`${p.value} ${p.footprint}`)) return buildJumper;
    if (CMC_HINT.test(partText)) return buildCmc;
    return LETTERS[letters];
  };
  /** Adds the part to the circuit, or says why not */
  const simulate = (p) => {
    if (!chip && (chipIn(p) || (isChip(p) && OTHER_CHIP.test(p.id)))) return refused ?? 'a chip that cannot run programs here yet';
    const letters = reference(p);
    const partText = `${p.value} ${p.fields.MPN ?? ''}`;
    const build = builderFor(p, letters, partText);
    if (!build) return 'type of part not known';
    const add = (letter, suffix, ...rest) => {
      if (letter === '*') return void lines.push(`* ${suffix}`);
      const own = (letters === letter ? p.ref : letter + p.ref).replace(/\W/g, '_') + suffix;
      let name = own;
      for (let n = 2; owners[name.toLowerCase()]; n++) name = `${own}_${n}`;
      owners[name.toLowerCase()] = p.ref;
      const line = `${name} ${rest.join(' ')}`;
      if (new Set(line.split(' ').slice(1, 3)).size === 1 && letter !== 'X') return name; // both ends on one node
      if (MODELS[rest.at(-1)]) models.add(rest.at(-1));
      lines.push(line);
      made.set(p.ref, [...(made.get(p.ref) ?? []), name]);
      return name;
    };
    return build(p, add, register);
  };
  for (const p of parts) {
    if (p === chip) continue;
    const missing = absent(p);
    const why = missing ?? simulate(p);
    if (why) left.push({ ref: p.ref, value: p.value, why, fitted: !missing });
  }

  // the last word may be a model, and a net may have the same name
  const used = new Set(lines.filter((l) => !l.startsWith('*')).flatMap((l) => {
    const words = l.split(' ').slice(1);
    return (MODELS[words.at(-1)] || dynamicModels.has(words.at(-1))) ? words.slice(0, -1) : words;
  }));
  const pins = new Map();
  for (const pad of chip?.pads ?? []) {
    const pin = pad.net && !/^unconnected-/.test(pad.net) ? chipPin(chip, pad) : undefined;
    // without a resistor that pulls it up, EN would hold the chip in reset, and that may be a part that is left out
    const pulled = pin !== 'EN' || lines.some((l) => /^R/.test(l) && l.split(' ').slice(1, 3).includes(pad.node));
    if (/^(GPIO|GP\d|3V3|EN|P[A-I]\d|P[01]\.\d|A0$)/.test(pin) && used.has(pad.node) && pulled) pins.set(pin, pad.node);
  }
  const rail = pins.get('3V3');
  const kind = chip ? chipIn(chip) : NO_CHIP;
  const railNet = [...nodes].find(([, node]) => node === rail)?.[0];
  if (rail && kind !== C3 && /(^|[^\d])5V|VUSB|VBUS/i.test(railNet)) throw Object.assign(new Error(`The ${kind.name} of this board, ${chip.ref}, is supplied by ${railNet}. For now it can be simulated at 3.3 V only.`), { refused: true });
  // a regulator (in out gnd), or a source
  const supplied = lines.some((l) => (/^X/.test(l) && l.split(' ')[2] === rail) || (/^V/.test(l) && l.split(' ').slice(1, 3).includes(rail)));
  if (rail && !supplied) lines.push('* no part known here makes the 3.3 V, so it is simply there', `V3V3 ${rail} 0 3.3`);
  const plugs = new Set(parts.filter((p) => isPlug(p.ref)).flatMap((p) => p.pads.map((pad) => pad.node)));
  const [live, neutral, out] = [/^(LINE|L|LIVE)$/i, /^(NEUTRAL|N)$/i, /^(NO|OUT|LOAD)$/i].map((name) => [...plugs].find((node) => name.test(node)));
  const example = live && neutral
    ? [`* VMAINS ${live} ${neutral} SIN(0 325 50)`, `* RLOAD ${out ?? live} ${neutral} 57.5`]
    : [...plugs].filter((node) => node && node !== '0').slice(0, 1).map((node) => `* VPLUG ${node} 0 ${voltsOfNet(node) ?? '?'}`);
  return {
    text: [
      `* ${board.title || 'KiCad board'}`,
      ...(kind !== C3 ? [`* chip ${kind.name}`] : []),
      ...[...pins].map(([pin, node]) => `* pin ${pin} = ${node}`),
      ...lines,
      ...[...models].map((name) => `.model ${name} ${MODELS[name]}`),
      ...[...dynamicModels].map(([name, card]) => `.model ${name} ${card}`),
      ...(example.length ? ['* Add what is plugged in from outside, without the star. For example:', ...example] : []),
      '.end',
    ].join('\n'),
    left,
    kind,
    chip: chip?.ref ?? null,
    chips: chips.map((p) => p.ref),
    made,
    nodes: Object.fromEntries([...nodes].filter(([net]) => net)),
    owners,
    wired: new Map((chip?.pads ?? []).filter((pad) => pad.net).map((pad) => [pad.net, chipPin(chip, pad)]).reverse()),
  };
}
