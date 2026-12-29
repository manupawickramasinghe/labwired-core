// Reads which parts are on a KiCad board, and what their pins are connected to.
import { all, numbers, one, parse } from './sexpr.js';

const SCHEMATIC = 'This is a KiCad schematic. Open the board file (.kicad_pcb) instead, because it says which pins are connected.';
const NOT_A_BOARD = 'This is not a whole KiCad board file. Open the .kicad_pcb file of the project.';

const TOO_OLD = 'This board was saved by KiCad 5 or older. Open it in a newer KiCad (6 or later), save it there, and open that file here.';
const KICAD_5 = 20171130; // the version of its board files. They call a footprint a module, and so did the first tests of KiCad 6

/** A net is (net "GND") since KiCad 10, and (net 3 "GND") before */
const netOf = (pad) => one(pad, 'net').at(-1) || null;

const unused = (net) => net === null || net.startsWith('unconnected-');

function pads(footprint, ref) {
  const found = new Map();
  for (const pad of all(footprint, 'pad')) {
    const [, number] = pad;
    if (!number) continue; // holes and paste, not pins
    const net = netOf(pad);
    const name = one(pad, 'pinfunction')[1] || null;
    const same = found.get(number);
    // KiCad gives each unused pad a net of its own, or none, so that is no contradiction
    if (same && unused(same.net)) same.net = net;
    if (same && same.net !== net && !unused(net)) throw new Error(`${ref} has two pads with the number ${number} on different nets: ${same.net ?? 'none'} and ${net ?? 'none'}.`);
    if (same) same.name ??= name;
    else found.set(number, { number, name, net });
  }
  return [...found.values()];
}

/** -> { title, parts: [{ ref, value, footprint, side, at: [x, y, degrees], dnp, fields, pads: [{ number, name, net }] }] } */
export function readBoard(text) {
  if (/^\uFEFF?\s*\(kicad_sch\b/.test(text)) throw new Error(SCHEMATIC);
  const board = /^\uFEFF?\s*\(kicad_pcb\b/.test(text) ? parse(text) : null;
  if (!board) throw new Error(NOT_A_BOARD);
  if (numbers(one(board, 'version'))[0] <= KICAD_5 || all(board, 'module').length) throw new Error(TOO_OLD);
  const parts = all(board, 'footprint').map((footprint) => {
    // KiCad 6 and 7 keep the reference and the value in texts, later ones in properties
    const texts = Object.fromEntries(all(footprint, 'fp_text').map(([, kind, value]) => [kind, value]));
    const { Reference: ref = texts.reference ?? '', Value: value = texts.value ?? '', ...fields } = Object.fromEntries(all(footprint, 'property').map(([, name, said]) => [name, said]));
    const [x = 0, y = 0, turn = 0] = numbers(one(footprint, 'at'));
    return {
      ref,
      value,
      footprint: footprint[1],
      side: one(footprint, 'layer')[1]?.startsWith('B') ? 'back' : 'front',
      at: [x, y, turn],
      dnp: one(footprint, 'attr').includes('dnp'),
      fields,
      pads: pads(footprint, ref || footprint[1]),
    };
  });
  return { title: one(one(board, 'title_block'), 'title')[1] ?? '', parts };
}
