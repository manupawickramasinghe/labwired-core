// The temperature of the whole board, and arrows that show where its heat goes.
import { expect, test } from '@playwright/test';
import { chooseResult, resultState, shownResult, whyNotResult } from './helpers.js';

const part = (ref, value, at, pads) => `(footprint "x:${value}" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.map(([n, x, net]) => `(pad "${n}" smd rect (at ${x} 0) (size 1.6 3) (layers "F.Cu") (net "${net}"))`).join(' ')})`;
// R1 takes 5 V: 25 ohm, 1 W. U7 has no model
const BOARD = `(kicad_pcb (version 20260206) (general (thickness 1.6)) (title_block (title "One warm part")) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
  (gr_rect (start 90 80) (end 160 120) (layer "Edge.Cuts") (stroke (width 0.1)))
  ${part('J1', 'plug', '97 90', [['1', 0, 'IN'], ['2', -4, 'GND']])}
  ${part('R1', '25', '140 100', [['1', -3, 'IN'], ['2', 3, 'GND']])}
  ${part('U7', 'XYZ1', '110 112', [['1', 0, 'IN'], ['2', 4, 'GND']])}
  ${part('U1', 'ESP32-C3 SuperMini', '120 115', [['2', 0, 'GND'], ['3', 4, '+3V3']])}
  ${part('R2', '10k', '135 115', [['1', 0, '+3V3'], ['2', 4, 'GND']])}
  (segment (start 97 90) (end 137 100) (width 1) (layer "F.Cu") (net "IN"))
  (zone (net "GND") (layer "B.Cu") (filled_polygon (layer "B.Cu") (pts (xy 91 81) (xy 159 81) (xy 159 119) (xy 91 119)))))`;

test('the board warms around R1, the heat leaves it on all sides, and one view replaces another', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'warm.kicad_pcb', mimeType: '', buffer: Buffer.from(BOARD) });
  const text = page.getByLabel('Circuit', { exact: true });
  await text.fill((await text.inputValue()).replace(/\.end$/, 'V5 IN 0 5'));
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });

  await chooseResult(page, 'Heat flow');
  expect(await shownResult(page)).toMatchObject({ title: 'Heat flow, °C', sub: 'Run the program to see this result.' });
  await page.getByRole('button', { name: 'Run' }).click();
  // 1 W in R1 and 92 mW in the chip. On average (1.09 W / (20 W/m²K x 0.0028 m²)) 20 degrees over the air of 25
  await expect.poll(async () => (await shownResult(page)).note, { timeout: 30_000 }).toMatch(/^Estimate · 1\.09 W in all · without U7$/);
  const warmest = async () => (await resultState(page)).highest.value;
  expect((await resultState(page)).highest.at.part).toBe('R1');
  const still = await warmest();
  expect(still).toBeGreaterThan(50);
  expect(still).toBeLessThan(95);
  await expect(page.locator('.flag.high')).toContainText(/^Max\d\d\.\d °Cunder R1$/);

  const arrows = await page.evaluate(() => {
    const mesh = window.labwiredViewer.scene.scene.children.find((o) => o.isInstancedMesh);
    return Array.from({ length: mesh.count }, (_, i) => { const m = mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16); const long = Math.hypot(m[0], m[2]); return { x: m[12] * 1000, y: m[14] * 1000, to: [m[0] / long, m[2] / long] }; });
  });
  expect(arrows.length).toBeGreaterThan(100);
  // R1 is 15 mm right of the middle. Away from it, but not where the chip adds its own heat
  const around = arrows.filter(({ x, y }) => Math.hypot(x - 15, y) > 5 && Math.hypot(x - 15, y) < 12 && y < 5);
  expect(around.length).toBeGreaterThan(20);
  expect(around.every(({ x, y, to }) => to[0] * (x - 15) + to[1] * y > 0)).toBe(true);
  await page.screenshot({ path: process.env.SHOT ?? test.info().outputPath('heat-flow.png') });

  await page.getByRole('button', { name: 'Range and colours of the legend' }).click();
  await page.getByLabel('Air around the board').selectOption('Light draught');
  await expect.poll(warmest, { timeout: 10_000 }).toBeLessThan(still - 5);

  // the same map without the arrows
  const count = () => page.evaluate(() => { const mesh = window.labwiredViewer.scene.scene.children.find((o) => o.isInstancedMesh); return mesh.visible ? mesh.count : 0; });
  expect(await count()).toBeGreaterThan(100);
  await chooseResult(page, 'Temperature of the board');
  await expect.poll(async () => (await resultState(page)).highest?.at.part, { timeout: 10_000 }).toBe('R1');
  expect(await count()).toBe(0);

  // one result at a time, each with its own title and legend
  for (const [name, title] of [['Current flow', 'Current flow, A/mm²'], ['Heat flow', 'Heat flow, °C'], ['Voltage drop', /^Voltage drop, m?V$/], ['Heat of the parts', 'Heat of the parts, W'], ['Current density', 'Current density, A/mm²']]) {
    await chooseResult(page, name);
    await expect(page.locator('#stage .result-name b')).toHaveText(title, { timeout: 10_000 });
    await expect(page.locator('#stage .legend')).toBeVisible({ timeout: 10_000 });
  }
  expect(await whyNotResult(page, 'Temperature of the parts')).toContain('datasheet figure'); // nobody knows how large this R1 is
  await chooseResult(page, 'None');
  expect(await shownResult(page)).toBe(null);
  await expect(page.locator('#stage .legend')).toBeHidden();
  expect(problems).toEqual([]);
});

test('a project that is not from a KiCad board has neither view', async ({ page }) => {
  await page.goto('/#/espurna-v2');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  for (const name of ['Temperature of the board', 'Heat flow', 'Current flow']) expect(await whyNotResult(page, name)).toContain('Only for a board from a KiCad file');
});
