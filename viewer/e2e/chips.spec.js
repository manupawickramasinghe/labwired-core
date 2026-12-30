// STM32 and WCH chips on the page: the two examples, and programs and circuits of the visitor.
import { expect, test } from '@playwright/test';
import { chooseResult, messages, pinRow } from './helpers.js';

const fixture = (name) => new URL(`../../tests/fixtures/${name}`, import.meta.url).pathname;
const ready = (page) => page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });
const brightness = (page) => page.evaluate(() => { const { board } = window.labwiredViewer; return board.brightness(board.leds[0]); });

test('the Blue Pill example: an Arduino program lights the LED, and the probe finds PA5', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/');
  await page.getByRole('link', { name: /Blue Pill: Blink/ }).click();
  await ready(page);
  await expect(page.locator('#title')).toHaveText('Blue Pill example');
  await expect(page.locator('#tree [data-kind=pin]').first()).toContainText('PA0');
  await expect(messages(page, 'project').first()).toContainText('An Arduino program on an STM32F103C8');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('LED ON', { timeout: 30_000 });
  await expect.poll(() => brightness(page), { timeout: 30_000 }).toBeGreaterThan(0.3);
  await expect(pinRow(page, 'PA5').getByLabel('High')).toBeChecked();
  // the track from PA5 to the resistor, at 1.75 mm left of the middle
  await page.getByRole('button', { name: 'Probe', exact: true }).click();
  const at = await page.evaluate(() => { const { scene, board } = window.labwiredViewer; const p = scene.project([-0.00175, board.model.board_mm[2] / 1000, 0.0082]); const box = scene.canvas.getBoundingClientRect(); return [box.x + p.x, box.y + p.y]; });
  await page.mouse.click(...at);
  await expect(page.locator('#probe-leads')).toContainText('LED, Track, 0.30 mm wide');
  await expect(page.locator('#probe-volts')).toHaveText(/^3\.\d+ V DC/, { timeout: 10_000 });
  await expect(page.locator('#probe-current')).toHaveText(/^3\.\d+ mA RMS through this track/, { timeout: 10_000 });
  await chooseResult(page, 'Current flow');
  await expect(page.locator('#copper-full')).not.toHaveText('–', { timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: process.env.SHOT ? `${process.env.SHOT}-stm32.png` : test.info().outputPath('stm32.png') });
  expect(problems).toEqual([]);
});

test('the CH32V003 example blinks in slow motion', async ({ page }) => {
  await page.goto('/#/ch32v003');
  await ready(page);
  await page.getByRole('button', { name: 'Run' }).click();
  const seen = new Set();
  await expect.poll(async () => { seen.add((await brightness(page)) > 0.2); return seen.size; }, { timeout: 30_000, intervals: [50] }).toBe(2);
  await page.screenshot({ path: process.env.SHOT ? `${process.env.SHOT}-ch32.png` : test.info().outputPath('ch32.png') });
});

test('a program alone goes to the chip it was built for', async ({ page }) => {
  await page.goto('/');
  await page.locator('#file').setInputFiles(fixture('ch32v003f4p6-arduino-openwch.elf'));
  await ready(page);
  await expect(page.locator('#title')).toHaveText('CH32V003F4');
  await expect(messages(page, 'project').first()).toContainText('This runs on a CH32V003F4.');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('CH32V003_ARDUINO_BOOT', { timeout: 30_000 });
});

test('a circuit for one chip and a program for another do not go together, and the page says why', async ({ page }) => {
  await page.goto('/');
  await page.locator('#file').setInputFiles([{ name: 'arm.cir', mimeType: '', buffer: Buffer.from('* chip STM32F401CE\nV1 3V3 0 3.3\nR1 PA5 0 100\n') }]);
  await ready(page);
  await expect(page.locator('#title')).toHaveText('STM32F401CE');
  await page.locator('#file').setInputFiles(fixture('ch32v003f4p6-blink.elf'));
  await expect(page.getByRole('alert').filter({ hasText: 'This program is for a CH32V, but this circuit has an STM32F401CE.' })).toBeVisible();
});
