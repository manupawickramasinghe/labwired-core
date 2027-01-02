// KiCad's own checks, ERC and DRC, run by its command-line program. KiCad is GPL and stays a separate program.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';

const MOST_SAID = 100_000;
const MOST_PLACES = 20;
/** Two sentences for the faults that happen most. The others keep KiCad's own words */
const ADVICE = {
  power_pin_not_driven: ['A part takes its supply from a net that no supply feeds. Two nets with nearly the same name are a common cause.', 'Join it to the supply that is meant. If a connector feeds it, put a PWR_FLAG on the net.'],
  pin_not_connected: ['An open pin does nothing, and an open input can take any level.', 'Connect the pin, or mark it "no connect" if that is intended.'],
  pin_to_pin: ['These pins do not go together, such as two outputs that drive one net.', 'Separate them, or correct the type of the pin in its symbol.'],
  shorting_items: ['Copper of two nets touches, so they are one net on the real board.', 'Move the copper apart, or give both the same net if they belong together.'],
  unconnected_items: ['Two places of one net are not joined by copper.', 'Draw the missing track.'],
  clearance: ['The copper is closer than the rules of the project allow. It may be made with a bridge, and on mains it may flash over.', 'Move the copper apart.'],
  creepage: ['The way over the surface is shorter than the rules of the project allow.', 'Move the copper apart, or mill a slot between.'],
  copper_edge_clearance: ['Copper this close to the edge can be cut or torn when the board is made.', 'Move the copper away from the edge.'],
  hole_clearance: ['The drill may cut this copper.', 'Move the hole or the copper.'],
  courtyards_overlap: ['Two parts may be in each other\'s way when they are fitted.', 'Move them apart.'],
  invalid_outline: ['The board has no closed edge, so it cannot be made as drawn.', 'Close the outline on Edge.Cuts.'],
  missing_footprint: ['The schematic has a part that is not on the board.', 'Update the board from the schematic.'],
  solder_mask_bridge: ['One opening in the solder mask lies over two nets, so solder can join them.', 'Move the copper apart, or make the opening smaller.'],
  net_conflict: ['Board and schematic do not agree about this net.', 'Update the board from the schematic.'],
};

/** Runs it with a time limit -> { said } or { why: it could not be used } */
function run(program, words, seconds) {
  return new Promise((done) => {
    let said = '';
    let late = false;
    const child = spawn(program, words, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, seconds * 1000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => { said = (said + text).slice(-MOST_SAID); });
    const end = (answer) => { clearTimeout(timer); done(answer); };
    child.on('error', (error) => end({ why: error.code === 'ENOENT' ? `KiCad's ${basename(program)} was not found. Install KiCad, or set KICAD_CLI to its kicad-cli` : `KiCad could not be started: ${error.message}` }));
    child.on('close', () => end(late ? { why: `KiCad took longer than ${seconds} s and was stopped` } : { said }));
  });
}

/** One check -> { list: [violations], version, off: [names of rules that are switched off], said } or { why } */
async function check(kind, file, { program, seconds, folder }) {
  const out = join(folder, `${kind}.json`);
  rmSync(out, { force: true });
  const ran = await run(program, [...(kind === 'erc' ? ['sch', 'erc'] : ['pcb', 'drc', '--schematic-parity']), '--format', 'json', '--severity-all', '-o', out, file], seconds);
  if (ran.why) return ran;
  if (!existsSync(out)) return { why: `KiCad gave no result: ${ran.said.trim().split('\n').at(-1) || 'it said nothing'}` };
  try {
    const read = JSON.parse(readFileSync(out, 'utf8'));
    const list = kind === 'erc' ? read.sheets.flatMap((sheet) => sheet.violations) : [...read.violations, ...read.unconnected_items, ...read.schematic_parity];
    if (!list.every((v) => typeof v.type === 'string' && typeof v.severity === 'string' && Array.isArray(v.items))) throw new Error();
    return { list, version: read.kicad_version, said: ran.said };
  } catch {
    return { why: 'the result of KiCad could not be read. Its version may be too old or too new for this program' };
  }
}

// ---- from KiCad's words to parts and nets ----
const unique = (list) => [...new Set(list.filter(Boolean))].sort();
const partIn = (text) => / of ([^\s[\]]+)(?: on |$)/.exec(text)?.[1] ?? /^(?:Symbol|Footprint) ([^\s[\]]+)/.exec(text)?.[1];
const netIn = (text) => { const net = /\[(.+)\] (?:of|on) /.exec(text)?.[1]; return net === '<no net>' ? undefined : net; };
/** The library is not on this computer, so nothing was compared */
const notCompared = (v) => /does not include the (symbol|footprint) library|library .* is not enabled/i.test(v.description);

/** Supply symbols have a number only, #PWR015. Their value is the name of the net */
function supplyNames(schematics) {
  const names = new Map();
  for (const text of schematics) for (const [, ref, value] of text.matchAll(/\(property "Reference" "(#[^"]+)"[\s\S]{0,2000}?\(property "Value" "([^"]*)"/g)) names.set(ref, value);
  return names;
}

/** The part whose pin has this id. KiCad does not always name it */
function ownerOf(schematics, uuid) {
  for (const text of uuid ? schematics : []) {
    const at = text.indexOf(`"${uuid}"`);
    if (at === -1 || !/\(pin "[^"]*"\s*\(uuid $/.test(text.slice(Math.max(0, at - 200), at))) continue;
    const from = text.lastIndexOf('(property "Reference" "', at);
    return from === -1 ? undefined : /"Reference" "([^"]+)"/.exec(text.slice(from, at))?.[1];
  }
  return undefined;
}

/** The distance that a rule found, if it is about one */
const actual = (v) => Number(/actual (-?[\d.]+)/.exec(v.description)?.[1] ?? Infinity);

/** The same kind of fault at the same parts and nets is one finding with a number */
function findingsOf(kind, violations, { version, names, schematics, file }) {
  const groups = new Map();
  for (const v of violations) {
    const said = v.items.map((i) => String(i.description ?? ''));
    const refs = unique(v.items.map((i, n) => partIn(said[n]) ?? (kind === 'erc' ? ownerOf(schematics, i.uuid) : undefined)));
    const nets = unique(kind === 'erc' ? refs.map((ref) => names.get(ref)) : said.map(netIn));
    const parts = refs.filter((ref) => !names.has(ref));
    const key = JSON.stringify([v.type, v.severity, parts, nets]);
    if (!groups.has(key)) groups.set(key, { v, parts, nets, count: 0, places: [] });
    const group = groups.get(key);
    if (actual(v) < actual(group.v)) group.v = v; // the worst one speaks for all
    group.count++;
    for (const { pos, uuid, description } of v.items) if (group.places.length < MOST_PLACES) group.places.push({ x_mm: pos?.x ?? null, y_mm: pos?.y ?? null, what: description, uuid });
  }
  return [...groups.values()].map(({ v, parts, nets, count, places }) => {
    const [why, fix] = ADVICE[v.type] ?? ['KiCad reports this as a break of its rules.', `Look at this place in KiCad: ${places[0]?.what ?? file}.`];
    const fails = v.severity === 'error';
    return { rule: `kicad/${kind}/${v.type}`, result: fails ? 'fail' : 'warning', severity: fails ? 'high' : 'low', parts, nets, found: v.description, limit: null, why, fix, basis: `rule of KiCad ${version}`, image: null, file, count, places };
  });
}

// ---- what the project itself hides ----
const keyOf = (v) => JSON.stringify([v.type, v.items.map((i) => i.uuid ?? i.description).sort()]);

/**
 * A copy of the project that judges with KiCad's own severities and without the rules file, for a rule such as "0 mm is enough here"
 * makes a short circuit disappear -> the path of the same board there, or null if the project changes nothing
 */
function withoutOwnRules(board, folder) {
  const from = dirname(board);
  const project = board.replace(/\.kicad_pcb$/, '.kicad_pro');
  const rules = board.replace(/\.kicad_pcb$/, '.kicad_dru');
  const read = existsSync(project) ? JSON.parse(readFileSync(project, 'utf8')) : {};
  const design = read.board?.design_settings ?? {};
  const own = [read.erc?.rule_severities, read.erc?.erc_exclusions, read.erc?.pin_map, design.rule_severities, design.drc_exclusions].some((x) => x && Object.keys(x).length);
  if (!own && !existsSync(rules)) return null;
  const to = join(folder, 'standard');
  const wanted = (path) => {
    const about = lstatSync(path);
    if (about.isSymbolicLink()) return false; // a link could lead anywhere
    return about.isDirectory() ? !/^(\.|node_modules$)|-backups$/.test(basename(path)) || path === from : /^\.kicad_\w+$/.test(extname(path)) || /-lib-table$/.test(path);
  };
  cpSync(from, to, { recursive: true, filter: wanted });
  for (const key of ['rule_severities', 'erc_exclusions', 'pin_map']) delete read.erc?.[key];
  for (const key of ['rule_severities', 'drc_exclusions']) delete design[key];
  if (existsSync(project)) writeFileSync(join(to, basename(project)), JSON.stringify(read));
  rmSync(join(to, basename(rules)), { force: true });
  return join(to, basename(board));
}

const NO_PARITY = 'board and schematic were not compared, because KiCad could not use the schematic';
const GAPS = { erc: 'the electrical rules of the schematic', drc: 'the layout rules of the board' };

/**
 * board: path of a .kicad_pcb. program: kicad-cli. seconds: the longest that one check may take
 * -> { version, findings, ignored: [finding with ignored_by and reason], notChecked: [{ check, why, important }], assumptions: [sentence] }
 */
export async function kicadChecks(board, { program = 'kicad-cli', seconds = 120 } = {}) {
  const [findings, ignored, notChecked, assumptions] = [[], [], [], []];
  const schematic = board.replace(/\.kicad_pcb$/, '.kicad_sch');
  const has = existsSync(schematic);
  const folder = mkdtempSync(join(tmpdir(), 'boardscan-'));
  let version = null;
  try {
    const schematics = readdirSync(dirname(board)).filter((f) => f.endsWith('.kicad_sch')).map((f) => readFileSync(join(dirname(board), f), 'utf8'));
    const names = supplyNames(schematics);
    let standard = null;
    let unsure = null;
    try { standard = withoutOwnRules(board, folder); } catch (error) { unsure = error.message; }
    const look = async (kind, file) => {
      const name = `kicad/${kind}`;
      const gap = (check, why, important = true) => notChecked.push({ check, why, important });
      if (kind === 'drc' && !has) gap('kicad/parity', NO_PARITY);
      if (!file) return gap(name, `there is no schematic ${basename(schematic)} beside the board, so ${GAPS[kind]} were not looked at`);
      const found = await check(kind, file, { program, seconds, folder: join(folder, kind) });
      if (found.why) return gap(name, found.why);
      version = found.version;
      const about = { version, names, schematics, file: basename(file) };
      const apart = Map.groupBy(found.list, (v) => (notCompared(v) ? 'library' : v.excluded ? 'excluded' : 'found'));
      findings.push(...findingsOf(kind, apart.get('found') ?? [], about));
      for (const [type, list] of Map.groupBy(apart.get('library') ?? [], (v) => v.type)) {
        const libraries = unique(list.map((v) => /'([^']+)'/.exec(v.description)?.[1]));
        gap(`${name}/${type}`, `${list.length} ${list.length > 1 ? 'items were' : 'item was'} not compared with the ${libraries.length > 1 ? 'libraries' : 'library'} ${libraries.join(', ')}, which KiCad does not have on this computer`, false);
      }
      if (kind === 'drc' && has && /parity tests/i.test(found.said)) gap('kicad/parity', NO_PARITY);
      let hidden = (apart.get('excluded') ?? []).filter((v) => v.severity === 'error');
      if (standard || unsure) {
        const other = standard && await check(kind, join(dirname(standard), basename(file)), { program, seconds, folder: join(folder, kind) });
        if (!other || other.why) gap(`${name}/own-rules`, `the project changes how KiCad judges, and what that hides is not known: ${other?.why ?? unsure}`);
        else {
          const open = new Set((apart.get('found') ?? []).filter((v) => v.severity === 'error').map(keyOf));
          hidden = other.list.filter((v) => v.severity === 'error' && !v.excluded && !open.has(keyOf(v)));
        }
      }
      ignored.push(...findingsOf(kind, hidden, about).map((f) => ({ ...f, ignored_by: 'the KiCad project', reason: 'The project file or its rules file allows it, or switched it off. With KiCad\'s own settings it is an error.' })));
    };
    for (const kind of ['erc', 'drc']) mkdirSync(join(folder, kind));
    await Promise.all([look('erc', has ? schematic : null), look('drc', board)]);
    const rules = board.replace(/\.kicad_pcb$/, '.kicad_dru');
    if (existsSync(rules)) assumptions.push(`The distances that KiCad asks for are those of the project, with its own rules in ${basename(rules)}: ${[...readFileSync(rules, 'utf8').replace(/^\s*#.*$/gm, '').matchAll(/\(rule\s+(?:"([^"]*)"|([^\s()]+))/g)].map((m) => `"${m[1] ?? m[2]}"`).join(', ') || 'none'}.`);
    else assumptions.push('The distances that KiCad asks for are those of the project.');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return { version, findings, ignored, notChecked, assumptions };
}

/** A picture of the board in 3D -> the bytes of a .png, or null: it is only a picture, so nothing depends on it */
export async function picture3d(board, { program = 'kicad-cli', seconds = 60 } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'boardscan-3d-'));
  const out = join(folder, '3d.png');
  try {
    await run(program, ['pcb', 'render', '--quality', 'basic', '--background', 'transparent', '--perspective', '--rotate', '-35,0,25', '--zoom', '0.75', '-w', '1200', '-h', '800', '-o', out, board], seconds);
    return existsSync(out) ? readFileSync(out) : null;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
