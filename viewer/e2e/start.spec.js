// The start page, the panels and the settings.
import { expect, test } from '@playwright/test';

const HELLO = new URL('../../crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin', import.meta.url).pathname;
const ready = (page) => expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
let problems;
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
});
test.afterEach(() => expect(problems).toEqual([]));

test('the start page loads quickly, without the 3D part, and leads to a project and back', async ({ page }) => {
  const loaded = [];
  page.on('request', (r) => loaded.push(r.url()));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /Run real firmware/ })).toBeVisible();
  await expect(page.locator('#bench')).toBeHidden();
  await page.waitForLoadState('networkidle');
  expect(loaded.filter((u) => /\.glb|\.wasm|main-/.test(u))).toEqual([]);

  await page.getByRole('link', { name: /ESPurna v2/ }).click();
  await ready(page);
  await expect(page).toHaveURL(/#\/espurna-v2$/);
  await expect(page.locator('#choice option:checked')).toHaveText(/ESPurna v2/);
  await expect(page.locator('#circuit')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#start')).toBeVisible();
  await expect(page.locator('#bench')).toBeHidden();
});

test('leaving a running project pauses it', async ({ page }) => {
  await page.goto('/#/blink');
  await ready(page);
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('LED ON', { timeout: 30_000 });
  await page.locator('#home').click();
  await expect(page.locator('#start')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
  await expect(page.locator('#serial')).toContainText('LED ON');
});

test('a program can be opened from the start page, and a wrong one is refused there', async ({ page }) => {
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'notes.txt', mimeType: '', buffer: Buffer.from('hello, I am not a program') });
  await expect(page.locator('#start-error')).toContainText('notes.txt: This is not an ESP32-C3 program');
  await page.locator('#file').setInputFiles(HELLO);
  await ready(page);
  await expect(page.locator('#project-name')).toHaveText('esp32c3-hello-world-flash.bin');
  await expect(page.locator('#start-error')).toBeHidden();
});

test('an unknown address goes to the start page', async ({ page }) => {
  await page.goto('/#/no-such-project');
  await expect(page.locator('#start')).toBeVisible();
  await expect(page).toHaveURL(/#\/$/);
});

test('panels fold away, the board gets the room, and it is remembered', async ({ page }) => {
  await page.goto('/#/espurna-v2');
  await ready(page);
  const width = () => page.locator('#view').evaluate((v) => v.clientWidth);
  const before = await width();
  for (const [button, panel] of [['Project', '#project'], ['Instruments', '#instruments'], ['Serial', '#serial-panel']]) {
    const toggle = page.getByRole('button', { name: button, exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(page.locator(panel)).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }
  expect(await width()).toBeGreaterThan(before + 500);
  await page.reload();
  await ready(page);
  await expect(page.locator('#project')).toBeHidden();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await expect(page.locator('#project')).toBeVisible();
});

test('settings change the look and the 3D detail, last, and can be undone', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#/blink');
  await ready(page);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const pixels = () => page.locator('#view').evaluate((v) => v.width);
  const [light, full] = [await background(), await pixels()];
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Appearance').selectOption('Dark');
  await page.getByLabel('3D detail').selectOption('Lower, for slow devices');
  await page.getByRole('button', { name: 'Done' }).click();
  expect(await background()).not.toBe(light);
  expect(await pixels()).toBeLessThan(full);
  await page.reload();
  await ready(page);
  expect(await background()).not.toBe(light);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Restore defaults' }).click();
  expect(await background()).toBe(light);
});

test('start page and workbench fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await wide()).toBeLessThanOrEqual(390);
  await page.getByRole('link', { name: /ESPurna v2/ }).click();
  await ready(page);
  expect(await wide()).toBeLessThanOrEqual(390);
});
