#!/usr/bin/env node
// Stands in for kicad-cli in the tests: answers from the file named in FAKE_KICAD, { erc, drc, standard: { erc, drc } }.
// "standard" is the answer for a copy of the project without its own severities and rules.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const words = process.argv.slice(2);
const kind = words[1];
const input = words.at(-1);
if (kind === 'render') process.exit(1); // no picture
const plan = JSON.parse(readFileSync(process.env.FAKE_KICAD));
const pro = input.replace(/\.kicad_\w+$/, '.kicad_pro');
const own = (existsSync(pro) && /rule_severities|_exclusions/.test(readFileSync(pro, 'utf8'))) || existsSync(pro.replace(/pro$/, 'dru'));
const { says = '', exit = 0, wait = 0, report } = (own ? plan[kind] : plan.standard?.[kind]) ?? plan[kind] ?? {};
await new Promise((done) => { setTimeout(done, wait); });
if (says) console.log(says);
if (report !== undefined) writeFileSync(words[words.indexOf('-o') + 1], typeof report === 'string' ? report : JSON.stringify({ kicad_version: '10.0.9', ...report }));
process.exit(exit);
