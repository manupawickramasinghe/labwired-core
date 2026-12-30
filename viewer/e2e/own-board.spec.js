// An own KiCad board comes to life: its LEDs light from their simulated current.
import { expect, test } from '@playwright/test';
import { board, chooseResult, ledColour, openBoard, part, showPanel } from './helpers.js';

const chip = part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 12: 'BLINK', 13: 'BOOT' }, { at: [-14, -8], size: 3 });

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

const plunger = (page, name) => page.evaluate((n) => {
  const { scene } = window.labwiredViewer;
  let y;
  scene.model.traverse((o) => { if (o.userData.name === `${n}, plunger`) y = o.getWorldPosition(scene.camera.position.clone()).y * 1000; });
  return y;
}, name);
const at = async (page, name) => {
  const box = await page.locator('#view').boundingBox();
  const { x, y } = await page.evaluate((n) => window.labwiredViewer.scene.buttonOnScreen(n), name);
  return [box.x + x, box.y + y];
};
const camera = (page) => page.evaluate(() => window.labwiredViewer.scene.camera.position.toArray());

test('a push button on the 3D board is pressed as long as the mouse, a key or a finger holds it', async ({ page }) => {
  await openBoard(page, board(chip,
    part('R1', '10k', { 1: '+3V3', 2: 'BOOT' }), part('SW1', 'BOOT', { 1: 'BOOT', 2: 'GND' }, { at: [6, 4], size: 5 })));
  const control = page.getByRole('button', { name: 'Press SW1', exact: true });
  const volts = page.getByLabel('Voltmeter 1 reading');
  await page.getByLabel('Red lead').selectOption('BOOT (GPIO9)');
  await showPanel(page, 'Controls');
  const up = await plunger(page, 'SW1 BOOT');

  await page.mouse.move(...await at(page, 'SW1 BOOT'));
  await expect(page.locator('#part')).toHaveText('SW1 BOOT'); // nothing to press while nothing runs
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(volts).toHaveText('3.300 V', { timeout: 30_000 });

  const before = await camera(page);
  await page.mouse.move(...await at(page, 'SW1 BOOT'));
  await expect(page.locator('#part')).toHaveText('SW1 BOOT: press and hold');
  await page.mouse.down();
  await expect(volts).toHaveText(/^\d+\.\d+ µV|^0\.00 V/, { timeout: 20_000 });
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  expect(up - await plunger(page, 'SW1 BOOT')).toBeGreaterThan(0.2); // mm
  await page.mouse.move(300, 300); // the board does not turn, and the button stays down
  expect(await camera(page)).toEqual(before);
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.up();
  await expect(volts).toHaveText('3.300 V', { timeout: 20_000 });
  await expect(control).toHaveAttribute('aria-pressed', 'false');
  expect(await plunger(page, 'SW1 BOOT')).toBeCloseTo(up, 6);

  const byKey = page.getByRole('button', { name: 'SW1 BOOT: hold Space' });
  await byKey.focus();
  await page.keyboard.down('Space');
  await expect(volts).not.toHaveText('3.300 V', { timeout: 20_000 });
  await page.keyboard.up('Space');
  await expect(volts).toHaveText('3.300 V', { timeout: 20_000 });

  // a finger, a little beside the button
  const [x, y] = await at(page, 'SW1 BOOT');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 6, y }] });
  await expect(volts).not.toHaveText('3.300 V', { timeout: 20_000 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(volts).toHaveText('3.300 V', { timeout: 20_000 });
});

test('BOOT and RST on the ESP32-C3 SuperMini', async ({ page }) => {
  await page.goto('/#/blink');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('LED OFF', { timeout: 30_000 });
  const level = () => page.evaluate(() => window.labwiredViewer.board.level(9));
  await expect.poll(level).toBe(1); // the chip's own pull-up
  await page.mouse.move(...await at(page, 'K1 BOOT button'));
  await page.mouse.down();
  await expect.poll(level).toBe(0);
  await page.mouse.up();
  await expect.poll(level).toBe(1);

  const starts = async () => (await page.locator('#serial').textContent()).split('BLINKY BOOT').length - 1;
  expect(await starts()).toBe(1);
  await page.mouse.move(...await at(page, 'K2 RST button'));
  await page.mouse.down();
  await expect.poll(() => page.evaluate(() => window.labwiredViewer.board.level(8))).toBe(null); // the pins let go
  const text = await page.locator('#serial').textContent();
  await page.waitForTimeout(500);
  expect(await page.locator('#serial').textContent()).toBe(text);
  await page.mouse.up();
  await expect.poll(starts, { timeout: 20_000 }).toBe(2);
});

test('the heat view of an own board: an estimate, and grey where nothing is known', async ({ page }) => {
  await openBoard(page, board(chip,
    part('R1', '100', { 1: '+3V3', 2: 'GND' }, { at: [6, 6], size: 3, footprint: 'R_1206_3216Metric' }),
    part('C1', '100n', { 1: '+3V3', 2: 'GND' }, { at: [6, -8], size: 3 })));
  await page.getByRole('button', { name: 'Run' }).click();
  await chooseResult(page, 'Temperature of the parts');
  await expect(page.locator('#stage .result-title')).toContainText('Estimate', { timeout: 20_000 });
  const row = page.locator('.part-heat').filter({ hasText: 'R1 100' });
  await expect(row.locator('.watts')).toHaveText('109 mW', { timeout: 40_000 }); // 3.3 V squared / 100 ohm
  await expect(row.locator('.degrees')).toHaveText('42 to 62 °C'); // 25 + 0.1089 x 157 to 340
  // the chip draws its current from the board's supply: 3.3 V x 28 mA. The capacitor is not listed
  await expect(page.locator('.part-heat').filter({ hasText: 'U1' }).locator('.watts')).toHaveText('92 mW');
  await expect(page.locator('.part-heat')).toHaveCount(2);
  const colours = await page.evaluate(() => {
    const seen = {};
    window.labwiredViewer.scene.model.traverse((o) => { if (/^(R1|C1)/.test(o.userData.name ?? '')) seen[o.userData.name] = o.material.emissive.getHexString(); });
    return seen;
  });
  expect(colours['C1 100n, part']).toBe('000000');
  expect(colours['R1 100, part']).not.toBe('000000');
});
