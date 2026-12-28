// Opening your own program file.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const path = (p) => new URL(`../../${p}`, import.meta.url).pathname;
const HELLO = path('crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin');
const BLINK = path('examples/esp32c3-blinky/firmware/esp32c3_blinky.elf');

test.beforeEach(async ({ page }) => {
  await page.goto('/#/blink');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
});
const open = (page, file) => page.locator('#file').setInputFiles(file);
const run = (page) => page.getByRole('button', { name: 'Run' }).click();

test('a full ESP-IDF program boots from the chip\'s own ROM and says hello', async ({ page }) => {
  await open(page, HELLO);
  await expect(page.locator('#choice option:checked')).toHaveText('esp32c3-hello-world-flash.bin');
  await expect(page.locator('#speed')).toHaveValue('full');
  await run(page);
  await expect(page.locator('#serial')).toContainText('Hello world!\nThis is esp32c3 chip', { timeout: 50_000 });
  const text = await page.locator('#serial').textContent();
  expect(text).toMatch(/^ESP-ROM:esp32c3/);
  expect(text).not.toContain('\x1b');
});

test('the wrong file is refused with help, and the program that was open stays', async ({ page }) => {
  await open(page, { name: 'app.bin', mimeType: '', buffer: readFileSync(HELLO).subarray(0x10000) });
  await expect(page.locator('#program-error')).toContainText('app.bin: This file holds only part of the program');
  await expect(page.locator('#choice option:checked')).toHaveText('Blink');
  await run(page);
  await expect(page.locator('#serial')).toContainText('C3 BLINKY BOOT', { timeout: 30_000 });
});

test('opening a file while another program runs replaces it, and the example comes back', async ({ page }) => {
  await run(page);
  await expect(page.locator('#serial')).toContainText('LED ON', { timeout: 30_000 });
  await open(page, HELLO);
  await expect(page.locator('#serial')).toBeEmpty();
  await page.waitForTimeout(400);
  await expect(page.locator('#serial')).toBeEmpty(); // nothing late from the old program
  expect(await page.evaluate(() => window.labwiredViewer.board.level(8))).toBe(null);
  await page.locator('#choice').selectOption('Blink');
  await expect(page.locator('#choice option:checked')).toHaveText('Blink');
  await run(page);
  await expect(page.locator('#serial')).toContainText('C3 BLINKY BOOT', { timeout: 30_000 });
});

test('a file opened while the first is still loading wins', async ({ page }) => {
  await page.route('**/engine/labwired_wasm_bg.wasm', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const loading = page.waitForRequest('**/engine/labwired_wasm_bg.wasm');
  await run(page);
  await loading; // the example is now waiting for the simulator
  await open(page, { name: 'mine.elf', mimeType: '', buffer: readFileSync(BLINK) });
  await page.waitForTimeout(3000);
  await expect(page.getByRole('button', { name: 'Run' })).toBeEnabled(); // the example did not start by itself
  await expect(page.locator('#serial')).toBeEmpty();
  await run(page);
  await expect(page.locator('#serial')).toContainText('C3 BLINKY BOOT', { timeout: 30_000 });
});

test('a file can be dropped on the page', async ({ page }) => {
  const data = await page.evaluateHandle((bytes) => {
    const t = new DataTransfer();
    t.items.add(new File([new Uint8Array(bytes)], 'dropped.elf'));
    return t;
  }, [...readFileSync(BLINK)]);
  await page.dispatchEvent('#view', 'drop', { dataTransfer: data });
  await expect(page.locator('#choice option:checked')).toHaveText('dropped.elf');
});

test('nothing from the file leaves the browser', async ({ page, baseURL }) => {
  const sent = [];
  page.on('request', (r) => sent.push([r.method(), new URL(r.url()).origin]));
  await open(page, HELLO);
  await run(page);
  await expect(page.locator('#serial')).toContainText('ESP-ROM', { timeout: 40_000 });
  expect(sent.filter(([method, origin]) => method !== 'GET' || origin !== new URL(baseURL).origin)).toEqual([]);
});
