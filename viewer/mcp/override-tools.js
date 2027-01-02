// MCP tools for board overrides (`set_override`, `get_overrides`).
// Kept separate from tools.js so merge diffs stay minimal.
import { applyOverridesSummary, hasOverrides } from '../src/overrides.js';

const LOOKS = { readOnlyHint: true, openWorldHint: false };
const RUNS = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const text = (description, more) => ({ type: 'string', description, ...more });
const flag = (description) => ({ type: 'boolean', description });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const answer = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const WORDS = { type: 'array', items: { type: 'string' } };
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

const OVERRIDES_OUT = {
  type: 'object',
  description: 'Validated <board>.labwired.json overrides object',
  properties: {
    version: { type: 'integer' },
    chip: text('Overridden chip name'),
    parts: { type: 'object' },
    supplies: { type: 'object' },
    models: { type: 'array', items: { type: 'object', properties: { name: text('Model name'), text: text('SPICE definition') } } },
  },
  required: ['version'],
};

/** Returns `[get_overrides, set_override]` MCP tools bound to `session`. */
export const overrideToolsFor = (session) => [
  {
    name: 'get_overrides',
    title: 'Read board overrides',
    description: 'Returns the active <board>.labwired.json overrides on the open project, the current chip, and any pin-compatible alternate chips (such as CH32V203C8 <-> STM32F103C8).',
    inputSchema: schema(),
    outputSchema: answer({
      chip: text('Active chip name'),
      file_name: text('Canonical .labwired.json filename'),
      compatible_chips: WORDS,
      overrides: OVERRIDES_OUT,
    }),
    annotations: LOOKS,
    example: {},
    handler: () => {
      const info = session.getOverrides();
      const summary = applyOverridesSummary(info.overrides);
      return say([
        `Chip: ${info.chip}${info.compatible_chips.length ? ` (pin-compatible: ${info.compatible_chips.join(', ')})` : ''}.`,
        summary.length ? `Active overrides (${info.file_name}): ${summary.join('; ')}.` : `No active overrides (${info.file_name}).`,
      ], info);
    },
  },
  {
    name: 'set_override',
    title: 'Apply board overrides',
    description: 'Sets or removes a chip, part, supply, or custom SPICE model override on the open project and restarts the simulation at 0 ms. Use remove: true (or clear_chip: true) to delete individual entries, or reset: true to clear all.',
    inputSchema: schema({
      chip: text('Chip name (e.g. STM32F103C8, CH32V203C8, none)'),
      clear_chip: flag('true: remove the chip override and revert to the board default'),
      part: schema({
        ref: text('Part reference designator, such as R1, JP1, RV1, or U2'),
        value: { type: ['string', 'number'], description: 'Replacement value (e.g. "4k7" or 4700)' },
        model: text('SPICE model or subcircuit name'),
        fitted: flag('false to mark DNP/unfitted, true to force fitted'),
        wiper: { type: 'number', description: 'Potentiometer wiper position from 0 to 1', minimum: 0, maximum: 1 },
        closed: flag('Jumper closed (true) or open (false)'),
        remove: flag('true: remove all overrides for this part'),
      }, ['ref']),
      supply: schema({
        net: text('Net or node name, such as +5V or 3V3'),
        volts: { type: 'number', description: 'Override voltage in V' },
        remove: flag('true: remove the override for this supply net'),
      }, ['net']),
      model: schema({
        name: text('Model or subcircuit identifier'),
        text: text('SPICE .subckt or .model definition text'),
        remove: flag('true: remove this custom model'),
      }, ['name']),
      reset: flag('true: clear all existing overrides before applying the other fields'),
    }),
    outputSchema: answer({
      chip: text('Active chip name after applying overrides'),
      overrides: OVERRIDES_OUT,
      notes: WORDS,
    }),
    annotations: RUNS,
    example: { part: { ref: 'R1', value: '10k' } },
    handler: (args) => {
      const patch = {};
      if (args.clear_chip) patch.chip = null;
      else if (args.chip !== undefined) patch.chip = args.chip;
      if (args.part) {
        const { ref, remove, ...spec } = args.part;
        patch.parts = { [ref]: remove ? null : spec };
      }
      if (args.supply) {
        if (args.supply.remove) patch.supplies = { [args.supply.net]: null };
        else if (args.supply.volts !== undefined) patch.supplies = { [args.supply.net]: args.supply.volts };
        else throw new Error('set_override: give "supply.volts" or "supply.remove": true.');
      }
      if (args.model) {
        if (args.model.remove) patch.models = [{ name: args.model.name, text: null }];
        else if (args.model.text !== undefined) patch.models = [{ name: args.model.name, text: args.model.text }];
        else throw new Error('set_override: give "model.text" or "model.remove": true.');
      }
      const result = session.setOverrides(patch, { reset: Boolean(args.reset) });
      const summary = applyOverridesSummary(result.overrides);
      return say([
        hasOverrides(result.overrides)
          ? `Applied overrides (chip ${result.chip}): ${summary.join('; ')}.`
          : `Cleared all overrides (chip ${result.chip}).`,
        ...result.notes,
        'The simulation has been restarted at 0 ms.',
      ], result);
    },
  },
];
