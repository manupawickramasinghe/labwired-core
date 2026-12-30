// Does the value of a part agree with its part number? People order by the part number and simulate the value.
// Only the ways of writing that are known here are read. For any other part number nothing is said.
import { readValue } from './kicad-parts.js';

const PICO = 1e-12;
/** "103" -> 10 x 10³. The last digit counts the zeros */
const code = (digits) => Number(digits.slice(0, -1)) * 10 ** Number(digits.at(-1));

// [maker, letter of the part's reference, pattern, its groups -> ohm or farad]
const MAKERS = [
  ['Uniroyal', 'R', /^\d{4}WA?[A-Z\d]F(\d{4})T/, ([digits]) => code(digits)], // 0603WAF1002T5E: 100 and two zeros
  ['Vishay', 'R', /^CRCW(?:\d{4})(\d+)([RKM])(\d*)[A-Z]/, ([whole, scale, part]) => Number(`${whole}.${part || 0}`) * { R: 1, K: 1e3, M: 1e6 }[scale]], // CRCW0603562RFKEA
  ['Samsung', 'C', /^CL\d{2}[A-Z](\d{3})[A-Z]/, ([digits]) => code(digits) * PICO], // CL10B103KB8NNNC
  ['Murata', 'C', /^GRM.{3}.{2}.{2}(\d{3})[A-Z]/, ([digits]) => code(digits) * PICO], // GRM2195C1H273JA01D
  ['AVX', 'C', /^TAJ[A-Z](\d{3})[A-Z]/, ([digits]) => code(digits) * PICO], // TAJA226K010RNJ
];

const unit = (value, letter) => {
  const [size, prefix] = [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']].find(([s]) => value >= s * 0.9999) ?? [1, ''];
  return `${Number((value / size).toPrecision(4))} ${prefix}${letter === 'R' ? 'ohm' : 'F'}`;
};

/** What a family of parts is made for, such as its voltage: "AMS1117-3.3" -> { family: 'AMS1117', kind: '3.3' } */
function kindOf(text) {
  const [, family, rest] = /^\s*([A-Z]{2,}\d{3,})(.*)$/i.exec(text) ?? [];
  const kind = /-(\d\.\d)(?!\d)/.exec(rest)?.[1] ?? /-(\d{2}[AB])(?![A-Z\d])/i.exec(rest)?.[1].toUpperCase();
  return kind && { family: family.toUpperCase(), kind };
}

/** part: { ref, value, fields: { MPN } } -> { value, number: what the part number says, mpn, by: how it is known }, or null if they agree or nobody can tell */
export function disagreement({ ref, value, fields = {} }) {
  const mpn = (fields.MPN ?? '').trim();
  if (!mpn) return null;
  const letter = /^[RC](?=\d)/i.exec(ref)?.[0].toUpperCase();
  const [maker, , pattern, read] = MAKERS.find(([, own, form]) => own === letter && form.test(mpn)) ?? [];
  if (maker) {
    const [said, meant] = [readValue(value), read(pattern.exec(mpn).slice(1))];
    if (!said || !meant || Math.abs(said / meant - 1) < 0.005) return null;
    return { value: unit(said, letter), number: unit(meant, letter), mpn, by: `how ${maker} writes the value into its part numbers` };
  }
  const [said, meant] = [kindOf(value), kindOf(mpn)];
  if (!said || !meant || said.family !== meant.family || said.kind === meant.kind) return null;
  return { value: said.kind, number: meant.kind, mpn, by: `the ending of the part number, as in the value` };
}
