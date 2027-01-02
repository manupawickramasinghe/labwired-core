// Compares two versions of a KiCad board: parts, nets, track widths/lengths, and optional findings delta.
// Pure JS (no Node-only APIs) so both the viewer and boardscan CLI share it.
import { readCopper } from './kicad-copper.js';
import { readBoard } from './kicad.js';

const roundTo = (v, digits = 4) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const factor = 10 ** digits;
  const r = Math.round(v * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
};

const normAngle = (deg) => {
  let a = ((deg ?? 0) % 360 + 360) % 360;
  if (a > 180) a -= 360;
  return a;
};

const angleDiff = (a, b) => Math.abs(normAngle((b ?? 0) - (a ?? 0)));

const naturalSort = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });

const isUnusedNet = (net) => !net || /^unconnected-/i.test(net);

const findingKey = (f) => {
  if (f.id) return `id:${f.id}`;
  const parts = [...(f.parts ?? [])].sort(naturalSort);
  const nets = [...(f.nets ?? [])].sort(naturalSort);
  return JSON.stringify([f.rule ?? '', parts, nets]);
};

const briefPart = (p) => ({
  ref: p.ref,
  value: p.value,
  footprint: p.footprint,
  side: p.side,
  at: (p.at ?? [0, 0, 0]).map((v, i) => roundTo(v, i === 2 ? 2 : 4)),
  ...(p.dnp ? { dnp: true } : {}),
});

/** Index parts deterministically by reference; disambiguate duplicate or empty refs. */
function indexParts(parts = []) {
  const counts = new Map();
  const map = new Map();
  const sorted = [...parts].sort((a, b) => (
    naturalSort(a.ref || '', b.ref || '')
    || naturalSort(a.footprint || '', b.footprint || '')
    || (a.at?.[0] ?? 0) - (b.at?.[0] ?? 0)
    || (a.at?.[1] ?? 0) - (b.at?.[1] ?? 0)
  ));
  for (const part of sorted) {
    const base = part.ref || `(no-ref:${part.footprint || 'part'})`;
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    const key = part.ref ? (n === 1 ? base : `${base}#${n}`) : `${base}#${n}`;
    map.set(key, part);
  }
  return map;
}

/** Map netName -> sorted array of "REF.PIN" pad labels. */
function netPadsOf(parts = []) {
  const nets = new Map();
  for (const part of parts) {
    const ref = part.ref || '?';
    for (const pad of part.pads ?? []) {
      if (isUnusedNet(pad.net)) continue;
      if (!nets.has(pad.net)) nets.set(pad.net, new Set());
      nets.get(pad.net).add(`${ref}.${pad.number}`);
    }
  }
  return new Map([...nets.entries()].map(([net, pads]) => [net, [...pads].sort(naturalSort)]));
}

/** Compute track/via statistics per net from readCopper() output. */
function trackStatsOf(copper) {
  if (!copper?.nets) return null;
  const layerNames = (copper.layers ?? []).map((l) => l.name);
  const stats = new Map();
  for (const net of copper.nets) {
    if (isUnusedNet(net.name)) continue;
    const tracks = net.tracks ?? [];
    const vias = net.vias ?? [];
    if (!tracks.length && !vias.length) continue;
    let length = 0;
    let minWidth = Infinity;
    let maxWidth = -Infinity;
    const widths = new Set();
    const byLayer = {};
    for (const seg of tracks) {
      const len = Math.hypot((seg.b?.[0] ?? 0) - (seg.a?.[0] ?? 0), (seg.b?.[1] ?? 0) - (seg.a?.[1] ?? 0));
      length += len;
      if (typeof seg.width === 'number' && Number.isFinite(seg.width)) {
        minWidth = Math.min(minWidth, seg.width);
        maxWidth = Math.max(maxWidth, seg.width);
        widths.add(roundTo(seg.width, 4));
      }
      const lname = layerNames[seg.layer] ?? `layer_${seg.layer}`;
      byLayer[lname] = (byLayer[lname] ?? 0) + len;
    }
    stats.set(net.name, {
      length_mm: roundTo(length, 4),
      segment_count: tracks.length,
      via_count: vias.length,
      min_width_mm: tracks.length && Number.isFinite(minWidth) ? roundTo(minWidth, 4) : null,
      max_width_mm: tracks.length && Number.isFinite(maxWidth) ? roundTo(maxWidth, 4) : null,
      widths_mm: [...widths].sort((a, b) => a - b),
      by_layer: Object.fromEntries(Object.entries(byLayer).sort(([a], [b]) => naturalSort(a, b)).map(([k, v]) => [k, roundTo(v, 4)])),
    });
  }
  return stats;
}

const sameList = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);

function diffPartPads(oldPads = [], newPads = []) {
  const byNum = (list) => new Map(list.map((p) => [String(p.number), isUnusedNet(p.net) ? null : p.net]));
  const a = byNum(oldPads);
  const b = byNum(newPads);
  const added = [];
  const removed = [];
  const changed = [];
  for (const [num, net] of [...b.entries()].sort(([x], [y]) => naturalSort(x, y))) {
    if (!a.has(num)) added.push({ number: num, net });
    else if (a.get(num) !== net) changed.push({ number: num, from: a.get(num), to: net });
  }
  for (const [num, net] of [...a.entries()].sort(([x], [y]) => naturalSort(x, y))) {
    if (!b.has(num)) removed.push({ number: num, net });
  }
  if (!added.length && !removed.length && !changed.length) return null;
  return { added, removed, changed };
}

/**
 * Compare two arrays of boardscan findings.
 * -> { new, fixed, changed, unchanged_count }
 */
export function diffFindings(oldFindings = [], newFindings = []) {
  const oldMap = new Map(oldFindings.map((f) => [findingKey(f), f]));
  const newMap = new Map(newFindings.map((f) => [findingKey(f), f]));
  const added = [];
  const fixed = [];
  const changed = [];
  let unchanged = 0;

  for (const [key, f] of newMap) {
    if (!oldMap.has(key)) {
      added.push(f);
      continue;
    }
    const prev = oldMap.get(key);
    if (prev.severity !== f.severity || prev.result !== f.result || prev.count !== f.count) {
      changed.push({
        id: f.id ?? prev.id ?? key,
        rule: f.rule,
        parts: f.parts ?? [],
        nets: f.nets ?? [],
        from: { severity: prev.severity, result: prev.result, count: prev.count },
        to: { severity: f.severity, result: f.result, count: f.count },
      });
    } else {
      unchanged += 1;
    }
  }
  for (const [key, f] of oldMap) {
    if (!newMap.has(key)) fixed.push(f);
  }
  return {
    new: added,
    fixed,
    changed,
    unchanged_count: unchanged,
  };
}

/**
 * Coerce a board input (raw .kicad_pcb string or parsed readBoard() object) into { board, copper }.
 */
function normalizeInput(input, copperInput) {
  if (typeof input === 'string') {
    const board = readBoard(input);
    let copper = copperInput ?? null;
    if (!copper) {
      try { copper = readCopper(input); } catch { copper = null; }
    }
    return { board, copper };
  }
  return { board: input, copper: copperInput ?? null };
}

/**
 * Diff two KiCad boards (raw .kicad_pcb strings or parsed readBoard() objects).
 * options: { oldCopper, newCopper, oldFindings, newFindings, moveToleranceMm }
 */
export function diffBoards(oldInput, newInput, options = {}) {
  const { oldCopper, newCopper, oldFindings, newFindings, moveToleranceMm = 0.01 } = options;
  const oldData = normalizeInput(oldInput, oldCopper);
  const newData = normalizeInput(newInput, newCopper);

  // ---- parts ----
  const oldParts = indexParts(oldData.board?.parts ?? []);
  const newParts = indexParts(newData.board?.parts ?? []);
  const partsAdded = [];
  const partsRemoved = [];
  const partsChanged = [];
  let partsMoved = 0;
  let partsUnchanged = 0;

  for (const key of [...newParts.keys()].sort(naturalSort)) {
    const b = newParts.get(key);
    if (!oldParts.has(key)) {
      partsAdded.push(briefPart(b));
      continue;
    }
    const a = oldParts.get(key);
    const changes = {};
    if (a.value !== b.value) changes.value = { from: a.value, to: b.value };
    if (a.footprint !== b.footprint) changes.footprint = { from: a.footprint, to: b.footprint };
    if (Boolean(a.dnp) !== Boolean(b.dnp)) changes.dnp = { from: Boolean(a.dnp), to: Boolean(b.dnp) };
    if (a.side !== b.side) changes.side = { from: a.side, to: b.side };

    const [ax = 0, ay = 0, at = 0] = a.at ?? [];
    const [bx = 0, by = 0, bt = 0] = b.at ?? [];
    const dx = bx - ax;
    const dy = by - ay;
    const dist = Math.hypot(dx, dy);
    const dt = angleDiff(at, bt);
    if (dist > moveToleranceMm || dt > 0.1) {
      partsMoved += 1;
      changes.moved = {
        from: [roundTo(ax, 4), roundTo(ay, 4), roundTo(at, 2)],
        to: [roundTo(bx, 4), roundTo(by, 4), roundTo(bt, 2)],
        dx_mm: roundTo(dx, 4),
        dy_mm: roundTo(dy, 4),
        distance_mm: roundTo(dist, 4),
        dtheta_deg: roundTo(normAngle(bt - at), 2),
      };
    }

    const padDiff = diffPartPads(a.pads, b.pads);
    if (padDiff) changes.pads = padDiff;

    if (Object.keys(changes).length) {
      partsChanged.push({ ref: b.ref || key, changes });
    } else {
      partsUnchanged += 1;
    }
  }
  for (const key of [...oldParts.keys()].sort(naturalSort)) {
    if (!newParts.has(key)) partsRemoved.push(briefPart(oldParts.get(key)));
  }

  // ---- nets ----
  const oldNetPads = netPadsOf(oldData.board?.parts ?? []);
  const newNetPads = netPadsOf(newData.board?.parts ?? []);
  const oldTrackStats = trackStatsOf(oldData.copper);
  const newTrackStats = trackStatsOf(newData.copper);
  const oldNetNames = new Set([...oldNetPads.keys(), ...(oldTrackStats ? oldTrackStats.keys() : [])]);
  const newNetNames = new Set([...newNetPads.keys(), ...(newTrackStats ? newTrackStats.keys() : [])]);

  const netsAdded = [];
  const netsRemoved = [];
  const netsChanged = [];
  let netsUnchanged = 0;

  for (const net of [...newNetNames].sort(naturalSort)) {
    if (!oldNetNames.has(net)) {
      netsAdded.push(net);
      continue;
    }
    const aSet = new Set(oldNetPads.get(net) ?? []);
    const bSet = new Set(newNetPads.get(net) ?? []);
    const padsAdded = [...bSet].filter((p) => !aSet.has(p)).sort(naturalSort);
    const padsRemoved = [...aSet].filter((p) => !bSet.has(p)).sort(naturalSort);
    if (padsAdded.length || padsRemoved.length) {
      netsChanged.push({ net, pads_added: padsAdded, pads_removed: padsRemoved });
    } else {
      netsUnchanged += 1;
    }
  }
  for (const net of [...oldNetNames].sort(naturalSort)) {
    if (!newNetNames.has(net)) netsRemoved.push(net);
  }

  // ---- tracks ----
  let tracks = null;
  if (oldTrackStats && newTrackStats) {
    const tracksAdded = [];
    const tracksRemoved = [];
    const tracksChanged = [];
    let totalOldLen = 0;
    let totalNewLen = 0;
    let segsOld = 0;
    let segsNew = 0;
    let viasOld = 0;
    let viasNew = 0;

    for (const st of oldTrackStats.values()) {
      totalOldLen += st.length_mm;
      segsOld += st.segment_count;
      viasOld += st.via_count;
    }
    for (const st of newTrackStats.values()) {
      totalNewLen += st.length_mm;
      segsNew += st.segment_count;
      viasNew += st.via_count;
    }

    const allTrackNets = new Set([...oldTrackStats.keys(), ...newTrackStats.keys()]);
    for (const net of [...allTrackNets].sort(naturalSort)) {
      const a = oldTrackStats.get(net);
      const b = newTrackStats.get(net);
      if (!a && b) {
        tracksAdded.push({ net, ...b });
        continue;
      }
      if (a && !b) {
        tracksRemoved.push({ net, ...a });
        continue;
      }
      const deltaLen = roundTo(b.length_mm - a.length_mm, 4);
      const widthChanged = !sameList(a.widths_mm, b.widths_mm);
      const viaChanged = a.via_count !== b.via_count;
      if (Math.abs(deltaLen) > 0.001 || widthChanged || viaChanged) {
        tracksChanged.push({
          net,
          length_old_mm: a.length_mm,
          length_new_mm: b.length_mm,
          delta_length_mm: deltaLen,
          min_width_old_mm: a.min_width_mm,
          min_width_new_mm: b.min_width_mm,
          max_width_old_mm: a.max_width_mm,
          max_width_new_mm: b.max_width_mm,
          widths_old_mm: a.widths_mm,
          widths_new_mm: b.widths_mm,
          segment_old_count: a.segment_count,
          segment_new_count: b.segment_count,
          via_old_count: a.via_count,
          via_new_count: b.via_count,
        });
      }
    }

    tracks = {
      added: tracksAdded,
      removed: tracksRemoved,
      changed: tracksChanged,
      totals: {
        length_old_mm: roundTo(totalOldLen, 4),
        length_new_mm: roundTo(totalNewLen, 4),
        delta_length_mm: roundTo(totalNewLen - totalOldLen, 4),
        segments_old: segsOld,
        segments_new: segsNew,
        vias_old: viasOld,
        vias_new: viasNew,
      },
    };
  }

  // ---- findings ----
  const findings = (oldFindings !== undefined || newFindings !== undefined)
    ? diffFindings(oldFindings ?? [], newFindings ?? [])
    : null;

  const hasChanges = Boolean(
    partsAdded.length || partsRemoved.length || partsChanged.length
    || netsAdded.length || netsRemoved.length || netsChanged.length
    || (tracks && (tracks.added.length || tracks.removed.length || tracks.changed.length))
    || (findings && (findings.new.length || findings.fixed.length || findings.changed.length)),
  );

  return {
    parts: { added: partsAdded, removed: partsRemoved, changed: partsChanged, unchanged_count: partsUnchanged },
    nets: { added: netsAdded, removed: netsRemoved, changed: netsChanged, unchanged_count: netsUnchanged },
    tracks,
    findings,
    summary: {
      has_changes: hasChanges,
      parts_added: partsAdded.length,
      parts_removed: partsRemoved.length,
      parts_changed: partsChanged.length,
      parts_moved: partsMoved,
      nets_added: netsAdded.length,
      nets_removed: netsRemoved.length,
      nets_changed: netsChanged.length,
      tracks_changed: tracks ? tracks.added.length + tracks.removed.length + tracks.changed.length : 0,
      findings_new: findings ? findings.new.length : 0,
      findings_fixed: findings ? findings.fixed.length : 0,
    },
  };
}

/** Human-readable text summary of a diffBoards() result. */
export function formatBoardDiff(diff, { oldLabel = 'old', newLabel = 'new' } = {}) {
  const s = diff.summary;
  const lines = [`Board diff: ${oldLabel} -> ${newLabel}`];
  if (!s.has_changes) {
    lines.push('No differences found.');
    return lines.join('\n');
  }
  lines.push(
    `Parts: +${s.parts_added} -${s.parts_removed} ~${s.parts_changed}${s.parts_moved ? ` (${s.parts_moved} moved)` : ''}`,
    `Nets: +${s.nets_added} -${s.nets_removed} ~${s.nets_changed}`,
  );
  if (diff.tracks) {
    const t = diff.tracks.totals;
    const sign = t.delta_length_mm >= 0 ? '+' : '';
    lines.push(`Tracks: ${s.tracks_changed} nets changed (length ${t.length_old_mm} -> ${t.length_new_mm} mm, ${sign}${t.delta_length_mm} mm; vias ${t.vias_old} -> ${t.vias_new})`);
  }
  if (diff.findings) {
    lines.push(`Findings: ${diff.findings.new.length} new, ${diff.findings.fixed.length} fixed, ${diff.findings.changed.length} changed, ${diff.findings.unchanged_count} unchanged`);
  }

  if (diff.parts.added.length) {
    lines.push('\nAdded parts:');
    for (const p of diff.parts.added) lines.push(`  + ${p.ref} ${p.value} (${p.footprint})`);
  }
  if (diff.parts.removed.length) {
    lines.push('\nRemoved parts:');
    for (const p of diff.parts.removed) lines.push(`  - ${p.ref} ${p.value} (${p.footprint})`);
  }
  if (diff.parts.changed.length) {
    lines.push('\nChanged parts:');
    for (const { ref, changes } of diff.parts.changed) {
      const notes = [];
      if (changes.value) notes.push(`value ${changes.value.from} -> ${changes.value.to}`);
      if (changes.footprint) notes.push(`footprint ${changes.footprint.from} -> ${changes.footprint.to}`);
      if (changes.dnp) notes.push(`dnp ${changes.dnp.from} -> ${changes.dnp.to}`);
      if (changes.side) notes.push(`side ${changes.side.from} -> ${changes.side.to}`);
      if (changes.moved) notes.push(`moved ${changes.moved.distance_mm} mm${changes.moved.dtheta_deg ? `, rotated ${changes.moved.dtheta_deg}°` : ''}`);
      if (changes.pads) notes.push(`pads (+${changes.pads.added.length} -${changes.pads.removed.length} ~${changes.pads.changed.length})`);
      lines.push(`  ~ ${ref}: ${notes.join('; ')}`);
    }
  }
  if (diff.nets.added.length) {
    lines.push('\nAdded nets:', ...diff.nets.added.map((n) => `  + ${n}`));
  }
  if (diff.nets.removed.length) {
    lines.push('\nRemoved nets:', ...diff.nets.removed.map((n) => `  - ${n}`));
  }
  if (diff.nets.changed.length) {
    lines.push('\nChanged nets:');
    for (const c of diff.nets.changed) {
      const bits = [];
      if (c.pads_added.length) bits.push(`+${c.pads_added.join(', ')}`);
      if (c.pads_removed.length) bits.push(`-${c.pads_removed.join(', ')}`);
      lines.push(`  ~ ${c.net}: ${bits.join(' ')}`);
    }
  }
  if (diff.tracks && (diff.tracks.added.length || diff.tracks.removed.length || diff.tracks.changed.length)) {
    lines.push('\nTrack changes:');
    for (const t of diff.tracks.added) lines.push(`  + ${t.net}: ${t.length_mm} mm (${t.segment_count} segs, ${t.via_count} vias)`);
    for (const t of diff.tracks.removed) lines.push(`  - ${t.net}: was ${t.length_mm} mm (${t.segment_count} segs, ${t.via_count} vias)`);
    for (const t of diff.tracks.changed) {
      const bits = [`length ${t.length_old_mm} -> ${t.length_new_mm} mm`];
      if (!sameList(t.widths_old_mm, t.widths_new_mm)) bits.push(`widths [${t.widths_old_mm.join(', ')}] -> [${t.widths_new_mm.join(', ')}] mm`);
      if (t.via_old_count !== t.via_new_count) bits.push(`vias ${t.via_old_count} -> ${t.via_new_count}`);
      lines.push(`  ~ ${t.net}: ${bits.join(', ')}`);
    }
  }
  if (diff.findings && (diff.findings.new.length || diff.findings.fixed.length || diff.findings.changed.length)) {
    lines.push('\nFindings delta:');
    for (const f of diff.findings.new) lines.push(`  + NEW [${f.severity ?? '?'}] ${f.rule}: ${f.found ?? ''}`);
    for (const f of diff.findings.fixed) lines.push(`  - FIXED [${f.severity ?? '?'}] ${f.rule}: ${f.found ?? ''}`);
    for (const f of diff.findings.changed) lines.push(`  ~ CHANGED ${f.rule}: ${f.from.result}/${f.from.severity} -> ${f.to.result}/${f.to.severity}`);
  }
  return lines.join('\n');
}
