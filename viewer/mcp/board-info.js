// What is on the open project: its parts, its nets, and what is on each pin of the chip. Only reads, nothing runs.
import { labelOf } from '../src/chips.js';
import { colourText } from '../src/own-board.js';

const isWord = (net) => net && !net.startsWith('unconnected-');
const has = (words, filter) => words.some((word) => String(word ?? '').toLowerCase().includes(filter.toLowerCase()));

/** -> [{ ref, value, footprint, side, simulated, why, pads: [{ pad, name, net }] }]. The parts of a circuit are its lines, without a footprint and a side */
export function partsIn({ parts, left, read }) {
  if (!parts) {
    return [...read.elements.values()].map(([ref, ...words]) => ({ ref, value: words.join(' '), footprint: null, side: null, simulated: true, why: null, pads: read.nodes.filter((n) => words.includes(n)).map((net) => ({ pad: null, name: null, net })) }));
  }
  return parts.filter((p) => p.ref).map((p) => {
    const gone = left.find((l) => l.ref === p.ref);
    const pads = p.pads.map(({ number, name, net }) => ({ pad: number, name, net: isWord(net) ? net : null }));
    const why = gone?.why ?? (pads.some((pad) => pad.net) ? null : 'connected to nothing');
    return { ref: p.ref, value: p.value, footprint: p.footprint.replace(/^[^:]*:/, ''), side: p.side, simulated: !why, why, pads };
  });
}

/** -> [{ net, node, pin: of the chip or null, pads: ['R1.1'] }], those with the most pads first. node: its name in measure, null if no simulated part is on it */
export function netsIn(project) {
  const { made, read } = project;
  const pinOf = new Map([...read.pins].map(([pin, node]) => [node, labelOf(pin)]));
  if (!project.parts) return read.nodes.map((node) => ({ net: node, node, pin: pinOf.get(node) ?? (node === read.supply ? '3V3' : null), pads: [...read.elements.values()].filter((words) => words.slice(1).includes(node)).map(([name]) => name) }));
  const nets = new Map();
  for (const { ref, pads } of partsIn(project)) for (const { pad, net } of pads) if (net) nets.set(net, [...(nets.get(net) ?? []), `${ref}.${pad}`]);
  return [...nets].map(([net, pads]) => {
    const node = made.nodes[net];
    return { net, node: node === '0' || read.nodes.includes(node) ? node : null, pin: made.wired.get(net) ?? null, pads };
  }).sort((a, b) => b.pads.length - a.pads.length);
}

/** filter: a part of any name, value, footprint or net. simulated: true or false for only those */
export const findParts = (project, { filter = '', simulated } = {}) => partsIn(project)
  .filter((p) => (simulated === undefined || p.simulated === simulated) && has([p.ref, p.value, p.footprint, ...p.pads.map((pad) => pad.net)], filter));
/** 'R1' finds the nets of that part, 'GPIO' those on a pin of the chip, and '3V3' those with this name */
export const findNets = (project, { filter = '' } = {}) => netsIn(project).filter((n) => has([n.net, n.node, n.pin, ...n.pads], filter));

/** Each connected pin of the chip, and which parts are on its net -> [{ pin, net, node, on_it: ['R1 330'] }] */
export function pinsIn(project) {
  const parts = new Map(partsIn(project).map((p) => [p.ref, p]));
  const own = project.made?.chip;
  const number = (pin) => (/^[GP]/.test(pin) && pin !== 'GND' ? Number(/\d+$/.exec(pin)?.[0] ?? 0) : -1);
  return netsIn(project).filter(({ pin }) => pin && pin !== 'GND').map(({ pin, net, node, pads }) => {
    const refs = [...new Set(pads.map((p) => (project.parts ? p.slice(0, p.lastIndexOf('.')) : p)))].filter((ref) => ref !== own);
    return { pin, net, node, on_it: refs.map((ref) => `${ref}${project.parts && parts.get(ref).value ? ` ${parts.get(ref).value}` : ''}`) };
  }).sort((a, b) => (a.pin.replace(/\d+$/, '') < b.pin.replace(/\d+$/, '') ? -1 : a.pin.replace(/\d+$/, '') > b.pin.replace(/\d+$/, '') ? 1 : number(a.pin) - number(b.pin)));
}

/** What no project of this chip simulates, so that nobody has to find out by surprise */
const never = (chip) => [
  'Wi-Fi, Bluetooth and sleep modes',
  ...(chip.id === 'esp32c3' ? [] : ['the chip\'s own current, a reset by a low supply, too much voltage on a pin']),
  'the I2C bus as a circuit: missing pull-up resistors make no difference here',
  'tracks count as perfect wires; what they lose is worked out afterwards',
  'whether a board is safe on mains',
];

/** Everything about the open project that does not need the chip to run */
export function describe(project) {
  const { read, around, left, leds = [], sensors, controls, notes, shape } = project;
  const parts = partsIn(project);
  return {
    name: project.name,
    title: project.title || null,
    kind: project.kind,
    files: project.files,
    size_mm: shape ? [shape.width, shape.height].map((v) => Number(v.toFixed(1))) : null,
    chip: { name: read.chip.name, ref: project.made?.chip ?? null, own_program: !notes.some((n) => n.startsWith('No firmware')) },
    supply_node: read.supply,
    pins: pinsIn(project),
    parts: { all: parts.length, simulated: parts.filter((p) => p.simulated).length, data_only: project.dataOnly },
    leds: leds.map((led) => ({ ref: led.ref, colour: colourText(led) })),
    strips: around.strips.map(({ id, type, data, leds: chain }) => ({ id, type, data, leds: chain.length })),
    controls: [...controls.keys()],
    sensors: sensors.map(({ id, type, inputs }) => ({ id, type, values: inputs.map(({ key, unit, min, max }) => ({ channel: key, unit, min, max })) })),
    not_simulated: left.map(({ ref, value, why, fitted }) => ({ ref, value, why, on_the_board: fitted })),
    never_simulated: never(read.chip),
    notes,
  };
}
