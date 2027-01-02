// Recognises older KiCad and foreign EDA files, and gives the external kicad-cli command to convert them.
// Pure module (works in browser and Node). KiCad is GPL-3.0 and is only ever invoked by the user or as a separate program.

const KICAD_5 = 20171130;
const HEAD_BYTES = 65536;
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export const EAGLE_ZONE_WARNING = 'Copper zones in converted Eagle boards are often unfilled; open in KiCad, press B, and save.';

const IMPORT_FORMAT_OF = {
  'eagle-brd': 'eagle',
  'altium-pcbdoc': 'altium',
  pads: 'pads',
  cadstar: 'cadstar',
  fabmaster: 'fabmaster',
  pcad: 'pcad',
  'solidworks-pcb': 'solidworks',
  'foreign-pcb': 'auto',
};

const UPGRADE_KINDS = new Set(['kicad5', 'kicad-legacy-brd']);

const quoted = (text) => (/^[\w./][\w./-]*$/.test(text) ? text : `'${String(text).replaceAll('\'', '\'\\\'\'')}'`);
const baseName = (name) => String(name ?? '').split(/[\\/]/).at(-1) ?? '';
const stemOf = (name) => baseName(name).replace(/\.[^.]*$/, '') || 'board';
const article = (label) => (/^[aeiou]/i.test(label) ? 'an' : 'a');

const hasOle2 = (bytes) => Boolean(bytes && bytes.length >= OLE2_MAGIC.length && OLE2_MAGIC.every((b, i) => bytes[i] === b));

function unpackHead(contentHead) {
  if (!contentHead) return { text: '', bytes: null };
  if (typeof contentHead === 'string') return { text: contentHead.replace(/^\uFEFF/, '').slice(0, HEAD_BYTES), bytes: null };
  const bytes = contentHead instanceof Uint8Array
    ? contentHead.subarray(0, HEAD_BYTES)
    : new Uint8Array(contentHead.buffer, contentHead.byteOffset, Math.min(contentHead.byteLength, HEAD_BYTES));
  // latin1 maps bytes 0x00-0xFF 1-to-1 so binary headers (OLE2, PCB 6.0 markers) stay searchable without replacement chars
  const text = new TextDecoder('latin1').decode(bytes).replace(/^\xef\xbb\xbf/, '');
  return { text, bytes };
}

/** True if text holds an unquoted s-expression `(module ...)` form (KiCad 5 footprints). */
function hasModuleToken(text) {
  const unquoted = text.replace(/"(?:\\.|[^"\\])*"/g, '""');
  return /\(\s*module(?:\s|$)/.test(unquoted);
}

function isKicad5(text) {
  if (!/^\s*\(kicad_pcb\b/.test(text)) return false;
  const version = /\(version\s+(\d+)\b/.exec(text);
  if (version && Number(version[1]) <= KICAD_5) return true;
  return hasModuleToken(text);
}

function makeFormat({ kind, label, inputName = '', outName = null, zoneWarning = null, tested = false }) {
  const inArg = inputName ? quoted(baseName(inputName)) : '<input>';
  const outArg = outName ? quoted(outName) : '<out.kicad_pcb>';
  let command = null;
  if (UPGRADE_KINDS.has(kind)) {
    // KiCad 10 `pcb upgrade` rewrites its input file in place (no -o flag), so copy first.
    command = `cp ${inArg} ${outArg} && kicad-cli pcb upgrade --force ${outArg}`;
  } else if (Object.hasOwn(IMPORT_FORMAT_OF, kind)) {
    const hint = IMPORT_FORMAT_OF[kind];
    const flag = hint && hint !== 'auto' ? ` --format ${hint}` : '';
    command = `kicad-cli pcb import${flag} -o ${outArg} ${inArg}`;
  }
  return { kind, label, command, zoneWarning, tested };
}

/**
 * Arg array for child_process spawn/execFile without a shell (matches KiCad 10.0.9 CLI).
 * For upgrade kinds, `kicad-cli pcb upgrade` modifies its argument in place, so callers MUST
 * copy inputPath to outputPath first; this returns `['pcb', 'upgrade', '--force', outputPath]`.
 * Returns null for schematics or unknown formats.
 */
export function convertArgs(formatOrKind, inputPath, outputPath) {
  const kind = typeof formatOrKind === 'string' ? formatOrKind : formatOrKind?.kind;
  if (UPGRADE_KINDS.has(kind)) return ['pcb', 'upgrade', '--force', outputPath];
  if (Object.hasOwn(IMPORT_FORMAT_OF, kind)) {
    const hint = IMPORT_FORMAT_OF[kind];
    return ['pcb', 'import', ...(hint && hint !== 'auto' ? ['--format', hint] : []), '-o', outputPath, inputPath];
  }
  return null;
}

export const isInPlaceUpgrade = (formatOrKind) => UPGRADE_KINDS.has(typeof formatOrKind === 'string' ? formatOrKind : formatOrKind?.kind);

/**
 * Detects older KiCad or foreign EDA formats from filename and/or file head.
 * Returns { kind, label, command, zoneWarning, tested } or null when not recognised
 * (modern KiCad 6+ boards, KiCad schematics, LTspice schematics, firmware, unknown files).
 */
export function detectEdaFormat(name = '', contentHead = '') {
  const file = baseName(name);
  const stem = stemOf(file);
  const { text, bytes } = unpackHead(contentHead);
  const ole2 = hasOle2(bytes);

  if (/^\s*\(kicad_sch\b/.test(text)) return null;
  if (/^\s*\(kicad_pcb\b/.test(text)) {
    if (!isKicad5(text)) return null;
    return makeFormat({ kind: 'kicad5', label: 'KiCad 5 board (.kicad_pcb)', inputName: file, outName: `${stem}.kicad10.kicad_pcb`, tested: true });
  }

  // Eagle XML board or schematic
  if (/<(?:!DOCTYPE\s+eagle\b|eagle\b)/i.test(text)) {
    const isSch = /<schematic\b/i.test(text) || (/\.sch$/i.test(file) && !/<board\b/i.test(text));
    if (isSch) return makeFormat({ kind: 'eagle-sch', label: 'Eagle schematic (.sch)', inputName: file, tested: false });
    return makeFormat({ kind: 'eagle-brd', label: 'Eagle PCB board (.brd)', inputName: file, outName: `${stem}.kicad_pcb`, zoneWarning: EAGLE_ZONE_WARNING, tested: false });
  }

  // Legacy KiCad (v4 or older) board/schematic
  if (/^\s*PCBNEW-BOARD\s+Version/im.test(text)) {
    return makeFormat({ kind: 'kicad-legacy-brd', label: 'Legacy KiCad board (.brd)', inputName: file, outName: `${stem}.kicad10.kicad_pcb`, tested: false });
  }
  if (/^\s*EESchema\s+Schematic\s+File/im.test(text)) {
    return makeFormat({ kind: 'kicad-legacy-sch', label: 'Legacy KiCad schematic (.sch)', inputName: file, tested: false });
  }

  // SolidWorks PCB shares OLE2/.PcbDoc heritage with Altium; check its marker before generic Altium
  if (/\.swpcb$/i.test(file) || /SolidWorks\s*PCB/i.test(text)) {
    return makeFormat({ kind: 'solidworks-pcb', label: 'SolidWorks PCB board (.PcbDoc/.swpcb)', inputName: file, outName: `${stem}.kicad_pcb`, tested: false });
  }

  // Altium Designer PCB and schematic
  if (/\.pcbdoc$/i.test(file) || (ole2 && /PCB\s+6\.0\s+Binary\s+File|Board6|Record=Board/i.test(text)) || /\|RECORD=Board\|/i.test(text)) {
    return makeFormat({ kind: 'altium-pcbdoc', label: 'Altium Designer PCB (.PcbDoc)', inputName: file, outName: `${stem}.kicad_pcb`, tested: false });
  }
  if (/\.schdoc$/i.test(file)) {
    return makeFormat({ kind: 'altium-schdoc', label: 'Altium Designer schematic (.SchDoc)', inputName: file, tested: false });
  }

  // Eagle binary/extension fallback
  if (/\.brd$/i.test(file)) {
    return makeFormat({ kind: 'eagle-brd', label: 'Eagle PCB board (.brd)', inputName: file, outName: `${stem}.kicad_pcb`, zoneWarning: EAGLE_ZONE_WARNING, tested: false });
  }
  if (/\.sch$/i.test(file)) {
    return makeFormat({ kind: 'eagle-sch', label: 'Eagle schematic (.sch)', inputName: file, tested: false });
  }

  // P-CAD, Fabmaster, CADSTAR, PADS
  if (/\.pcad$/i.test(file) || /^\s*(?:ACCEL_ASCII|P-CAD\b)/m.test(text)) {
    return makeFormat({ kind: 'pcad', label: 'P-CAD board (.pcb)', inputName: file, outName: `${stem}.kicad_pcb`, tested: false });
  }
  if (/\.fab$/i.test(file) || /^\s*FABMASTER\b|^A!REFDES!/im.test(text)) {
    return makeFormat({ kind: 'fabmaster', label: 'Fabmaster board (.fab)', inputName: file, outName: `${stem}.kicad_pcb`, tested: false });
  }
  if (/\.cpa$/i.test(file) || /^\s*\.?CADSTAR\b|\bCADSTAR\s+Archive\b/i.test(text)) {
    return makeFormat({ kind: 'cadstar', label: 'CADSTAR board (.cpa/.pcb)', inputName: file, outName: `${stem}.kicad_pcb`, tested: false });
  }
  if (/^\s*!PADS[- ]|^\s*\*PADS[- ]/im.test(text) || (/\.asc$/i.test(file) && (!text.trim() || /\bPADS\b/i.test(text)))) {
    return makeFormat({ kind: 'pads', label: 'PADS PCB (.pcb/.asc)', inputName: file, outName: `${stem}.kicad_pcb`, tested: false });
  }
  if (/\.pcb$/i.test(file)) {
    return makeFormat({ kind: 'foreign-pcb', label: 'Foreign PCB file (.pcb)', inputName: file, outName: `${stem}.kicad_pcb`, tested: false });
  }

  return null;
}

export const formatOfBoard = detectEdaFormat;
export const isConvertibleBoard = (name, contentHead) => Boolean(detectEdaFormat(name, contentHead)?.command);

/**
 * Human-readable hint telling the user which external kicad-cli command converts the file,
 * or why a schematic file cannot be opened directly. Returns null when unrecognised.
 */
export function convertHint(name = '', contentHead = '') {
  const fmt = detectEdaFormat(name, contentHead);
  if (!fmt) return null;
  if (!fmt.command) {
    return `This is ${article(fmt.label)} ${fmt.label}. Open or import the project in KiCad and open the .kicad_pcb board file here instead (schematics alone do not say which copper nets connect each pad).`;
  }
  const status = fmt.tested ? '' : ' (recognised format; not yet verified on sample files here)';
  const warning = fmt.zoneWarning ? ` ${fmt.zoneWarning}` : '';
  return `This is ${article(fmt.label)} ${fmt.label}, which cannot be opened directly yet. Convert it locally with KiCad 10: ${fmt.command}${status}, then open the converted .kicad_pcb file here.${warning}`;
}
