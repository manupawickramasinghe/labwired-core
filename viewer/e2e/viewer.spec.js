import { expect, test } from '@playwright/test';

let problems;
test.beforeEach(async ({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto('/');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
});
test.afterEach(() => expect(problems).toEqual([]));

/** Mean colour of the board around an LED (a 61 px square), which its light falls on. */
const ledColour = (page, key) => page.evaluate(async (key) => {
  const { scene } = window.labwiredViewer;
  const { x, y } = scene.ledOnScreen(key);
  scene.renderer.render(scene.scene, scene.camera); // the buffer is only readable right after drawing
  const c = Object.assign(document.createElement('canvas'), { width: scene.canvas.width, height: scene.canvas.height });
  const g = c.getContext('2d');
  g.drawImage(scene.canvas, 0, 0);
  const r = devicePixelRatio, d = g.getImageData(x * r - 30, y * r - 30, 61, 61).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
  return sum.map((s) => Math.round(s / (d.length / 4)));
}, key);

const setPin = (page, gpio, level) => page.locator(`fieldset[data-pin^="IO${gpio}"]`).first().getByLabel(level).check();

test('the blue LED on the board lights when GPIO8 is set low', async ({ page }) => {
  const off = await ledColour(page, 'led_user');
  await setPin(page, 8, 'Low');
  const low = await ledColour(page, 'led_user');
  await setPin(page, 8, 'High');
  const high = await ledColour(page, 'led_user');
  expect(low[2] - off[2]).toBeGreaterThan(25); // clearly more blue light
  expect(low[2] - off[2]).toBeGreaterThan(low[0] - off[0]); // and blue, not white
  expect(high).toEqual(off);
});

test('other pins do not light the LED', async ({ page }) => {
  const before = await ledColour(page, 'led_user');
  await setPin(page, 10, 'Low');
  expect(await ledColour(page, 'led_user')).toEqual(before);
});

test('a pin changed by code shows on the board and in the list', async ({ page }) => {
  const before = await ledColour(page, 'led_user');
  await page.evaluate(() => window.labwiredViewer.board.setLevel(8, 0));
  await expect(page.locator('fieldset[data-pin="IO8"]').getByLabel('Low')).toBeChecked();
  expect(await ledColour(page, 'led_user')).not.toEqual(before);
});

test('pointing at a part names it', async ({ page }) => {
  const at = await page.evaluate(() => window.labwiredViewer.scene.ledOnScreen('led_user'));
  await page.locator('#view').hover({ position: at });
  await expect(page.locator('#part')).toHaveText('CD2 IO8 LED blue');
});

test('pin names appear next to their pads', async ({ page }) => {
  await expect(page.locator('#labels')).toBeHidden();
  await page.getByLabel('Pin names').check();
  await expect(page.locator('.tag')).toHaveCount(16);
  const box = async (t) => page.locator('.tag', { hasText: new RegExp(`^${t}$`) }).boundingBox();
  const [io5, v5, io0] = [await box('IO5'), await box('5V'), await box('IO0')];
  expect(io5.x).toBeLessThan(v5.x); // opposite edges
  expect(v5.y).toBeLessThan(io0.y); // USB end is further away
});

test('pin names keep to the outside when the board is turned around', async ({ page }) => {
  await page.getByLabel('Pin names').check();
  await page.evaluate(() => {
    const { scene } = window.labwiredViewer;
    scene.camera.position.set(0, 0.05, -0.05);
    scene.controls.update();
  });
  await page.waitForTimeout(200);
  const { tag, pad } = await page.evaluate(() => {
    const { scene, board } = window.labwiredViewer;
    const box = [...document.querySelectorAll('.tag')].find((t) => t.textContent === 'IO5').getBoundingClientRect();
    return { tag: box.left, pad: scene.pinOnScreen(board.model.pins.find((p) => p.name === 'IO5')).x };
  });
  expect(tag).toBeGreaterThan(pad); // IO5 is now on the right, and so is its name
});

test('nothing is drawn while nothing changes', async ({ page }) => {
  await page.waitForTimeout(500);
  const frames = () => page.evaluate(() => window.labwiredViewer.scene.renderer.info.render.frame);
  const before = await frames();
  await page.waitForTimeout(700);
  expect(await frames()).toBe(before);
});

test('fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const { x, y } = await page.evaluate(() => window.labwiredViewer.scene.ledOnScreen('led_user'));
  expect(x > 0 && x < 390 && y > 0 && y < 464).toBe(true);
});
