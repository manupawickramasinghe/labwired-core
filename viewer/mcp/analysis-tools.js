// MCP tools for board diff (F51), supply tree (F54), and circuit/waveform/copper export (F55).
// Kept separate from tools.js to keep merge diffs minimal.
import { basename } from 'node:path';
import { diffBoards, formatBoardDiff } from '../src/board-diff.js';
import { exportCopperResistanceCsv, exportSpiceNetlist, exportWaveformsCsv, exportWaveformsVcd } from '../src/export.js';
import { readCopper } from '../src/kicad-copper.js';
import { circuitFromBoard } from '../src/kicad-parts.js';
import { readBoard } from '../src/kicad.js';
import { buildSupplyTree, formatSupplyTree } from '../src/supply-tree.js';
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
const numMap = (description) => ({ type: 'object', description, additionalProperties: { type: 'number' } });
const say = (lines, structuredContent) => ({ text: lines.filter(Boolean).join('\n'), structuredContent });

const readFindingsFile = (root, path) => {
  const parsed = JSON.parse(readInside(root, path).toString('utf8'));
  return Array.isArray(parsed) ? parsed : (parsed.findings ?? []);
};

/** Returns `[compare_boards, supply_tree, export_circuit]`. */
export const analysisToolsFor = (session) => [
  {
    name: 'compare_boards',
    title: 'Compare two KiCad boards',
    description: 'Diff two versions of a KiCad board (.kicad_pcb files inside the allowed folder): added/removed/changed/moved parts, net changes, track width/length/via changes, and optional findings delta from boardscan JSON reports.',
    inputSchema: schema({
      old_board: text('Path to the older .kicad_pcb file inside the allowed root folder'),
      new_board: text('Path to the newer .kicad_pcb file inside the allowed root folder'),
      old_report: text('Optional path to boardscan report.json for the older board'),
      new_report: text('Optional path to boardscan report.json for the newer board'),
      move_tolerance_mm: number('Minimum displacement in mm to report a part as moved (default 0.01)', { minimum: 0 }),
    }, ['old_board', 'new_board']),
    outputSchema: answer({
      old_board: text('Old board filename'),
      new_board: text('New board filename'),
      parts: { type: 'object', description: 'Added, removed, and changed parts' },
      nets: { type: 'object', description: 'Added, removed, and changed nets' },
      tracks: { type: ['object', 'null'], description: 'Track width, length, and via differences' },
      findings: { type: ['object', 'null'], description: 'New, fixed, and changed findings when reports are provided' },
      summary: answer({
        has_changes: flag('True if any difference was found'),
        parts_added: whole('Added part count'),
        parts_removed: whole('Removed part count'),
        parts_changed: whole('Changed part count'),
        parts_moved: whole('Moved or rotated part count'),
        nets_added: whole('Added net count'),
        nets_removed: whole('Removed net count'),
        nets_changed: whole('Changed net count'),
        tracks_changed: whole('Nets with track/via changes'),
        findings_new: whole('New findings count'),
        findings_fixed: whole('Fixed findings count'),
      }),
    }),
    annotations: LOOKS,
    example: { old_board: 'v1/board.kicad_pcb', new_board: 'v2/board.kicad_pcb' },
    free: true,
    handler: async (args) => {
      const oldText = readInside(session.root, args.old_board).toString('utf8');
      const newText = readInside(session.root, args.new_board).toString('utf8');
      const oldFindings = args.old_report ? readFindingsFile(session.root, args.old_report) : undefined;
      const newFindings = args.new_report ? readFindingsFile(session.root, args.new_report) : undefined;
      const diff = diffBoards(oldText, newText, {
        oldFindings,
        newFindings,
        moveToleranceMm: args.move_tolerance_mm,
      });
      const out = {
        old_board: basename(args.old_board),
        new_board: basename(args.new_board),
        ...diff,
      };
      return say([formatBoardDiff(out, { oldLabel: out.old_board, newLabel: out.new_board })], out);
    },
  },
  {
    name: 'supply_tree',
    title: 'Trace power supply tree',
    description: 'Trace power rails from input connectors/sources through regulators and converters to downstream rails and IC loads. Computes vin, vout, headroom_v, current_a, and efficiency, and flags low headroom, dropout, or over-voltage.',
    inputSchema: schema({
      board: text('Path to a .kicad_pcb file inside the allowed root folder. Omit to use the currently open board project'),
      voltages: numMap('Optional measured/simulated voltages in V keyed by net name'),
      currents: numMap('Optional measured/simulated currents in A keyed by net name or part ref'),
      sources: numMap('Optional explicit input source voltages in V keyed by net name'),
    }),
    outputSchema: answer({
      roots: { type: 'array', description: 'Nested power source trees' },
      rails: { type: 'array', description: 'Flat list of discovered rails and loads' },
      regulators: { type: 'array', description: 'Flat list of regulators/converters with computed metrics' },
      warnings: things({ kind: text('Warning code'), ref: text('Part ref'), net: text('Net name'), message: text('Human-readable warning') }),
      summary: answer({
        source_count: whole('Power source roots'),
        rail_count: whole('Discovered rails'),
        regulator_count: whole('Regulators/converters'),
        load_count: whole('Downstream IC/active loads'),
        warning_count: whole('Total warnings'),
        low_headroom_count: whole('Low headroom warnings'),
        dropout_count: whole('Dropout warnings'),
      }),
    }),
    annotations: LOOKS,
    example: { board: 'board.kicad_pcb' },
    free: true,
    handler: async (args) => {
      let parsed;
      if (args.board) {
        parsed = readBoard(readInside(session.root, args.board).toString('utf8'));
      } else if (session.project?.file) {
        parsed = readBoard(session.project.file);
      } else {
        throw new Error('Give a "board" path inside the allowed root folder, or open a board project first.');
      }
      const tree = buildSupplyTree(parsed, {
        voltages: args.voltages,
        currents: args.currents,
        sources: args.sources,
      });
      return say([formatSupplyTree(tree)], tree);
    },
  },
  {
    name: 'export_circuit',
    title: 'Export circuit, waveforms, or copper resistance',
    description: 'Export a standalone ngspice/LTspice .cir netlist, recorded waveforms as CSV or IEEE 1364 VCD, or a copper resistance table as CSV.',
    inputSchema: schema({
      format: oneOf(['ngspice', 'ltspice', 'csv', 'vcd', 'copper_csv'], 'Export format'),
      netlist: text('Inline SPICE netlist text (for ngspice/ltspice)'),
      circuit: text('Path to a .cir file inside the allowed root folder (for ngspice/ltspice)'),
      board: text('Path to a .kicad_pcb file inside the allowed root folder (for ngspice/ltspice/copper_csv)'),
      title: text('Optional title line for exported .cir netlists'),
      tran: text('Optional .tran specification for .cir export, e.g. "10u 10m"'),
      timescale: text('VCD timescale (default "1us")'),
      mode: oneOf(['auto', 'digital', 'real'], 'VCD signal encoding mode (default "auto")'),
      threshold: number('Digital threshold for VCD conversion (default 1.65)'),
      channels: { type: 'array', items: { type: 'string' }, description: 'Optional subset of waveform channel names for csv/vcd' },
    }, ['format']),
    outputSchema: answer({
      format: text('Export format used'),
      mime_type: text('MIME type of the exported content'),
      filename: text('Suggested filename'),
      content: text('Exported text content'),
      bytes: whole('Byte length of content'),
      source: orNull('string', 'Source used (inline, file path, or open project)'),
    }),
    annotations: LOOKS,
    example: { format: 'ngspice', netlist: 'V1 in 0 5\nR1 in out 1k\nC1 out 0 1u\n' },
    free: true,
    handler: async (args) => {
      const { format } = args;
      const finish = (content, mimeType, filename, source) => {
        const bytes = Buffer.byteLength(content, 'utf8');
        const preview = content.length > 4000 ? `${content.slice(0, 4000)}\n... (${bytes} bytes total)` : content;
        return say([`Exported ${format} (${bytes} bytes) as ${filename}:`, preview], {
          format,
          mime_type: mimeType,
          filename,
          content,
          bytes,
          source,
        });
      };

      if (format === 'ngspice' || format === 'ltspice') {
        let raw;
        let source;
        if (args.netlist !== undefined) {
          raw = args.netlist;
          source = 'inline';
        } else if (args.circuit !== undefined) {
          raw = readInside(session.root, args.circuit).toString('utf8');
          source = args.circuit;
        } else if (args.board !== undefined) {
          raw = circuitFromBoard(readBoard(readInside(session.root, args.board).toString('utf8'))).text;
          source = args.board;
        } else if (session.project?.text) {
          raw = session.project.text;
          source = session.project.name ?? 'open-project';
        } else {
          throw new Error('Give "netlist", "circuit", or "board", or open a project first.');
        }
        const content = exportSpiceNetlist(raw, { format, title: args.title, tran: args.tran });
        return finish(content, 'text/plain', `circuit-${format}.cir`, source);
      }

      if (format === 'csv' || format === 'vcd') {
        if (!session.waves) throw new Error(`Exporting "${format}" requires an open project with recorded waveforms.`);
        if (format === 'csv') {
          const content = exportWaveformsCsv(session.waves, { channels: args.channels });
          return finish(content, 'text/csv', 'waveforms.csv', session.project?.name ?? 'open-project');
        }
        const content = exportWaveformsVcd(session.waves, {
          timescale: args.timescale,
          mode: args.mode,
          threshold: args.threshold,
          channels: args.channels,
        });
        return finish(content, 'text/plain', 'waveforms.vcd', session.project?.name ?? 'open-project');
      }

      if (format === 'copper_csv') {
        let boardText;
        let source;
        if (args.board !== undefined) {
          boardText = readInside(session.root, args.board).toString('utf8');
          source = args.board;
        } else if (session.project?.file) {
          boardText = session.project.file;
          source = session.project.name ?? 'open-project';
        } else {
          throw new Error('Give a "board" path inside the allowed root folder, or open a board project first.');
        }
        const copper = readCopper(boardText);
        const content = exportCopperResistanceCsv(copper);
        return finish(content, 'text/csv', 'copper-resistance.csv', source);
      }

      throw new Error(`Unsupported format "${format}".`);
    },
  },
];
