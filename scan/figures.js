// Figures from datasheets for the parts that a load current runs through. A part that is not here is named as not known.

/** amps: what its contact or fuse may carry. peak: the highest current that it measures. watts(amps): its heat */
const FIGURES = [
  [/SRD-05VDC/i, { amps: 10, coil: 0.36, basis: 'Songle SRD datasheet: contact 10 A at 250 V AC, coil 5 V and 70 ohm' }],
  [/ACS712.*05B/i, { peak: 5, ohms: 0.0012, watts: 0.065, basis: 'Allegro ACS712 datasheet Rev. 22: optimised range 5 A, 1.2 mohm, 13 mA at 5 V' }],
  [/ACS712.*20A/i, { peak: 20, ohms: 0.0012, watts: 0.065, basis: 'Allegro ACS712 datasheet Rev. 22: optimised range 20 A, 1.2 mohm, 13 mA at 5 V' }],
  [/ACS712.*30A/i, { peak: 30, ohms: 0.0012, watts: 0.065, basis: 'Allegro ACS712 datasheet Rev. 22: optimised range 30 A, 1.2 mohm, 13 mA at 5 V' }],
];
export const figureOf = (part) => FIGURES.find(([name]) => name.test(part.id))?.[1] ?? {};
