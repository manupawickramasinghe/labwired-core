// boardscan.yaml: what a board file cannot say. The agent that designs the board writes this file too, so everything in it that
// makes a result better is repeated at the start of the report.
import { readYaml } from './yaml.js';

/** What the plan has, and this version does not use yet */
const LATER = {
  expect: 'the voltages are not measured yet',
};
const OWN = ['ignore', 'mains', 'loads', 'air_celsius', 'stackup', 'matched', 'radio'];
const words = (value) => Array.isArray(value) && value.length > 0 && value.every((w) => typeof w === 'string' && w);
const above = (v, least = 0) => typeof v === 'number' && v > least;
const row = (value, least = 0) => Array.isArray(value) && value.length > 0 && value.every((v) => above(v, least));
const only = (entry, keys, where) => { for (const key of Object.keys(entry)) if (!keys.includes(key)) throw new Error(`"${key}" is not known in ${where}. There are: ${keys.join(', ')}.`); };

/** The layers that the board maker promised: { board, source, gaps_mm, er, loss } */
function stackupIn(said) {
  if (said === undefined || said === null) return null;
  if (typeof said !== 'object' || Array.isArray(said)) throw new Error('"stackup" has to be a map, such as {source: "mail of the maker", gaps_mm: [0.21, 1.065, 0.21], er: [4.4, 4.6, 4.4]}.');
  only(said, ['board', 'source', 'gaps_mm', 'er', 'loss'], '"stackup"');
  if (typeof said.source !== 'string' || !said.source.trim()) throw new Error('"stackup" needs a "source": who says that the board is made this way. It is shown at the start of the report.');
  if (!row(said.gaps_mm)) throw new Error('"gaps_mm" in "stackup" has to be a list with the distance between each two copper layers, from the front to the back.');
  if (!row(said.er, 0.999) || said.er.length !== said.gaps_mm.length) throw new Error('"er" in "stackup" has to be a list with one number for each distance: the constant of the material, about 4 to 5 for FR-4.');
  if (said.loss !== undefined && !(Array.isArray(said.loss) && said.loss.length === said.gaps_mm.length && said.loss.every((v) => typeof v === 'number' && v >= 0 && v < 1))) throw new Error('"loss" in "stackup" has to be a list with one number for each distance, about 0.02 for FR-4.');
  return said;
}
/** Tracks that belong together: [{ nets, ohms, ghz, max_difference_mm }] */
function matchedIn(said) {
  if (!Array.isArray(said)) throw new Error('"matched" has to be a list, such as - {nets: [USB_DP, USB_DM], ohms: 90, max_difference_mm: 2}.');
  for (const m of said) {
    if (!words(m?.nets) || m.nets.length < 2 || new Set(m.nets).size < m.nets.length) throw new Error('Each entry of "matched" needs "nets", a list of two nets or more, such as [USB_DP, USB_DM].');
    const where = `"matched" of ${m.nets.join(', ')}`;
    only(m, ['nets', 'ohms', 'ghz', 'max_difference_mm'], where);
    for (const key of ['ohms', 'ghz']) if (m[key] !== undefined && !above(m[key])) throw new Error(`"${key}" in ${where} has to be a number above 0.`);
    if (m.max_difference_mm !== undefined && !(typeof m.max_difference_mm === 'number' && m.max_difference_mm >= 0)) throw new Error(`"max_difference_mm" in ${where} has to be a number.`);
    if (m.ohms === undefined && m.max_difference_mm === undefined) throw new Error(`${where} needs "ohms", "max_difference_mm" or both.`);
  }
  return said;
}
/** Tracks and antennas of radios: [{ net, ohms, ghz: [from, to] }] and [{ antenna, ghz }] */
function radioIn(said) {
  if (!Array.isArray(said)) throw new Error('"radio" has to be a list, such as - {net: RF_ANT, ohms: 50, ghz: [2.4, 2.48]}.');
  return said.map((r) => {
    const name = r?.net ?? r?.antenna;
    if (typeof name !== 'string' || (r.net !== undefined && r.antenna !== undefined)) throw new Error('Each entry of "radio" needs either "net", such as RF_ANT, or "antenna", such as AE1.');
    only(r, r.net === undefined ? ['antenna', 'ghz', 'least_return_loss_db'] : ['net', 'ohms', 'ghz'], `"radio" of ${name}`);
    if (!row(r.ghz) || r.ghz.length !== 2 || r.ghz[0] > r.ghz[1]) throw new Error(`"ghz" in "radio" of ${name} has to be the lowest and the highest frequency, such as [2.4, 2.48].`);
    if (r.ohms !== undefined && !above(r.ohms)) throw new Error(`"ohms" in "radio" of ${name} has to be a number above 0.`);
    return r.net === undefined ? r : { ...r, ohms: r.ohms ?? 50 };
  });
}

/** -> { ignore: [{ rule, reason, parts, nets }], mains: [net], loads: [{ from, to, volts_ac or volts_dc, amps, feed }], air: °C, stackup, matched, radio, later: [{ key, why }] }. Throws a sentence for the person who wrote the file */
export function readSettings(text) {
  const read = readYaml(text);
  for (const key of Object.keys(read)) if (!OWN.includes(key) && !Object.hasOwn(LATER, key)) throw new Error(`"${key}" is not known. There are: ${OWN.join(', ')}, ${Object.keys(LATER).join(', ')}.`);
  const ignore = (read.ignore ?? []);
  if (!Array.isArray(ignore)) throw new Error('"ignore" has to be a list.');
  for (const entry of ignore) {
    if (!entry || typeof entry !== 'object' || typeof entry.rule !== 'string') throw new Error('Each entry of "ignore" needs a "rule", such as kicad/drc/clearance.');
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) throw new Error(`"ignore" of ${entry.rule} needs a "reason". It is shown at the start of the report.`);
    for (const key of Object.keys(entry)) if (!['rule', 'reason', 'parts', 'nets'].includes(key)) throw new Error(`"${key}" is not known in "ignore". There are: rule, reason, parts, nets.`);
    for (const key of ['parts', 'nets']) if (entry[key] !== undefined && !words(entry[key])) throw new Error(`"${key}" in "ignore" of ${entry.rule} has to be a list of names, such as [U2].`);
  }
  const mains = read.mains ?? [];
  if (mains.length !== 0 && !words(mains)) throw new Error('"mains" has to be a list of nets, such as [LINE, NEUTRAL].');
  const loads = read.loads ?? [];
  if (!Array.isArray(loads)) throw new Error('"loads" has to be a list, such as - {from: NO, to: NEUTRAL, volts_ac: 230, amps: 5}.');
  for (const load of loads) {
    for (const key of ['from', 'to']) if (typeof load?.[key] !== 'string') throw new Error(`Each load needs "${key}", the name of a net. Put a name such as "+5V" in quotes.`);
    const name = `The load from ${load.from} to ${load.to}`;
    for (const key of Object.keys(load)) if (!['from', 'to', 'volts_ac', 'volts_dc', 'amps', 'feed'].includes(key)) throw new Error(`"${key}" is not known in a load. There are: from, to, volts_ac or volts_dc, amps, feed.`);
    if (!(typeof load.amps === 'number' && load.amps > 0)) throw new Error(`${name} needs "amps", a number above 0.`);
    const volts = ['volts_ac', 'volts_dc'].filter((key) => load[key] !== undefined);
    if (volts.length !== 1 || !(typeof load[volts[0]] === 'number' && load[volts[0]] > 0)) throw new Error(`${name} needs either "volts_ac" or "volts_dc", a number above 0.`);
    if (load.feed !== undefined && typeof load.feed !== 'string') throw new Error(`${name}: "feed" is the part that the current comes from, such as J1.`);
  }
  const air = read.air_celsius ?? 25;
  if (!(typeof air === 'number' && air >= -40 && air <= 100)) throw new Error('"air_celsius" has to be a number from -40 to 100.');
  const later = Object.entries(LATER).filter(([key]) => read[key] !== undefined && read[key] !== null && !(Array.isArray(read[key]) && !read[key].length)).map(([key, why]) => ({ key, why }));
  return { ignore, mains, loads, air, stackup: stackupIn(read.stackup), matched: matchedIn(read.matched ?? []), radio: radioIn(read.radio ?? []), later };
}
