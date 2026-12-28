// The page running a real ESP32-C3 program in the simulator.
import { expect, test } from '@playwright/test';

const ready = (page) => expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
const serial = (page) => page.locator('#serial').textContent();
const level = (page, gpio) => page.evaluate((g) => window.labwiredViewer.board.level(g), gpio);

/** Blue light on the board around the LED, as drawn */
const blue = (page) => page.evaluate(() => {
  const { scene } = window.labwiredViewer;
  const { x, y } = scene.ledOnScreen('led_user');
  scene.renderer.render(scene.scene, scene.camera);
  const c = Object.assign(document.createElement('canvas'), { width: scene.canvas.width, height: scene.canvas.height });
  const g = c.getContext('2d');
  g.drawImage(scene.canvas, 0, 0);
  const d = g.getImageData(x * devicePixelRatio - 30, y * devicePixelRatio - 30, 61, 61).data;
  let sum = 0;
  for (let i = 2; i < d.length; i += 4) sum += d[i];
  return sum / (d.length / 4);
});

/** Lets the program run until GPIO8 has this level, then pauses it */
async function pauseAt(page, wanted) {
  await expect.poll(() => level(page, 8), { intervals: [30], timeout: 20_000 }).toBe(wanted);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
  await page.waitForTimeout(100);
  return level(page, 8);
}

test('the program blinks the real LED: lit when GPIO8 is low, dark when it is high', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto('/#/blink');
  await ready(page);
  const dark = await blue(page);
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('C3 BLINKY BOOT\nLED ON\nLED OFF\n', { timeout: 30_000 });

  expect(await pauseAt(page, 0)).toBe(0);
  expect(await blue(page)).toBeGreaterThan(dark + 25);
  await page.getByRole('button', { name: 'Continue' }).click();
  expect(await pauseAt(page, 1)).toBe(1);
  expect(Math.abs((await blue(page)) - dark)).toBeLessThan(2);
  expect(problems).toEqual([]);
});

test('pause stops the chip, and restart begins again', async ({ page }) => {
  await page.goto('/#/blink');
  await ready(page);
  await page.getByRole('button', { name: 'Run' }).click();
  await expect.poll(async () => (await serial(page)).split('\n').length, { timeout: 30_000 }).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.waitForTimeout(150);
  const [time, text] = [await page.locator('#time').textContent(), await serial(page)];
  await page.waitForTimeout(700);
  expect([await page.locator('#time').textContent(), await serial(page)]).toEqual([time, text]);

  await page.getByRole('button', { name: 'Restart' }).click();
  await expect.poll(() => serial(page), { timeout: 10_000 }).toMatch(/^C3 BLINKY BOOT\nLED ON\n/);
  expect((await serial(page)).match(/BOOT/g)).toHaveLength(1);
});

test('pins cannot be set by hand while the program drives them', async ({ page }) => {
  await page.goto('/#/blink');
  await ready(page);
  const low = page.locator('fieldset[data-pin="IO8"]').getByLabel('Low');
  await expect(low).toBeEnabled();
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(low).toBeDisabled({ timeout: 30_000 });
});

test('without the simulator the page says so, and still works by hand', async ({ page }) => {
  await page.route('**/engine/*.js', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/#/blink');
  await ready(page);
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#program-error')).toContainText('the simulator is not installed', { timeout: 15_000 });
  await page.locator('fieldset[data-pin="IO8"]').getByLabel('Low').check();
  expect(await level(page, 8)).toBe(0);
});
