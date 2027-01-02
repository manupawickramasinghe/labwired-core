// MCP tool wrapping `computeImpedanceOverlay` (impedance_map). Kept separate from tools.js to keep merge diffs minimal.
import { DEFAULT_DIFF_TARGET, DEFAULT_TARGET, DEFAULT_TOLERANCE, computeImpedanceOverlay } from '../src/lines/impedance-overlay.js';
import { readInside } from './session.js';

const LOOKS = { readOnlyHint: true, openWorldHint: false };
const text = (description, more) => ({ type: 'string', description, ...more });
const number = (description, limits) => ({ type: 'number', description, ...limits });
const whole = (description, limits) => ({ type: 'integer', description, ...limits });
const flag = (description) => ({ type: 'boolean', description });
const orNull = (type, description) => ({ type: [type, 'null'], description });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const answer = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const things = (properties, required) => ({ type: 'array', items: answer(properties, required) });
const WORDS = { type: 'array', items: { type: 'string' } };
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

export const impedanceToolsFor = (session) => [
  {
    name: 'impedance_map',
    title: 'Track impedance map (Z0)',
    description: 'Compute per-segment characteristic impedance (single-ended Z0 and differential Zdiff) across a KiCad board using its stack-up and cross-section field solver, mapping tracks around 50 ohm / 90 ohm differential.',
    inputSchema: schema({
      board: text('Path to a .kicad_pcb file inside the allowed root folder. Omit to inspect the open board.'),
      target_ohms: number('Single-ended target impedance in ohms (default 50)', { exclusiveMinimum: 0 }),
      diff_target_ohms: number('Differential target impedance in ohms (default 90)', { exclusiveMinimum: 0 }),
      tolerance: number('Relative tolerance band around target, e.g. 0.15 for ±15% (default 0.15)', { exclusiveMinimum: 0, maximum: 1 }),
      ghz: number('Highest frequency of interest in GHz (default 0)', { minimum: 0 }),
      net: text('Filter returned segments to those whose net name contains this text'),
      limit: whole('Maximum number of segments to include in the output (default 50)', { minimum: 1, maximum: 500 }),
    }),
    outputSchema: answer({
      stackup_name: text('Stack-up description used'),
      assumed_stackup: flag('true when the board lacked a complete stack-up and a typical one was assumed'),
      target_ohms: number('Single-ended target ohms'),
      diff_target_ohms: number('Differential target ohms'),
      tolerance: number('Relative tolerance band'),
      stats: answer({
        total: whole('Total track segments inspected'),
        computed: whole('Segments with a computed Z0'),
        unknown: whole('Segments with no nearby reference plane'),
        in_spec: whole('Segments within tolerance'),
        low: whole('Segments below tolerance'),
        high: whole('Segments above tolerance'),
        min_ohms: orNull('number', 'Lowest computed impedance'),
        max_ohms: orNull('number', 'Highest computed impedance'),
        median_ohms: orNull('number', 'Median computed impedance'),
        diff_pairs: whole('Detected differential pairs'),
      }),
      segments: things({
        net: text('Net name'),
        mode: text('single-ended or differential'),
        layer: text('Copper layer name'),
        width_mm: number('Track width in mm'),
        length_mm: number('Segment length in mm'),
        ohms: orNull('number', 'Computed impedance in ohms'),
        target_ohms: number('Target impedance for this segment'),
        deviation: orNull('number', 'Relative deviation (ohms - target) / target'),
        status: text('ok, low, high or unknown'),
        color: text('Hex RGB overlay color'),
        why: orNull('string', 'Reason impedance could not be computed'),
      }),
      all_segments: whole('Total matching segments before limit'),
      missing: WORDS,
    }),
    annotations: LOOKS,
    example: { target_ohms: 50, diff_target_ohms: 90, tolerance: 0.15 },
    free: true,
    handler: async ({ board, target_ohms = DEFAULT_TARGET, diff_target_ohms = DEFAULT_DIFF_TARGET, tolerance = DEFAULT_TOLERANCE, ghz = 0, net, limit = 50 }) => {
      let boardText;
      if (board !== undefined) {
        if (!/\.kicad_pcb$/i.test(board)) throw new Error('impedance_map reads .kicad_pcb files.');
        boardText = readInside(session.root, board).toString('utf8');
      } else if (session.project?.copper?.file) {
        boardText = session.project.copper.file;
      } else {
        throw new Error('No KiCad board is open. Open one first or pass "board".');
      }
      const overlay = computeImpedanceOverlay(boardText, { target: target_ohms, diffTarget: diff_target_ohms, tolerance, ghz });
      const needle = net?.toLowerCase();
      const filtered = needle ? overlay.segments.filter((s) => s.net.toLowerCase().includes(needle)) : overlay.segments;
      const shown = filtered.slice(0, limit).map((s) => ({
        net: s.net,
        mode: s.mode,
        layer: s.layerName,
        width_mm: s.widthMm,
        length_mm: s.lengthMm,
        ohms: s.ohms,
        target_ohms: s.targetOhms,
        deviation: s.deviation,
        status: s.status,
        color: s.color,
        why: s.why,
      }));
      const { stats } = overlay;
      return say([
        `Impedance map (${overlay.stackupName}${overlay.assumedStackup ? ', assumed' : ''}): ${stats.computed}/${stats.total} segments computed (${stats.inSpec} in spec, ${stats.low} low, ${stats.high} high, ${stats.unknown} unknown).`,
        stats.minOhms !== null && `Range: ${stats.minOhms} Ω to ${stats.maxOhms} Ω (median ${stats.medianOhms} Ω); targets ${target_ohms} Ω SE / ${diff_target_ohms} Ω diff (±${Math.round(tolerance * 100)}%).`,
        stats.diffPairs > 0 && `Detected ${stats.diffPairs} differential pair${stats.diffPairs === 1 ? '' : 's'}.`,
        overlay.missing.length > 0 && `Stack-up missing: ${overlay.missing.join('; ')}.`,
        ...shown.slice(0, 12).map((s) => `- ${s.net} (${s.layer}, ${s.width_mm} mm, ${s.mode}): ${s.ohms === null ? `n/a (${s.why})` : `${s.ohms} Ω [${s.status}]`}`),
        filtered.length > 12 && `${filtered.length - 12} more matching segments.`,
      ], {
        stackup_name: overlay.stackupName,
        assumed_stackup: overlay.assumedStackup,
        target_ohms: overlay.target,
        diff_target_ohms: overlay.diffTarget,
        tolerance: overlay.tolerance,
        stats: {
          total: stats.total,
          computed: stats.computed,
          unknown: stats.unknown,
          in_spec: stats.inSpec,
          low: stats.low,
          high: stats.high,
          min_ohms: stats.minOhms,
          max_ohms: stats.maxOhms,
          median_ohms: stats.medianOhms,
          diff_pairs: stats.diffPairs,
        },
        segments: shown,
        all_segments: filtered.length,
        missing: overlay.missing,
      });
    },
  },
];
