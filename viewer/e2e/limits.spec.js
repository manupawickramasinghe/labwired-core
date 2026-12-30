// Too much voltage on a pin is said clearly, and the message stays.
import { expect, test } from '@playwright/test';
import { messages, showPanel } from './helpers.js';

const circuit = (text) => ({ name: 'sensor.cir', mimeType: '', buffer: Buffer.from(text) });

test('5 V on a pin gives a warning that stays until the program starts again', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/#/blink');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  await page.locator('#file').setInputFiles(circuit('V1 3V3 0 3.3\nV2 five 0 5\nS1 five sensor sensor_on ron=10 roff=1g\nR1 sensor 0 1k\nR2 sensor GPIO3 10\n'));
  const warning = page.locator('#danger');
  await expect(page.locator('#project-name')).toHaveText('sensor.cir');
  await showPanel(page, 'Controls');
  const sensor = page.getByRole('button', { name: 'sensor_on' });
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(sensor).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('#serial')).toContainText('LED ON', { timeout: 30_000 });
  await expect(warning).toBeHidden();
  await sensor.click();
  await expect(warning).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('alert').filter({ visible: true })).toHaveText('This voltage could damage a real chip');
  await expect(messages(page, 'limits').first()).toHaveText(/^GPIO3: up to 4\.95 V, for [\d.]+ (µs|ms|s) so far\. The limit is 3\.6 V\.$/);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await sensor.click();
  await expect(messages(page, 'limits').first()).toHaveText(/^GPIO3: up to 4\.95 V, for [\d.]+ (µs|ms|s) in all\. The limit is 3\.6 V\.$/, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(warning).toBeHidden();
  expect(problems).toEqual([]);
});
