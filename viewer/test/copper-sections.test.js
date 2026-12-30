// The cross-section at a place of an area, for the probe. The densities themselves are tested in mcp-results.test.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetCopper, steadyParts } from '../src/copper-loss.js';
import { crossSections, sectionAt } from '../src/copper-sections.js';
import { readCopper } from '../src/kicad-copper.js';

const pad = (ref, x) => `(footprint "x:y" (layer "F.Cu") (at ${x} 0) (property "Reference" "${ref}") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "N")))`;
const near = (a, b, share) => assert.ok(Math.abs(a / b - 1) <= share, `${a} is not within ${share * 100} % of ${b}`);

test('4 A through an area that is 6 mm wide and 2 mm at its neck: 19 and 57 A/mm² at these places', () => {
  const points = ['-3 -3', '17 -3', '17 -1', '23 -1', '23 -3', '43 -3', '43 3', '23 3', '23 1', '17 1', '17 3', '-3 3'].map((p) => `(xy ${p})`).join(' ');
  const board = readCopper(`(kicad_pcb (version 20260206) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) (setup) ${pad('R1', 0)} ${pad('R2', 40)} (zone (net "N") (layer "F.Cu") (filled_polygon (layer "F.Cu") (pts ${points}))))`);
  const net = new NetCopper(board.nets[0], board, () => 'net');
  const sections = crossSections(net, steadyParts([[16, -16], [-16, 16]]));
  const at = (x, y, layer = 0) => sectionAt(sections, { at: [x, y], layer }, net.network.cells[0].size);
  near(at(8, 0.4).width, 6, 1e-6);
  near(at(8, 0.4).density, 4 / (6 * 0.035), 1e-6);
  near(at(20, 0.4).density, 4 / (2 * 0.035), 1e-6);
  near(at(20, -0.6).amps, 4, 1e-6);
  assert.equal(at(20, 2.5), null, 'beside the neck there is no copper');
  assert.equal(at(8, 0.4, 1), null, 'nor on the other side');
});
