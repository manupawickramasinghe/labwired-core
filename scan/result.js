// All findings as one result: what counts, the exit code, and the text, JSON and SARIF that show it.
import { createHash } from 'node:crypto';

/** Exit codes. A gate for agents: only 0 lets a board through */
export const CODES = { 'no fault found': 0, 'faults found': 1, 'not checked': 2 };
/** Checks of the plan that do not exist yet. As long as an important one is here, no board can get a 0 */
export const LATER = [
  ['protection', 'missing protection parts, such as a diode at a relay or a pull-down at a gate, are not looked for yet', true],
  ['current', 'the current in tracks, areas and vias is not compared with a limit yet', true],
  ['part-limits', 'voltage, current and power of the parts are not compared with their limits yet', true],
  ['heat', 'the temperature of the board is not compared with a limit yet', true],
  ['firmware', 'the program is not run yet', true],
  ['mains-spacing', 'distances to mains are not looked at by this program. Only the rules of the KiCad project count', false],
  ['matching', 'lengths and impedance of fast tracks are not looked at yet', false],
  ['parasitics', 'supply capacitors, current loops and interference are not looked at yet', false],
].map(([check, why, important]) => ({ check, why, important }));
const NOTE = 'This is a check on a computer. It does not show that a real board works, and a mains board needs a measurement and a person who knows mains.';
const ORDER = ['high', 'medium', 'low'];

const fits = (entry, f) => entry.rule === f.rule && ['parts', 'nets'].every((key) => (entry[key] ?? []).every((name) => f[key].includes(name)));
const nameOfEntry = (e) => [e.rule, ...(e.parts ?? []), ...(e.nets ?? [])].join(' ');
/** Stays the same from run to run, so that a fault can be followed */
const idOf = (f) => createHash('sha256').update(JSON.stringify([f.rule, f.parts, f.nets])).digest('hex').slice(0, 12);

/** runs: answers of kicadChecks() and circuitChecks(). settings: from readSettings() */
export function resultOf({ version, board, files, kicad, settings, runs }) {
  const all = runs.flatMap((r) => r.findings).map((f) => ({ id: idOf(f), ...f })).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.rule.localeCompare(b.rule));
  const used = new Set();
  const apart = Map.groupBy(all, (f) => { const entry = settings.ignore.find((e) => fits(e, f)); if (entry) used.add(entry); return entry; });
  const findings = apart.get(undefined) ?? [];
  const ignored = [
    ...runs.flatMap((r) => r.ignored ?? []).map((f) => ({ id: idOf(f), ...f })),
    ...[...apart].filter(([entry]) => entry).flatMap(([entry, list]) => list.map((f) => ({ ...f, ignored_by: 'the settings file', reason: entry.reason }))),
  ];
  const notChecked = [
    ...runs.flatMap((r) => r.notChecked), ...settings.later.map(({ key, why }) => ({ check: `settings/${key}`, why, important: true })), ...LATER,
  ].sort((a, b) => b.important - a.important);
  const verdict = findings.some((f) => f.result === 'fail') ? 'faults found' : notChecked.some((n) => n.important) ? 'not checked' : 'no fault found';
  return {
    tool: 'boardscan', version, verdict, exit_code: CODES[verdict], board, files, kicad,
    ignored,
    assumptions: [...runs.flatMap((r) => r.assumptions), ...settings.ignore.filter((e) => !used.has(e)).map((e) => `The settings ignore ${nameOfEntry(e)} ("${e.reason}"), but there is nothing like that.`)],
    not_checked: notChecked, findings, note: NOTE,
  };
}

const placeOf = (f) => [...f.parts, ...f.nets].join(', ') || (f.places[0]?.x_mm == null ? '' : `${f.places[0].x_mm}, ${f.places[0].y_mm} mm in ${f.file}`);
const lineOf = (f) => `- ${f.severity.toUpperCase()} ${f.rule}${placeOf(f) && ` at ${placeOf(f)}`}${f.count > 1 ? ` (${f.count} times)` : ''}: ${f.found}`;

/** For a person or an agent at a terminal. What may have been hidden comes before the faults */
export function textOf(r) {
  const [important, others] = [r.not_checked.filter((n) => n.important), r.not_checked.filter((n) => !n.important)];
  const [faults, warnings] = [r.findings.filter((f) => f.result === 'fail'), r.findings.filter((f) => f.result !== 'fail')];
  const part = (title, lines) => (lines.length ? [`\n${title} (${lines.length}):`, ...lines] : []);
  return [
    `${r.verdict.toUpperCase()}: ${faults.length} ${faults.length === 1 ? 'fault' : 'faults'}, ${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}, ${important.length} important ${important.length === 1 ? 'check' : 'checks'} not done. Exit code ${r.exit_code}.`,
    `Board: ${r.board}${r.kicad ? `, looked at with KiCad ${r.kicad}` : ''}`,
    ...part('Ignored', r.ignored.map((f) => `${lineOf(f)}\n  Ignored by ${f.ignored_by}: ${f.reason}`)),
    ...part('Assumed', r.assumptions.map((a) => `- ${a}`)),
    ...part('Not checked, important', important.map((n) => `- ${n.check}: ${n.why}`)),
    ...part('Faults', faults.map((f) => `${lineOf(f)}\n  Why: ${f.why}\n  Fix: ${f.fix}\n  Known from: ${f.basis}`)),
    ...part('Warnings', warnings.map((f) => `${lineOf(f)}\n  Fix: ${f.fix}`)),
    ...part('Not checked, less important', others.map((n) => `- ${n.check}: ${n.why}`)),
    `\n${r.note}`,
  ].join('\n');
}

/** SARIF 2.1.0, which GitHub shows in a pull request. uriOf: (file name) -> its path in the repository. lineIn: (file name, place) -> line */
export function sarifOf(r, { uriOf, lineIn }) {
  const file = (f) => f.file ?? r.board;
  const levels = { high: 'error', medium: 'warning', low: 'note' };
  const seen = [...r.findings, ...r.ignored];
  const resultFor = (f) => ({
    ruleId: f.rule, level: f.result === 'fail' ? 'error' : levels[f.severity === 'high' ? 'medium' : f.severity],
    message: { text: `${f.parts.length && !f.parts.some((ref) => f.found.startsWith(ref)) ? `${f.parts.join(', ')}: ` : ''}${f.found.replace(/\.?$/, '.')} ${f.fix}` },
    locations: [{ physicalLocation: { artifactLocation: { uri: uriOf(file(f)) }, region: { startLine: f.places.map((p) => lineIn(file(f), p)).find(Boolean) ?? 1 } } }],
    partialFingerprints: { 'boardscan/v1': f.id },
    ...(f.ignored_by ? { suppressions: [{ kind: 'external', justification: `Ignored by ${f.ignored_by}: ${f.reason}` }] } : {}),
  });
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0',
    runs: [{
      tool: { driver: { name: r.tool, version: r.version, rules: [...new Map(seen.map((f) => [f.rule, f])).values()].map((f) => ({ id: f.rule, shortDescription: { text: f.rule }, help: { text: `${f.why} ${f.fix}` } })) } },
      invocations: [{ executionSuccessful: true, exitCode: r.exit_code, toolExecutionNotifications: r.not_checked.map((n) => ({ level: n.important ? 'warning' : 'note', message: { text: `Not checked: ${n.check}. ${n.why}` } })) }],
      results: seen.map(resultFor),
    }],
  };
}
