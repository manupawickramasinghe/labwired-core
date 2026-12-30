// The results on the board and the instruments, with their numbers worked out by hand.
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { cssOf, rangeOf } from '../src/result-range.js';
import { chooseResult, resultState as state, showPanel } from './helpers.js';

const part = (ref, value, at, pads) => `(footprint "x:${value}" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.map(([n, x, net]) => `(pad "${n}" smd rect (at ${x} 0) (size 1.6 1.6) (layers "F.Cu") (net "${net}"))`).join(' ')})`;
// 5 V over R1, 5 ohm, at the other end of a track of 50 mm x 1 mm: 1 A, 28.6 A/mm², 24.6 mV. The way back is wider
const BOARD = `(kicad_pcb (version 20260206) (general (thickness 1.6)) (title_block (title "There and back")) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
  (gr_rect (start 90 85) (end 160 115) (layer "Edge.Cuts") (stroke (width 0.1)))
  ${part('J1', 'plug', '97 95', [['1', 0, 'IN'], ['2', -4, 'GND']])}
  ${part('R1', '5', '148.6 95', [['1', 0, 'IN'], ['2', 6, 'GND']])}
  ${part('U1', 'ESP32-C3 SuperMini', '120 111', [['2', 0, 'GND'], ['3', 4, '+3V3']])}
  ${part('R2', '10k', '135 111', [['1', 0, '+3V3'], ['2', 4, 'GND']])}
  (segment (start 97 95) (end 148.6 95) (width 1) (layer "F.Cu") (net "IN"))
  (segment (start 93 95) (end 93 103) (width 2) (layer "F.Cu") (net "GND")) (segment (start 154.6 95) (end 154.6 103) (width 2) (layer "F.Cu") (net "GND"))
  (zone (net "GND") (layer "F.Cu") (filled_polygon (layer "F.Cu") (pts (xy 92 99) (xy 156 99) (xy 156 107) (xy 92 107)))))`;

/** Opens the board above with this source, and lets it run until there is a reading */
async function start(page, source, theme = 'dark') {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.addInitScript((look) => localStorage.setItem('labwired-viewer', JSON.stringify({ theme: look })), theme);
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'loop.kicad_pcb', mimeType: '', buffer: Buffer.from(BOARD) });
  const text = page.getByLabel('Circuit', { exact: true });
  await text.fill((await text.inputValue()).replace(/\.end$/, `${source}\n.end`));
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.evaluate(() => window.labwired.run('sim.run'));
  await expect.poll(() => page.evaluate(() => window.labwired.state().readings[0]?.value ?? null), { timeout: 30_000 }).not.toBeNull();
  return problems;
}
/** Where a place of the file is on the page */
const spot = (page, x, y) => page.evaluate(([x, y]) => {
  const { scene } = window.labwiredViewer;
  const p = scene.project([(x - 125) / 1000, 0.0016, (y - 100) / 1000]);
  const box = scene.canvas.getBoundingClientRect();
  return { x: box.x + p.x, y: box.y + p.y };
}, [x, y]);
const picture = (page, name) => page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/${name}.png` : test.info().outputPath(`${name}.png`) });

test('one result at a time, with its title, legend, highest value and the value under the pointer', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await start(page, 'V5 IN 0 5');
  const [title, legend] = [page.getByRole('region', { name: 'Result' }), page.getByRole('region', { name: /^Legend/ })];
  await expect(title).toBeHidden();

  // 1 A / (1 mm x 0.035 mm) = 28.57 A/mm²
  await chooseResult(page, 'Current density');
  await expect(title).toContainText('Current density, A/mm²');
  await expect.poll(async () => (await state(page)).highest?.at.net, { timeout: 15_000 }).toBe('IN');
  const density = await state(page);
  expect(density.highest.value).toBeCloseTo(28.571, 1);
  expect([density.result, density.unit, density.low, density.high]).toEqual(['current-density', 'A/mm²', 0, 30]);
  expect(density.highest.at).toMatchObject({ net: 'IN', side: 'front', width_mm: 1 });
  expect(density.highest.at.amps).toBeCloseTo(1, 2);
  await expect(legend.locator('.legend-ticks span')).toHaveText(['0', '5', '10', '15', '20', '25', '30']);
  await expect(page.locator('.flag.high')).toHaveText('Max28.6 A/mm²IN');
  const track = await spot(page, 115, 95);
  await page.mouse.move(track.x, track.y);
  await expect(page.locator('.result-tip')).toHaveText('28.6 A/mm²');
  await expect(legend.locator('.legend-mark')).toHaveText('28.6');
  const bare = await spot(page, 125, 90);
  await page.mouse.move(bare.x, bare.y);
  await expect(page.locator('.result-tip')).toBeHidden();

  // the board has exactly the colour of the legend at this value
  const seen = await page.evaluate(([x, y]) => {
    const { scene } = window.labwiredViewer;
    scene.renderer.render(scene.scene, scene.camera);
    const c = Object.assign(document.createElement('canvas'), { width: scene.canvas.width, height: scene.canvas.height });
    const g = c.getContext('2d');
    g.drawImage(scene.canvas, 0, 0);
    const box = scene.canvas.getBoundingClientRect();
    return [...g.getImageData((x - box.x) * devicePixelRatio, (y - box.y) * devicePixelRatio, 1, 1).data.slice(0, 3)];
  }, [track.x, track.y]);
  const meant = cssOf(rangeOf({ low: density.low, high: density.high, scale: 'amount', unit: 'A/mm²' }), 28.57).match(/\d+/g).map(Number);
  seen.forEach((v, k) => expect(Math.abs(v - meant[k])).toBeLessThan(12));

  // the range by hand, while the program is paused
  await page.getByRole('button', { name: 'Pause' }).click();
  await legend.getByRole('button', { name: 'Range and colours' }).click();
  await legend.getByLabel('Automatic range').uncheck();
  await legend.getByLabel('Highest value').fill('20');
  await legend.getByLabel('Highest value').press('Enter');
  await expect(legend.locator('.legend-ticks span').last()).toHaveText('≥ 20');
  expect((await state(page)).high).toBe(20);
  await legend.getByLabel('Colours of the legend', { exact: true }).selectOption('In steps');
  await picture(page, 'density-steps');
  await legend.getByRole('button', { name: 'Range and colours' }).click();

  // the drop: 1 A x 49.26 mohm on 50 mm of 1 mm is 24.6 mV
  await chooseResult(page, 'Voltage drop');
  await expect.poll(async () => (await state(page)).highest?.value ?? 0, { timeout: 15_000 }).toBeGreaterThan(0.024);
  expect((await state(page)).highest.value).toBeLessThan(0.0247);
  await expect(title).toContainText('Voltage drop, mV');

  await chooseResult(page, 'None');
  await expect(title).toBeHidden();
  await expect(legend).toBeHidden();
  expect(await state(page)).toEqual({ result: 'none' });
  expect(problems).toEqual([]);
});

test('the temperature of the board: at least 10 degrees in the legend, and the air can be changed', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await start(page, 'V5 IN 0 0.5', 'light'); // 50 mW in R1
  await chooseResult(page, 'Heat flow');
  await expect.poll(async () => (await state(page)).highest?.value ?? 0, { timeout: 15_000 }).toBeGreaterThan(25);
  const warm = await state(page);
  expect(warm.high - warm.low).toBeGreaterThanOrEqual(10);
  expect(warm.lowest.value).toBeLessThan(warm.highest.value);
  await expect(page.getByRole('region', { name: 'Result' })).toContainText('still air at 25 °C');
  await picture(page, 'heat-light');
  await showPanel(page, 'Tables');
  await page.locator('#air').fill('40');
  await page.getByRole('button', { name: 'Range and colours of the legend' }).click();
  await expect(page.getByLabel('Temperature of the air, °C')).toHaveValue('40'); // the same number in both places
  await page.getByLabel('Air around the board').selectOption('Light draught');
  await expect.poll(async () => (await state(page)).lowest?.value ?? 0, { timeout: 15_000 }).toBeGreaterThan(40);
  await expect(page.getByRole('region', { name: 'Result' })).toContainText('light draught at 40 °C');
  expect(problems).toEqual([]);
});

test('the oscilloscope: trigger, measurements, cursors, freeze and files', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await start(page, 'V5 IN 0 SIN(2 1 200)');
  const scope = page.locator('[data-region=scope]');
  await showPanel(page, 'Oscilloscope');
  while (await scope.getByRole('button', { name: /^Remove channel/ }).count()) await scope.getByRole('button', { name: /^Remove channel/ }).first().click();
  await page.evaluate(() => window.labwired.run('measure.scope-channel', { net: 'IN' }));
  await scope.getByLabel('Trigger source').selectOption('Ch 1');
  await expect(scope.locator('.scope-status')).toHaveText('Triggered', { timeout: 20_000 });
  const seen = () => page.evaluate(() => window.labwiredViewer.bench.instruments.scope.state());
  const [channel] = (await seen()).channels;
  expect(channel.hz).toBeCloseTo(200, 0);
  expect(channel.peakToPeak).toBeCloseTo(2, 1);
  expect(channel.mean).toBeCloseTo(2, 1);
  expect(channel.rms).toBeCloseTo(Math.sqrt(4.5), 1);
  expect(channel.duty).toBeCloseTo(0.5, 1);

  await scope.getByRole('button', { name: 'Freeze' }).click();
  await expect(scope.locator('.scope-status')).toHaveText('Frozen');
  await scope.getByLabel('Time per division').selectOption('1 ms');
  await scope.getByRole('button', { name: 'Two cursors' }).click();
  // 1 ms a division: from the middle, where the wave goes up through 2 V, a quarter of a period is 1.25 divisions
  const box = await scope.getByLabel('Oscilloscope screen').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + 60);
  await page.mouse.move(box.x + box.width * 0.26, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.625, box.y + 60);
  await page.mouse.up();
  const { cursors } = await seen();
  expect(Math.abs(cursors.seconds)).toBeCloseTo(0.00125, 4);
  expect(Math.abs(cursors.difference)).toBeCloseTo(1, 1);
  await expect(scope.locator('.scope-cursors')).toContainText('1/Δt');
  await picture(page, 'scope');

  const file = async (name) => { const [download] = await Promise.all([page.waitForEvent('download'), scope.getByRole('button', { name }).click()]); return download; };
  const csv = await file(/CSV/);
  expect(csv.suggestedFilename()).toBe('oscilloscope.csv');
  const rows = (await readFile(await csv.path(), 'utf8')).trim().split('\n');
  expect(rows[0]).toMatch(/^Time \(s\),IN.*\(V\)$/);
  expect(rows.length).toBeGreaterThan(50);
  const png = await readFile(await (await file(/PNG/)).path());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(problems).toEqual([]);
});

test('the probe says what a multimeter would, and nothing sticks out on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const problems = await start(page, 'V5 IN 0 5');
  await chooseResult(page, 'Current flow');
  await page.getByRole('button', { name: 'Probe', exact: true }).click();
  const track = await spot(page, 120, 95);
  await page.mouse.click(track.x, track.y);
  await expect(page.getByLabel('Probe, DC')).toHaveText(/^(4\.9\d\d|5\.000) V$/, { timeout: 15_000 });
  await expect(page.getByLabel('Probe, Current, RMS')).toHaveText('1.000 A', { timeout: 15_000 });
  // on the area the average over its 8 mm counts: 1 A / (8 mm x 0.035 mm) = 3.57 A/mm². Nearer to J1 the chip's current is added
  const area = await spot(page, 150, 104);
  await page.mouse.click(area.x, area.y);
  await expect(page.getByLabel('Probe, Density')).toHaveText('3.6 A/mm²', { timeout: 15_000 });
  await expect(page.locator('[data-region=probe]')).toContainText('Average over the 8.00 mm of copper across.');
  await picture(page, 'phone');
  for (const [tab, region] of [['Instruments', 'probe'], ['Instruments', 'meters'], ['Oscilloscope', 'scope'], ['Tables', 'copper']]) {
    await showPanel(page, tab);
    const { scrollWidth, clientWidth } = await page.locator(`[data-region=${region}]`).evaluate((e) => ({ scrollWidth: e.scrollWidth, clientWidth: e.clientWidth }));
    expect(scrollWidth, region).toBeLessThanOrEqual(clientWidth);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  expect(problems).toEqual([]);
});

test('the oscilloscope is high enough in the dock, also in a narrow one', async ({ page }) => {
  const problems = await start(page, 'V5 IN 0 5');
  await showPanel(page, 'Oscilloscope');
  const screen = page.getByLabel('Oscilloscope screen');
  for (const [width, height] of [[1440, 900], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => screen.evaluate((e) => e.clientHeight), `${width}`).toBeGreaterThan(150);
    expect(await page.locator('#scope').evaluate((e) => e.scrollWidth - e.clientWidth), `${width}`).toBeLessThanOrEqual(0);
    await picture(page, `dock-${width}`);
  }
  expect(problems).toEqual([]);
});
