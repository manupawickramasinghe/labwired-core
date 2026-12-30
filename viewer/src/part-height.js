// Usual heights in mm, by the name of the footprint
const HEIGHTS = [
  [/PinHeader|PinSocket/i, 8.5], [/USB/i, 3.2], [/Relay/i, 15], [/HLK|Converter_ACDC/i, 15], [/Terminal/i, 10], [/ESP|WROOM|MINI|SuperMini/i, 3.2],
  [/SOT-?223/i, 1.8], [/SOT|SC-70/i, 1.1], [/SO-|SOIC|SOP/i, 1.75], [/QF[NP]|DFN/i, 0.9], [/SOD/i, 1.1], [/SW_|Button/i, 2],
  [/^[^:]*:?(CP|C_Elec)/i, 2.8], [/0201/, 0.3], [/0402/, 0.5], [/R_0603|R_0805|R_1206/, 0.5], [/0603|0805|1206|1808/, 0.9], [/Fuse|Varistor/i, 6],
];

/** Usual height of this kind of part in mm, or undefined if its footprint does not say what it is */
export const knownHeight = (footprint) => HEIGHTS.find(([name]) => name.test(footprint))?.[1];

/** The same, with a guess from its size for the others: good enough to draw it */
export const heightOf = ({ footprint, box: [x1, y1, x2, y2] }) => knownHeight(footprint) ?? Math.min(Math.max(Math.min(x2 - x1, y2 - y1) * 0.5, 0.4), 12);
