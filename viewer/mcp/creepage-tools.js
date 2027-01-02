// MCP tool wrapping mains creepage & clearance checking (`check_creepage`). Kept separate from tools.js for minimal diffs.
import { DEFAULT_STANDARD, STANDARDS, checkCreepage } from '../src/creepage.js';
import { readInside } from './session.js';

const LOOKS = { readOnlyHint: true, openWorldHint: false };
const text = (description, more) => ({ type: 'string', description, ...more });
const number = (description, limits) => ({ type: 'number', description, ...limits });
const whole = (description, limits) => ({ type: 'integer', description, ...limits });
const flag = (description) => ({ type: 'boolean', description });
const oneOf = (choices, description) => ({ type: 'string', enum: choices, description });
const orNull = (type, description) => ({ type: [type, 'null'], description });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const answer = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const things = (properties, required) => ({ type: 'array', items: answer(properties, required) });
const WORDS = { type: 'array', items: { type: 'string' } };
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

/** Returns `[check_creepage]` MCP tool definition. */
export const creepageToolsFor = (session) => [
  {
    name: 'check_creepage',
    title: 'Check mains creepage and clearance',
    description: `Measure straight-line air clearance and 2-layer obstacle-aware surface creepage around Edge.Cuts milled slots/cutouts and board edges between mains nets and low-voltage copper on F.Cu and B.Cu. Standards: ${Object.keys(STANDARDS).join(', ')}. Not a safety certification.`,
    inputSchema: schema({
      board: text('Path of a .kicad_pcb file inside the allowed root folder'),
      mains: { ...WORDS, description: 'Optional explicit mains net names (combined with auto-detection unless auto_detect is false)' },
      auto_detect: flag('Auto-detect mains nets by name (L, N, AC_L, AC_N, MAINS, 230V, LINE, NEUTRAL, HV_*). true by default'),
      standard: oneOf(Object.keys(STANDARDS), `Spacing standard. ${DEFAULT_STANDARD} by default`),
      grid_step_mm: number('Optional grid spacing override in mm', { exclusiveMinimum: 0, maximum: 5 }),
    }, ['board']),
    outputSchema: answer({
      ok: flag('true if checked and all measured pairs meet the standard'),
      checked: flag('true if at least one mains-to-LV copper pair was checked'),
      reason: orNull('string', 'Why the check could not run, when checked is false'),
      standard: answer({ id: text('Standard id'), name: text('Label'), min_clearance_mm: number('Minimum clearance in mm'), min_creepage_mm: number('Minimum creepage in mm') }),
      thickness_mm: orNull('number', 'Board thickness in mm'),
      grid_step_mm: orNull('number', 'Dijkstra grid step in mm'),
      mains_nets: WORDS,
      low_voltage_nets: WORDS,
      slots_count: whole('Interior Edge.Cuts slots/cutouts detected'),
      min_clearance_mm: orNull('number', 'Smallest measured air clearance in mm'),
      min_creepage_mm: orNull('number', 'Smallest measured surface creepage in mm'),
      violations: things({
        mains_net: text('Mains net'),
        lv_net: text('Low-voltage net'),
        mains_layer: text('F.Cu or B.Cu'),
        lv_layer: text('F.Cu or B.Cu'),
        clearance_mm: number('Air clearance in mm'),
        creepage_mm: number('Surface creepage in mm'),
        used_slot_or_edge: flag('true if path routed around a slot/cutout or board edge'),
      }),
      disclaimer: text('Honest limitation statement'),
    }),
    annotations: LOOKS,
    example: { board: 'board.kicad_pcb', standard: DEFAULT_STANDARD },
    free: true,
    handler: ({ board, mains = [], auto_detect = true, standard = DEFAULT_STANDARD, grid_step_mm }) => {
      const raw = readInside(session.root, board);
      if (!/\.kicad_pcb$/i.test(board)) throw new Error('check_creepage looks at .kicad_pcb files.');
      const pcb = raw.toString('utf8');
      const res = checkCreepage(pcb, { mains, autoDetect: auto_detect, standard, gridStepMm: grid_step_mm });
      const data = {
        ok: res.ok,
        checked: res.checked,
        reason: res.reason,
        standard: {
          id: res.standard.id,
          name: res.standard.name,
          min_clearance_mm: res.standard.minClearanceMm,
          min_creepage_mm: res.standard.minCreepageMm,
        },
        thickness_mm: res.thicknessMm,
        grid_step_mm: res.gridStepMm,
        mains_nets: res.mainsNets,
        low_voltage_nets: res.lowVoltageNets,
        slots_count: res.slotsCount,
        min_clearance_mm: res.minClearanceMm,
        min_creepage_mm: res.minCreepageMm,
        violations: res.violations.map((v) => ({
          mains_net: v.mainsNet,
          lv_net: v.lvNet,
          mains_layer: v.mainsLayer,
          lv_layer: v.lvLayer,
          clearance_mm: v.clearanceMm,
          creepage_mm: v.creepageMm,
          used_slot_or_edge: v.usedSlotOrEdge,
        })),
        disclaimer: res.disclaimer,
      };
      if (!res.checked) {
        return say([`check_creepage: NOT CHECKED (${res.reason}).`, res.disclaimer], data);
      }
      return say([
        `Creepage check (${res.standard.name}, min ${res.standard.minCreepageMm} mm): ${res.violations.length ? `${res.violations.length} violation(s)` : 'all measured pairs meet threshold'}.`,
        `Mains nets: ${res.mainsNets.join(', ')}. Minimum clearance: ${res.minClearanceMm} mm. Minimum creepage: ${res.minCreepageMm} mm.`,
        ...res.violations.slice(0, 12).map((v) => `- ${v.mainsNet} (${v.mainsLayer}) to ${v.lvNet} (${v.lvLayer}): clearance ${v.clearanceMm} mm, creepage ${v.creepageMm} mm${v.usedSlotOrEdge ? ' (around slot/edge)' : ''}`),
        res.disclaimer,
      ], data);
    },
  },
];
