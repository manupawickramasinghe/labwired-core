// What is printed or lasered on a part. The text is the part's value from the board file, or the code that stands for it.
import { readValue } from './kicad-parts.js';

/** 330 -> '331', 4.7 -> '4R7', 0 -> '0': two digits and the number of zeros, as on resistors. unit: 1 for ohm, 1e-6 for coils in µH */
export function threeDigits(value, unit = 1) {
  if (value === null || !(value >= 0)) return '';
  const said = Number((value / unit).toPrecision(2));
  if (said === 0) return '0';
  if (said < 1) return `R${String(Math.round(said * 100)).padStart(2, '0').replace(/(\d)0$/, '$1')}`;
  if (said < 10) return `${Math.floor(said)}R${Math.round((said % 1) * 10)}`;
  const zeros = Math.floor(Math.log10(said)) - 1;
  return `${Math.round(said / 10 ** zeros)}${zeros}`;
}

const NO_TEXT = /^(~|\?|DNP|NC|x+|LED.*|R|C|L|Conn.*|.*:.*)$/i;

/** The words for the top of a part, or '' for none */
export function markOf({ ref, value, footprint }) {
  const said = value.trim();
  if (/^R\d/i.test(ref)) return /_0(201|402)_|R0402|R0201/i.test(footprint) ? '' : threeDigits(readValue(said)); // the smallest ones carry none
  if (/^L\d/i.test(ref)) return threeDigits(readValue(said), 1e-6);
  if (/^(C|J|P|H|SW|S|D?S|BTN|F|FB|TP|BT|CN|CON|LED|ANT|RV)\d/i.test(ref) || NO_TEXT.test(said)) return '';
  return said.replace(/[_\s]+/g, ' ').slice(0, 28);
}

const TALL = 0.004; // m: relays, supply modules and the like

/**
 * Which way the letters on top of a part run -> degrees about the upright axis, 0 for along x.
 * Chips keep the place of their first pin at the lower left, as real ones do. Tall boxes have no such custom, so theirs read upright
 * from where the camera stands at first. size: [w, d] of the top, height: m above the board, place: Matrix4 of the part, side: 1 or -1
 */
export function readingWay([w, d], height, place, side) {
  const down = d > w * 1.15;
  if (height < TALL) return down ? -90 : 0;
  const right = [0.95 * side, -0.42]; // of the first picture, and of the same after the board was turned over: x and z
  const ways = w > d * 1.15 ? [0, 180] : down ? [-90, 90] : [0, 90, 180, -90];
  const { elements: e } = place;
  const upright = (degrees) => {
    const [x, z] = [Math.cos((degrees * Math.PI) / 180), -Math.sin((degrees * Math.PI) / 180)];
    return (e[0] * x + e[8] * z) * right[0] + (e[2] * x + e[10] * z) * right[1];
  };
  return ways.reduce((best, way) => (upright(way) > upright(best) + 1e-9 ? way : best));
}

/** Break the words so that they fill a w by h field best. measure(text): its width at a letter height of 1 -> { lines, size } */
export function fill(text, w, h, measure, most = 3) {
  const words = text.split(/(?<=[-/ ])|(?<=[a-z])(?=[A-Z]{2})/).filter(Boolean);
  let best = { lines: [text], size: Math.min(w / measure(text), h / 1.1) };
  const cut = (from, lines) => {
    if (from === words.length) {
      const size = Math.min(w / Math.max(...lines.map((l) => measure(l.trim()))), h / (lines.length * 1.2));
      if (size > best.size * 1.05) best = { lines: lines.map((l) => l.trim()), size };
      return;
    }
    if (lines.length === most) return;
    for (let to = from + 1; to <= words.length; to++) cut(to, [...lines, words.slice(from, to).join('')]);
  };
  if (words.length > 1 && words.length < 9) cut(0, []);
  return best;
}
