// Reads pin names and electrical types from KiCad schematics (.kicad_sch) and their hierarchical sub-sheets.
import { all, one, parse } from './sexpr.js';

const NOT_A_SCHEMATIC = 'This is not a whole KiCad schematic file.';
const MAX_SHEETS = 64;

const cleanName = (name) => {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  return !trimmed || trimmed === '~' ? null : trimmed;
};

const propsOf = (node) => Object.fromEntries(all(node, 'property').map(([, name, value]) => [name, value]));

/** Resolve a KiCad Sheetfile path relative to fromPath (POSIX-style, browser-safe). Returns null if invalid or climbs above root. */
export function resolveSheetPath(fromPath, sheetFile) {
  if (!sheetFile || /^[a-zA-Z]:|^[/\\]/.test(sheetFile)) return null;
  const isAbs = fromPath.startsWith('/');
  const dir = fromPath.replace(/\\/g, '/').split('/').slice(0, -1);
  const parts = [...dir, ...sheetFile.replace(/\\/g, '/').split('/')];
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
    } else {
      out.push(part);
    }
  }
  if (!out.length) return null;
  return (isAbs ? '/' : '') + out.join('/');
}

/** 'dir/board.kicad_pcb' -> 'dir/board.kicad_sch', or null if not a .kicad_pcb path */
export const siblingSchematic = (boardPath) => (/\.kicad_pcb$/i.test(boardPath) ? boardPath.replace(/\.kicad_pcb$/i, '.kicad_sch') : null);

/** Collect pins from a lib_symbol node (and its multi-unit sub-symbol children) */
function ownPinsOf(symbol) {
  const pins = new Map();
  const addFrom = (node, alternate) => {
    for (const pin of all(node, 'pin')) {
      const number = one(pin, 'number')[1];
      if (!number) continue;
      if (alternate && pins.has(number)) continue;
      const type = typeof pin[1] === 'string' ? pin[1] : null;
      const name = cleanName(one(pin, 'name')[1]);
      const prev = pins.get(number);
      if (!prev) pins.set(number, { name, type });
      else if (!prev.name && name) pins.set(number, { name, type: prev.type ?? type });
    }
  };
  addFrom(symbol, false);
  const subs = all(symbol, 'symbol');
  const styleOf = (sub) => /_\d+_(\d+)$/.exec(sub[1] ?? '')?.[1] ?? '0';
  for (const sub of subs) if (styleOf(sub) !== '2') addFrom(sub, false);
  for (const sub of subs) if (styleOf(sub) === '2') addFrom(sub, true);
  return pins;
}

/** Resolve all library symbols including (extends "Base") inheritance */
function readLibSymbols(root) {
  const raw = new Map();
  for (const sym of all(one(root, 'lib_symbols'), 'symbol')) {
    const id = sym[1];
    if (typeof id !== 'string') continue;
    raw.set(id, { extends: one(sym, 'extends')[1] ?? null, pins: ownPinsOf(sym) });
  }
  const resolved = new Map();
  const resolve = (id, seen = new Set()) => {
    if (resolved.has(id)) return resolved.get(id);
    const entry = raw.get(id);
    if (!entry || seen.has(id)) return new Map();
    const nextSeen = new Set(seen).add(id);
    const merged = new Map();
    if (entry.extends) {
      const lib = id.includes(':') ? id.slice(0, id.lastIndexOf(':')) : '';
      const baseId = lib && raw.has(`${lib}:${entry.extends}`) ? `${lib}:${entry.extends}` : entry.extends;
      for (const [num, info] of resolve(baseId, nextSeen)) merged.set(num, info);
    }
    for (const [num, info] of entry.pins) {
      const prev = merged.get(num);
      merged.set(num, !prev ? info : { name: info.name ?? prev.name, type: info.type ?? prev.type });
    }
    resolved.set(id, merged);
    return merged;
  };
  for (const id of raw.keys()) resolve(id);
  return resolved;
}

/** References of a placed symbol instance: hierarchical (instances ...) if present, else its Reference property */
function refsOf(sym) {
  const found = new Set();
  for (const project of all(one(sym, 'instances'), 'project')) {
    for (const path of all(project, 'path')) {
      const ref = one(path, 'reference')[1];
      if (ref && !ref.startsWith('#')) found.add(ref);
    }
  }
  if (!found.size) {
    const ref = propsOf(sym).Reference;
    if (ref && !ref.startsWith('#')) found.add(ref);
  }
  return [...found];
}

function mergePinMaps(target, source, file) {
  for (const [ref, pins] of source) {
    let dest = target.get(ref);
    if (!dest) {
      dest = new Map();
      target.set(ref, dest);
    }
    for (const [num, info] of pins) {
      const prev = dest.get(num);
      const withFile = file ? { ...info, file } : info;
      if (!prev) dest.set(num, withFile);
      else if (!prev.name && info.name) dest.set(num, { name: info.name, type: prev.type ?? info.type, ...(file ? { file } : prev.file ? { file: prev.file } : {}) });
      else if (!prev.type && info.type) dest.set(num, { ...prev, type: info.type });
    }
  }
}

/**
 * Parse one .kicad_sch file -> { pins: Map<ref, Map<pinNumber, { name, type }>>, sheets: [sheetfile] }
 */
export function parseSchematic(text) {
  const root = /^\uFEFF?\s*\(kicad_sch\b/.test(text) ? parse(text) : null;
  if (!root) throw new Error(NOT_A_SCHEMATIC);
  const libs = readLibSymbols(root);
  const pins = new Map();
  for (const sym of all(root, 'symbol')) {
    const libName = one(sym, 'lib_name')[1];
    const libId = one(sym, 'lib_id')[1];
    const symPins = libs.get(libName) ?? libs.get(libId);
    if (!symPins?.size) continue;
    for (const ref of refsOf(sym)) {
      let dest = pins.get(ref);
      if (!dest) {
        dest = new Map();
        pins.set(ref, dest);
      }
      for (const [num, info] of symPins) {
        const prev = dest.get(num);
        if (!prev) dest.set(num, info);
        else if (!prev.name && info.name) dest.set(num, { name: info.name, type: prev.type ?? info.type });
        else if (!prev.type && info.type) dest.set(num, { name: prev.name, type: info.type });
      }
    }
  }
  const sheets = all(root, 'sheet').map((sheet) => propsOf(sheet).Sheetfile).filter(Boolean);
  return { pins, sheets };
}

/**
 * Read a schematic and its hierarchical sub-sheets synchronously.
 * readText(path) -> string. -> { pins, files: [loaded], skipped: [{ file, why }] }
 */
export function readSchematicTreeSync(entryPath, readText, { maxSheets = MAX_SHEETS } = {}) {
  const pins = new Map();
  const files = [];
  const skipped = [];
  const visited = new Set();
  const queue = [entryPath];
  while (queue.length && files.length < maxSheets) {
    const path = queue.shift();
    const key = path.toLowerCase();
    if (visited.has(key)) continue;
    visited.add(key);
    let parsed;
    try {
      parsed = parseSchematic(readText(path));
    } catch (error) {
      skipped.push({ file: path, why: error.message });
      continue;
    }
    files.push(path);
    mergePinMaps(pins, parsed.pins, path);
    for (const sheet of parsed.sheets) {
      const next = resolveSheetPath(path, sheet);
      if (!next) skipped.push({ file: sheet, why: 'path outside schematic folder' });
      else if (!visited.has(next.toLowerCase())) queue.push(next);
    }
  }
  return { pins, files, skipped };
}

/**
 * Read a schematic and its hierarchical sub-sheets asynchronously.
 * readText(path) -> Promise<string>. -> Promise<{ pins, files: [loaded], skipped: [{ file, why }] }>
 */
export async function readSchematicTree(entryPath, readText, { maxSheets = MAX_SHEETS } = {}) {
  const pins = new Map();
  const files = [];
  const skipped = [];
  const visited = new Set();
  const queue = [entryPath];
  while (queue.length && files.length < maxSheets) {
    const path = queue.shift();
    const key = path.toLowerCase();
    if (visited.has(key)) continue;
    visited.add(key);
    let parsed;
    try {
      parsed = parseSchematic(await readText(path));
    } catch (error) {
      skipped.push({ file: path, why: error.message });
      continue;
    }
    files.push(path);
    mergePinMaps(pins, parsed.pins, path);
    for (const sheet of parsed.sheets) {
      const next = resolveSheetPath(path, sheet);
      if (!next) skipped.push({ file: sheet, why: 'path outside schematic folder' });
      else if (!visited.has(next.toLowerCase())) queue.push(next);
    }
  }
  return { pins, files, skipped };
}

/**
 * Fill missing pad.name values on a readBoard() result from schematic pin maps.
 * Board file names always win when present. Never mutates the original board.
 * -> { board, filled, parts: [ref], sources: [file], skipped: [{ file, why }] }
 */
export function applyPinNames(board, schPins, sources = [], skipped = []) {
  if (!schPins?.size) return { board, filled: 0, parts: [], sources: [], skipped };
  let filled = 0;
  const from = [];
  const usedSources = new Set();
  const parts = board.parts.map((part) => {
    const pins = schPins.get(part.ref);
    if (!pins) return part;
    let changed = false;
    const pads = part.pads.map((pad) => {
      const info = pins.get(String(pad.number));
      if (!info) return pad;
      const typeAdd = info.type && !pad.type ? { type: info.type } : null;
      if (pad.name) {
        if (!typeAdd) return pad;
        changed = true;
        return { ...pad, ...typeAdd };
      }
      if (!info.name) {
        if (!typeAdd) return pad;
        changed = true;
        return { ...pad, ...typeAdd };
      }
      changed = true;
      filled += 1;
      if (info.file) usedSources.add(info.file);
      return { ...pad, name: info.name, ...(typeAdd ?? {}) };
    });
    if (changed) from.push(part.ref);
    return changed ? { ...part, pads } : part;
  });
  return {
    board: filled || from.length ? { ...board, parts } : board,
    filled,
    parts: from,
    sources: filled ? (usedSources.size ? [...usedSources] : [...sources]) : [],
    skipped,
  };
}
