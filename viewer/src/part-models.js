// Finds the CAD model for a footprint, and where it sits. Without any drawing.
// index: models3d/parts/index.json, { name: { pads: [[number, x, y, width, height]], place } } in KiCad's own footprint of each model.
import { Matrix4, MathUtils } from 'three';

const M = 0.001; // the file is in mm, the scene in metres
const SIZE = 0.3; // mm between what a name says and the size of a body
const SAME = 0.25; // mm between the middles of the pads of a footprint without a known name and those of a model, on average

/** The name without its library */
export const bare = (footprint) => footprint.replace(/^[^:]*:/, '');

/** A name without what does not change the part: larger pads, holes under it, the size of the pad in the middle */
const plain = (name) => name
  .replace(/^Pin_Header_(Straight|Angled)_(.*)$/i, (_, way, rest) => `PinHeader_${rest}_${/s/i.test(way[0]) ? 'Vertical' : 'Horizontal'}`)
  .replace(/^Socket_Strip_(Straight|Angled)_(.*)$/i, (_, way, rest) => `PinSocket_${rest}_${/s/i.test(way[0]) ? 'Vertical' : 'Horizontal'}`)
  .replace(/Pitch(?=[\d.]+mm)/i, 'P').replace(/(\d\.\d*?[1-9])0+(?=mm|x|_|$)/g, '$1').replace(/(\d)\.0+(?=mm|x|_|$)/g, '$1')
  .replace(/_?hand_?solder(ing)?/i, '').replace(/_(Pad[\d.]+x[\d.]+mm|ThermalVias|Mask[\d.]+x[\d.]+mm|Castellated|PullTab|Clearance[\d.]+mm|SMD)(?=_|$)/gi, '')
  .replace(/-\dEP(?=_|$)/, '').replace(/_EP[\d.]+x[\d.]+mm/, '').toLowerCase();

const FAMILIES = [
  ['qfp', /[LTVHU]*QFP/i], ['qfn', /[A-Z]*QFN|LFCSP|MLF/i], ['dfn', /[A-Z]*DFN|[WVU]SON|LLP/i], ['lga', /LGA/i],
  ['so', /[HT]*(SOIC|[TMSVQ]*SOP|SO)(?=[-_ ]?\d)/i], ['dip', /[PC]?DIP/i],
];

/** 'LQFP-48_7x7mm_P0.5mm' or 'LQFP-48_L7.0-W7.0-P0.50-LS9.0-BL' -> { family: 'qfp', pins: 48, size: [7, 7], pitch: 0.5 }, or null */
export function readPackage(name) {
  for (const [family, word] of FAMILIES) {
    const said = new RegExp(`(?:^|[^A-Za-z])(?:${word.source})[-_ ]?(\\d+)(?!\\d*\\.)(.*)`, 'i').exec(name);
    if (!said) continue;
    const rest = said.at(-1);
    const size = /(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:x[\d.]+)?\s*mm/i.exec(rest.replace(/_EP.*$/, '')) ?? /L(\d+(?:\.\d+)?)-W(\d+(?:\.\d+)?)/.exec(rest);
    const pitch = /P(?:itch)?(\d+(?:\.\d+)?)/.exec(rest)?.[1];
    return { family, pins: Number(said.at(-2)), size: size && family !== 'dip' ? [Number(size[1]), Number(size[2])].sort((a, b) => a - b) : null, pitch: pitch ? Number(pitch) : null };
  }
  return null;
}

// other names of the same thing. A list is tried in its order, and the pads decide
const KNOWN = [
  [/TSOT-?23-?6/i, ['TSOT-23-6', 'SOT-23-6']], [/TSOT-?23-?5/i, ['TSOT-23-5', 'SOT-23-5']],
  [/SOT-?23-?8/i, ['SOT-23-8']], [/SOT-?23-?6|SOT-?26(?!\d)|SC-?74(?!A)/i, ['SOT-23-6']], [/SOT-?23-?5|SOT-?25(?!\d)|SC-?74A/i, ['SOT-23-5']],
  [/SOT-?23(-?3)?(?!-?\d)|SC-?59|TO-?236/i, ['SOT-23', 'SOT-23-3']], [/SOT-?223|TO-?261/i, ['SOT-223']], [/SOT-?89/i, ['SOT-89-3']], [/SOT-?143/i, ['SOT-143']],
  [/SOT-?363|SC-?70-?6|SC-?88(?!A)|TSSOP-?6/i, ['SOT-363_SC-70-6']], [/SOT-?353|SC-?70-?5|SC-?88A/i, ['SOT-353_SC-70-5']], [/SOT-?323|SC-?70(-?3)?(?!-?\d)/i, ['SOT-323_SC-70']],
  [/SOT-?563/i, ['SOT-563']],
  [/TO-?252|DPAK/i, ['TO-252-2', 'TO-252-3_TabPin2', 'TO-252-3_TabPin4', 'TO-252-4']], [/TO-?263|D2PAK/i, ['TO-263-2', 'TO-263-3_TabPin2', 'TO-263-5_TabPin3']],
  [/SOD-?123F/i, ['D_SOD-123F']], [/SOD-?123/i, ['D_SOD-123']], [/SOD-?128/i, ['D_SOD-128']], [/SOD-?323F/i, ['D_SOD-323F']], [/SOD-?323/i, ['D_SOD-323']],
  [/SOD-?523/i, ['D_SOD-523']], [/SOD-?882/i, ['D_SOD-882']], [/SOD-?923/i, ['D_SOD-923']], [/(?<![A-Z])SMA(?![A-Z]*[-_]?(Amph|Molex|Conn|Jack))|DO-?214AC/i, ['D_SMA']],
  [/(?<![A-Z])SMB(?![A-Z])|DO-?214AA/i, ['D_SMB']], [/(?<![A-Z])SMC(?![A-Z])|DO-?214AB/i, ['D_SMC']], [/(?<![A-Z])SMF(?![A-Z])|DO-?219AB/i, ['D_SMF']], [/MiniMELF|SOD-?80|LL-?34/i, ['D_MiniMELF']],
  [/TO-?92/i, ['TO-92_Inline', 'TO-92', 'TO-92_Inline_Wide']], [/TO-?220-?5/i, ['TO-220-5_Vertical']], [/TO-?220-?2/i, ['TO-220-2_Vertical']], [/TO-?220/i, ['TO-220-3_Vertical']], [/TO-?247/i, ['TO-247-3_Vertical']],
  [/HC-?49.*(SMD|SD)/i, ['Crystal_SMD_HC49-SD']], [/HC-?49-?(U|S)?/i, ['Crystal_HC49-4H_Vertical', 'Crystal_HC49-U_Vertical']],
  [/(Crystal|Osc|XTAL|SMD).*3225|TSX-?3225/i, ['Crystal_SMD_3225-4Pin_3.2x2.5mm']], [/(Crystal|XTAL).*2016/i, ['Crystal_SMD_2016-4Pin_2.0x1.6mm']], [/(Crystal|XTAL).*2520/i, ['Crystal_SMD_2520-4Pin_2.5x2.0mm']],
  [/(Crystal|XTAL).*3215/i, ['Crystal_SMD_3215-2Pin_3.2x1.5mm']], [/(Crystal|XTAL).*5032/i, ['Crystal_SMD_5032-2Pin_5.0x3.2mm']],
  [/WS2812B?-?MINI|SK6812-?MINI(?!-?E)|3535/i, ['LED_WS2812B-Mini_PLCC4_3.5x3.5mm']],
  [/(WS2812|SK6812|NEOPIXEL|LED).*(PLCC-?4|5050|5\.0x5\.0)|WS2812/i, ['LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', 'LED_WS2812_PLCC6_5.0x5.0mm_P1.6mm', 'LED_RGB_5050-6']],
  [/WROOM-?32E/i, ['ESP32-WROOM-32E']], [/WROOM-?32U/i, ['ESP32-WROOM-32U']], [/WROOM-?32|ESP-?32S/i, ['ESP32-WROOM-32', 'ESP32-WROOM-32E']], [/S3-?WROOM-?2/i, ['ESP32-S3-WROOM-2']], [/S3-?WROOM/i, ['ESP32-S3-WROOM-1']],
  [/C3-?WROOM-?02U/i, ['ESP32-C3-WROOM-02U']], [/C3-?WROOM/i, ['ESP32-C3-WROOM-02']], [/ESP-?12/i, ['ESP-12E']], [/ESP-?WROOM-?02/i, ['ESP-WROOM-02']],
  [/USB4105/i, ['USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal']], [/USB4085/i, ['USB_C_Receptacle_GCT_USB4085']], [/USB4125/i, ['USB_C_Receptacle_GCT_USB4125-xx-x_6P_TopMnt_Horizontal']], [/USB4135/i, ['USB_C_Receptacle_GCT_USB4135-GF-A_6P_TopMnt_Horizontal']],
  [/SRD-?\d\dV|SRD_Series|SONGLE|(?<![A-Z])SRD(?![A-Z])/i, ['Relay_SPDT_SANYOU_SRD_Series_Form_C', 'Relay_SPST_SANYOU_SRD_Series_Form_A']], [/G5LE/i, ['Relay_SPDT_Omron-G5LE-1']], [/G5NB/i, ['Relay_SPST_Omron_G5NB']],
  [/HLK-?(PM|2M)/i, ['Converter_ACDC_Hi-Link_HLK-PMxx']], [/HLK-?5M/i, ['Converter_ACDC_Hi-Link_HLK-5Mxx']], [/DHT-?11/i, ['Aosong_DHT11_5.5x12.0_P2.54mm']],
  [/PTS810/i, ['SW_SPST_PTS810']], [/B3U-?1000/i, ['SW_SPST_B3U-1000P']], [/TL3342/i, ['SW_SPST_TL3342']], [/TS-?1088/i, ['SW_SPST_TS-1088-xR020']], [/PTS645S/i, ['SW_SPST_PTS645Sx43SMTR92']],
  [/(SW|Button|Tact|KEY).*(6x6|6mm|6\.0x6)|B3F|PTS645/i, ['SW_PUSH_6mm', 'SW_TH_Tactile_Omron_B3F-100x', 'SW_SPST_PTS645Sx43SMTR92', 'SW_SPST_B3S-1000']],
  [/T49\dA|EIA-?3216|Tant.*_A(?![a-z])/i, ['CP_EIA-3216-18_Kemet-A']], [/T49\dB|EIA-?3528|Tant.*_B(?![a-z])/i, ['CP_EIA-3528-21_Kemet-B']], [/T49\dC|EIA-?6032|Tant.*_C(?![a-z])/i, ['CP_EIA-6032-28_Kemet-C']], [/T49\dD|EIA-?7343|Tant.*_D(?![a-z])/i, ['CP_EIA-7343-31_Kemet-D']],
  [/TYPE-?C-31|USB_?-?C.*(16P|HRO|USB2\.0)/i, ['USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal']], [/HF32F|G5NB/i, ['Relay_SPST_Omron_G5NB']],
  [/BM[EP]280/i, ['Bosch_LGA-8_2.5x2.5mm_P0.65mm_ClockwisePinNumbering']], [/BME68\d/i, ['Bosch_LGA-8_3x3mm_P0.8mm_ClockwisePinNumbering']],
  [/BMRA00050530/i, ['L_Chilisin_BMRA00050530']], [/SRN4018/i, ['L_Bourns-SRN4018']], [/SRN6045/i, ['L_Bourns_SRN6045TA']],
];

// the names of IPC-7351 count in tenths of a millimetre: RESC1608X55N is 1.6 x 0.8 mm, which people call 0603
const METRIC = { '0603': '0201', 1005: '0402', 1608: '0603', 2012: '0805', 2013: '0805', 3216: '1206', 3225: '1210', 4532: '1812', 5025: '2010', 6332: '2512' };
const IPC = /^(RES|CAP|IND|LED|FUS|BEAD)[A-Z]{0,2}(\d{4})X\d/i;
const CHIP = /(?<![\d.])(0201|0402|0603|0805|1206|1210|1808|1812|2010|2220|2512)(?![\d]|\.\d)/;
const LETTERS = [[/^(LED|D\d.*LED)/i, 'LED'], [/^(RES|R)(?=[_\d])/i, 'R'], [/^(CAP|C)(?=[_\d])/i, 'C'], [/^(IND|L|FB|BEAD)(?=[_\d])/i, 'L'], [/^F(use|_|\d)/i, 'Fuse'], [/^D(_|\d)/i, 'D']];

/** Models that may be this part, by its names only: { sure } for the one with the very name, else { maybe: [names] } */
export function namesFor({ footprint, ref = '', value = '' }, index, names = tidy(index)) {
  const name = bare(footprint);
  if (index[name]) return { sure: name };
  const same = names.get(plain(name));
  if (same) return { sure: same };
  const [, sort, metric] = IPC.exec(name) ?? [];
  const chip = METRIC[metric] ? [name, METRIC[metric]] : CHIP.exec(name);
  if (chip) {
    const letter = { RES: 'R', CAP: 'C', IND: 'L', BEA: 'L', LED: 'LED', FUS: 'Fuse' }[METRIC[metric] && sort.slice(0, 3).toUpperCase()] ?? LETTERS.find(([word]) => word.test(name))?.[1] ?? LETTERS.find(([word]) => word.test(ref))?.[1];
    const kind = letter === 'D' && /LED/i.test(`${name} ${value}`) ? 'LED' : letter;
    const found = kind && Object.keys(index).find((n) => n.startsWith(`${kind}_${chip[1]}_`));
    if (found) return { maybe: [found] };
  }
  const known = KNOWN.find(([word]) => word.test(name));
  if (known) return { maybe: known[1].filter((n) => index[n]) };
  const rows = /(?:^|[^\d])([12])x0?(\d{1,2})(?!\d)/i.exec(name);
  if (rows && /header|socket|strip|pin|conn/i.test(name)) {
    const kind = /socket|female/i.test(name) ? 'Socket' : 'Header';
    const pitch = /P(?:itch)?(\d\.\d+)/.exec(name)?.[1];
    return { maybe: Object.keys(index).filter((n) => n.startsWith(`Pin${kind}_${rows[1]}x${rows[2].padStart(2, '0')}_`) && (!pitch || Number(/_P([\d.]+)mm/.exec(n)[1]) === Number(pitch)) && /Horiz|Angle/i.test(name) === /Horizontal/.test(n)) };
  }
  const said = readPackage(name);
  if (!said) return { maybe: [] };
  const maybe = Object.keys(index).filter((n) => {
    const own = readPackage(n);
    return own && own.family === said.family && own.pins === said.pins
      && !(said.size && own.size && own.size.some((v, i) => Math.abs(v - said.size[i]) > SIZE)) && !(said.pitch && own.pitch && Math.abs(said.pitch - own.pitch) > 0.02);
  });
  return { maybe };
}

const tidied = new WeakMap();
function tidy(index) {
  // of two that differ only in the pad below, the simple one is kept
  if (!tidied.has(index)) tidied.set(index, new Map(Object.keys(index).sort((a, b) => b.length - a.length).map((name) => [plain(name), name])));
  return tidied.get(index);
}

const turned = ([x, y], quarters) => [[x, y], [y, -x], [-x, -y], [-y, x]][quarters]; // against the clock on the screen, with y down
const middle = (points) => [0, 1].map((k) => (Math.min(...points.map((p) => p[k])) + Math.max(...points.map((p) => p[k]))) / 2);

/** The pads of a part as in the library: those of a part on the back are mirrored in the file */
export const padsAsDrawn = ({ side, own }) => own.pads.filter((p) => p.kind !== 'np_thru_hole').map(({ number, name, at: [x, y], size: [w, h], turn, drill }) => {
  const [c, s] = [Math.abs(Math.cos((turn * Math.PI) / 180)), Math.abs(Math.sin((turn * Math.PI) / 180))];
  return { number, name, at: [x, side === 'back' ? -y : y], size: [w * c + h * s, w * s + h * c], drill };
});

/** Only the pads around the edge: makers draw those in the middle in many ways. at(pad): its middle */
function outer(list, at) {
  if (list.length < 6) return list;
  const m = middle(list.map(at));
  const half = [0, 1].map((k) => Math.max(...list.map((p) => Math.abs(at(p)[k] - m[k]))));
  return Math.min(...half) < 0.2 ? list : list.filter((p) => at(p).some((v, k) => Math.abs(v - m[k]) > half[k] * 0.55));
}

/**
 * How to lay a model on other pads: turned by quarters and shifted, so that its leads stand on pads with the same numbers.
 * wanted: the pads of the model, from the index. pads: from padsAsDrawn()
 * -> { quarters, shift: [x, y], off: mean distance between the middles, mm, like: are the pads of about the same size? }, or null if it does not fit
 */
export function fit(wanted, pads) {
  wanted = outer(wanted, (p) => p.slice(1, 3));
  pads = outer(pads, (p) => p.at);
  if (!pads.length || !wanted.length) return null;
  const numbers = (list) => new Set(list.filter(Boolean));
  const [a, b] = [numbers(wanted.map((p) => p[0])), numbers(pads.map((p) => p.number))];
  const common = [...a].filter((n) => b.has(n));
  const byNumber = common.length >= Math.max(1, Math.min(a.size, b.size) - 1); // one of them may lack the pad in the middle
  if (Math.abs(a.size - b.size) > 1 && !byNumber) return null;
  const once = common.filter((n) => wanted.filter((p) => p[0] === n).length === 1 && pads.filter((p) => p.number === n).length === 1);
  let best = null;
  for (let quarters = 0; quarters < 4; quarters++) {
    const places = wanted.map(([number, x, y, w, h]) => ({ number, at: turned([x, y], quarters), size: quarters % 2 ? [h, w] : [w, h] }));
    const shifts = [[0, 0]];
    const [from, to] = byNumber && once.length > 1
      ? [once.map((n) => places.find((p) => p.number === n).at), once.map((n) => pads.find((p) => p.number === n).at)]
      : [places.map((p) => p.at), pads.map((p) => p.at)];
    const [m, n] = [middle(from), middle(to)];
    shifts.push([n[0] - m[0], n[1] - m[1]]);
    for (const shift of shifts) {
      let sum = 0;
      const fits = places.every(({ number, at: [x, y] }) => {
        const near = pads.filter((p) => !byNumber || !common.includes(number) || p.number === number)
          .map((p) => ({ dx: Math.abs(p.at[0] - x - shift[0]), dy: Math.abs(p.at[1] - y - shift[1]), size: p.size })).sort((p, q) => p.dx + p.dy - q.dx - q.dy)[0];
        if (!near) return false;
        sum += Math.hypot(near.dx, near.dy);
        // the middle of a lead may lie a third of the pad beside the middle of the pad
        return (byNumber && !common.includes(number)) || (near.dx <= 0.06 + near.size[0] * 0.36 && near.dy <= 0.06 + near.size[1] * 0.36);
      });
      if (!fits) continue;
      const off = sum / places.length + (shift[0] || shift[1] ? 0.001 : 0) + quarters * 1e-4; // as drawn, if there is nothing to choose
      const like = places.every(({ at: [x, y], size }) => pads.some((p) => Math.hypot(p.at[0] - x - shift[0], p.at[1] - y - shift[1]) < SAME * 2 && [0, 1].every((k) => p.size[k] / size[k] > 0.55 && p.size[k] / size[k] < 1.8)));
      if (!best || off < best.off) best = { quarters, shift, off, like };
    }
  }
  return best;
}

/** Do the leads stand on the pads with the place that the file gives? Also yes if a model is tilted or stretched, because somebody meant that */
function standsOn({ offset, rotate, scale }, as, wanted, pads) {
  const quarters = (as.rotate[2] - rotate[2]) / 90;
  if (rotate[0] !== as.rotate[0] || rotate[1] !== as.rotate[1] || scale.some((v) => v !== 1) || !Number.isInteger(quarters)) return true;
  const q = ((quarters % 4) + 4) % 4;
  const there = wanted.map(([number, x, y, w, h]) => {
    const [a, b] = turned([x - as.offset[0], y + as.offset[1]], q);
    return [number, a + offset[0], b - offset[1], ...(q % 2 ? [h, w] : [w, h])];
  });
  const found = fit(there, pads);
  return found ? !found.quarters && Math.hypot(...found.shift) < 0.4 : false;
}

const PACKAGES = /^(LQFP|[UW]?QFN|DFN|[WU]SON|SOIC|SOP|T?SSOP|MSOP|HTSSOP|SOT|TSOT|Bosch_LGA|LGA|ESP|USB_C|TO-2)/;

/** '5V' for VBUS, '8' for IO8/SDA: how the pins of small boards are told apart */
const pinCalled = (name) => (/^(VBUS|VIN|\+?5V)/i.test(name) ? '5V' : /^\+?3(V3|\.3V)/i.test(name) ? '3V3' : /^G(ND)?$/i.test(name) ? 'GND' : /(\d+)/.exec(name)?.[1] ?? '');

/** A small board on the board. Its makers number the pins in many ways, so the names count, if the file has them */
function fitBoard(wanted, pads) {
  const calls = pads.map((p) => ({ ...p, number: pinCalled(p.name) })).filter((p) => p.number);
  const known = new Set(calls.map((p) => p.number));
  const count = wanted.filter((p) => known.has(pinCalled(p[0]))).length;
  if (count < wanted.length / 2) return fit(wanted.map(([, ...rest]) => ['', ...rest]), pads.map((p) => ({ ...p, number: '' })));
  return fit(wanted.map(([name, ...rest]) => [pinCalled(name), ...rest]).filter(([name]) => known.has(name) && name !== 'GND'), calls);
}
const SUPERMINI = /C3[-_ ]?Super[-_ ]?Mini/i;

/**
 * part: from readShape(). -> [{ name, offset, rotate, scale, quarters, shift, how }], where offset, rotate and scale are KiCad's,
 * and quarters and shift lay it on pads that are not those of KiCad's own footprint. how: 'file', 'name' or 'pads'
 */
export function findModels(part, index) {
  const pads = padsAsDrawn(part);
  const still = { quarters: 0, shift: [0, 0] };
  const mini = index['ESP32-C3-SuperMini'];
  if (mini && SUPERMINI.test(`${part.value} ${part.footprint}`) && pads.length >= 8) {
    const found = fitBoard(mini.pads, pads);
    // with pins it stands on their plastic
    if (found) return [{ name: 'ESP32-C3-SuperMini', offset: [0, 0, pads.some((p) => p.drill) ? 2.54 : 0], rotate: [0, 0, 0], scale: [1, 1, 1], quarters: found.quarters, shift: found.shift, how: 'name' }];
  }
  const usual = (name) => { const [x = 0, y = 0, z = 0, a = 0, b = 0, c = 0] = index[name].place ?? []; return { offset: [x, y, z], rotate: [a, b, c], scale: [1, 1, 1] }; };
  const named = part.models.flatMap((model) => {
    const { sure } = namesFor({ footprint: model.name }, index);
    return sure ? [{ ...model, name: sure, ...still, how: 'file' }] : [];
  });
  if (named.length === 1) {
    // some files of the same name in other libraries lie elsewhere, and people move models until they look right: the pads tell
    const [one] = named;
    const better = standsOn(one, usual(one.name), index[one.name].pads, pads) ? null : fit(index[one.name].pads, pads);
    return [better ? { ...one, ...usual(one.name), quarters: better.quarters, shift: better.shift } : one];
  }
  if (named.length) return named;
  const names = [part, ...part.models.map((m) => ({ ...part, footprint: m.name }))].flatMap((said) => { const { sure, maybe = [] } = namesFor(said, index); return sure ? [sure] : maybe; });
  const tryAll = (list, how, good = () => true) => list.map((name) => ({ name, ...usual(name), ...fit(index[name].pads, pads), how })).filter((one) => one.off !== undefined && good(one)).sort((a, b) => a.off - b.off).slice(0, 1);
  const found = tryAll(names, 'name');
  const kind = /^(R|C|L|LED|Fuse)_\d{4}_/.exec(names[0])?.[1];
  if (!found.length && kind && pads.length === 2) { // the name of another size: the pads tell the true one
    found.push(...tryAll(Object.keys(index).filter((n) => new RegExp(`^${kind}_\\d{4}_`).test(n)), 'pads', ({ off, like }) => like && off < SAME));
  }
  if (found.length || pads.length < 4 || pads.some((p) => p.drill)) return found.map(({ off, like, ...rest }) => rest);
  const count = (list) => new Set(list.filter(Boolean)).size;
  const own = count(outer(pads, (p) => p.at).map((p) => p.number));
  const alike = Object.keys(index).filter((n) => PACKAGES.test(n) && count(outer(index[n].pads, (p) => p.slice(1, 3)).map((p) => p[0])) === own);
  return tryAll(alike, 'pads', ({ off, like }) => like && off < SAME).map(({ off, like, ...rest }) => rest);
}

/** Where a found model stands in the scene: metres, y up. thickness: of the board in mm. KiCad's order: scale, turn, shift, then the footprint */
export function placeOf(part, { offset, rotate, scale, quarters = 0, shift = [0, 0] }, thickness) {
  const turn = (axis, degrees) => new Matrix4()[`makeRotation${axis}`](MathUtils.degToRad(degrees));
  const move = (x, y, z) => new Matrix4().makeTranslation(x * M, y * M, z * M);
  const place = footprintPlace(part, thickness)
    .multiply(move(shift[0], -shift[1], 0)).multiply(turn('Z', quarters * 90))
    .multiply(move(...offset)).multiply(turn('Z', -rotate[2])).multiply(turn('Y', -rotate[1])).multiply(turn('X', -rotate[0])).multiply(new Matrix4().makeScale(...scale));
  return place.multiply(turn('X', 90)); // the models lie in the scene's way already: undo that first
}

/** The place of a footprint for things drawn with x to the right, y away and z up from the board, in metres */
export function footprintPlace({ at: [x, y, angle], side }, thickness) {
  const turn = (axis, degrees) => new Matrix4()[`makeRotation${axis}`](MathUtils.degToRad(degrees));
  const place = turn('X', -90).multiply(new Matrix4().makeTranslation(x * M, -y * M, (side === 'back' ? 0 : thickness) * M)).multiply(turn('Z', angle));
  return side === 'back' ? place.multiply(turn('X', 180)) : place;
}
