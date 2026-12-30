// LEDs with a chip inside: the example strip, and one on a board of the visitor.
import { expect, test } from '@playwright/test';
import { board, openBoard, part } from './helpers.js';

const problems = [];
test.beforeEach(({ page }) => { problems.length = 0; page.on('pageerror', (e) => problems.push(e.message)); });
test.afterEach(() => expect(problems).toEqual([]));
const dots = (page) => page.locator('#strip-list .dot').evaluateAll((all) => all.map((dot) => dot.title));
/** What the LEDs on the 3D board show: [level, [r, g, b]] */
const lit = (page) => page.evaluate(() => { const { board } = window.labwiredViewer; return board.leds.map((led) => [Number(board.brightness(led).toFixed(1)), (board.colour(led) ?? []).map((v) => Math.round(v))]); });

const PICTURE = [255, 64].flatMap((v) => [[v, 0, 0], [0, v, 0], [0, 0, v], [v, v, v]]);
const SAID = PICTURE.map(([r, g, b], i) => `D${i + 1}: red ${r}, green ${g}, blue ${b}`);

test('the example: an Arduino sketch lights eight LEDs, each in its colour, and then a rainbow runs', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/');
  await page.getByRole('link', { name: /Rainbow on eight WS2812/ }).click();
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });
  await expect(page.getByRole('img', { name: 'Colours of D1' })).toBeVisible();
  await expect(page.locator('#strip-list')).toContainText('Data from GPIO8, from one LED to the next.');
  expect(await dots(page)).toEqual(PICTURE.map((_, i) => `D${i + 1}: no data yet`));
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('PICTURE SENT', { timeout: 90_000 });
  await expect.poll(() => dots(page), { timeout: 20_000, intervals: [50] }).toEqual(SAID);
  expect(await lit(page)).toEqual(PICTURE.map((rgb, i) => [i < 4 ? 1 : 0.5, rgb.map((v) => Math.sign(v))]));
  await page.screenshot({ path: process.env.SHOT ? `${process.env.SHOT}-strip.png` : test.info().outputPath('strip.png') });
  await expect(page.locator('#serial')).toContainText('RAINBOW', { timeout: 60_000 });
  const seen = new Set();
  await expect.poll(async () => { seen.add((await dots(page)).join()); return seen.size; }, { timeout: 60_000, intervals: [100] }).toBeGreaterThan(3);
  await page.screenshot({ path: process.env.SHOT ? `${process.env.SHOT}-rainbow.png` : test.info().outputPath('rainbow.png') });
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect.poll(() => dots(page), { intervals: [50] }).toEqual(PICTURE.map((_, i) => `D${i + 1}: no data yet`));
});

test('two LEDs on an own board join the circuit, and stay dark while no program talks to them', async ({ page }) => {
  const led = (ref, into, out, at) => part(ref, 'WS2812B', { VDD: '+5V', DOUT: out, VSS: 'GND', DIN: into }, { at });
  await openBoard(page, board(part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 12: 'DATA', 13: 'unconnected-(U1-IO9-Pad13)' }, { at: [-14, -10], size: 3 }), led('D1', 'DATA', 'NEXT', [0, 0]), led('D2', 'NEXT', '', [0, 6])));
  await expect(page.getByRole('heading', { name: 'D1 to D2' })).toBeVisible();
  expect(await dots(page)).toEqual(['D1: no data yet', 'D2: no data yet']);
  expect(await lit(page)).toEqual([[0, []], [0, []]]);
});
