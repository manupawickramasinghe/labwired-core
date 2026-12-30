// boardscan.yaml: what a board file cannot say. The agent that designs the board writes this file too, so everything in it that
// makes a result better is repeated at the start of the report.
import { readYaml } from './yaml.js';

/** What the plan has, and this version does not use yet */
const LATER = {
  expect: 'the voltages are not measured yet',
  matched: 'lengths of matched tracks are not compared yet',
};
const OWN = ['ignore', 'mains', 'loads', 'air_celsius'];
const words = (value) => Array.isArray(value) && value.length > 0 && value.every((w) => typeof w === 'string' && w);

/** -> { ignore: [{ rule, reason, parts, nets }], mains: [net], loads: [{ from, to, volts_ac or volts_dc, amps, feed }], air: °C, later: [{ key, why }] }. Throws a sentence for the person who wrote the file */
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
  return { ignore, mains, loads, air, later };
}
