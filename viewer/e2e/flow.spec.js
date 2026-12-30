// The current as arrows that run over the board, and the voltage lost on the way.
import { expect, test } from '@playwright/test';
import { chooseResult, resultState, shownResult } from './helpers.js';

const part = (ref, value, at, pads) => `(footprint "x:${value}" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.map(([n, x, net]) => `(pad "${n}" smd rect (at ${x} 0) (size 1.6 1.6) (layers "F.Cu") (net "${net}"))`).join(' ')})`;
// 5 V over R1, 5 ohm, at the other end of a track of 50 mm, and back through an area on the same side
const BOARD = `(kicad_pcb (version 20260206) (general (thickness 1.6)) (title_block (title "There and back")) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
  (gr_rect (start 90 85) (end 160 115) (layer "Edge.Cuts") (stroke (width 0.1)))
  ${part('J1', 'plug', '97 95', [['1', 0, 'IN'], ['2', -4, 'GND']])}
  ${part('R1', '5', '148.6 95', [['1', 0, 'IN'], ['2', 6, 'GND']])}
  ${part('U1', 'ESP32-C3 SuperMini', '120 111', [['2', 0, 'GND'], ['3', 4, '+3V3']])}
  ${part('R2', '10k', '135 111', [['1', 0, '+3V3'], ['2', 4, 'GND']])}
  (segment (start 97 95) (end 148.6 95) (width 1) (layer "F.Cu") (net "IN"))
  (segment (start 93 95) (end 93 103) (width 1) (layer "F.Cu") (net "GND")) (segment (start 154.6 95) (end 154.6 103) (width 1) (layer "F.Cu") (net "GND"))
  (zone (net "GND") (layer "F.Cu") (filled_polygon (layer "F.Cu") (pts (xy 92 99) (xy 156 99) (xy 156 107) (xy 92 107)))))`;

/** Where the arrows are and point: [{ x, y in the file, right: how much they point to the right }] */
const arrows = (page) => page.evaluate(() => {
  const { scene } = window.labwiredViewer;
  const mesh = scene.scene.children.find((o) => o.isInstancedMesh);
  if (!mesh?.visible) return [];
  return Array.from({ length: mesh.count }, (_, i) => {
    const m = mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16);
    return { x: m[12] * 1000 + 125, y: m[14] * 1000 + 100, right: m[0] / Math.hypot(m[0], m[1], m[2]) };
  });
});

test('arrows go out through the track and back through the area, and move only while the program runs', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'loop.kicad_pcb', mimeType: '', buffer: Buffer.from(BOARD) });
  const text = page.getByLabel('Circuit', { exact: true });
  await text.fill((await text.inputValue()).replace(/\.end$/, 'V5 IN 0 5'));
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });
  await chooseResult(page, 'Current flow');
  await expect(page.locator('#result-choice')).toHaveText('Results: Current flow');
  expect(await shownResult(page)).toMatchObject({ title: 'Current flow, A/mm²', sub: 'Run the program to see this result.', legend: false });
  expect(await arrows(page)).toEqual([]);

  await page.getByRole('button', { name: 'Run' }).click();
  await expect.poll(async () => (await arrows(page)).length, { timeout: 30_000 }).toBeGreaterThan(40);
  const seen = await arrows(page);
  const track = seen.filter((a) => Math.abs(a.y - 95) < 0.01);
  expect(track.length).toBeGreaterThan(20);
  expect(track.every((a) => a.right > 0.999)).toBe(true); // from the plug to R1
  const area = seen.filter((a) => a.y > 100 && a.y < 106 && a.x > 105 && a.x < 143);
  expect(area.length).toBeGreaterThan(20);
  expect(area.every((a) => a.right < -0.9)).toBe(true); // and back
  // a computer without a graphics chip may need longer than a moment for the next picture
  await expect.poll(async () => (await arrows(page))[0].x, { timeout: 10_000 }).not.toBe(seen[0].x);
  await page.screenshot({ path: process.env.SHOT ?? test.info().outputPath('flow.png') });

  await page.getByRole('button', { name: 'Pause' }).click();
  await page.waitForTimeout(1500);
  const still = await arrows(page);
  await page.waitForTimeout(300);
  expect(await arrows(page)).toEqual(still);

  // the track loses 1 A x 49.26 mohm x 1.0 (50 mm of 1 mm between the pads: 24.6 mV), also shown while paused
  await chooseResult(page, 'Voltage drop');
  await expect.poll(async () => (await resultState(page)).highest?.value ?? 0, { timeout: 10_000 }).toBeCloseTo(0.0246, 3);
  expect(await shownResult(page)).toMatchObject({ title: 'Voltage drop, mV', legend: true });
  await expect(page.locator('#result-choice')).toHaveText('Results: Voltage drop');
  expect(await arrows(page)).toEqual([]);
  await chooseResult(page, 'None');
  expect(await shownResult(page)).toBe(null);
  expect(problems).toEqual([]);
});
