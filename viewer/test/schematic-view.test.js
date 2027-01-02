// Tests for F53: interactive linked KiCad schematic parser, SVG renderer, selection & voltage badges.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSchematicTree,
  findSelectionBounds,
  normalizeVoltageMap,
  parseSchematicScene,
  renderSchematicSvg,
  updateSvgSelection,
  updateSvgVoltages,
} from '../src/schematic-view.js';

const ROOT_SCH = `(kicad_sch (version 20231120) (generator "test") (paper "A4")
  (lib_symbols
    (symbol "Device:R"
      (symbol "R_0_1"
        (rectangle (start -1.016 -2.54) (end 1.016 2.54))
      )
      (symbol "R_1_1"
        (pin passive line (at 0 3.81 270) (length 1.27) (name "~") (number "1"))
        (pin passive line (at 0 -3.81 90) (length 1.27) (name "~") (number "2"))
      )
    )
    (symbol "power:+3V3"
      (symbol "+3V3_1_1"
        (pin power_in line (at 0 0 90) (length 0) (name "+3V3") (number "1"))
      )
    )
  )
  (wire (pts (xy 50 40) (xy 60 40) (xy 60 50)))
  (wire (pts (xy 60 50) (xy 70 50)))
  (junction (at 60 50) (diameter 0.9144))
  (no_connect (at 80 60))
  (label "MID" (at 65 50 0))
  (global_label "LED_CTRL" (shape output) (at 70 50 0))
  (hierarchical_label "SPI_CLK" (shape input) (at 40 30 0))
  (symbol (lib_id "Device:R") (at 60 53.81 0) (unit 1)
    (property "Reference" "R1" (at 63 52 0))
    (property "Value" "10k" (at 63 55 0))
    (instances (project "demo" (path "/root" (reference "R1") (unit 1))))
  )
  (symbol (lib_id "power:+3V3") (at 50 40 0) (unit 1)
    (property "Reference" "#PWR01" (at 50 38 0))
    (property "Value" "+3V3" (at 50 37 0))
  )
  (sheet (at 100 40) (size 30 20)
    (property "Sheetname" "Power" (at 100 38 0))
    (property "Sheetfile" "power.kicad_sch" (at 100 62 0))
    (pin "VIN" input (at 100 45 180))
  )
)`;

const SUB_SCH = `(kicad_sch (version 20231120) (generator "test") (paper "A4")
  (lib_symbols
    (symbol "Device:C"
      (symbol "C_1_1"
        (polyline (pts (xy -2 -0.5) (xy 2 -0.5)))
        (circle (center 0 0) (radius 0.5))
        (pin passive line (at 0 2.54 270) (length 1.5) (name "~") (number "1"))
        (pin passive line (at 0 -2.54 90) (length 1.5) (name "~") (number "2"))
      )
    )
  )
  (wire (pts (xy 20 20) (xy 30 20)))
  (label "VIN" (at 20 20 0))
  (symbol (lib_id "Device:C") (at 30 22.54 0) (unit 1)
    (property "Reference" "C1" (at 33 21 0))
    (property "Value" "100n" (at 33 24 0))
  )
)`;

test('parseSchematicScene extracts wires, junctions, labels, no-connects, symbols, and sheets', () => {
  const scene = parseSchematicScene(ROOT_SCH, { name: 'Root', path: 'root.kicad_sch' });
  assert.equal(scene.paper.name, 'A4');
  assert.equal(scene.wires.length, 3); // 2-segment polyline + 1 segment
  assert.equal(scene.junctions.length, 1);
  assert.equal(scene.noConnects.length, 1);
  assert.deepEqual(scene.labels.map((l) => [l.kind, l.text]), [
    ['label', 'MID'],
    ['global_label', 'LED_CTRL'],
    ['hierarchical_label', 'SPI_CLK'],
  ]);
  const r1 = scene.symbols.find((s) => s.ref === 'R1');
  assert.ok(r1);
  assert.equal(r1.value, '10k');
  assert.equal(r1.pins.length, 2);
  assert.equal(r1.rects.length, 1);
  // Pin 1 tip touches wire endpoint (60, 50) -> gets net "MID"
  assert.equal(r1.pins.find((p) => p.number === '1').net, 'MID');

  const pwr = scene.symbols.find((s) => s.isPower);
  assert.ok(pwr);
  assert.equal(pwr.value, '+3V3');

  assert.equal(scene.sheets.length, 1);
  assert.equal(scene.sheets[0].name, 'Power');
  assert.equal(scene.sheets[0].file, 'power.kicad_sch');
  assert.equal(scene.sheets[0].path, 'power.kicad_sch');
  assert.equal(scene.sheets[0].pins.length, 1);

  assert.throws(() => parseSchematicScene('(not_a_sch)'), /not a whole KiCad schematic/);
});

test('buildSchematicTree loads hierarchical sub-sheets and skips missing ones', () => {
  const tree = buildSchematicTree('root.kicad_sch', new Map([
    ['root.kicad_sch', ROOT_SCH],
    ['power.kicad_sch', SUB_SCH],
  ]));
  assert.equal(tree.rootPath, 'root.kicad_sch');
  assert.deepEqual(tree.order, ['root.kicad_sch', 'power.kicad_sch']);
  assert.equal(tree.skipped.length, 0);
  const sub = tree.sheets.get('power.kicad_sch');
  assert.ok(sub.symbols.some((s) => s.ref === 'C1'));
  assert.equal(sub.symbols[0].lines.length, 1);
  assert.equal(sub.symbols[0].circles.length, 1);

  const partial = buildSchematicTree('root.kicad_sch', new Map([['root.kicad_sch', ROOT_SCH]]));
  assert.deepEqual(partial.order, ['root.kicad_sch']);
  assert.equal(partial.skipped.length, 1);
  assert.equal(partial.skipped[0].file, 'power.kicad_sch');
});

test('renderSchematicSvg outputs interactive SVG with selection and voltage badges', () => {
  const scene = parseSchematicScene(ROOT_SCH, { name: 'Root', path: 'root.kicad_sch' });
  const svg = renderSchematicSvg(scene, {
    selected: { kind: 'part', id: 'R1' },
    voltages: { MID: '2.20 V', LED_CTRL: 3.3 },
  });
  assert.match(svg, /^<svg /);
  assert.match(svg, /class="sch-symbol is-selected" data-part="R1"/);
  assert.match(svg, /data-net="MID"/);
  assert.match(svg, /data-net="LED_CTRL"/);
  assert.match(svg, /data-sheet="power\.kicad_sch"/);
  assert.match(svg, /class="sch-junction"/);
  assert.match(svg, /class="sch-nc"/);
  assert.match(svg, /data-voltage-net="MID"/);
  assert.match(svg, />2\.20 V</);
  assert.match(svg, />3\.30 V</);
  assert.match(svg, /data-voltage-net="SPI_CLK" hidden="hidden"/);

  const r1Box = findSelectionBounds(scene, { kind: 'part', id: 'r1' });
  assert.ok(r1Box && Number.isFinite(r1Box.cx) && Number.isFinite(r1Box.cy));
  const midBox = findSelectionBounds(scene, { kind: 'net', id: 'MID' });
  assert.ok(midBox && midBox.cx >= 50 && midBox.cx <= 70);
  assert.equal(findSelectionBounds(scene, { kind: 'part', id: 'NOPE' }), null);
});

test('normalizeVoltageMap, updateSvgSelection, and updateSvgVoltages work cleanly', () => {
  const vMap = normalizeVoltageMap(new Map([['+3V3', 3.3], ['MID', '2.20 V'], ['EMPTY', '']]));
  assert.equal(vMap.get('+3v3'), '3.30 V');
  assert.equal(vMap.get('mid'), '2.20 V');
  assert.equal(vMap.has('empty'), false);

  const makeEl = (attrs = {}, children = {}) => {
    const classes = new Set();
    const map = new Map(Object.entries(attrs));
    return {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
      getAttribute: (k) => map.get(k) ?? null,
      setAttribute: (k, v) => map.set(k, v),
      removeAttribute: (k) => map.delete(k),
      querySelector: (sel) => children[sel] ?? null,
    };
  };

  const partR1 = makeEl({ 'data-part': 'R1' });
  const partC1 = makeEl({ 'data-part': 'C1' });
  const midText = { textContent: '' };
  const midBg = makeEl();
  const midBadge = makeEl({ 'data-voltage-net': 'MID', hidden: 'hidden' }, { '.sch-voltage-text': midText, '.sch-voltage-bg': midBg });
  const oldBadge = makeEl({ 'data-voltage-net': 'OLD' });

  const mockSvg = {
    querySelectorAll(sel) {
      if (sel === '.is-selected') return [partR1, partC1].filter((e) => e.classList.contains('is-selected'));
      if (sel === '[data-part]') return [partR1, partC1];
      if (sel === '[data-voltage-net]') return [midBadge, oldBadge];
      return [];
    },
  };

  assert.equal(updateSvgSelection(mockSvg, { kind: 'part', id: 'R1' }), 1);
  assert.equal(partR1.classList.contains('is-selected'), true);
  assert.equal(partC1.classList.contains('is-selected'), false);

  assert.equal(updateSvgSelection(mockSvg, { kind: 'part', id: 'C1' }), 1);
  assert.equal(partR1.classList.contains('is-selected'), false);
  assert.equal(partC1.classList.contains('is-selected'), true);

  assert.equal(updateSvgVoltages(mockSvg, { mid: 2.25 }), 1);
  assert.equal(midBadge.getAttribute('hidden'), null);
  assert.equal(midText.textContent, '2.25 V');
  assert.equal(oldBadge.getAttribute('hidden'), 'hidden');
});
