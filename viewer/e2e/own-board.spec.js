// An own KiCad board comes to life: its LEDs light from their simulated current.
import { expect, test } from '@playwright/test';
import { board, ledColour, openBoard, part } from './helpers.js';

const chip = part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 12: 'BLINK', 13: 'BOOT' }, { at: [-14, -8], size: 3 });

test('LEDs light from the current through them, in their own colour', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await openBoard(page, board(chip,
    part('R1', '330', { 1: '+3V3', 2: 'A1' }), part('D1', 'LED_GREEN', { 2: 'A1', 1: 'GND' }, { at: [8, -8] }),
    part('R2', '330', { 1: '+3V3', 2: 'A2' }, { at: [0, 4] }), part('D2', 'LED', { 2: 'A2', 1: 'BLINK' }, { at: [8, 8] }),
    part('R3', '330', { 1: '+3V3', 2: 'K3' }, { at: [0, 8] }), part('D3', 'LED', { 1: 'K3', 2: 'GND' }, { at: [-10, 8], footprint: 'LED_Red' }))); // the wrong way round
  const lamp = (name) => page.locator('#lamps div').filter({ hasText: name }).locator('dd');
  const level = (key) => page.evaluate((k) => { const { board: b } = window.labwiredViewer; return b.brightness(b.leds.find((l) => l.key === k)); }, key);
  await expect(page.locator('#lamps dt')).toHaveText(['D1 LED, green', 'D2 LED, colour not known', 'D3 LED, red']);
  const dark = await ledColour(page, 'led_D1');
  await page.getByRole('button', { name: 'Run' }).click();
  // (3.3 V - 1.87 V) / 330 ohm, with 1.87 V from the LED's own curve
  await expect(lamp('D1')).toHaveText(/^4\.3\d* mA$/, { timeout: 30_000 });
  const green = await ledColour(page, 'led_D1');
  expect(green[1] - dark[1]).toBeGreaterThan(10);
  expect(green[1] - dark[1]).toBeGreaterThan(green[0] - dark[0]); // green, not white
  expect(await level('led_D1')).toBeCloseTo(Math.sqrt(4.33 / 20), 1);
  await expect(lamp('D3')).toHaveText('Off');
  expect(await level('led_D3')).toBe(0);
  // the program switches GPIO8
  await expect(lamp('D2')).toHaveText(/mA$/, { timeout: 20_000 });
  await expect(lamp('D2')).toHaveText('Off', { timeout: 20_000 });

  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(lamp('D1')).toHaveText(/^4\.3/, { timeout: 30_000 });
  expect(problems).toEqual([]);
});
