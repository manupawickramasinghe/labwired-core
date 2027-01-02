// Ready-made radio modules that carry their own antenna: where on the module it is. Only modules whose maker's drawing was found are
// here. Any other one is "not checked".
//
// The figures are read from the footprints that Espressif itself publishes, github.com/espressif/kicad-libraries at commit d5b68fd
// (CC-BY-SA 4.0 with an exception for designs), where the area is called "antenna keepout". Only sizes and places were taken. The
// length of each module in its datasheet agrees with them, and the datasheet's figure "Recommended PCB Land Pattern" draws the same "Antenna Area".

const drawing = (sheet, figure, page) => `Antenna Area in Espressif's own footprint, kicad-libraries d5b68fd, and in the ${sheet}, ${figure}, page ${page}`;
const LONG = { 1: [-8.75, -8.26], 14: [-8.75, 8.25], 15: [-6.985, 9.5], 26: [6.985, 9.5], 27: [8.75, 8.25], 40: [8.75, -8.26] };
const MINI = { 1: [-7, -5.95], 15: [-7, 5.95], 16: [-5.95, 7], 30: [5.95, 7], 31: [7, 5.95], 45: [7, -5.95], 46: [5.95, -7], 60: [-5.95, -7] };
const SMALL = { 1: [-5.9, -1.3], 11: [-5.9, 6.7], 12: [-4.8, 7.6], 24: [4.8, 7.6], 25: [5.9, 6.7], 35: [5.9, -1.3], 36: [4.8, -2.2], 48: [-4.8, -2.2] };

/** area: [left, top, right, bottom] of the antenna, with the end of the module at the top. pads: places of some pads in the same drawing. Both in mm */
export const MODULES = [
  { name: 'ESP32-WROOM-32E', is: /ESP32[-_]WROOM[-_]32E(?![A-Z])/i, area: [-9, -14.5, 9, -8.55], pads: { 1: [-8.75, -7.01], 14: [-8.75, 9.5], 15: [-5.72, 10.75], 24: [5.71, 10.75], 25: [8.75, 9.5], 38: [8.75, -7.01] }, basis: drawing('ESP32-WROOM-32E datasheet v2.1', 'Figure 13', 43) },
  { name: 'ESP32-S3-WROOM-1', is: /ESP32[-_]S3[-_]WROOM[-_]1(?![A-Z\d])/i, area: [-9, -15.75, 9, -9.8], pads: LONG, basis: drawing('ESP32-S3-WROOM-1 datasheet v1.8', 'Figure 11-1', 45) },
  { name: 'ESP32-S2-SOLO', is: /ESP32[-_]S2[-_]SOLO(?![-_]?(U|2))/i, area: [-9, -15.75, 9, -9.8], pads: LONG, basis: drawing('ESP32-S2-SOLO datasheet v1.8', 'Figure 10', 25) },
  { name: 'ESP32-WROVER-E', is: /ESP32[-_]WROVER[-_]E(?![A-Z])/i, area: [-9, -15.695, 9, -9.395], pads: { 1: [-8.75, -8.255], 19: [-8.75, 14.605], 20: [8.75, 14.605], 38: [8.75, -8.255] }, basis: drawing('ESP32-WROVER-E datasheet v2.4', 'Figure 15', 44) },
  { name: 'ESP32-S3-MINI-1', is: /ESP32[-_]S3[-_]MINI[-_]1(?![A-Z\d])/i, area: [-7.7, -12.8, 7.7, -7.7], pads: MINI, basis: drawing('ESP32-S3-MINI-1 datasheet', 'Figure 11-1', 45) },
  { name: 'ESP32-S2-MINI-1', is: /ESP32[-_]S2[-_]MINI[-_]1(?![A-Z\d])/i, area: [-7.7, -12.3, 7.7, -7.7], pads: MINI, basis: drawing('ESP32-S2-MINI-1 datasheet v1.6', 'Figure 10', 25) },
  { name: 'ESP32-C3-MINI-1', is: /ESP32[-_]C3[-_]MINI[-_]1(?![A-Z\d])/i, area: [-6.6, -8.3, 6.6, -2.9], pads: SMALL, basis: drawing('ESP32-C3-MINI-1 datasheet v2.3', 'Figure 11-1', 38) },
  { name: 'ESP32-C6-MINI-1', is: /ESP32[-_]C6[-_]MINI[-_]1(?![A-Z\d])/i, area: [-6.6, -8.3, 6.6, -2.9], pads: SMALL, basis: drawing('ESP32-C6-MINI-1 datasheet v1.5', 'Figure 11-1', 44) },
];

/** The same modules with a socket for a cable instead */
const SOCKET = /WROOM[-_]\d+[A-Z]*U[A-Z]?(?![A-Z])|MINI[-_]\d+U(?![A-Z])|SOLO[-_]?2?U(?![A-Z])|WROVER[-_](I|IB|IE)(?![A-Z])/i;
/** What usually is a module with a radio, but is not in the list. A bare chip is none */
const RADIO = /WROOM|WROVER|ESP32[-_]\w+[-_]MINI|ESP32[-_]MINI|ESP32[-_]\w+[-_]SOLO|\bESP[-_]?(01|07|12)(?!\d)|SUPER ?MINI|\bMDBT\d|\bRFM\d\d|\bRA-0\d|\bE\d\d-\d|\bRAK\d{3}|\bRN(42|2483|4871)|\bHC-0[56]\b|\bBM83|\bXBEE|NRF24L01.*(MODULE|PA|LNA)|(WI-?FI|BLUETOOTH|\bBLE|\bBT|LORA|ZIGBEE|RADIO|WIRELESS)[\w /+-]*MODULE|\bAP6\d{3}[A-Z]?\b/i;

/**
 * part: { value, footprint } -> { module, by: 'value' or 'footprint' }, { socket: true }, { unknown: true } for a radio module that is not
 * in the list, or null. The value counts first: modules of one shape often share a footprint
 */
export function moduleOf({ value = '', footprint = '' }) {
  for (const [by, text] of [['value', value], ['footprint', footprint.replace(/^.*:/, '')]]) {
    if (SOCKET.test(text)) return { socket: true, by };
    const module = MODULES.find((m) => m.is.test(text));
    if (module) return { module, by };
    if (RADIO.test(text)) return { unknown: true, by };
  }
  return null;
}

/**
 * Lays the drawing of a module on the pads of a part on the board, turned or seen from below as it may be.
 * own: Map(number of the pad -> [x, y] on the board) -> { place: (point of the drawing) -> point on the board, off: mm that the pads miss at most }, or null
 */
export function fit(module, own) {
  const pairs = Object.entries(module.pads).filter(([number]) => own.has(number)).map(([number, p]) => [p, own.get(number)]);
  if (pairs.length < 4) return null;
  const mean = (k, i) => pairs.reduce((sum, pair) => sum + pair[k][i], 0) / pairs.length;
  const [mx, my, nx, ny] = [mean(0, 0), mean(0, 1), mean(1, 0), mean(1, 1)];
  const tries = [1, -1].map((flip) => {
    let [c, s] = [0, 0];
    for (const [[x, y], [u, v]] of pairs) { const [a, b, p, q] = [(x - mx) * flip, y - my, u - nx, v - ny]; c += a * p + b * q; s += a * q - b * p; }
    const angle = Math.atan2(s, c);
    const place = ([x, y]) => { const [a, b] = [(x - mx) * flip, y - my]; return [nx + a * Math.cos(angle) - b * Math.sin(angle), ny + a * Math.sin(angle) + b * Math.cos(angle)]; };
    return { place, off: Math.max(...pairs.map(([p, q]) => { const [x, y] = place(p); return Math.hypot(x - q[0], y - q[1]); })) };
  });
  return tries.reduce((a, b) => (b.off < a.off ? b : a));
}
