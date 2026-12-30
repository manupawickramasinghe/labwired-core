// The colours of the results, worked out here: lightness rises evenly from the low end to the high one, so that equal
// steps look equal, also in grey and to colour-blind people. OKLab, by Björn Ottosson (public domain), says what looks even.

/** l: lightness 0 to 1, c: how strong the colour is, h: hue in degrees -> red, green, blue as linear light */
function lightOf(l, c, h) {
  const [a, b] = [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
  const [x, y, z] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
  return [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
}
const coded = (v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
const fits = (light) => light.every((v) => v > -1e-4 && v < 1.0001);

/** The strongest colour up to c that a screen can show -> [red, green, blue], each 0 to 255 */
export function rgbFrom(l, c, h) {
  let [low, high] = [0, c];
  if (fits(lightOf(l, c, h))) low = c;
  else for (let i = 0; i < 16; i++) { const half = (low + high) / 2; if (fits(lightOf(l, half, h))) low = half; else high = half; }
  return lightOf(l, low, h).map((v) => coded(Math.min(1, Math.max(0, v))));
}

/** The other way: how light an [r, g, b] looks, and where its colour lies */
export function labOf(rgb) {
  const [r, g, b] = rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const [x, y, z] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  return [0.2104542553 * x + 0.793617785 * y - 0.0040720468 * z, 1.9779984951 * x - 2.428592205 * y + 0.4505937099 * z, 0.0259040371 * x + 0.7827717662 * y - 0.808675766 * z];
}

// { light: from, to; hue: at even places from the low end to the high one; strong: how colourful, at the same places }
const SCALES = {
  /** For amounts, such as a current: violet, blue, green, yellow */
  amount: { light: [0.3, 0.92], hue: [298, 268, 222, 172, 136, 106], strong: [0.13, 0.15, 0.12, 0.13, 0.17, 0.18] },
  /** For temperatures: plum, red, orange, pale yellow */
  warm: { light: [0.3, 0.93], hue: [292, 332, 375, 402, 430, 460], strong: [0.09, 0.15, 0.18, 0.17, 0.15, 0.09] },
};
const between = (list, t) => { const i = Math.min(list.length - 2, Math.floor(t * (list.length - 1))); return list[i] + (list[i + 1] - list[i]) * (t * (list.length - 1) - i); };

const SHADES = 256;
const tables = new Map();
/** All shades of a scale one after the other: red, green, blue, red, ... */
export function shadesOf(name) {
  if (!tables.has(name)) {
    const { light, hue, strong } = SCALES[name];
    const at = (t) => rgbFrom(light[0] + t * (light[1] - light[0]), between(strong, t), between(hue, t));
    tables.set(name, Uint8ClampedArray.from(Array.from({ length: SHADES }, (_, i) => at(i / (SHADES - 1))).flat()));
  }
  return tables.get(name);
}

/** t: 0 for the low end of the scale, 1 for the high one -> [red, green, blue], each 0 to 255 */
export function rgbAt(name, t) {
  const i = 3 * Math.round(Math.min(1, Math.max(0, t)) * (SHADES - 1));
  return [...shadesOf(name).subarray(i, i + 3)];
}

/** Lines on a colour: dark on a light one and light on a dark one */
export const inkOn = (rgb) => (labOf(rgb)[0] > 0.62 ? '#14171b' : '#ffffff');

/** Of the oscilloscope: bright on its dark screen, and of different lightness, for colour-blind people */
export const CHANNELS = [[0.86, 0.16, 98], [0.78, 0.14, 230], [0.68, 0.18, 140], [0.65, 0.19, 342]].map((c) => `#${rgbFrom(...c).map((v) => v.toString(16).padStart(2, '0')).join('')}`);
