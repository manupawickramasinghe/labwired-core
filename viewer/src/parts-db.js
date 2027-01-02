// Declarative part catalog loader (F20, F21, F22, F23, F24).
// Every catalog entry cites its datasheet, section/page, licence, and confidence level.

import regulators from '../parts/regulators.json' with { type: 'json' };
import powerSupplies from '../parts/power-supplies.json' with { type: 'json' };
import tvs from '../parts/tvs.json' with { type: 'json' };
import semiconductors from '../parts/semiconductors.json' with { type: 'json' };
import passives from '../parts/passives.json' with { type: 'json' };

const compile = (list) => list.map((entry) => ({
  ...entry,
  regexes: entry.names.map((pattern) => new RegExp(pattern, 'i')),
}));

export const CATALOGS = {
  regulators: compile(regulators),
  powerSupplies: compile(powerSupplies),
  tvs: compile(tvs),
  semiconductors: compile(semiconductors),
  passives: compile(passives),
};

export const PARTS_CATALOG = [
  ...CATALOGS.regulators,
  ...CATALOGS.powerSupplies,
  ...CATALOGS.tvs,
  ...CATALOGS.semiconductors,
  ...CATALOGS.passives,
];

const matches = (entry, text) => entry.regexes.some((re) => re.test(text));

export const findRegulator = (text) => CATALOGS.regulators.find((entry) => matches(entry, text)) ?? null;
export const findPowerSupply = (text) => CATALOGS.powerSupplies.find((entry) => matches(entry, text)) ?? null;
export const findTvs = (text) => CATALOGS.tvs.find((entry) => matches(entry, text)) ?? null;
export const findSemiconductor = (text) => CATALOGS.semiconductors.find((entry) => matches(entry, text)) ?? null;
export const findPassive = (text) => CATALOGS.passives.find((entry) => matches(entry, text)) ?? null;
export const findPart = (text) => PARTS_CATALOG.find((entry) => matches(entry, text)) ?? null;

/** Entries that carry datasheet limit figures supported by part-limits.js, checked in catalog order */
const LIMIT_ENTRIES = [
  ...CATALOGS.semiconductors,
  ...CATALOGS.regulators,
  ...CATALOGS.powerSupplies.filter((entry) => entry.kind === 'regulator'),
  ...CATALOGS.tvs,
].filter((entry) => entry.limits && Object.keys(entry.limits).length > 0);

export const findLimit = (text) => LIMIT_ENTRIES.find((entry) => matches(entry, text)) ?? null;

/** Canonical fixed-voltage key: 5 -> "5.0", 3.3 -> "3.3", 2.85 -> "2.85" */
export function voltageKey(volts) {
  if (!Number.isFinite(volts)) return null;
  return Number.isInteger(volts) ? `${volts}.0` : String(volts);
}

/**
 * Parse a fixed output voltage from a regulator value / MPN string, after stripping the family prefix.
 * Handles "-3.3", "-5.0", "-3-3", "-33", "T-3302", "ST33", "DT50", "A33", "P33", "P332MR", etc.
 * Returns null for adjustable variants ("ADJ") or when no voltage code is present.
 */
export function parseRegulatorVoltage(text, entry) {
  const familyRoots = {
    ams1117: /AMS1117[A-Z]*/i,
    mcp1700: /MCP1700[A-Z]*/i,
    ap2112k: /AP2112K?/i,
    spx3819: /SPX3819[A-Z0-9]?/i,
    ncp1117: /NCP1117[A-Z]*/i,
    lm1117: /LM1117[A-Z]*/i,
    me2807: /ME2807[A-Z]*/i,
    me6239: /ME6239[A-Z]*/i,
    xc6219: /(?:XC|ME)?6219[A-Z]?/i,
    rt9193: /RT9193/i,
    lm2596: /LM2596[A-Z]*/i,
  };
  const root = entry ? familyRoots[entry.id] : undefined;
  const hit = root?.exec(text);
  const tail = (hit ? text.slice(hit.index + hit[0].length) : text).trim();
  if (/^[-_\s]*ADJ\b/i.test(tail)) return null;

  if (entry?.id === 'lm2596') {
    const fixed = /(?:^|[-_\s])(3\.3|5\.0|12|5)(?![.\d])/.exec(tail);
    if (fixed) return Number(fixed[1]);
    return null;
  }

  const isReasonable = (v) => v >= 0.8 && v <= 15;

  // 1) Explicit decimal: -3.3, -5.0, -1.8, -2.85, _3.3, 3.3
  const dec = /(?:^|[-_\s])(\d\.\d{1,2})(?![.\d])/.exec(tail);
  if (dec && isReasonable(Number(dec[1]))) return Number(dec[1]);

  // 2) Microchip 4-digit code: T-3302E -> 3.3 V
  const micro = /(?:^|[-_\s])([1-5]\d)02[A-Z]?/i.exec(tail);
  if (micro && isReasonable(Number(micro[1]) / 10)) return Number(micro[1]) / 10;

  // 3) Hyphenated digit-digit: SPX3819M5-L-3-3, -5-0, -1-8
  const hyph = /(?:^|[-_\s])[A-Z]?[-_]?([1-5])-(\d)(?![-\d])/i.exec(tail);
  if (hyph) {
    const v = Number(`${hyph[1]}.${hyph[2]}`);
    if (isReasonable(v)) return v;
  }

  // 4) Two-digit code after dash or letter: -33GB, -50, -18, ST33T3G, DT50G, A33PG, P33, P332MR
  const two = /^[-_\sA-Z]*?([1-5]\d)(?=$|[^0-9]|[0-9][A-Z]{2})/i.exec(tail);
  if (two) {
    const v = Number(two[1]) / 10;
    if (isReasonable(v)) return v;
  }

  // Also check full text for explicit -X.Y suffix (e.g. value="LDO", MPN="AMS1117CD-5.0")
  if (hit) {
    const afterAll = text.slice(hit.index + hit[0].length).split(/\s+/)[0];
    const extra = /-(\d\.\d{1,2})(?!\d)/.exec(afterAll);
    if (extra && isReasonable(Number(extra[1]))) return Number(extra[1]);
  }

  return null;
}

/**
 * Resolve SPICE model name and `.model` card for a linear regulator entry and output voltage.
 * Built-in simulator cards (AMS1117-3.3, AMS1117-5.0, MCP1700-3.3) return `card: null`.
 */
export function regulatorModelCard(entry, volts) {
  const key = voltageKey(volts);
  if (!key) return null;
  const builtin = entry.model.builtin?.[key];
  if (builtin) return { modelName: builtin, card: null };
  const p = entry.model.params;
  const prefix = entry.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const modelName = `${prefix}-${key}`;
  const card = `LDO(VOUT=${volts} VDO=${p.vdo} ILIM=${p.ilim} IQ=${p.iq} ROUT=${p.rout} LINE=${p.line})`;
  return { modelName, card };
}

/** Safe uppercase SPICE model name for a catalog id */
export const spiceModelName = (id) => id.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

/**
 * Resolve a part's pad nodes using a catalog entry's `pins` descriptor (named pads first,
 * then primary package / alt_packages pad-number matching).
 */
export function resolveEntryPins(part, entry) {
  const spec = entry?.pins;
  if (!spec?.roles || !Object.keys(spec.roles).length) return null;
  const tryRoles = (roles, pkgPattern) => {
    const named = Object.entries(roles).map(([role, [, ...names]]) => [
      role,
      part.pads.find((p) => p.name && names.includes(p.name.toUpperCase())),
    ]);
    const found = named.every(([, pad]) => pad)
      ? named
      : pkgPattern && new RegExp(pkgPattern, 'i').test(part.footprint)
        ? Object.entries(roles).map(([role, [number]]) => [role, part.pads.find((p) => p.number === number)])
        : [];
    return found.length && found.every(([, pad]) => pad?.node)
      ? Object.fromEntries(found.map(([role, pad]) => [role, pad.node]))
      : null;
  };
  for (const alt of spec.alt_packages ?? []) {
    if (new RegExp(alt.package, 'i').test(part.footprint)) {
      const hit = tryRoles(alt.roles, alt.package);
      if (hit) return hit;
    }
  }
  return tryRoles(spec.roles, spec.package);
}

/**
 * Resolve an optional pin role (such as `en`, `fb`, `cs`, `td`) from a catalog entry's
 * `pins.optional` descriptor. Matches by pad name first, then by pad number if the
 * footprint matches `pins.package`. Returns null when absent or unconnected.
 */
export function resolveOptionalPin(part, entry, role) {
  const spec = entry?.pins;
  const def = spec?.optional?.[role];
  if (!def) return null;
  const [number, ...names] = def;
  const byName = part.pads.find((p) => p.name && names.includes(p.name.toUpperCase()));
  if (byName?.node) return byName.node;
  if (spec.package && new RegExp(spec.package, 'i').test(part.footprint)) {
    const byNum = part.pads.find((p) => p.number === number);
    if (byNum?.node) return byNum.node;
  }
  return null;
}

/** Validate a catalog entry has all required declarative metadata */
export function validateEntry(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object') return ['entry must be an object'];
  if (typeof entry.id !== 'string' || !entry.id.trim()) errors.push('missing id');
  if (!Array.isArray(entry.names) || !entry.names.length || !entry.names.every((n) => typeof n === 'string' && n.length)) {
    errors.push('names must be a non-empty string array');
  } else {
    for (const n of entry.names) {
      try { new RegExp(n, 'i'); } catch (err) { errors.push(`invalid regex "${n}": ${err.message}`); }
    }
  }
  if (typeof entry.kind !== 'string' || !entry.kind.trim()) errors.push('missing kind');
  if (!entry.pins || typeof entry.pins !== 'object') errors.push('missing pins');
  if (!entry.model || typeof entry.model !== 'object') errors.push('missing model');
  if (!entry.limits || typeof entry.limits !== 'object') errors.push('missing limits');
  if (typeof entry.source !== 'string' || !entry.source.trim()) errors.push('missing source');
  if (typeof entry.licence !== 'string' || !entry.licence.trim()) errors.push('missing licence');
  if (!['Modeled', 'Smoke-tested', 'Hardware-compared'].includes(entry.confidence)) {
    errors.push(`invalid confidence "${entry.confidence}"`);
  }
  return errors;
}
