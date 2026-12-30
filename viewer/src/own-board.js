// What the parts of an own KiCad board do in 3D. Without any drawing.
import { isButton, isLed } from './kicad-parts.js';
import { isStripLed } from './strips.js';

// The colour words that makers and people use, and how such an LED looks. The same colours as in models3d/models.json
const COLOURS = {
  red: '#ff3b20', green: '#3ddc5a', emerald: '#3ddc5a', blue: '#4da3ff', yellow: '#ffd21f', amber: '#ff9a1f', orange: '#ff8a1f', white: '#ffffff', pink: '#ff6fb5', purple: '#a06bff', violet: '#a06bff',
};
const INFRARED = /infra-?red|(?<![a-z])IR(?![a-z])/i;

/**
 * The colour of an LED, from its value, else a field for the colour, its footprint, or its description.
 * -> { word, colour }. Without a colour word, or with two of them, word is null and colour a plain white
 */
export function lightOf({ value, footprint, fields = {} }) {
  const field = (name) => Object.entries(fields).find(([key]) => name.test(key))?.[1] ?? '';
  for (const said of [value, field(/^colou?r$/i), footprint.replace(/^[^:]*:/, ''), field(/^description$/i)]) {
    if (INFRARED.test(said)) return { word: 'infrared', colour: null };
    const words = Object.keys(COLOURS).filter((word) => new RegExp(`(?<![a-z])${word}(?![a-z])`, 'i').test(said));
    if (words.length === 1) return { word: words[0], colour: COLOURS[words[0]] };
    if (words.length) break; // which of the two is lit, nobody knows
  }
  return { word: null, colour: COLOURS.white };
}

export const colourText = ({ word }) => (word === 'infrared' ? 'infrared, not visible' : word ?? 'colour not known');

const FULL = 0.02; // A: what small LEDs are rated for
const DARK = 1e-6; // A: leakage, not light

/**
 * Average current in A -> how bright to draw an LED, 0 to 1. Light grows with the current, but an eye notices
 * ratios, so 1 mA still looks well lit. The square root is a choice for the screen, not a measurement.
 */
export const brightness = (amps) => (amps > DARK ? Math.min(1, Math.sqrt(amps / FULL)) : 0);

/**
 * What an LED with a chip inside was told, { r, g, b, w } from 0 to 255 or null -> { level: 0 to 1, rgb: [r, g, b] to 1 for
 * the screen }. The numbers are parts of full light; eye and screen both notice ratios, so they are drawn as brightness() does.
 */
export function lightOfData(colour) {
  const light = colour ? [colour.r, colour.g, colour.b].map((v) => v + colour.w) : [0];
  const most = Math.max(...light);
  return most ? { level: Math.min(1, Math.sqrt(most / 255)), rgb: light.map((v) => (v / most) ** (1 / 2.2)) } : { level: 0 };
}

/**
 * board: from readBoard(). made: from circuitFromBoard(). shown: the parts in the 3D model, from readShape()
 * -> { leds: [{ ref, element: its name in the circuit, word }], warm: [part] for heatParts(), parts: what the 3D view needs to know, as in models3d/models.json }
 */
export function partsOf(board, made, shown) {
  const leds = [];
  const parts = {};
  const warm = [];
  for (const part of board.parts.filter((p) => shown.some(({ ref }) => ref === p.ref))) {
    if (isButton(part)) parts[`button_${part.ref}`] = { name: `${part.ref} ${part.value}` };
    const { ref, value, footprint, fields } = part;
    warm.push({ ref, value, footprint, id: `${value} ${fields.MPN ?? ''}`, led: isLed(part), elements: made.get(ref) ?? [] });
    if (isStripLed(part)) parts[`led_${ref}`] = { name: `${ref} ${value}`, kind: 'ws2812' }; // its colour comes with the data
    if (!isLed(part) || isStripLed(part)) continue;
    const { word, colour } = lightOf(part);
    parts[`led_${part.ref}`] = { name: `${part.ref} ${part.value}`, color: colour };
    const [element] = made.get(part.ref) ?? [];
    if (element) leds.push({ ref: part.ref, element, word });
  }
  return { leds, warm, parts };
}
