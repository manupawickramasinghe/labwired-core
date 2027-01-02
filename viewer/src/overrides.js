// Board overrides (<board>.labwired.json): validation, persistence, drop-in chip compatibility,
// and application to parsed KiCad boards and SPICE netlists.
import { C3, CHIPS, NO_CHIP, chipCalled, listOf, names as chipNames, oneOf } from './chips.js';
import { readValue } from './kicad-parts.js';

export const OVERRIDES_VERSION = 1;
const STORAGE_PREFIX = 'labwired:overrides:';
const TOP_KEYS = new Set(['version', 'chip', 'parts', 'supplies', 'models']);
const PART_KEYS = new Set(['value', 'model', 'fitted', 'wiper', 'closed']);
const MODEL_KEYS = new Set(['name', 'text']);
const MODEL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.\-]*$/;
const SPICE_DEF_RE = /^\s*\.(subckt|model)\b/im;
const GROUND_RE = /^(0|gnd|ground)$/i;
const OTHER_CHIP_RE = /ESP-?(01|07|12)|ESP8266|ESP32|STM32|CH32|GD32|RP2040|RP2350|NRF5|ATMEGA|ATTINY/i;

/** Drop-in / pin-compatible chip groups (by chip id in chips.js). */
const COMPATIBLE_GROUPS = [
  ['stm32f103c8', 'ch32v203c8'],
  ['stm32f401cc', 'stm32f401ce'],
];

/** Generic or bare chip labels that map to suggested runnable chips. */
const BARE_ALIASES = [
  { match: /^stm32[-_ ]?bare$/i, suggest: ['stm32f103c8'] },
  { match: /^stm32f103(?:[-_ ]?(?:bare|c[468b]|r[468b]|t[46]))?$/i, suggest: ['stm32f103c8'] },
];

const byId = (id) => CHIPS.find((c) => c.id === id);
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const cleanRef = (ref) => String(ref).replace(/\W/g, '_');

/** Returns true when a filename is a `.labwired.json` overrides file. */
export const isOverridesFile = (name) => /\.labwired\.json$/i.test(String(name ?? ''));

/** Builds the canonical `<board>.labwired.json` filename for a board or circuit name. */
export function overridesFileName(boardName = 'board') {
  const base = String(boardName)
    .split(/[\\/]/)
    .at(-1)
    .replace(/\.labwired\.json$/i, '')
    .replace(/\.(kicad_pcb|cir|ckt|net|sp|spi|spice)$/i, '')
    .trim();
  return `${base || 'board'}.labwired.json`;
}

/** Returns an empty version-1 overrides object. */
export const emptyOverrides = () => ({ version: OVERRIDES_VERSION });

/** Returns true if any override entry is active. */
export function hasOverrides(overrides) {
  if (!overrides || typeof overrides !== 'object') return false;
  if (overrides.chip) return true;
  if (overrides.parts && Object.keys(overrides.parts).length > 0) return true;
  if (overrides.supplies && Object.keys(overrides.supplies).length > 0) return true;
  if (Array.isArray(overrides.models) && overrides.models.length > 0) return true;
  return false;
}

/**
 * Returns compatible alternate chip definitions from `chips.js`.
 * Supports drop-in swaps (e.g. `CH32V203C8` <-> `STM32F103C8`) and bare-family suggestions
 * (e.g. `STM32-BARE` -> `STM32F103C8`).
 */
export function compatibleChips(chipOrName) {
  if (!chipOrName) return [];
  const rawName = typeof chipOrName === 'string'
    ? chipOrName.trim()
    : String(chipOrName.id ?? chipOrName.name ?? '').trim();
  if (!rawName) return [];

  const exact = typeof chipOrName === 'string'
    ? CHIPS.find((c) => c.id.toLowerCase() === rawName.toLowerCase() || c.name.toLowerCase() === rawName.toLowerCase())
    : byId(chipOrName.id);

  if (!exact) {
    for (const alias of BARE_ALIASES) {
      if (alias.match.test(rawName)) {
        return alias.suggest.map(byId).filter(Boolean);
      }
    }
  }

  const chip = exact ?? (typeof chipOrName === 'string' ? chipCalled(rawName) : (chipOrName.name ? chipCalled(chipOrName.name) : undefined));
  if (!chip || chip === NO_CHIP) return [];

  const found = [];
  for (const group of COMPATIBLE_GROUPS) {
    if (!group.includes(chip.id)) continue;
    for (const id of group) {
      if (id === chip.id) continue;
      const alt = byId(id);
      if (alt && !found.includes(alt)) found.push(alt);
    }
  }
  return found;
}

/**
 * Returns a helpful suggestion message when `firmwareChip` differs from `wantedChip`
 * but is pin/drop-in compatible, or `null` otherwise.
 */
export function compatibilityHint(wantedChip, firmwareChip) {
  if (!wantedChip || !firmwareChip || wantedChip.id === firmwareChip.id) return null;
  const alts = compatibleChips(wantedChip);
  if (!alts.some((c) => c.id === firmwareChip.id)) return null;
  return `This firmware targets ${oneOf(firmwareChip)}, which is pin-compatible with ${oneOf(wantedChip)}. Set "chip": "${firmwareChip.name}" in a .labwired.json override or the Overrides panel to swap chips.`;
}

/**
 * Scans board parts for an unrecognized bare chip label (like `STM32-BARE`) that has
 * a compatible runnable suggestion. Returns `{ ref, value, suggestions }` or `null`.
 */
export function bareChipSuggestion(board) {
  for (const part of board?.parts ?? []) {
    if (part.dnp) continue;
    const label = String(part.value ?? '').trim();
    if (!label) continue;
    if (!BARE_ALIASES.some((a) => a.match.test(label))) continue;
    const suggestions = compatibleChips(label);
    if (suggestions.length) {
      return {
        ref: part.ref,
        value: label,
        suggestions,
        message: `${part.ref} (${label}) is a generic chip label. Compatible runnable chip: ${listOf(suggestions.map((c) => c.name))}. Set "chip": "${suggestions[0].name}" in a .labwired.json override or the Overrides panel.`,
      };
    }
  }
  return null;
}

/**
 * Validates and normalizes a parsed `<board>.labwired.json` value.
 * Returns `{ ok: true, overrides }` or `{ ok: false, errors }`.
 */
export function validateOverrides(raw) {
  const errors = [];
  if (!isPlainObject(raw)) {
    return { ok: false, errors: ['Overrides must be a JSON object.'] };
  }
  for (const key of Object.keys(raw)) {
    if (!TOP_KEYS.has(key)) errors.push(`Unknown top-level field "${key}".`);
  }
  if (raw.version !== OVERRIDES_VERSION) {
    errors.push(`"version" must be ${OVERRIDES_VERSION}, got ${JSON.stringify(raw.version)}.`);
  }

  const out = { version: OVERRIDES_VERSION };

  if (raw.chip !== undefined) {
    if (typeof raw.chip !== 'string' || !raw.chip.trim()) {
      errors.push('"chip" must be a non-empty string.');
    } else {
      const chip = chipCalled(raw.chip.trim());
      if (!chip) {
        errors.push(`Unknown chip "${raw.chip}". Supported chips: ${listOf([...chipNames, 'none'])}.`);
      } else {
        out.chip = chip === NO_CHIP ? 'none' : chip.name;
      }
    }
  }

  if (raw.parts !== undefined) {
    if (!isPlainObject(raw.parts)) {
      errors.push('"parts" must be an object mapping reference designators to override objects.');
    } else {
      const parts = {};
      for (const [ref, entry] of Object.entries(raw.parts)) {
        const refTrim = ref.trim();
        if (!refTrim) {
          errors.push('Part reference key in "parts" cannot be empty.');
          continue;
        }
        if (!isPlainObject(entry)) {
          errors.push(`parts.${refTrim} must be an object.`);
          continue;
        }
        for (const k of Object.keys(entry)) {
          if (!PART_KEYS.has(k)) errors.push(`parts.${refTrim} has unknown field "${k}".`);
        }
        const norm = {};
        if (entry.value !== undefined) {
          if (typeof entry.value === 'number') {
            if (!Number.isFinite(entry.value) || entry.value < 0) {
              errors.push(`parts.${refTrim}.value must be a finite non-negative number or non-empty string.`);
            } else {
              norm.value = entry.value;
            }
          } else if (typeof entry.value === 'string' && entry.value.trim()) {
            norm.value = entry.value.trim();
          } else {
            errors.push(`parts.${refTrim}.value must be a non-empty string or non-negative number.`);
          }
        }
        if (entry.model !== undefined) {
          if (typeof entry.model !== 'string' || !entry.model.trim()) {
            errors.push(`parts.${refTrim}.model must be a non-empty string.`);
          } else {
            norm.model = entry.model.trim();
          }
        }
        if (entry.fitted !== undefined) {
          if (typeof entry.fitted !== 'boolean') {
            errors.push(`parts.${refTrim}.fitted must be a boolean.`);
          } else {
            norm.fitted = entry.fitted;
          }
        }
        if (entry.wiper !== undefined) {
          if (typeof entry.wiper !== 'number' || !Number.isFinite(entry.wiper) || entry.wiper < 0 || entry.wiper > 1) {
            errors.push(`parts.${refTrim}.wiper must be a number between 0 and 1.`);
          } else {
            norm.wiper = entry.wiper;
          }
        }
        if (entry.closed !== undefined) {
          if (typeof entry.closed !== 'boolean') {
            errors.push(`parts.${refTrim}.closed must be a boolean.`);
          } else {
            norm.closed = entry.closed;
          }
        }
        if (Object.keys(norm).length > 0) parts[refTrim] = norm;
      }
      if (Object.keys(parts).length > 0) out.parts = parts;
    }
  }

  if (raw.supplies !== undefined) {
    if (!isPlainObject(raw.supplies)) {
      errors.push('"supplies" must be an object mapping net names to voltages.');
    } else {
      const supplies = {};
      for (const [net, volts] of Object.entries(raw.supplies)) {
        const netTrim = net.trim();
        if (!netTrim) {
          errors.push('Net name key in "supplies" cannot be empty.');
          continue;
        }
        if (typeof volts !== 'number' || !Number.isFinite(volts)) {
          errors.push(`supplies.${netTrim} must be a finite number (volts).`);
          continue;
        }
        supplies[netTrim] = volts;
      }
      if (Object.keys(supplies).length > 0) out.supplies = supplies;
    }
  }

  if (raw.models !== undefined) {
    if (!Array.isArray(raw.models)) {
      errors.push('"models" must be an array of { name, text } objects.');
    } else {
      const seen = new Set();
      const models = [];
      raw.models.forEach((m, i) => {
        if (!isPlainObject(m)) {
          errors.push(`models[${i}] must be an object with "name" and "text".`);
          return;
        }
        for (const k of Object.keys(m)) {
          if (!MODEL_KEYS.has(k)) errors.push(`models[${i}] has unknown field "${k}".`);
        }
        if (typeof m.name !== 'string' || !MODEL_NAME_RE.test(m.name.trim())) {
          errors.push(`models[${i}].name must be a valid model identifier.`);
        } else {
          const lower = m.name.trim().toLowerCase();
          if (seen.has(lower)) errors.push(`models[${i}].name "${m.name}" is duplicated.`);
          seen.add(lower);
        }
        if (typeof m.text !== 'string' || !m.text.trim()) {
          errors.push(`models[${i}].text must be a non-empty SPICE .subckt or .model definition.`);
        } else if (!SPICE_DEF_RE.test(m.text)) {
          errors.push(`models[${i}].text must contain a .subckt or .model definition.`);
        }
        if (typeof m.name === 'string' && MODEL_NAME_RE.test(m.name.trim()) && typeof m.text === 'string' && SPICE_DEF_RE.test(m.text)) {
          models.push({ name: m.name.trim(), text: m.text.trim() });
        }
      });
      if (models.length > 0) out.models = models;
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, overrides: out };
}

/** Parses and validates JSON text for `<board>.labwired.json`. Throws an Error on failure. */
export function parseOverrides(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText));
  } catch (error) {
    throw new Error(`Invalid overrides JSON: ${error.message}`);
  }
  const res = validateOverrides(parsed);
  if (!res.ok) throw new Error(`Invalid overrides: ${res.errors.join(' ')}`);
  return res.overrides;
}

/** Validates and serializes overrides to formatted JSON text. Throws an Error on invalid input. */
export function serializeOverrides(overrides) {
  const res = validateOverrides(overrides);
  if (!res.ok) throw new Error(`Invalid overrides: ${res.errors.join(' ')}`);
  return `${JSON.stringify(res.overrides, null, 2)}\n`;
}

/** Merges a partial patch into existing overrides (`null` removes a field/entry). Validates result. */
export function mergeOverrides(base, patch) {
  const next = {
    version: OVERRIDES_VERSION,
    ...(base?.chip ? { chip: base.chip } : {}),
    ...(base?.parts ? { parts: structuredClone(base.parts) } : {}),
    ...(base?.supplies ? { supplies: { ...base.supplies } } : {}),
    ...(base?.models ? { models: base.models.map((m) => ({ ...m })) } : {}),
  };
  if (patch && typeof patch === 'object') {
    if ('chip' in patch) {
      if (patch.chip === null || patch.chip === undefined || patch.chip === '') delete next.chip;
      else next.chip = patch.chip;
    }
    if (patch.parts && isPlainObject(patch.parts)) {
      const parts = next.parts ?? {};
      for (const [ref, spec] of Object.entries(patch.parts)) {
        if (spec === null) {
          delete parts[ref];
          continue;
        }
        const entry = { ...(parts[ref] ?? {}) };
        for (const [k, v] of Object.entries(spec)) {
          if (v === null || v === undefined) delete entry[k];
          else entry[k] = v;
        }
        if (Object.keys(entry).length > 0) parts[ref] = entry;
        else delete parts[ref];
      }
      if (Object.keys(parts).length > 0) next.parts = parts;
      else delete next.parts;
    }
    if (patch.supplies && isPlainObject(patch.supplies)) {
      const supplies = next.supplies ?? {};
      for (const [net, volts] of Object.entries(patch.supplies)) {
        if (volts === null || volts === undefined) delete supplies[net];
        else supplies[net] = volts;
      }
      if (Object.keys(supplies).length > 0) next.supplies = supplies;
      else delete next.supplies;
    }
    if (Array.isArray(patch.models)) {
      const models = [...(next.models ?? [])];
      for (const item of patch.models) {
        if (!item?.name) continue;
        const idx = models.findIndex((m) => m.name.toLowerCase() === item.name.toLowerCase());
        if (item.text === null || item.text === undefined) {
          if (idx !== -1) models.splice(idx, 1);
        } else if (idx !== -1) {
          models[idx] = { name: item.name, text: item.text };
        } else {
          models.push({ name: item.name, text: item.text });
        }
      }
      if (models.length > 0) next.models = models;
      else delete next.models;
    }
  }
  const res = validateOverrides(next);
  if (!res.ok) throw new Error(`Invalid overrides: ${res.errors.join(' ')}`);
  return res.overrides;
}

const defaultStore = () => {
  try { return typeof localStorage !== 'undefined' ? localStorage : undefined; } catch { return undefined; }
};

export const storageKeyFor = (boardKey) => `${STORAGE_PREFIX}${String(boardKey ?? 'board').toLowerCase()}`;

/** Loads saved overrides for `boardKey` from storage, or returns `null`. */
export function loadOverrides(boardKey, store = defaultStore()) {
  if (!store || !boardKey) return null;
  try {
    const raw = store.getItem(storageKeyFor(boardKey));
    if (!raw) return null;
    return parseOverrides(raw);
  } catch {
    return null;
  }
}

/** Validates and saves overrides for `boardKey` to storage (removes key if empty). */
export function saveOverrides(boardKey, overrides, store = defaultStore()) {
  const res = validateOverrides(overrides);
  if (!res.ok) throw new Error(`Invalid overrides: ${res.errors.join(' ')}`);
  if (store && boardKey) {
    try {
      if (hasOverrides(res.overrides)) store.setItem(storageKeyFor(boardKey), JSON.stringify(res.overrides));
      else store.removeItem(storageKeyFor(boardKey));
    } catch { /* ignore storage quota or privacy-mode errors */ }
  }
  return res.overrides;
}

/** Removes saved overrides for `boardKey` from storage. */
export function clearOverrides(boardKey, store = defaultStore()) {
  if (!store || !boardKey) return;
  try { store.removeItem(storageKeyFor(boardKey)); } catch { /* ignore */ }
}

/**
 * Returns a new board object with `overrides` applied to its parts (value, dnp/fitted, model, chip).
 * Does not mutate the input `board`.
 */
export function applyOverridesToBoard(board, overrides) {
  if (!board || !hasOverrides(overrides)) return board;
  const partMap = new Map(Object.entries(overrides.parts ?? {}).map(([ref, spec]) => [ref.toLowerCase(), spec]));
  const chipOverride = overrides.chip ? chipCalled(overrides.chip) : undefined;
  let chipReplaced = false;

  const parts = board.parts.map((part) => {
    let next = part;
    const spec = partMap.get(part.ref.toLowerCase());
    if (spec) {
      next = { ...next, fields: { ...next.fields } };
      if (spec.fitted === false) next.dnp = true;
      else if (spec.fitted === true) next.dnp = false;
      if (spec.closed === true) next.dnp = false;
      if (spec.value !== undefined) next.value = String(spec.value);
      if (spec.model !== undefined) {
        next.fields.MPN = spec.model;
        next.fields.Spice_Model = spec.model;
      }
    }
    if (chipOverride && chipOverride !== NO_CHIP && !chipReplaced && !next.dnp) {
      const label = `${next.value ?? ''} ${next.fields?.MPN ?? ''}`;
      const isCandidate = /^[UMA]/i.test(next.ref) && (OTHER_CHIP_RE.test(label) || BARE_ALIASES.some((a) => a.match.test(String(next.value ?? '').trim())));
      if (isCandidate) {
        next = { ...next, value: chipOverride.name, fields: { ...next.fields } };
        chipReplaced = true;
      }
    }
    return next;
  });

  return { ...board, parts };
}

/** Returns the circuit element line indices belonging to `ref`. */
function matchingLines(lines, ref, made) {
  const refLower = ref.toLowerCase();
  const known = made?.get(ref) ?? [...(made?.entries?.() ?? [])].find(([k]) => k.toLowerCase() === refLower)?.[1];
  const wanted = known ? new Set(known.map((n) => n.toLowerCase())) : null;
  const prefixed = !wanted ? new Set(['x', 'r', 's', 'd', 'q', 'm'].map((p) => `${p}${refLower}`)) : null;
  const idxs = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('*') || trimmed.startsWith('.') || trimmed.startsWith('+')) continue;
    const first = trimmed.split(/\s+/)[0].toLowerCase();
    if (wanted ? wanted.has(first) : (first === refLower || first.startsWith(`${refLower}_`) || prefixed.has(first))) idxs.push(i);
  }
  return idxs;
}

function insertBeforeEnd(lines, additions) {
  if (!additions.length) return lines;
  const endIdx = lines.findLastIndex((l) => /^\.end\b/i.test(l.trim()));
  if (endIdx === -1) return [...lines, ...additions];
  return [...lines.slice(0, endIdx), ...additions, ...lines.slice(endIdx)];
}

function replaceValueToken(line, value) {
  const tokens = line.trim().split(/\s+/);
  const letter = tokens[0][0].toUpperCase();
  if (/^[RCLVI]$/.test(letter) && tokens.length >= 4) {
    let next = String(value);
    if (/^[RCL]$/.test(letter) && (/\d[fpnuµμmkKMGR]\d/.test(next) || /M$/i.test(next) && !/meg$/i.test(next))) {
      const parsed = readValue(next);
      if (parsed !== null) next = String(parsed);
    }
    tokens[3] = next;
    return tokens.join(' ');
  }
  return line;
}

function replaceModelToken(line, model) {
  const tokens = line.trim().split(/\s+/);
  const letter = tokens[0][0].toUpperCase();
  if (/^[DQJM]$/.test(letter)) {
    const idx = tokens.findLastIndex((t) => !t.includes('='));
    if (idx >= 3) tokens[idx] = model;
    return tokens.join(' ');
  }
  if (letter === 'X') {
    const idx = tokens.findLastIndex((t) => !t.includes('='));
    if (idx >= 2) tokens[idx] = model;
    return tokens.join(' ');
  }
  return line;
}

function padNodesOf(board, nodes, ref) {
  const part = board?.parts?.find((p) => p.ref.toLowerCase() === ref.toLowerCase());
  if (!part) return null;
  const mapped = part.pads.map((pad) => nodes?.[pad.net]).filter(Boolean);
  return { part, mapped };
}

function resolveNode(net, nodes) {
  if (GROUND_RE.test(net)) return '0';
  if (nodes) {
    const hit = Object.keys(nodes).find((k) => k.toLowerCase() === net.toLowerCase() || k.replace(/^\//, '').toLowerCase() === net.toLowerCase());
    if (hit) return nodes[hit];
  }
  return net;
}

/**
 * Applies `overrides` to a SPICE netlist string.
 * Supports `chip`, `models` (.subckt/.model injection), `parts` (`fitted`, `value`, `model`, `wiper`, `closed`),
 * and `supplies` (voltage overrides or injected V sources).
 */
export function applyOverridesToCircuit(text, overrides, { board, made, nodes } = {}) {
  if (!text || !hasOverrides(overrides)) return text;
  let lines = String(text).split(/\r?\n/);

  // 1. Chip override
  if (overrides.chip) {
    const chip = chipCalled(overrides.chip);
    const chipName = chip === NO_CHIP ? 'none' : chip.name;
    const chipIdx = lines.findIndex((l) => /^\*\s*chip\s+/i.test(l.trim()));
    if (chipIdx !== -1) {
      lines[chipIdx] = `* chip ${chipName}`;
    } else if (chip !== C3 || overrides.chip) {
      const firstCode = lines.findIndex((l) => l.trim() && !/^\*/.test(l.trim()));
      const insertAt = firstCode === -1 ? lines.length : firstCode;
      lines.splice(insertAt, 0, `* chip ${chipName}`);
    }
    if (chip === NO_CHIP) {
      lines = lines.map((l) => (/^\*\s*pin\s+/i.test(l.trim()) ? `* [override: chip none] ${l}` : l));
    }
  }

  // 2. Part overrides
  const modelMap = new Map((overrides.models ?? []).map((m) => [m.name.toLowerCase(), m]));
  const extraLines = [];
  for (const [ref, spec] of Object.entries(overrides.parts ?? {})) {
    const idxs = matchingLines(lines, ref, made);

    if (spec.fitted === false) {
      for (const idx of idxs) lines[idx] = `* [override: ${ref} not fitted] ${lines[idx]}`;
      continue;
    }

    if (spec.closed !== undefined) {
      const ohms = spec.closed ? '0.01' : '1e12';
      if (idxs.length > 0) {
        const tokens = lines[idxs[0]].trim().split(/\s+/);
        const letter = tokens[0][0].toUpperCase();
        if (letter === 'S' && tokens.length >= 3) {
          lines[idxs[0]] = `R${cleanRef(ref)} ${tokens[1]} ${tokens[2]} ${ohms}`;
        } else if (letter === 'R' && tokens.length >= 4) {
          lines[idxs[0]] = replaceValueToken(lines[idxs[0]], ohms);
        } else {
          lines[idxs[0]] = `R${cleanRef(ref)} ${tokens[1]} ${tokens[2]} ${ohms}`;
        }
        for (const extra of idxs.slice(1)) lines[extra] = `* [override: ${ref} ${spec.closed ? 'closed' : 'open'}] ${lines[extra]}`;
        lines.splice(idxs[0], 0, `* [override: ${ref} ${spec.closed ? 'closed' : 'open'}]`);
      } else {
        const info = padNodesOf(board, nodes, ref);
        if (info && info.mapped.length >= 2) {
          extraLines.push(`* [override: ${ref} ${spec.closed ? 'closed' : 'open'}]`);
          extraLines.push(`R${cleanRef(ref)} ${info.mapped[0]} ${info.mapped[1]} ${ohms}`);
        }
      }
      continue;
    }

    if (spec.wiper !== undefined) {
      const w = spec.wiper;
      const xIdx = idxs.find((i) => /^X/i.test(lines[i].trim()));
      if (xIdx !== undefined) {
        const line = lines[xIdx].trim();
        if (/\bwiper=[^\s]+/i.test(line)) lines[xIdx] = line.replace(/\bwiper=[^\s]+/i, `wiper=${w}`);
        else lines[xIdx] = `${line} wiper=${w}`;
      } else {
        const info = padNodesOf(board, nodes, ref);
        const total = (spec.value !== undefined ? readValue(String(spec.value)) : null)
          ?? (info?.part?.value ? readValue(info.part.value) : null)
          ?? 10_000;
        if (info && info.mapped.length >= 3) {
          for (const idx of idxs) lines[idx] = `* [override: ${ref} wiper=${w}] ${lines[idx]}`;
          const rA = Number(Math.max(0.001, total * w).toPrecision(6));
          const rB = Number(Math.max(0.001, total * (1 - w)).toPrecision(6));
          extraLines.push(`* [override: ${ref} wiper=${w}]`);
          extraLines.push(`R${cleanRef(ref)}_A ${info.mapped[0]} ${info.mapped[1]} ${rA}`);
          extraLines.push(`R${cleanRef(ref)}_B ${info.mapped[1]} ${info.mapped[2]} ${rB}`);
        } else if (idxs.length > 0 && /^R/i.test(lines[idxs[0]].trim())) {
          const r = Number(Math.max(0.001, total * w).toPrecision(6));
          lines[idxs[0]] = replaceValueToken(lines[idxs[0]], r);
        }
      }
    } else if (spec.value !== undefined) {
      for (const idx of idxs) lines[idx] = replaceValueToken(lines[idx], spec.value);
    }

    if (spec.model !== undefined) {
      if (idxs.length > 0) {
        lines[idxs[0]] = replaceModelToken(lines[idxs[0]], spec.model);
      } else {
        const info = padNodesOf(board, nodes, ref);
        if (info && info.mapped.length >= 2) {
          const customDef = modelMap.get(spec.model.toLowerCase());
          const isSubckt = customDef ? /^\s*\.subckt\b/im.test(customDef.text) : false;
          const prefix = isSubckt ? 'X' : (/^[DQJM]/i.test(ref) ? ref[0].toUpperCase() : 'X');
          extraLines.push(`* [override: ${ref} model=${spec.model}]`);
          extraLines.push(`${prefix}${cleanRef(ref)} ${info.mapped.join(' ')} ${spec.model}`);
        }
      }
    }
  }

  // 3. Supply overrides
  for (const [net, volts] of Object.entries(overrides.supplies ?? {})) {
    const node = resolveNode(net, nodes);
    const nodeLower = node.toLowerCase();
    const nodeSlug = String(node).replace(/^[^\w]+/, '').replace(/\W/g, '_') || 'rail';
    let replaced = false;
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!/^V/i.test(trimmed)) continue;
      const tokens = trimmed.split(/\s+/);
      if (tokens.length >= 4 && tokens[1].toLowerCase() === nodeLower && GROUND_RE.test(tokens[2])) {
        const valIdx = /^dc$/i.test(tokens[3]) && tokens.length >= 5 ? 4 : 3;
        tokens[valIdx] = String(volts);
        lines[i] = tokens.join(' ');
        replaced = true;
        break;
      }
    }
    if (!replaced) {
      // Un-comment a placeholder supply if one exists for this node
      const placeholder = lines.findIndex((l) => new RegExp(`^\\*\\s*Vfeed_${cleanRef(node)}\\s+\\S+\\s+0\\s+\\?`, 'i').test(l.trim()));
      if (placeholder !== -1) {
        lines[placeholder] = `Vfeed_${cleanRef(node)} ${node} 0 ${volts}`;
      } else {
        extraLines.push(`* [override: supply ${net} = ${volts} V]`);
        extraLines.push(`Vovr_${nodeSlug} ${node} 0 ${volts}`);
      }
    }
  }

  // 4. Custom SPICE models / subcircuits
  for (const model of overrides.models ?? []) {
    const alreadyPresent = lines.some((l) => new RegExp(`^\\.(subckt|model)\\s+${model.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(l.trim()));
    if (!alreadyPresent) {
      extraLines.push(`* [override: model ${model.name}]`);
      extraLines.push(...model.text.split(/\r?\n/));
    }
  }

  lines = insertBeforeEnd(lines, extraLines);
  return lines.join('\n');
}

/** Human-readable summary lines of active overrides. */
export function applyOverridesSummary(overrides) {
  if (!hasOverrides(overrides)) return [];
  const items = [];
  if (overrides.chip) items.push(`chip=${overrides.chip}`);
  for (const [ref, spec] of Object.entries(overrides.parts ?? {})) {
    const attrs = Object.entries(spec).map(([k, v]) => `${k}=${v}`).join(', ');
    items.push(`${ref}(${attrs})`);
  }
  for (const [net, volts] of Object.entries(overrides.supplies ?? {})) {
    items.push(`${net}=${volts}V`);
  }
  for (const m of overrides.models ?? []) {
    items.push(`model:${m.name}`);
  }
  return items;
}
