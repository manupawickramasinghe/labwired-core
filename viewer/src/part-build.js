// Builds a proper package for a footprint without a CAD model, from its own pads and outline: a body with leads, metal ends,
// pins or a shield, in its true size. Heights are the usual ones of such parts, because a footprint does not say them.
//
// Drawn like CAD: mm, x to the right, y away, z up from the board. The scene places it with footprintPlace().
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { bare, padsAsDrawn, readPackage } from './part-models.js';

// Usual heights in mm, by the name of the footprint
const HEIGHTS = [
  [/PinHeader|PinSocket/i, 8.5], [/USB/i, 3.2], [/Relay/i, 15], [/HLK|Converter_ACDC/i, 15], [/Terminal/i, 10], [/ESP|WROOM|MINI|SuperMini/i, 3.2],
  [/SOT-?223/i, 1.8], [/SOT|SC-70/i, 1.1], [/SO-|SOIC|SOP/i, 1.75], [/QF[NP]|DFN/i, 0.9], [/SOD/i, 1.1], [/SW_|Button/i, 2],
  [/^[^:]*:?(CP|C_Elec)/i, 2.8], [/0201/, 0.3], [/0402/, 0.5], [/R_0603|R_0805|R_1206/, 0.5], [/0603|0805|1206|1808/, 0.9], [/Fuse|Varistor/i, 6],
];

/** Usual height of a part, in mm */
export function heightOf({ footprint, box: [x1, y1, x2, y2] }) {
  const known = HEIGHTS.find(([name]) => name.test(footprint))?.[1];
  return known ?? Math.min(Math.max(Math.min(x2 - x1, y2 - y1) * 0.5, 0.4), 12);
}

const clamp = (v, low, high) => Math.min(Math.max(v, low), high);
const flat = (geometry) => (geometry.index ? geometry.toNonIndexed() : geometry);

/** The corners of a w by d box with cut or round corners, against the clock */
function ring(w, d, corner = 0, steps = 1) {
  const r = Math.min(corner, w / 2 - 1e-3, d / 2 - 1e-3);
  if (r <= 0) return [[w / 2, d / 2], [-w / 2, d / 2], [-w / 2, -d / 2], [w / 2, -d / 2]];
  return [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]].flatMap(([sx, sy, q]) => Array.from({ length: steps + 1 }, (_, i) => {
    const a = (q + i / steps) * (Math.PI / 2);
    return [sx * (w / 2 - r) + r * Math.cos(a), sy * (d / 2 - r) + r * Math.sin(a)];
  }));
}

/** A solid between rings of the same number of corners, each at a height: [[points, z], ...] from the bottom up */
function loft(rings) {
  const at = [];
  const push = (...points) => { for (const p of points) at.push(...p); };
  for (let k = 1; k < rings.length; k++) {
    const [[low, z1], [high, z2]] = [rings[k - 1], rings[k]];
    low.forEach((a, i) => {
      const j = (i + 1) % low.length;
      const [p, q, r, s] = [[...a, z1], [...low[j], z1], [...high[j], z2], [...high[i], z2]];
      push(p, q, r, p, r, s);
    });
  }
  const [[bottom, zb], [top, zt]] = [rings[0], rings.at(-1)];
  for (let i = 2; i < top.length; i++) {
    push([...top[0], zt], [...top[i - 1], zt], [...top[i], zt]);
    push([...bottom[0], zb], [...bottom[i], zb], [...bottom[i - 1], zb]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(at), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A box from z1 to z2 with bevelled upper edges. slope: how much narrower each side gets towards the top, as moulded plastic does */
function box(w, d, z1, z2, { bevel = 0, slope = 0, corner = 0, steps = 1, at: [x, y] = [0, 0] } = {}) {
  const b = Math.min(bevel, (z2 - z1) / 2, w / 4, d / 4);
  const rings = [[ring(w, d, corner, steps), z1]];
  if (b) rings.push([ring(w - 2 * slope, d - 2 * slope, corner, steps), z2 - b], [ring(w - 2 * slope - 2 * b, d - 2 * slope - 2 * b, Math.max(corner - b, corner ? 0.01 : 0), steps), z2]);
  else rings.push([ring(w - 2 * slope, d - 2 * slope, corner, steps), z2]);
  const solid = loft(rings).translate(x, y, 0);
  return steps > 1 ? toCreasedNormals(solid, 0.5) : solid;
}

/** An IC body, whose sides lean in from the line where the two halves of the mould met */
function moulded(w, d, z1, z2, middle = (z1 + z2) / 2) {
  const lean = (z2 - z1) * 0.07;
  const cut = Math.min(0.12, w * 0.05, d * 0.05);
  return loft([[ring(w - 2 * lean, d - 2 * lean, cut), z1], [ring(w, d, cut), middle], [ring(w - 2 * lean, d - 2 * lean, cut), z2]]);
}

const rod = (r, z1, z2, [x, y] = [0, 0], sides = 32) => flat(new THREE.CylinderGeometry(r, r, z2 - z1, sides)).rotateX(Math.PI / 2).translate(x, y, (z1 + z2) / 2);
/** A round body with a rounded edge at the top */
const can = (r, z1, z2, edge, at = [0, 0]) => {
  const curve = [[0, z1], [r, z1], [r, z2 - edge], ...[1, 2, 3].map((i) => [r - edge + edge * Math.cos((i * Math.PI) / 6), z2 - edge + edge * Math.sin((i * Math.PI) / 6)]), [0, z2]];
  return toCreasedNormals(flat(new THREE.LatheGeometry(curve.map(([a, b]) => new THREE.Vector2(a, b)), 40).rotateX(Math.PI / 2)), 0.5).translate(...at, 0);
};

/** A strip of metal, t thick and w wide, along points [out, z] in the direction `turn` from `at` */
function strip(points, t, w, [x, y], turn) {
  const side = (sign) => points.map(([a, b], i) => {
    const [[ax, ay], [bx, by]] = [points[Math.max(i - 1, 0)], points[Math.min(i + 1, points.length - 1)]];
    const long = Math.hypot(bx - ax, by - ay) || 1;
    return new THREE.Vector2(a - (sign * t * (by - ay)) / long / 2, b + (sign * t * (bx - ax)) / long / 2);
  });
  const shape = new THREE.Shape([...side(1), ...side(-1).toReversed()]);
  const solid = flat(new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false })).translate(0, 0, -w / 2).rotateX(Math.PI / 2).rotateZ(turn).translate(x, y, 0);
  return solid;
}

/** A gull-wing lead: from the body at height h down to a foot on the board. far, near: where the foot ends and the body begins, from the middle */
function gullWing(far, near, h, t, w, across, turn) {
  const foot = clamp((far - near) * 0.5, t, 0.9);
  const bend = Math.min(t, (far - near - foot) / 3, h / 3);
  const c = [Math.cos(turn), Math.sin(turn)];
  return strip([[near - 0.1, h], [far - foot - bend * 1.6, h], [far - foot - bend * 0.9, h - bend * 0.35], [far - foot - bend * 0.4, bend + t / 2], [far - foot + bend * 0.5, t / 2 + 0.01], [far, t / 2]], t, w, [-c[1] * across, c[0] * across], turn);
}

/** A square post with cut ends */
const post = (size, z1, z2, [x, y]) => {
  const [thick, thin, cut] = [ring(size, size), ring(size * 0.45, size * 0.45), size * 0.5];
  return loft([[thin, z1], [thick, z1 + cut], [thick, z2 - cut], [thin, z2]]).translate(x, y, 0);
};

const EMPTY = /TestPoint|(?<![A-Z])TP\d|MountingHole|ToolingHole|Fiducial|NetTie|Net_Tie|SolderJumper|SolderWire|Logo|Symbol|kibuzzard|PCB_?Antenna|Antenna_PCB|CardEdge|Edge_?Connector/i;
const MODULE = /ESP-?(32|8266|12|07|WROOM)|WROOM|WROVER|MINI-1|XIAO|SuperMini|Feather|NodeMCU|_Module|Breakout|DevKit|Pico(?!\w)|GY-|TP4056/i;
const DISPLAY = /OLED|SSD130\d|SH110\d|(?<![A-Z])LCD|128x(32|64)/i;
const PINS_UP = /^(J|P|H|CN|CON|X|JP|SV|K_)\d*/i;

/** What sort of package to build */
function sortOf(part, pads, [w, d]) {
  const [footprint, name] = [bare(part.footprint), `${bare(part.footprint)} ${part.value}`];
  const tht = pads.filter((p) => p.drill).length > pads.length / 2;
  if (/Cherry|Keyswitch|(?<![A-Z])MX_/i.test(footprint)) return 'key';
  if (part.button) return 'button';
  if (/^(SW|S|BTN?|KEY)\d/i.test(part.ref) && pads.length > 1 && pads.length < 8 && !/DIP|Slide|SPDT|DPDT|Rotary|Encoder/i.test(name)) return 'button';
  if (part.led) return pads.length > 2 ? 'led-plcc' : tht ? 'led-round' : 'led-chip';
  if (EMPTY.test(footprint) || /^(TP|MH|FID|LOGO|JP.*Bridg)/i.test(part.ref) || !pads.length) return null;
  if (DISPLAY.test(name)) return 'display';
  const apart = Math.min(...pads.flatMap((p, i) => pads.slice(i + 1).map((q) => Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1]))));
  if (/^(J|P|CN|CON|X)\d/i.test(part.ref) && pads.length > 4 && (tht ? apart < 1.2 : Math.min(w, d) > 11)) return tht ? 'shell' : 'slot';
  if (tht && /^(J|P|CN|CON)\d/i.test(part.ref) && !/USB|Terminal|JST|Socket/i.test(footprint)) return 'header';
  if (MODULE.test(name) && w * d > 60) return 'module';
  if (/Relay|SRD-|HF\d\dF|G5[LN]/i.test(name) || /^K\d/.test(part.ref)) return 'relay';
  if (/HLK|Converter|AC-?DC|DC-?DC/i.test(name)) return 'potted';
  if (/USB|HDMI|microSD|SD_?Card|TF-?01/i.test(footprint)) return 'shell';
  if (/Terminal|Screw|KF\d{3}|Phoenix|DG\d{3}|WAGO/i.test(footprint)) return 'terminal';
  if (/^(Y|X|XTAL|Q?Y)\d/.test(part.ref) || /Crystal|HC-?49|Resonator|Oscillator/i.test(name)) return tht ? 'crystal-tall' : 'crystal';
  if (/CP_|C_Elec|Elec|Radial/i.test(name) && (tht || Math.abs(w - d) < 0.4 * w)) return tht ? 'can' : 'can-smd';
  if (/Buzzer|Speaker/i.test(name)) return 'buzzer';
  if (tht) {
    if (pads.length === 2) {
      if (/^(R|L|D|F)\d/i.test(part.ref)) return 'axial';
      if (/^(C|RV|MOV|TH|NTC)/i.test(part.ref)) return 'disc';
    }
    if (/Socket|Female|Receptacle/i.test(name)) return 'socket';
    if (/JST|(?<![A-Z])(XH|PH|EH|VH)(?![A-Z])|Molex|Wafer/i.test(name)) return 'housing';
    if (PINS_UP.test(part.ref) || /Header|Conn/i.test(name)) return 'header';
    return readPackage(name)?.family === 'dip' || (/^(U|IC|OK)\d/i.test(part.ref) && pads.length > 3) ? 'dip' : 'case';
  }
  if (pads.length === 1) return /^(U|IC)/i.test(part.ref) ? 'chip' : null; // a pad for a wire
  if (PINS_UP.test(part.ref) && !/^(X|H)\d/i.test(part.ref)) return 'housing';
  if (pads.length === 2) return /^D/i.test(part.ref) ? 'diode' : /^L\d/i.test(part.ref) && Math.min(w, d) > 2 ? 'inductor' : 'ends';
  return 'chip';
}

/**
 * part: from readShape(), with led: is it one? and button: is it one? -> [{ role, finish, colour?, geometry }] in metres, or [] for
 * footprints without a part, such as test points. role: body, lead, mark, led or plunger
 */
export function buildPart(part) {
  const all = padsAsDrawn(part).map((p) => ({ ...p, at: [p.at[0], -p.at[1]] })); // y away from here on
  // a pad in the middle, or holes in it, say nothing about the leads
  // small boards on the board often have only their pins drawn as the body, and their outline as lettering
  const [bx1, by1, bx2, by2] = DISPLAY.test(`${bare(part.footprint)} ${part.value}`) ? part.own.all : part.own.box;
  const [oy1, oy2] = part.side === 'back' ? [by1, by2] : [-by2, -by1];
  const px = [Math.min(...all.map((p) => p.at[0] - p.size[0] / 2)), Math.max(...all.map((p) => p.at[0] + p.size[0] / 2))];
  const py = [Math.min(...all.map((p) => p.at[1] - p.size[1] / 2)), Math.max(...all.map((p) => p.at[1] + p.size[1] / 2))];
  // a drawing without a width is not the body
  const [x1, x2, y1, y2] = bx2 - bx1 < 0.3 || oy2 - oy1 < 0.3 ? [...px, ...py] : [bx1, bx2, oy1, oy2];
  const [w, d, mx, my] = [x2 - x1, y2 - y1, (x1 + x2) / 2, (y1 + y2) / 2];
  const pads = all.map((p) => ({ ...p, at: [p.at[0] - mx, p.at[1] - my] }));
  const sort = sortOf(part, pads, [w, d]);
  if (!sort || !(w > 0.05 && d > 0.05)) return [];
  const found = [];
  const add = (role, finish, geometry, colour) => { if (geometry) found.push({ role, finish, colour, geometry: flat(geometry) }); };
  const height = clamp(heightOf(part), 0.25, 30);
  const signal = pads.filter((p) => !(Math.abs(p.at[0]) < w * 0.2 && Math.abs(p.at[1]) < d * 0.2 && p.size[0] > w * 0.25 && p.size[1] > d * 0.25) || pads.length < 3);
  const holes = pads.filter((p) => p.drill);
  const first = pads.find((p) => p.number === '1') ?? pads.find((p) => p.number === 'A1') ?? pads[0];
  const pinSize = (p) => clamp(Math.min(...p.drill) * 0.62, 0.3, 1.2);
  /** Flat metal under the edge of a body */
  const lands = (list, t = 0.12, finish = 'tin') => { for (const p of list) add('lead', finish, box(p.size[0] * 0.86, p.size[1] * 0.86, 0, t, { at: p.at })); };
  /** Pins of a part with holes: through the board, and up to the body. Without holes, flat metal on the pads */
  const legs = (up = 0.3) => { for (const p of holes) add('lead', 'tin', post(pinSize(p), -3, up, p.at)); if (!holes.length) lands(signal, 0.25); };
  /** A round mark next to pin 1 on a body whose top is at z */
  const dot = (z, r = clamp(Math.min(w, d) * 0.06, 0.08, 0.5), wide = w, deep = d) => {
    const at = [Math.sign(first.at[0]) * (wide / 2 - r * 2.4), Math.sign(first.at[1]) * (deep / 2 - r * 2.4)];
    add('mark', 'mark', rod(r, z, z + 0.004, at, 24));
  };
  const long = w >= d;

  const builds = {
    ends: () => { // resistors, capacitors, ferrite beads and fuses
      const [length, wide] = long ? [w, d] : [d, w];
      const cap = clamp(length * 0.2, 0.05, 0.9);
      const h = Math.min(height, wide * (/^F/i.test(part.ref) ? 0.45 : 1));
      const lay = (g) => (long ? g : g.rotateZ(Math.PI / 2));
      const [finish, colour] = /^R/i.test(part.ref) ? ['res'] : /^C/i.test(part.ref) ? ['cap'] : /^F(?!B)/i.test(part.ref) ? ['white'] : /^(L|FB)/i.test(part.ref) ? ['black', '#3b3c40'] : ['black'];
      if (finish === 'res') {
        add('body', 'ceramic', lay(box(length - 0.04, wide - 0.04, 0.02, h * 0.9)));
        add('body', 'res', lay(box(length - 2 * cap, wide - 0.06, h * 0.9, h)));
      } else add('body', finish, lay(box(length - 0.06, wide - 0.06, 0.03, h - 0.03, { bevel: h * 0.06 })), colour);
      for (const s of [-1, 1]) add('lead', 'tin', lay(box(cap, wide, 0, h, { bevel: h * 0.08, corner: h * 0.1 }).translate((s * (length - cap)) / 2, 0, 0)));
    },
    diode: () => {
      const [length, wide] = long ? [w, d] : [d, w];
      const lay = (g) => (long ? g : g.rotateZ(Math.PI / 2));
      const h = Math.min(height, wide * 0.9);
      add('body', 'ic', lay(moulded(length, wide, 0.05, h, h * 0.45)));
      const reach = long ? Math.max(...pads.map((p) => Math.abs(p.at[0]) + p.size[0] / 2)) : Math.max(...pads.map((p) => Math.abs(p.at[1]) + p.size[1] / 2));
      const far = clamp(reach - 0.15, length / 2 + 0.12, length / 2 + 1.4);
      for (const s of [0, 1]) add('lead', 'tin', lay(gullWing(far, length / 2, h * 0.45, 0.14, wide * 0.5, 0, s * Math.PI)));
      const k = (pads.find((p) => /^(K|1)$/i.test(p.number)) ?? pads[0]).at[long ? 0 : 1];
      add('mark', 'mark', lay(box(length * 0.12, wide * 0.84, h, h + 0.004, { at: [Math.sign(k || -1) * length * 0.32, 0] })));
    },
    inductor: () => {
      const h = Math.min(height, Math.min(w, d) * 0.6);
      add('body', 'black', box(w, d, 0.08, h, { bevel: 0.25, corner: Math.min(w, d) * 0.08, steps: 3 }), '#3a3b3e');
      lands(pads, 0.16);
    },
    chip: () => {
      const said = readPackage(bare(part.footprint));
      const outside = (p) => Math.max(Math.abs(p.at[0]) + p.size[0] / 2 - w / 2, Math.abs(p.at[1]) + p.size[1] / 2 - d / 2);
      const winged = !['qfn', 'dfn', 'lga'].includes(said?.family) && (!part.own.drawn || signal.some((p) => outside(p) > 0.35)) && pads.length > 1;
      const h = Math.min(height, Math.max(w, d));
      let [bw, bd] = [w, d];
      if (!part.own.drawn && winged) { // the pads are all there is: the body lies between them
        const beside = signal.filter((p) => p.size[0] > p.size[1]);
        if (beside.length) bw = Math.max(...beside.map((p) => Math.abs(p.at[0]) - p.size[0] / 2)) * 2;
        if (beside.length < signal.length) bd = Math.max(...signal.filter((p) => p.size[0] <= p.size[1]).map((p) => Math.abs(p.at[1]) - p.size[1] / 2)) * 2;
        if (!(bw > 0.4 && bd > 0.4)) [bw, bd] = [w * 0.7, d * 0.7];
      }
      if (winged) {
        add('body', 'ic', moulded(bw, bd, 0.1, h));
        for (const p of signal) {
          const sideways = Math.abs(p.at[0]) / bw >= Math.abs(p.at[1]) / bd;
          const [out, across, size] = sideways ? [p.at[0], p.at[1], p.size] : [p.at[1], p.at[0], p.size.toReversed()];
          const turn = sideways ? (out > 0 ? 0 : Math.PI) : (out > 0 ? Math.PI / 2 : -Math.PI / 2);
          const far = Math.abs(out) + size[0] / 2 - Math.min(0.25, size[0] * 0.2);
          const near = (sideways ? bw : bd) / 2;
          if (far > near + 0.1) add('lead', 'tin', gullWing(far, near, h * 0.5, clamp(h * 0.12, 0.1, 0.25), size[1] * 0.75, { 0: across, [Math.PI]: -across, [Math.PI / 2]: -across, [-Math.PI / 2]: across }[turn], turn));
          else lands([p]);
        }
      } else {
        add('body', 'ic', box(bw, bd, 0.02, h, { bevel: 0.03 }));
        // the ends of the leads show on the side of the body
        for (const p of signal.length > 1 ? signal : []) {
          const [ex, ey] = [clamp(p.at[0], -bw / 2, bw / 2), clamp(p.at[1], -bd / 2, bd / 2)];
          const sideways = bw / 2 - Math.abs(ex) < bd / 2 - Math.abs(ey);
          const wide = Math.min(...p.size) * 0.85;
          add('lead', 'tin', sideways ? box(0.4, wide, 0, 0.2, { at: [Math.sign(ex) * (bw / 2 - 0.195), ey] }) : box(wide, 0.4, 0, 0.2, { at: [ex, Math.sign(ey) * (bd / 2 - 0.195)] }));
        }
      }
      dot(h, undefined, bw, bd);
    },
    dip: () => {
      const rows = [...new Set(holes.map((p) => p.at[0].toFixed(1)))].length === 2 || holes.length < 4;
      const across = rows ? Math.max(...holes.map((p) => Math.abs(p.at[0]))) : Math.max(...holes.map((p) => Math.abs(p.at[1])));
      const span = Math.max(...holes.map((p) => Math.abs(p.at[rows ? 1 : 0]))) * 2;
      const [bw, bd] = rows ? [across * 2 - 1.2, Math.max(d < span + 3 ? d : 0, span + 1.6)] : [Math.max(w < span + 3 ? w : 0, span + 1.6), across * 2 - 1.2];
      add('body', 'ic', moulded(Math.max(bw, 2), Math.max(bd, 2), 0.5, 3.8, 2));
      for (const p of holes) {
        const [out, a] = rows ? [p.at[0], p.at[1]] : [p.at[1], p.at[0]];
        const turn = rows ? (out > 0 ? 0 : Math.PI) : (out > 0 ? Math.PI / 2 : -Math.PI / 2);
        const c = [Math.cos(turn), Math.sin(turn)];
        const place = rows ? [0, a] : [a, 0];
        add('lead', 'tin', strip([[Math.abs(out) - 1, 2], [Math.abs(out) - 0.25, 2], [Math.abs(out), 1.75], [Math.abs(out), 0.4]], 0.25, 1.4, place, Math.atan2(c[1], c[0])));
        add('lead', 'tin', post(0.46, -3, 0.45, p.at));
      }
      dot(3.8, 0.5, bw, bd);
    },
    header: () => {
      const pitch = Math.min(Number(/_P([\d.]+)mm/.exec(part.footprint)?.[1] ?? 2.54), 2.54, ...holes.flatMap((p, i) => holes.slice(i + 1).map((q) => Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1]))));
      for (const p of holes) {
        add('body', 'black', box(pitch, pitch, 0, pitch, { corner: pitch * 0.18, at: p.at }));
        add('lead', 'gold', post(pitch * 0.25, -3, pitch * 3.4, p.at));
      }
      if (!holes.length) builds.housing();
    },
    socket: () => {
      const pitch = Math.min(Number(/_P([\d.]+)mm/.exec(part.footprint)?.[1] ?? 2.54), 2.54, ...holes.flatMap((p, i) => holes.slice(i + 1).map((q) => Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1]))));
      for (const p of holes) {
        add('body', 'black', box(pitch, pitch, 0, pitch * 3.35, { at: p.at }));
        add('body', 'glass', box(pitch * 0.32, pitch * 0.32, pitch * 3.35, pitch * 3.35 + 0.01, { at: p.at }));
        add('lead', 'gold', post(pitch * 0.24, -3, 0.2, p.at));
      }
    },
    housing: () => { // a white plug, open at the top
      const h = clamp(height, 3, 7);
      const wall = clamp(Math.min(w, d) * 0.12, 0.35, 0.9);
      add('body', 'white', box(w, d, 0.1, h * 0.35));
      for (const s of [-1, 1]) {
        add('body', 'white', box(w, wall, h * 0.35, h, { at: [0, (s * (d - wall)) / 2], bevel: 0.1 }));
        add('body', 'white', box(wall, d - 2 * wall, h * 0.35, h, { at: [(s * (w - wall)) / 2, 0], bevel: 0.1 }));
      }
      const row = signal.filter((p) => Math.min(...p.size) <= 2 * Math.min(...signal.map((q) => Math.min(...q.size))));
      for (const p of row) {
        const at = long ? [clamp(p.at[0], -w / 2 + wall, w / 2 - wall), 0] : [0, clamp(p.at[1], -d / 2 + wall, d / 2 - wall)];
        add('lead', 'tin', post(clamp(Math.min(...p.size) * 0.45, 0.2, 0.64), h * 0.3, h * 0.8, holes.length ? p.at : at));
      }
      legs();
    },
    terminal: () => {
      const [length, deep] = long ? [w, d] : [d, w];
      const lay = (g) => (long ? g : g.rotateZ(Math.PI / 2));
      const h = clamp(deep * 1.1, 6, 11);
      add('body', 'green', lay(loft([[ring(length, deep), 0], [ring(length, deep), h * 0.62], [ring(length, deep * 0.62), h]])), '#2a7d49');
      for (const p of holes) {
        const at = long ? p.at[0] : p.at[1];
        const r = Math.min(deep * 0.2, 1.9);
        add('lead', 'steel', lay(rod(r, h, h + 0.02, [at, 0])));
        add('body', 'glass', lay(box(r * 1.7, r * 0.3, h + 0.02, h + 0.03, { at: [at, 0] })));
        const front = lay(box(r * 1.9, 0.02, h * 0.1, h * 0.48, { at: [at, -deep / 2 - 0.01] }));
        add('body', 'glass', front);
      }
      legs();
    },
    relay: () => {
      add('body', 'blue', box(w, d, 0.3, height, { bevel: 0.5, corner: 0.8, steps: 4 }));
      legs();
    },
    potted: () => {
      add('body', 'black', box(w, d, 0.3, height, { bevel: 0.4, corner: 0.6, steps: 4 }));
      legs();
    },
    case: () => {
      add('body', 'black', box(w, d, 0.3, height, { bevel: Math.min(0.4, height * 0.1), corner: Math.min(w, d) * 0.05, steps: 3 }));
      legs();
    },
    key: () => {
      const s = Math.min(w, d, 14);
      add('body', 'black', loft([[ring(s, s, 0.6), 0], [ring(s, s, 0.6), 5], [ring(s * 0.78, s * 0.72, 0.6), 11.5]]));
      for (const cross of [[4, 1.2], [1.2, 4]]) add('plunger', 'red', box(...cross, 11.5, 15), '#a8322a');
      legs();
    },
    buzzer: () => {
      const r = Math.min(w, d) / 2;
      const h = clamp(height, 2, 9);
      add('body', 'black', can(r, 0.2, h, 0.4));
      add('body', 'glass', rod(r * 0.16, h, h + 0.01));
      legs();
    },
    can: () => {
      const r = Math.min(w, d) / 2;
      const h = clamp(r * 2 * 1.4, 5, 25);
      add('body', 'black', can(r, 0.3, h, r * 0.12), '#23272f');
      add('lead', 'steel', rod(r * 0.8, h, h + 0.02));
      const minus = holes.find((p) => p.number !== '1') ?? holes[0];
      const turn = Math.atan2(minus.at[1], minus.at[0]);
      add('mark', 'mark', flat(new THREE.CylinderGeometry(r + 0.01, r + 0.01, h * 0.84, 8, 1, true, -0.35, 0.7)).rotateX(Math.PI / 2).rotateZ(Math.PI / 2 + turn).translate(0, 0, h * 0.47));
      legs(0.5);
    },
    'can-smd': () => {
      const s = Math.min(w, d);
      const h = clamp(s * 1.05, 3, 11);
      add('body', 'black', box(s, s, 0.1, s * 0.14, { corner: s * 0.12 }));
      add('lead', 'steel', can(s * 0.475, s * 0.14, h, s * 0.05), '#cfd1d4');
      const minus = pads.find((p) => p.number !== '1') ?? pads[0];
      const turn = Math.atan2(minus.at[1], minus.at[0]);
      add('body', 'glass', flat(new THREE.CylinderGeometry(s * 0.465, s * 0.465, 0.01, 24, 1, false, -0.8, 1.6)).rotateX(Math.PI / 2).rotateZ(Math.PI / 2 + turn).translate(0, 0, h + 0.004));
      lands(pads, 0.15);
    },
    axial: () => {
      const [a, b] = pads;
      const span = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]) || 1;
      const turn = Math.atan2(b.at[1] - a.at[1], b.at[0] - a.at[0]);
      const length = clamp(Math.max(w, d) < span ? Math.max(w, d) : span * 0.62, 1, span * 0.8);
      const r = clamp(Math.min(w, d) / 2, 0.7, length * 0.3);
      const middle = [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2];
      const lay = (g) => g.rotateZ(turn).translate(...middle, r + 0.1);
      const along = (g) => g.rotateY(Math.PI / 2);
      const diode = /^D/i.test(part.ref);
      const fuse = /^F/i.test(part.ref);
      const profile = diode || fuse ? [[0, -0.5], [1, -0.5], [1, 0.5], [0, 0.5]] : [[0, -0.5], [0.75, -0.49], [1, -0.42], [1, -0.28], [0.84, -0.2], [0.84, 0.2], [1, 0.28], [1, 0.42], [0.75, 0.49], [0, 0.5]];
      const body = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x * r, y * length)), 28).rotateX(Math.PI / 2);
      add('body', diode ? 'black' : 'ceramic', lay(along(toCreasedNormals(flat(body), 0.7))), diode || fuse ? undefined : '#c9b083');
      if (fuse) for (const s of [-1, 1]) add('lead', 'steel', lay(along(rod(r * 1.06, -length * 0.13, length * 0.13, [0, 0], 28)).translate(s * length * 0.38, 0, 0)));
      if (diode) {
        const k = a.number === '1' || /^K/i.test(a.number) ? -1 : 1;
        add('mark', 'tin', lay(along(rod(r + 0.01, -length * 0.06, length * 0.06, [0, 0], 28)).translate(k * length * 0.33, 0, 0)));
      }
      const wire = clamp(pinSize(a) * 0.8, 0.4, 0.9);
      add('lead', 'tin', lay(along(rod(wire / 2, -span / 2, span / 2, [0, 0], 12))));
      for (const p of pads) add('lead', 'tin', rod(wire / 2, -3, r + 0.1 + wire / 2, p.at, 12));
    },
    disc: () => {
      const [a, b] = pads;
      const turn = Math.atan2(b.at[1] - a.at[1], b.at[0] - a.at[0]);
      const middle = [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2];
      const [r, thick] = [clamp(Math.max(w, d) / 2, 1.5, 12), clamp(Math.min(w, d), 1.5, 6)];
      const round = can(r, -thick / 2, thick / 2, thick * 0.3).rotateX(Math.PI / 2);
      add('body', /^C/i.test(part.ref) ? 'ceramic' : 'blue', round.rotateZ(turn).translate(...middle, r + 1.2), /^C/i.test(part.ref) ? '#c98a3a' : undefined);
      legs(2);
    },
    crystal: () => {
      const h = clamp(Math.min(w, d) * 0.3, 0.4, 1.2);
      add('body', 'ceramic', box(w, d, 0.02, h * 0.45, { corner: 0.12, steps: 3 }), '#6f6a5f');
      add('lead', 'steel', box(w - 0.16, d - 0.16, h * 0.45, h, { corner: 0.2, steps: 4, bevel: 0.04 }));
      lands(pads, 0.1, 'gold');
    },
    'crystal-tall': () => {
      const h = Math.max(w, d) > 9 ? 3.6 : height;
      add('lead', 'steel', box(w, d, 0.2, 0.7, { corner: Math.min(w, d) / 2 - 0.02, steps: 10 }));
      add('lead', 'steel', box(w - 0.8, d - 0.8, 0.7, h, { corner: (Math.min(w, d) - 0.8) / 2 - 0.02, steps: 10, bevel: 0.3 }));
      legs();
    },
    shell: () => { // a metal connector with its mouth at the side that has no pads
      const typeC = /USB_?-?C|Type-?C/i.test(part.footprint);
      const h = typeC ? 3.2 : clamp(height, 1.6, 4);
      const away = [px[0] + px[1] - 2 * mx, py[0] + py[1] - 2 * my]; // the pads lean to the other side
      const turn = Math.abs(away[0]) > Math.abs(away[1]) ? (away[0] > 0 ? -Math.PI / 2 : Math.PI / 2) : away[1] > 0 ? 0 : Math.PI;
      let [wide, deep] = Math.abs(Math.sin(turn)) > 0.5 ? [d, w] : [w, d];
      if (typeC) [wide, deep] = [Math.min(wide, 9), Math.min(deep, 7.4)];
      const lay = (g) => g.rotateZ(turn);
      const upright = (g) => g.rotateX(Math.PI / 2);
      const round = h * 0.36;
      const outer = new THREE.Shape(ring(wide, h, round, 6).map(([x, y]) => new THREE.Vector2(x, y)));
      outer.holes.push(new THREE.Path(ring(wide - 0.6, h - 0.6, round, 6).map(([x, y]) => new THREE.Vector2(x, y))));
      add('lead', 'steel', lay(upright(toCreasedNormals(flat(new THREE.ExtrudeGeometry(outer, { depth: deep, bevelEnabled: false })), 0.5)).translate(0, deep / 2, h / 2)));
      add('body', 'black', lay(box(wide - 0.7, deep * 0.2, 0.35, h - 0.35, { at: [0, deep * 0.38] })));
      add('body', 'black', lay(box(wide * 0.72, deep * 0.7, h / 2 - 0.35, h / 2 + 0.35, { at: [0, 0] })));
      lands(pads.filter((p) => !p.drill), 0.12);
      for (const p of holes) add('lead', 'steel', box(p.drill[0] * 0.7, p.drill[1] * 0.7, -1.2, 0.5, { at: p.at }));
    },
    slot: () => { // a flat metal case for a card
      add('body', 'black', box(w, d, 0.05, 0.5));
      add('lead', 'steel', box(w - 0.3, d - 0.3, 0.5, 1.85, { bevel: 0.12, corner: 0.4, steps: 3 }));
      add('body', 'glass', box(w * 0.5, d * 0.05, 1.85, 1.86, { at: [0, d * 0.2] }));
      lands(signal, 0.2);
    },
    module: () => {
      const t = 0.8;
      const lift = holes.length ? 2.54 : 0;
      add('body', 'pcb', box(w, d, lift + 0.02, lift + t));
      if (holes.length) for (const p of holes) { add('body', 'black', box(2.5, 2.5, 0, 2.54, { corner: 0.4, at: p.at })); add('lead', 'gold', post(0.64, -3, lift + t + 0.8, p.at)); }
      else for (const p of signal) {
        const [ex, ey] = [clamp(p.at[0], -w / 2, w / 2), clamp(p.at[1], -d / 2, d / 2)];
        if (Math.min(w / 2 - Math.abs(ex), d / 2 - Math.abs(ey)) > 1.6) continue;
        const sideways = w / 2 - Math.abs(ex) < d / 2 - Math.abs(ey);
        const wide = Math.min(...p.size) * 0.8;
        add('lead', 'gold', sideways ? box(0.9, wide, 0, t + 0.02, { at: [Math.sign(ex) * (w / 2 - 0.44), ey] }) : box(wide, 0.9, 0, t + 0.02, { at: [ex, Math.sign(ey) * (d / 2 - 0.44)] }));
      }
      // the shield leaves the end free that has no pads: there is the antenna
      const rows = signal.map((p) => p.at[1]);
      const free = clamp(d / 2 - Math.max(...rows) - 0.8, 0, d * 0.35);
      const can = [w - 2.4, d - free - 2.2];
      if (can[0] > 3 && can[1] > 3) add('lead', 'steel', box(...can, lift + t, lift + t + 2.3, { at: [0, -free / 2], bevel: 0.18, corner: 0.6, steps: 4 }), '#c9cbcd');
      if (free > 2.5) {
        const line = 0.45;
        const [y1, y2] = [d / 2 - free + 0.5, d / 2 - 0.5];
        const legsOf = Math.max(3, Math.floor((w - 3) / 2));
        for (let i = 0; i < legsOf; i++) {
          const x = -w / 2 + 1.5 + (i * (w - 3)) / (legsOf - 1);
          add('lead', 'gold', box(line, y2 - y1, lift + t, lift + t + 0.02, { at: [x, (y1 + y2) / 2] }));
          if (i) add('lead', 'gold', box((w - 3) / (legsOf - 1) + line, line, lift + t, lift + t + 0.02, { at: [x - (w - 3) / (legsOf - 1) / 2, i % 2 ? y2 - line / 2 : y1 + line / 2] }));
        }
      }
    },
    display: () => {
      const lift = holes.length ? 2.54 : 0;
      add('body', 'pcb', box(w, d, lift + 0.02, lift + 1.2), '#16335c');
      add('body', 'glass', box(w * 0.96, d * 0.72, lift + 1.2, lift + 2.6, { bevel: 0.06 }));
      for (const p of holes) { add('body', 'black', box(2.5, 2.5, 0, 2.54, { corner: 0.4, at: p.at })); add('lead', 'gold', post(0.64, -3, lift + 2, p.at)); }
    },
    button: () => {
      const s = Math.min(w, d);
      const h = clamp(height, 1.4, 6) * 0.75;
      add('body', 'black', box(w, d, 0.05, h * 0.86, { corner: Math.min(0.3, s * 0.05) }));
      add('lead', 'steel', box(w * 0.985, d * 0.985, h * 0.86, h, { bevel: 0.05, corner: Math.min(0.3, s * 0.05) }));
      add('plunger', 'plunger', can(s * 0.3, h, h + Math.max(h / 2.6, 0.55), 0.06));
      if (holes.length) legs(); else for (const p of pads) {
        const sideways = Math.abs(p.at[0]) / w >= Math.abs(p.at[1]) / d;
        const [out, across, size, half] = sideways ? [p.at[0], p.at[1], p.size, w / 2] : [p.at[1], p.at[0], p.size.toReversed(), d / 2];
        const far = Math.abs(out) + size[0] * 0.3;
        if (far < half + 0.1) continue;
        const at = Math.sign(out) * ((far + half) / 2 - 0.1);
        const long2 = far - half + 0.2;
        add('lead', 'tin', sideways ? box(long2, Math.min(size[1] * 0.7, 1.2), 0, 0.18, { at: [at, across] }) : box(Math.min(size[1] * 0.7, 1.2), long2, 0, 0.18, { at: [across, at] }));
      }
    },
    'led-chip': () => {
      const [length, wide] = long ? [w, d] : [d, w];
      const lay = (g) => (long ? g : g.rotateZ(Math.PI / 2));
      const h = clamp(Math.min(height, wide), 0.35, 1.2);
      const cap = clamp(length * 0.17, 0.06, 1);
      add('body', 'white', lay(box(length - 0.04, wide, 0.02, h * 0.42)));
      for (const s of [-1, 1]) add('lead', 'gold', lay(box(cap, wide, 0, h * 0.45).translate((s * (length - cap)) / 2, 0, 0)));
      add('led', 'lens', lay(box(length - 2 * cap, wide * 0.96, h * 0.42, h, { bevel: h * 0.12 })));
      const k = (pads.find((p) => /^(K|1)$/i.test(p.number)) ?? pads[0]).at[long ? 0 : 1];
      add('mark', 'green', lay(box(cap * 0.35, wide * 0.7, h * 0.45, h * 0.45 + 0.01, { at: [Math.sign(k || -1) * (length / 2 - cap * 0.5), 0] })));
    },
    'led-plcc': () => {
      const h = clamp(height, 0.6, 1.8);
      const s = Math.min(w, d);
      add('body', 'white', box(w, d, 0.1, h, { bevel: 0.05, corner: 0.15 }));
      add('led', 'lens', rod(s * 0.36, h, h + 0.02, [0, 0], 40));
      legs();
      dot(h + 0.001);
    },
    'led-round': () => {
      const r = clamp(Math.min(w, d) / 2, 1.4, 5.2);
      const base = holes.length ? 1.2 : 0.1;
      const curve = [[0, base], [r * 1.12, base], [r * 1.12, base + 1], [r, base + 1], [r, base + r * 1.9], ...[1, 2, 3, 4, 5, 6].map((i) => [r * Math.cos((i * Math.PI) / 12), base + r * 1.9 + r * Math.sin((i * Math.PI) / 12)])];
      const middle = [0, 1].map((k) => pads.reduce((sum, p) => sum + p.at[k], 0) / pads.length);
      add('led', 'lens', toCreasedNormals(flat(new THREE.LatheGeometry(curve.map(([x, z]) => new THREE.Vector2(x, z)), 32).rotateX(Math.PI / 2)), 0.6).translate(...middle, 0));
      legs(base + 0.2);
    },
  };
  builds[sort]();

  // one piece for each role and material, in metres and back at its place
  const groups = new Map();
  for (const { role, finish, colour, geometry } of found) {
    const key = `${role} ${finish} ${colour}`;
    if (!groups.has(key)) groups.set(key, { role, finish, colour, pieces: [] });
    for (const name of Object.keys(geometry.attributes)) if (!['position', 'normal'].includes(name)) geometry.deleteAttribute(name);
    groups.get(key).pieces.push(geometry);
  }
  return [...groups.values()].map(({ pieces, ...rest }) => ({ ...rest, geometry: mergeGeometries(pieces).translate(mx, my, 0).scale(0.001, 0.001, 0.001) }));
}
