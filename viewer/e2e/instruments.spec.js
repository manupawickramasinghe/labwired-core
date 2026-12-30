// Pointing the meters and the oscilloscope at the running circuit.
import { expect, test } from '@playwright/test';
import { showPanel } from './helpers.js';

test('meters and scope measure whatever they are pointed at', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto('/#/espurna-v2');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  const box = (name) => page.getByRole('region', { name, exact: true });
  const reads = (name) => page.getByLabel(`${name} reading`);
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(reads('Voltmeter 1')).toHaveText(/^(229\.\d|230\.\d) V$/, { timeout: 30_000 });

  // a second voltmeter, moved to the 3.3 V rail, reads DC there and no AC
  await page.locator('#meters').getByRole('button', { name: 'Add a voltmeter' }).click();
  await box('Voltmeter 2').getByLabel('Red lead').selectOption('3.3 V rail');
  await box('Voltmeter 2').getByLabel('Reading', { exact: true }).selectOption('DC, average');
  await expect(reads('Voltmeter 2')).toHaveText(/^3\.300 V$/);
  await box('Voltmeter 2').getByLabel('Reading', { exact: true }).selectOption('AC, RMS');
  await expect(reads('Voltmeter 2')).toHaveText('0.00 V');
  // peak to peak of the mains, and the rectified supply between two points
  await box('Voltmeter 1').getByLabel('Reading', { exact: true }).selectOption('Peak to peak');
  await expect(reads('Voltmeter 1')).toHaveText(/^65[01]\.\d V$/);
  await box('Voltmeter 2').getByLabel('Red lead').selectOption('Supply module, DC +');
  await box('Voltmeter 2').getByLabel('Black lead').selectOption('Supply module, DC -');
  await box('Voltmeter 2').getByLabel('Reading', { exact: true }).selectOption('DC, average');
  await expect(reads('Voltmeter 2')).toHaveText(/^(29|3[012])\d\.\d V$/);
  await box('Voltmeter 2').getByRole('button', { name: 'Remove Voltmeter 2' }).click();
  await expect(box('Voltmeter 2')).toHaveCount(0);

  // the scope: four channels at most, each with its own scale
  await showPanel(page, 'Oscilloscope');
  const add = page.locator('#scope').getByRole('button', { name: 'Add a channel' });
  await add.click();
  await add.click();
  await expect(add).toBeDisabled();
  await page.getByLabel('Channel 4', { exact: true }).selectOption('Heater (current)');
  await expect(page.locator('.channel').nth(0).locator('.per')).toHaveText(/ mV\/div$/);
  await expect(page.locator('.channel').nth(2).locator('.per')).toHaveText(/^\d+ V\/div$/);
  await page.getByRole('button', { name: 'Remove channel 4' }).click();
  await expect(add).toBeEnabled();

  // freeze holds the picture while the circuit goes on
  const picture = () => page.locator('#scope canvas').evaluate((c) => c.toDataURL());
  const time = () => page.locator('#time').textContent();
  await page.locator('#scope').getByRole('button', { name: 'Freeze' }).click();
  const [held, then] = [await picture(), await time()];
  await expect.poll(time).not.toBe(then);
  await page.waitForTimeout(400);
  expect(await picture()).toBe(held);
  await page.getByLabel('Time per division').selectOption('1 ms'); // it can still be looked at more closely
  expect(await picture()).not.toBe(held);
  await page.locator('#scope').getByRole('button', { name: 'Freeze' }).click();
  expect(problems).toEqual([]);
});
