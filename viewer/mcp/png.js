// Draws polygons and short texts into a PNG picture, with nothing but what Node has.
import { crc32, deflateSync } from 'node:zlib';

const LINES = 4; // for each pixel, so that edges are smooth

/** 7 rows of 5 points for each letter, one character a row: its points as a number in base 32. Drawn for this project */
const LETTERS = Object.fromEntries(`A ehhvhhh B uhhuhhu C ehggghe D uhhhhhu E vgguggv F vgguggg G ehgnhhf H hhhvhhh I e44444e J 72222ic K hiokoih L ggggggv M hrllhhh
N hhpljhh O ehhhhhe P uhhuggg Q ehhhlid R uhhukih S fgge11u T v444444 U hhhhhhe V hhhhha4 W hhhllla X hha4ahh Y hhha444 Z v1248gv
0 ehjlphe 1 4c4444e 2 ehh248v 3 v2421he 4 26aiv22 5 vgu11he 6 68guhhe 7 v124888 8 ehhehhe 9 ehhf12c
a 00e1fhf b ggmphhu c 00egghe d 11djhhf e 00ehvge f 698s888 g 0fhhf1e h ggmphhh i 40c444e j 20622ic k ggikoki l c44444e m 00qllhh
n 00mphhh o 00ehhhe p 00uhugg q 00djf11 r 00mpggg s 00ege1u t 88s8896 u 00hhhjd v 00hhha4 w 00hhlla x 00ha4ah y 00hhf1e z 00v248v
. 00000cc , 0000c48 : 0cc0cc0 - 000v000 + 044v440 / 01248g0 ( 2488842 ) 8422248 % op248j3 ° cic0000 µ 0hhhpmg ² c248e00 Ω 0ehhhar _ 000000v = 00v0v00 # aavavaa ~ 008l200 ; 0cc0c48 ' 4400000 " aa00000 ! 4444404 ? eh12404 * 04lel40 & cikckid < 1248421 > g84248g [ e88888e ] e22222e`
  .split(/\s+/).reduce((pairs, word, i) => (i % 2 ? pairs.at(-1).push(word) : pairs.push([word]), pairs), []));
const UNKNOWN = 'vhhhhhv';
export const LETTER = { wide: 6, high: 7 }; // points, with the gap to the next one

const partsOf = (colour) => [1, 3, 5].map((k) => parseInt(colour.slice(k, k + 2), 16));

export class Picture {
  constructor(width, height, colour) {
    Object.assign(this, { width, height, points: new Uint8Array(width * height * 3) });
    const own = partsOf(colour);
    for (let i = 0; i < this.points.length; i++) this.points[i] = own[i % 3];
  }

  /** polygons: they count together, so that one inside another is a hole. colour: '#rrggbb'. alpha: 0 to 1 */
  fill(polygons, colour, alpha = 1) {
    const own = partsOf(colour);
    const edges = polygons.flatMap((p) => p.map((a, i) => [a, p[(i + 1) % p.length]])).filter(([a, b]) => a[1] !== b[1]);
    let [top, bottom, left, right] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [[x, y]] of edges) [top, bottom, left, right] = [Math.min(top, y), Math.max(bottom, y), Math.min(left, x), Math.max(right, x)];
    const from = Math.max(0, Math.floor(left));
    const to = Math.min(this.width, Math.ceil(right) + 1);
    if (!(to > from)) return;
    const covered = new Float32Array(to - from);
    for (let row = Math.max(0, Math.floor(top)); row < Math.min(this.height, Math.ceil(bottom)); row++) {
      covered.fill(0);
      for (let n = 0; n < LINES; n++) {
        const y = row + (n + 0.5) / LINES;
        const cuts = edges.filter(([a, b]) => a[1] > y !== b[1] > y).map(([a, b]) => a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])).sort((p, q) => p - q);
        for (let i = 0; i + 1 < cuts.length; i += 2) {
          const [start, end] = [Math.max(from, cuts[i]), Math.min(to, cuts[i + 1])];
          for (let x = Math.floor(start); x < end; x++) covered[x - from] += (Math.min(end, x + 1) - Math.max(start, x)) / LINES;
        }
      }
      for (let x = from; x < to; x++) if (covered[x - from]) this.#mix(x, row, own, alpha * Math.min(1, covered[x - from]));
    }
  }

  #mix(x, y, own, share) {
    const at = (y * this.width + x) * 3;
    for (let k = 0; k < 3; k++) this.points[at + k] = Math.round(this.points[at + k] * (1 - share) + own[k] * share);
  }

  /** x, y: the left upper corner. size: pixels for each point of a letter */
  write(text, x, y, size, colour) {
    const own = partsOf(colour);
    [...text].forEach((letter, n) => {
      const rows = letter === ' ' ? '0000000' : LETTERS[letter] ?? UNKNOWN;
      [...rows].forEach((row, r) => {
        const points = parseInt(row, 32);
        for (let c = 0; c < 5; c++) {
          if (!(points & (16 >> c))) continue;
          for (let i = 0; i < size * size; i++) {
            const [px, py] = [Math.round(x) + (n * LETTER.wide + c) * size + (i % size), Math.round(y) + r * size + Math.floor(i / size)];
            if (px >= 0 && py >= 0 && px < this.width && py < this.height) this.#mix(px, py, own, 1);
          }
        }
      });
    });
  }

  /** -> the bytes of a .png file */
  png() {
    const chunk = (kind, data) => {
      const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
      const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
      length.writeUInt32BE(data.length);
      sum.writeUInt32BE(crc32(body));
      return Buffer.concat([length, body, sum]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(this.width, 0);
    head.writeUInt32BE(this.height, 4);
    head.set([8, 2], 8); // 8 bits for each of red, green and blue
    const wide = this.width * 3;
    const rows = Buffer.alloc((wide + 1) * this.height);
    for (let y = 0; y < this.height; y++) rows.set(this.points.subarray(y * wide, (y + 1) * wide), y * (wide + 1) + 1);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
  }
}
