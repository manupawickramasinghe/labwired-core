// Traces a board's power supply tree from input connectors/sources through regulators/converters
// to downstream rails and IC loads. Computes vin, vout, headroom_v, current_a, efficiency, and
// flags low headroom / dropout / over-voltage conditions. Pure JS (no Node-only APIs).
import { readBoard } from './kicad.js';
import { isPlug, readValue } from './kicad-parts.js';
import { isSupplyName, voltsOfNet, voltsSaid } from './net-names.js';

const roundTo = (v, digits = 4) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const factor = 10 ** digits;
  const r = Math.round(v * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
};

const SOCKET = /^(J|P|CN|CON|X|USB|DC|TB)\d/i;
const BATTERY = /^(BT|BAT|BATT)\d/i;
const MAINS = /^(L|N|LINE|LIVE|NEUTRAL|AC|AC[-_ ]?(L|N|1|2|IN|LINE)|MAINS\w*|L_IN|N_IN|230V\w*|240V\w*|110V\w*)$/i;
const NEUTRAL = /^(N|NEUTRAL|AC[-_ ]?N|MAINS[-_ ]?N|N_IN)$/i;
const GROUND = /^(0|GND|AGND|PGND|DGND|VSS|0V|EARTH|PE|GND\d*)$/i;
const VBUS_PIN = /^(VBUS|VUSB|\+?5V)(_\w+)?$/i;
const TYPE_C_VBUS = /^(A4|A9|B4|B9)$/i;

const IN_PIN = /^(V?IN\d?|VI|PVIN\d?|VCC|\+VIN|AC1|AC2|L|LINE|AC[-_]?L)$/i;
const OUT_PIN = /^(V?OUT\d?|VO\d?|OUTPUT|\+VO(UT)?|VOUT_\d)$/i;
const SW_PIN = /^(SW\d?|LX\d?|PH|PHASE|VSW)$/i;
const GND_PIN = /^(GND|VSS|AGND|PGND|COM|0V|-VO(UT)?|V-|EP|PAD|TAB)$/i;

const CELLS = [
  [/CR\d{4}|CR123|coin/i, 3.0, 'lithium coin cell (~3.0 V)'],
  [/LiFePO|LFP/i, 3.2, 'LiFePO4 cell (~3.2 V)'],
  [/Li-?(ion|po)|lipo|18650|14500|21700|1[06]340/i, 3.7, 'single Li-ion/LiPo cell (~3.7 V)'],
];

/** Known regulator / converter families with typical datasheet parameters. */
const REGULATORS = [
  { re: /AMS1117/i, kind: 'ldo', dropout_v: 1.1, iq_a: 0.005, vin_max: 15, pkg3: { in: '3', out: '2', gnd: '1' } },
  { re: /LM1117|LD1117|AZ1117|NCP1117/i, kind: 'ldo', dropout_v: 1.2, iq_a: 0.005, vin_max: 15, pkg3: { in: '3', out: '2', gnd: '1' } },
  { re: /MCP1700/i, kind: 'ldo', dropout_v: 0.178, iq_a: 1.6e-6, vin_max: 6.0, pkg3: { in: '3', out: '2', gnd: '1' } },
  { re: /MCP1702/i, kind: 'ldo', dropout_v: 0.625, iq_a: 2e-6, vin_max: 13.2, pkg3: { in: '3', out: '2', gnd: '1' } },
  { re: /MCP1703/i, kind: 'ldo', dropout_v: 0.625, iq_a: 2e-6, vin_max: 16.0, pkg3: { in: '3', out: '2', gnd: '1' } },
  { re: /AP2112/i, kind: 'ldo', dropout_v: 0.25, iq_a: 55e-6, vin_max: 6.0 },
  { re: /ME6211/i, kind: 'ldo', dropout_v: 0.1, iq_a: 40e-6, vin_max: 6.0 },
  { re: /XC6206/i, kind: 'ldo', dropout_v: 0.25, iq_a: 1e-6, vin_max: 6.0 },
  { re: /RT9080|RT9013/i, kind: 'ldo', dropout_v: 0.25, iq_a: 25e-6, vin_max: 5.5 },
  { re: /HT73\d\d/i, kind: 'ldo', dropout_v: 0.09, iq_a: 3.5e-6, vin_max: 12.0 },
  { re: /(?:LM|MC|L)?78L?\d\d/i, kind: 'ldo', dropout_v: 2.0, iq_a: 0.005, vin_max: 35.0, pkg3: { in: '1', out: '3', gnd: '2' } },
  { re: /HLK-?(PM|2M|5M|10M|20M)/i, kind: 'acdc', isolated: true, efficiency: 0.78, hlk: true },
  { re: /IRM-\d+/i, kind: 'acdc', isolated: true, efficiency: 0.8 },
  { re: /\b(B0[35]0[35]|B1205|B2405|MEE1S|CRE1S|TMR\s?\d|THM\s?\d|R1S[EK]|IA\d{4})/i, kind: 'dcdc_isolated', isolated: true, efficiency: 0.8 },
  { re: /MT3608|SX1308|TPS61\d+/i, kind: 'boost', efficiency: 0.85 },
  { re: /MP1584|LM2596|TPS62\d+|TPS54\d+|TPS56\d+|SY808[89]|SY8120|AP63\d+|XL4015|XL1509|AOZ128|RT8059|TLV62569|MIC23\d+|ADP23\d+/i, kind: 'buck', efficiency: 0.85 },
];

const isUnused = (net) => !net || /^unconnected-/i.test(net);
const isGround = (net) => Boolean(net) && GROUND.test(net.replace(/^.*\//, ''));
const bareNet = (net) => (net ?? '').replace(/^.*\//, '');
const partText = (p) => `${p.value ?? ''} ${p.fields?.MPN ?? ''} ${p.footprint ?? ''}`;

/** Parse fixed output voltage from a regulator part name, e.g. AMS1117-3.3, HLK-PM05, HT7333, LM7805, B0505. */
function voutFromPart(part) {
  const s = `${part.value ?? ''} ${part.fields?.MPN ?? ''}`;
  const dash = /-(\d+)[.V](\d)(?!\d)/i.exec(s);
  if (dash) return Number(`${dash[1]}.${dash[2]}`);
  const hlk = /HLK-?(?:PM|2M|5M|10M|20M)(\d{2})/i.exec(s);
  if (hlk) return hlk[1] === '03' ? 3.3 : Number(hlk[1]);
  const irm = /IRM-\d+-(\d+(?:\.\d+)?)/i.exec(s);
  if (irm) return Number(irm[1]);
  const bIso = /\bB\d{2}(\d{2})/i.exec(s);
  if (bIso) return bIso[1] === '03' ? 3.3 : Number(bIso[1]);
  const l78 = /78L?(05|09|12|15|18|24)/i.exec(s);
  if (l78) return Number(l78[1]);
  const ht73 = /HT73(\d\d)/i.exec(s);
  if (ht73) return Number(ht73[1]) / 10;
  const fixed = /\b(\d\.\d)V\b/i.exec(s);
  if (fixed) return Number(fixed[1]);
  return null;
}

/** Identify a regulator / converter from a footprint part; returns spec object or null. */
function classifyRegulator(part) {
  if (!part.ref || SOCKET.test(part.ref) || BATTERY.test(part.ref) || /^(R|C|L|FB|F|D|LED|SW|TP|H|MH|FID|Y|X)\d/i.test(part.ref)) return null;
  const validPads = (part.pads ?? []).filter((p) => !isUnused(p.net));
  if (validPads.length < 3) return null;

  const text = partText(part);
  const spec = REGULATORS.find((r) => r.re.test(text));
  const pinIn = validPads.find((p) => IN_PIN.test(p.name ?? ''));
  const pinOut = validPads.find((p) => OUT_PIN.test(p.name ?? ''));
  const pinSw = validPads.find((p) => SW_PIN.test(p.name ?? ''));

  let inNet = pinIn?.net ?? null;
  let outNet = pinOut?.net ?? null;
  let swNet = pinSw?.net ?? null;

  // Fallback to known 3-pin package pinouts or HLK AC/DC pinout when pin names are absent
  if (!inNet && !outNet && spec?.pkg3) {
    const byNum = (n) => validPads.find((p) => String(p.number) === n)?.net ?? null;
    inNet = byNum(spec.pkg3.in);
    outNet = byNum(spec.pkg3.out);
  }
  if (!inNet && !outNet && spec?.hlk) {
    const byNum = (n) => validPads.find((p) => String(p.number) === n)?.net ?? null;
    inNet = byNum('1') ?? byNum('2');
    outNet = byNum('4');
  }

  // Must either match a known regulator family OR have explicit IN and (OUT or SW) pins (and not be a generic MCU with dozens of pins)
  if (!spec && !(inNet && (outNet || swNet) && validPads.length <= 24)) return null;
  if (!inNet || (!outNet && !swNet)) return null;
  if (isGround(outNet ?? '') || isGround(inNet ?? '')) {
    // Allow isolated AC-DC where AC1/AC2 aren't ground; otherwise skip bogus matches
    if (!spec?.isolated) return null;
  }

  const kind = spec?.kind ?? (swNet ? 'buck' : 'ldo');
  return {
    ref: part.ref,
    value: part.value,
    kind,
    isolated: Boolean(spec?.isolated),
    dropout_v: spec?.dropout_v ?? (kind === 'ldo' ? 0.3 : null),
    dropout_assumed: kind === 'ldo' && !spec?.dropout_v,
    iq_a: spec?.iq_a ?? null,
    vin_max: spec?.vin_max ?? null,
    default_efficiency: spec?.efficiency ?? null,
    vout_part: voutFromPart(part),
    input_net: inNet,
    output_net: outNet,
    sw_net: swNet,
  };
}

/** Check if a part is a low-resistance pass-through (fuse, ferrite bead, jumper, inductor, <=1 ohm resistor). */
function passThroughOf(part) {
  if (!part.ref || part.dnp) return null;
  const pads = (part.pads ?? []).filter((p) => !isUnused(p.net));
  if (pads.length !== 2) return null;
  const [a, b] = [pads[0].net, pads[1].net];
  if (!a || !b || a === b || isGround(a) || isGround(b)) return null;
  if (/^(F|FB|JP|L)\d/i.test(part.ref)) return { ref: part.ref, a, b, drop_v: 0, kind: part.ref.replace(/\d.*/, '').toUpperCase() };
  if (/^R\d/i.test(part.ref)) {
    const ohms = readValue(part.value ?? '');
    if (ohms !== null && ohms <= 1) return { ref: part.ref, a, b, drop_v: 0, kind: 'R' };
  }
  return null;
}

/** Detect external power sources attached to connectors or batteries. */
function detectSources(parts, overrides = {}) {
  const sources = [];
  const seen = new Set();
  const add = (net, info) => {
    if (!net || isGround(net) || isUnused(net) || seen.has(net)) return;
    seen.add(net);
    sources.push({ net, ...info });
  };

  for (const [net, volts] of Object.entries(overrides)) {
    add(net, { source_kind: 'override', at: null, volts, why: 'supplied explicitly' });
  }

  for (const part of parts) {
    if (part.dnp || !(isPlug(part.ref) || SOCKET.test(part.ref) || BATTERY.test(part.ref))) continue;
    const about = partText(part);
    const nets = [...new Set((part.pads ?? []).map((p) => p.net).filter((n) => !isUnused(n)))];

    const hasLiveMains = nets.some((n) => MAINS.test(bareNet(n)) && !NEUTRAL.test(bareNet(n)));
    for (const net of nets) {
      if (isGround(net) || seen.has(net)) continue;
      if (hasLiveMains && NEUTRAL.test(bareNet(net))) continue;
      if (MAINS.test(bareNet(net))) {
        add(net, { source_kind: 'mains', at: part.ref, volts: null, why: `mains input on ${part.ref}` });
        continue;
      }
      if (/USB/i.test(`${part.ref} ${about}`) && (part.pads ?? []).some((p) => p.net === net && (p.name ? VBUS_PIN.test(p.name) : TYPE_C_VBUS.test(String(p.number))))) {
        add(net, { source_kind: 'usb', at: part.ref, volts: 5.0, why: `${part.ref} is a USB socket` });
        continue;
      }
      if ((BATTERY.test(part.ref) && !/SW_|PUSH|TACT|BUTTON/i.test(about)) || /battery|18650|\bCR\d{4}/i.test(about)) {
        if (nets.length <= 2) {
          const own = voltsSaid(part.value ?? '');
          const cell = CELLS.find(([re]) => re.test(about));
          const volts = own ?? cell?.[1] ?? voltsOfNet(net);
          add(net, { source_kind: 'battery', at: part.ref, volts, why: own !== null ? `${part.ref} is ${part.value}` : cell?.[2] ?? `battery on ${part.ref}` });
          continue;
        }
      }
      const own = voltsSaid(part.value ?? '');
      if (own !== null && nets.length <= 2) {
        add(net, { source_kind: 'connector', at: part.ref, volts: own, why: `${part.ref} is labeled ${part.value}` });
        continue;
      }
      const named = voltsOfNet(net);
      if (named !== null) {
        add(net, { source_kind: 'connector', at: part.ref, volts: named, why: `rail name on ${part.ref}` });
      } else if (isSupplyName(net)) {
        add(net, { source_kind: 'connector', at: part.ref, volts: null, why: `supply net on ${part.ref} (voltage unknown)` });
      }
    }
  }
  return sources;
}

/** Find IC/active loads connected to a given rail net. */
function loadsOnNet(net, parts, regulatorRefs, currents = {}) {
  const loads = [];
  for (const part of parts) {
    if (!part.ref || part.dnp || regulatorRefs.has(part.ref)) continue;
    if (!/^(U|IC|M|K|RLY|D|LED|Q)\d/i.test(part.ref)) continue;
    if (SOCKET.test(part.ref) || BATTERY.test(part.ref)) continue;
    const onNet = (part.pads ?? []).some((p) => p.net === net);
    if (!onNet) continue;
    // Skip plain signal diodes unless they have a measured current or look like LEDs
    if (/^D\d/i.test(part.ref) && !/LED/i.test(partText(part)) && currents[part.ref] === undefined) continue;
    const current = typeof currents[part.ref] === 'number' ? roundTo(currents[part.ref], 5) : null;
    loads.push({ ref: part.ref, value: part.value, footprint: part.footprint, current_a: current });
  }
  return loads.sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }));
}

/** Follow inductors/ferrites/fuses/0-ohm jumpers from a net to find the actual regulated rail net. */
function resolveOutputRail(reg, passes, parts) {
  if (reg.output_net && !isGround(reg.output_net)) {
    // If an output pin feeds an unnamed net and passes directly through a ferrite/fuse/inductor to a named rail, keep the named rail
    if (!voltsOfNet(reg.output_net) && !isSupplyName(reg.output_net)) {
      const next = followPass(reg.output_net, passes);
      const named = next.find((n) => voltsOfNet(n) !== null || isSupplyName(n));
      if (named) return named;
    }
    return reg.output_net;
  }
  if (reg.sw_net) {
    const next = followPass(reg.sw_net, passes);
    const named = next.find((n) => voltsOfNet(n) !== null || isSupplyName(n));
    return named ?? next[0] ?? reg.sw_net;
  }
  return null;
}

function followPass(startNet, passes) {
  const seen = new Set([startNet]);
  const queue = [startNet];
  const out = [];
  while (queue.length) {
    const cur = queue.shift();
    for (const p of passes) {
      const other = p.a === cur ? p.b : p.b === cur ? p.a : null;
      if (other && !seen.has(other)) {
        seen.add(other);
        out.push(other);
        queue.push(other);
      }
    }
  }
  return out;
}

/**
 * Build a power supply tree from a KiCad board (raw .kicad_pcb text or readBoard() output).
 * options:
 *   - voltages: { [net]: number } measured/simulated rail voltages (override static inference)
 *   - currents: { [netOrRef]: number } measured/simulated currents in A
 *   - sources: { [net]: number } explicit input source voltages
 *   - lowHeadroomMarginV: extra margin above dropout_v before flagging low_headroom (default 0.3 V)
 */
export function buildSupplyTree(boardInput, options = {}) {
  const board = typeof boardInput === 'string' ? readBoard(boardInput) : boardInput;
  const parts = (board?.parts ?? []).filter((p) => !p.dnp);
  const { voltages = {}, currents = {}, sources: sourceOverrides = {}, lowHeadroomMarginV = 0.3 } = options;

  const passes = parts.map(passThroughOf).filter(Boolean);
  const regs = [];
  for (const part of parts) {
    const r = classifyRegulator(part);
    if (!r) continue;
    const outNet = resolveOutputRail(r, passes, parts);
    if (!outNet || outNet === r.input_net) continue;
    regs.push({ ...r, output_net: outNet });
  }
  const regRefs = new Set(regs.map((r) => r.ref));

  const voltageOf = (net) => {
    if (!net) return null;
    if (typeof voltages[net] === 'number' && Number.isFinite(voltages[net])) return voltages[net];
    if (typeof sourceOverrides[net] === 'number' && Number.isFinite(sourceOverrides[net])) return sourceOverrides[net];
    const named = voltsOfNet(net);
    if (named !== null) return named;
    return null;
  };

  // Detect external sources
  const detectedSources = detectSources(parts, sourceOverrides);
  const sourceByNet = new Map(detectedSources.map((s) => [s.net, s]));

  // Map net -> regulators whose input is reachable from that net (through pass-through elements)
  const fedByNet = (net) => {
    const reach = new Set([net, ...followPass(net, passes)]);
    return regs.filter((r) => reach.has(r.input_net));
  };

  const allWarnings = [];
  const flatRegs = [];
  const flatRails = new Map();

  const registerRail = (net, volts, parentRef = null) => {
    if (!net || isGround(net)) return;
    if (!flatRails.has(net)) {
      const loads = loadsOnNet(net, parts, regRefs, currents);
      flatRails.set(net, {
        net,
        volts: roundTo(volts, 4),
        fed_by: parentRef,
        loads,
        current_a: typeof currents[net] === 'number' ? roundTo(currents[net], 5) : null,
      });
    }
  };

  const buildRegNode = (reg, vinHint, visitedNets, visitedRegs) => {
    if (visitedRegs.has(reg.ref)) return null;
    const nextVisitedRegs = new Set(visitedRegs).add(reg.ref);

    const vin = voltageOf(reg.input_net) ?? (typeof vinHint === 'number' ? vinHint : null);
    const vout = voltageOf(reg.output_net) ?? reg.vout_part ?? null;

    // Build children first so downstream current can roll up when no direct measurement exists
    const children = [];
    const nextVisitedNets = new Set(visitedNets).add(reg.output_net);
    for (const childReg of fedByNet(reg.output_net)) {
      if (nextVisitedRegs.has(childReg.ref) || nextVisitedNets.has(childReg.output_net)) continue;
      const node = buildRegNode(childReg, vout, nextVisitedNets, nextVisitedRegs);
      if (node) children.push(node);
    }

    const loads = loadsOnNet(reg.output_net, parts, regRefs, currents);
    registerRail(reg.output_net, vout, reg.ref);

    // Current: explicit regulator current > output rail current > sum of known downstream load/child currents
    let currentA = typeof currents[reg.ref] === 'number'
      ? currents[reg.ref]
      : typeof currents[reg.output_net] === 'number'
        ? currents[reg.output_net]
        : null;
    if (currentA === null) {
      const loadSum = loads.reduce((acc, l) => acc + (l.current_a ?? 0), 0);
      const childInSum = children.reduce((acc, c) => acc + (c.input_current_a ?? 0), 0);
      const hasKnownLoad = loads.some((l) => l.current_a !== null) || children.some((c) => c.input_current_a !== null);
      if (hasKnownLoad) currentA = loadSum + childInSum;
    }

    // Headroom applies to linear regulators and buck converters (not AC-DC, isolated, or boost)
    const canHaveHeadroom = !reg.isolated && reg.kind !== 'acdc' && reg.kind !== 'boost';
    const headroomV = canHaveHeadroom && vin !== null && vout !== null ? roundTo(vin - vout, 4) : null;

    // Efficiency
    let efficiency = null;
    let efficiencyAssumed = false;
    let inputCurrentA = null;
    const explicitPinCurrent = typeof currents[`${reg.ref}:in`] === 'number' ? currents[`${reg.ref}:in`] : null;
    if (explicitPinCurrent !== null && vin !== null && vout !== null && currentA !== null && vin * explicitPinCurrent > 0) {
      inputCurrentA = explicitPinCurrent;
      efficiency = (vout * currentA) / (vin * explicitPinCurrent);
    } else if (reg.kind === 'ldo' && vin !== null && vin > 0 && vout !== null && vout >= 0) {
      const iout = currentA ?? 0;
      const iq = reg.iq_a ?? 0;
      if (currentA !== null) {
        inputCurrentA = currentA + iq;
        efficiency = inputCurrentA > 0 ? (vout * iout) / (vin * inputCurrentA) : 0;
      } else {
        efficiency = Math.min(1, vout / vin);
      }
    } else if (reg.default_efficiency !== null) {
      efficiency = reg.default_efficiency;
      efficiencyAssumed = true;
      if (currentA !== null && vin !== null && vin > 0 && vout !== null && vout >= 0 && efficiency > 0) {
        inputCurrentA = (vout * currentA) / (vin * efficiency);
      }
    }

    const powerOutW = vout !== null && currentA !== null ? roundTo(vout * currentA, 5) : null;
    const powerInW = vin !== null && inputCurrentA !== null ? roundTo(vin * inputCurrentA, 5) : null;
    const lossW = powerInW !== null && powerOutW !== null ? roundTo(Math.max(0, powerInW - powerOutW), 5) : null;

    // Warnings
    const flags = [];
    if (reg.kind === 'ldo' && headroomV !== null) {
      if (headroomV < 0 || (reg.dropout_v !== null && headroomV < reg.dropout_v)) {
        const msg = `${reg.ref} (${reg.value}): dropout — vin ${roundTo(vin, 2)} V, vout ${roundTo(vout, 2)} V, headroom ${headroomV} V < dropout ${reg.dropout_v} V`;
        flags.push('dropout');
        allWarnings.push({ kind: 'dropout', ref: reg.ref, net: reg.output_net, message: msg });
      } else if (headroomV < (reg.dropout_v ?? 0) + lowHeadroomMarginV) {
        const msg = `${reg.ref} (${reg.value}): low headroom — ${headroomV} V above ${roundTo(vout, 2)} V (dropout ${reg.dropout_v} V)`;
        flags.push('low_headroom');
        allWarnings.push({ kind: 'low_headroom', ref: reg.ref, net: reg.output_net, message: msg });
      }
    } else if (reg.kind === 'buck' && headroomV !== null && headroomV < 0.2) {
      const msg = `${reg.ref} (${reg.value}): low headroom — vin ${roundTo(vin, 2)} V barely above vout ${roundTo(vout, 2)} V`;
      flags.push('low_headroom');
      allWarnings.push({ kind: 'low_headroom', ref: reg.ref, net: reg.output_net, message: msg });
    }
    if (reg.vin_max !== null && vin !== null && vin > reg.vin_max) {
      const msg = `${reg.ref} (${reg.value}): vin ${roundTo(vin, 2)} V exceeds max ${reg.vin_max} V`;
      flags.push('over_vin');
      allWarnings.push({ kind: 'over_vin', ref: reg.ref, net: reg.input_net, message: msg });
    }

    const entry = {
      ref: reg.ref,
      value: reg.value,
      kind: reg.kind,
      isolated: reg.isolated,
      input_net: reg.input_net,
      output_net: reg.output_net,
      vin: roundTo(vin, 4),
      vout: roundTo(vout, 4),
      dropout_v: roundTo(reg.dropout_v, 4),
      headroom_v: headroomV,
      current_a: roundTo(currentA, 5),
      input_current_a: roundTo(inputCurrentA, 5),
      efficiency: roundTo(efficiency, 4),
      efficiency_assumed: efficiencyAssumed,
      power_in_w: powerInW,
      power_out_w: powerOutW,
      loss_w: lossW,
      flags,
      loads,
      children,
    };
    flatRegs.push(entry);
    return entry;
  };

  // Start from detected external sources
  const roots = [];
  const coveredRegs = new Set();
  for (const src of detectedSources) {
    const vin = voltageOf(src.net) ?? src.volts ?? null;
    registerRail(src.net, vin, src.at ?? 'source');
    const children = [];
    for (const reg of fedByNet(src.net)) {
      const node = buildRegNode(reg, vin, new Set([src.net]), new Set());
      if (node) {
        children.push(node);
        coveredRegs.add(reg.ref);
        const mark = (n) => { coveredRegs.add(n.ref); n.children.forEach(mark); };
        mark(node);
      }
    }
    const loads = loadsOnNet(src.net, parts, regRefs, currents);
    roots.push({
      net: src.net,
      source_kind: src.source_kind,
      at: src.at,
      volts: roundTo(vin, 4),
      why: src.why,
      loads,
      children,
    });
  }

  // Include any unreached regulators (e.g., input net has no connector in the file)
  for (const reg of regs) {
    if (coveredRegs.has(reg.ref)) continue;
    const vin = voltageOf(reg.input_net);
    const node = buildRegNode(reg, vin, new Set([reg.input_net]), new Set());
    if (!node) continue;
    const mark = (n) => { coveredRegs.add(n.ref); n.children.forEach(mark); };
    mark(node);
    const rootNet = reg.input_net;
    const existing = sourceByNet.get(rootNet);
    if (!existing) {
      registerRail(rootNet, vin, null);
      roots.push({
        net: rootNet,
        source_kind: MAINS.test(bareNet(rootNet)) ? 'mains' : 'inferred',
        at: null,
        volts: roundTo(vin, 4),
        why: 'no external source connector found on this rail',
        loads: loadsOnNet(rootNet, parts, regRefs, currents),
        children: [node],
      });
    }
  }

  const rails = [...flatRails.values()];
  const loadCount = new Set(rails.flatMap((r) => r.loads.map((l) => l.ref))).size;

  return {
    roots,
    rails,
    regulators: flatRegs.map(({ children, ...rest }) => rest),
    warnings: allWarnings,
    summary: {
      source_count: roots.length,
      rail_count: rails.length,
      regulator_count: flatRegs.length,
      load_count: loadCount,
      warning_count: allWarnings.length,
      low_headroom_count: allWarnings.filter((w) => w.kind === 'low_headroom').length,
      dropout_count: allWarnings.filter((w) => w.kind === 'dropout').length,
    },
  };
}

/** Render a buildSupplyTree() result as an indented text tree. */
export function formatSupplyTree(tree) {
  const lines = [];
  const fmtV = (v) => (v === null || v === undefined ? '?' : `${Number(v.toFixed(2))} V`);
  const fmtA = (a) => (a === null || a === undefined ? null : a >= 1 ? `${a.toFixed(3)} A` : `${(a * 1000).toFixed(1)} mA`);
  const fmtEff = (e, assumed) => (e === null || e === undefined ? null : `${(e * 100).toFixed(1)}%${assumed ? '~' : ''}`);

  const drawReg = (reg, prefix) => {
    const bits = [
      `${reg.ref} ${reg.value} [${reg.kind}${reg.isolated ? ', isolated' : ''}]`,
      `${fmtV(reg.vin)} -> ${fmtV(reg.vout)}`,
    ];
    if (reg.headroom_v !== null) bits.push(`headroom ${fmtV(reg.headroom_v)}`);
    if (reg.current_a !== null) bits.push(`I=${fmtA(reg.current_a)}`);
    const eff = fmtEff(reg.efficiency, reg.efficiency_assumed);
    if (eff) bits.push(`eff=${eff}`);
    if (reg.flags.length) bits.push(`[${reg.flags.join(', ').toUpperCase()}]`);
    lines.push(`${prefix}${bits.join(' | ')} => ${reg.output_net}`);
    const inner = `${prefix}  `;
    if (reg.loads.length) {
      lines.push(`${inner}loads: ${reg.loads.map((l) => `${l.ref}${l.current_a !== null ? ` (${fmtA(l.current_a)})` : ''}`).join(', ')}`);
    }
    for (const child of reg.children) drawReg(child, inner);
  };

  for (const root of tree.roots) {
    const label = `${root.net} (${root.source_kind}${root.at ? ` via ${root.at}` : ''}): ${root.source_kind === 'mains' && root.volts === null ? 'AC mains' : fmtV(root.volts)}`;
    lines.push(label);
    if (root.loads.length) {
      lines.push(`  loads: ${root.loads.map((l) => `${l.ref}${l.current_a !== null ? ` (${fmtA(l.current_a)})` : ''}`).join(', ')}`);
    }
    for (const child of root.children) drawReg(child, '  ');
  }
  if (!tree.roots.length) lines.push('No power rails or sources found.');
  if (tree.warnings.length) {
    lines.push('\nWarnings:');
    for (const w of tree.warnings) lines.push(`  ! ${w.message}`);
  }
  return lines.join('\n');
}
