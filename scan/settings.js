// boardscan.yaml: what a board file cannot say. The agent that designs the board writes this file too, so everything in it that
// makes a result better is repeated at the start of the report.
import { readYaml } from './yaml.js';

/** What the plan has, and this version does not use yet */
const LATER = {
  loads: 'the loads are not used yet, so no current and no heat was calculated',
  air_celsius: 'no temperature is calculated yet',
  expect: 'the voltages are not measured yet',
  matched: 'lengths of matched tracks are not compared yet',
};
const words = (value) => Array.isArray(value) && value.length > 0 && value.every((w) => typeof w === 'string' && w);

/** -> { ignore: [{ rule, reason, parts, nets }], mains: [net], later: [{ key, why }] }. Throws a sentence for the person who wrote the file */
export function readSettings(text) {
  const read = readYaml(text);
  for (const key of Object.keys(read)) if (!['ignore', 'mains'].includes(key) && !Object.hasOwn(LATER, key)) throw new Error(`"${key}" is not known. There are: ignore, mains, ${Object.keys(LATER).join(', ')}.`);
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
  const later = Object.entries(LATER).filter(([key]) => read[key] !== undefined && read[key] !== null && !(Array.isArray(read[key]) && !read[key].length)).map(([key, why]) => ({ key, why }));
  return { ignore, mains, later };
}
