// UNFINISHED: figures from datasheets for the board rules. No rule uses them yet. Each was read in the document that it names.

/** [part number, type, highest gate-source voltage, where it is written] */
export const GATES = [
  [/AO3400A?/i, 'N', 12, 'AO3400A datasheet Rev 3.1, Absolute Maximum Ratings'],
  [/AO3401A?/i, 'P', 12, 'AO3401A datasheet Rev 3.1, Absolute Maximum Ratings'],
  [/2N7002/i, 'N', 20, 'onsemi datasheet NDS7002A/D Rev. 11, Absolute Maximum Ratings, continuous'],
  [/BSS138/i, 'N', 20, 'onsemi datasheet BSS138/D Rev. 7, Absolute Maximum Ratings'],
  [/SI2302/i, 'N', 8, 'Vishay Si2302CDS datasheet 68645 Rev. D, Absolute Maximum Ratings'],
  [/SI2303/i, 'P', 20, 'Vishay Si2303CDS datasheet 69991 Rev. B, Absolute Maximum Ratings'],
  [/IRLML6344/i, 'N', 12, 'Infineon IRLML6344 datasheet, Absolute Maximum Ratings'],
  [/IRLZ44N/i, 'N', 16, 'Infineon IRLZ44N datasheet Rev. 2.1, Absolute Maximum Ratings'],
  [/STN3NF06/i, 'N', 16, 'ST STN3NF06L datasheet DocID7798 Rev 9, Absolute maximum ratings'],
];

/** The capacitors in farad that a regulator's datasheet asks for. Without input or output the datasheet's figure was not found */
export const REGULATORS = [
  { name: /LM1117/i, input: 10e-6, output: 10e-6, basis: 'TI LM1117 datasheet SNOS412Q, 9.2.2.1: at least 10 µF tantalum at the output; 10 µF tantalum at the input suits almost all uses' },
  { name: /AMS1117/i, output: 22e-6, basis: 'AMS1117 datasheet, Stability: 22 µF tantalum ensures stability for all operating conditions; smaller ones can do if the adjust pin has no capacitor' },
  { name: /AP2112/i, input: 1e-6, output: 1e-6, basis: 'Diodes AP2112 datasheet DS39724 Rev. 2, Typical Applications Circuit' },
  { name: /AP7366/i, input: 1e-6, output: 1e-6, basis: 'Diodes AP7366 datasheet DS41529 Rev. 4, Pin Descriptions' },
  { name: /MCP1700/i, output: 1e-6, basis: 'Microchip MCP1700 datasheet DS20001826F: a minimum of 1 µF at the output' },
  { name: /LM2596/i, output: 82e-6, basis: 'TI LM2596 datasheet SNVS124G: 82 µF to 820 µF electrolytic gives the best results at the output (tantalum from 10 µF); a low ESR capacitor is required at the input' },
];

/** USB 2.0 pairs: TI SPRAAR7J, table of layout limits: 81 to 99 ohm, at most 50 mil (1.27 mm) between the two lengths, at most 12000 mil long */
export const USB2 = { ohms: [81, 99], skew: 1.27, length: 304.8, basis: 'TI, High-Speed Interface Layout Guidelines, SPRAAR7J' };
