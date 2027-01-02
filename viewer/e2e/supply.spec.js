// The supply of the ESPurna board: too little voltage stops the chip, and the relay drops out.
import { expect, test } from '@playwright/test';
import { showPanel } from './helpers.js';

test('a dip restarts the chip and the relay drops out; the slider holds it in reset', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto('/#/espurna-v2');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  await showPanel(page, 'Controls');
  const chip = page.locator('#chip-state');
  const relay = page.locator('#lamps div', { hasText: 'Relay' }).locator('dd');
  const amps = page.getByLabel('Ammeter 1 reading');
  const serial = page.locator('#serial');
  const press = page.getByRole('button', { name: 'Press the wall button' });
  await expect(page.locator('#dip')).toBeDisabled();
  await page.getByRole('button', { name: 'Run' }).click();
  // the program needs 0.3 s of the chip's time to start. A slow computer without a graphics chip takes over 40 s for that
  await expect(serial).toContainText('relay=0', { timeout: 120_000 });
  await expect(chip).toHaveText('Running.');
  await press.click();
  await expect(relay).toHaveText('On', { timeout: 15_000 });
  await expect(amps).toHaveText(/^(3\.9|4\.0)\d+ A$/, { timeout: 15_000 });

  await page.locator('#dip').click();
  await expect(relay).toHaveText('Off', { timeout: 10_000 });
  await expect(chip).toHaveText('Running. Restarted once by its supply.', { timeout: 10_000 });
  await expect(serial).toContainText('BROWNOUT_RST', { timeout: 15_000 });
  await expect(amps).toHaveText('0.00 A', { timeout: 15_000 });

  const slider = page.locator('#volts');
  await slider.fill('2.7');
  await expect(chip).toHaveText(/^Running, but the datasheet asks for at least 3\.0 V/);
  await slider.fill('1');
  await expect(chip).toHaveText(/^Held in reset: 1\.00 V is below about 2\.51 V/);
  // without voltage not even the power LED lights
  expect(await page.evaluate(() => window.labwiredViewer.board.leds.map((l) => window.labwiredViewer.board.isLit(l)))).toEqual([false, false]);
  await page.getByRole('button', { name: 'Back to 3.3 V' }).click();
  await expect(chip).toHaveText('Running. Restarted twice by its supply.'.replace('twice', '2 times'), { timeout: 10_000 });
  expect(problems).toEqual([]);
});
