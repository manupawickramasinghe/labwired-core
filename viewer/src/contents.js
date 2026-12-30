// What a project consists of, as lists: its parts, nets and pins. Without any drawing.
import { labelOf } from './chips.js';
import { readBoard } from './kicad.js';

const REF = /^([A-Z]{1,4}\d+)\b[\s,:]*(.*)$/;
const NOT_PARTS = /^(Board|PCB|Hole plating|Header pads|Pads underside|Silkscreen)\b|not fitted/i;
const byName = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const isGround = (node) => /^(0|gnd|ground)$/i.test(node);
const waveIn = (circuit, node) => circuit?.nodes.find(([wave]) => wave.toLowerCase() === `board.v(${node})`.toLowerCase())?.[0];

/** 'U5 ESP32-C3 SuperMini: CD1 PWR LED red, tin' -> { id: 'U5', value: 'ESP32-C3 SuperMini' }. null for the bare board */
export function partOfMesh(mesh) {
  const name = mesh.replace(/, [a-z]+$/, '').split(': ')[0];
  if (NOT_PARTS.test(name)) return null;
  const [, ref, value] = REF.exec(name) ?? [];
  return ref ? { id: ref, value } : { id: name, value: '' };
}

const WORDS = { R: 'Resistor', C: 'Capacitor', CP: 'Capacitor', L: 'Inductor', FB: 'Ferrite bead', D: 'Diode', LED: 'LED', Q: 'Transistor', U: 'Chip', J: 'Connector', P: 'Connector', CN: 'Connector', K: 'Relay', F: 'Fuse', SW: 'Button or switch', Y: 'Crystal', X: 'Crystal', RV: 'Varistor', MOV: 'Varistor', BT: 'Battery', T: 'Transformer' };

function partsOf({ board, left, meshes }) {
  if (!board) {
    const parts = new Map();
    for (const mesh of meshes) {
      const part = partOfMesh(mesh);
      if (part && !parts.has(part.id)) parts.set(part.id, { ...part, pads: [] });
    }
    return [...parts.values()].sort((a, b) => byName(a.id, b.id));
  }
  const why = new Map(left.map((l) => [l.ref, l]));
  return board.parts.filter((p) => p.ref).map(({ ref, value, footprint, side, pads }) => ({
    id: ref, value, footprint: footprint.replace(/^[^:]*:/, ''), side, pads,
    kind: WORDS[/^[A-Z]*/i.exec(ref)[0].toUpperCase()],
    ...(why.has(ref) ? { why: why.get(ref).why, fitted: why.get(ref).fitted } : { fitted: true }),
  })).sort((a, b) => byName(a.id, b.id));
}

/** nets: { id: its name, wave: of its voltage, null for ground, undefined if nothing on it is simulated, pads: [{ part, number }] } */
function netsOf({ board, circuit, nodes }) {
  if (!board) return (circuit?.nodes ?? []).map(([wave, label]) => ({ id: label, wave, pads: [] }));
  const nets = new Map();
  for (const { ref, pads } of board.parts) {
    for (const { net, number } of pads) {
      if (!net || net.startsWith('unconnected-')) continue;
      if (!nets.has(net)) nets.set(net, { id: net, wave: nodes[net] === undefined ? undefined : isGround(nodes[net]) ? null : waveIn(circuit, nodes[net]), pads: [] });
      nets.get(net).pads.push({ part: ref, number });
    }
  }
  return [...nets.values()].sort((a, b) => byName(a.id, b.id));
}

/** pins: { id: 'GPIO8', gpio, header: its name on the board, users: [names of the board's parts], net: id of a net } */
function pinsOf({ model, gpios, circuit, nets }) {
  const waves = new Map((circuit?.pins ?? []).map(([wave, label]) => [label, wave]));
  return gpios.map((gpio) => {
    const id = labelOf(gpio);
    const wave = waves.get(id);
    return {
      id,
      gpio,
      header: model.pins.find((p) => p.gpio === gpio)?.name,
      users: Object.values(model.parts).filter((p) => p.gpio === gpio).map((p) => p.name),
      net: wave && nets.find((n) => n.wave === wave)?.id,
    };
  });
}

/**
 * program: see programs.js. model: of the board, see models3d/models.json. gpios: of the board. meshes: names of what the 3D model is made of
 * -> { parts, nets, pins }
 */
export function contentsOf({ program: { copper, circuit, left = [] }, model, gpios, meshes = [] }) {
  const board = copper && readBoard(copper.file);
  const nets = netsOf({ board, circuit, nodes: copper?.nodes });
  return { parts: partsOf({ board, left, meshes }), nets, pins: pinsOf({ model, gpios, circuit, nets }) };
}

/** Does a row belong to what was typed? Every word has to be somewhere in it */
export const matches = (text, words) => {
  const all = text.toLowerCase();
  return words.toLowerCase().split(/\s+/).every((word) => all.includes(word));
};
