// The current sensor's noise in the ESPurna project, and the button that takes it away.
import { expect, test } from '@playwright/test';
import { showPanel } from './helpers.js';

test('the firmware sees the current sensor\'s noise, until the button switches it off', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto('/#/espurna-v2');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  await showPanel(page, 'Controls');
  const noise = page.getByRole('button', { name: 'Sensor noise' });
  const serial = page.locator('#serial');
  await expect(noise).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Run' }).click();
  // 0.0206 A by hand, see test-engine/noise.test.js; one reading can be off by a few mA
  await expect(serial).toContainText(/ I=0\.0(1[789]|2[0-4]) P=\S+ relay=0 /, { timeout: 60_000 });
  await noise.click();
  await expect(noise).toHaveAttribute('aria-pressed', 'false');
  await expect(serial).toContainText(/ I=0\.000 P=\S+ relay=0 /, { timeout: 40_000 });
  await noise.click();
  await expect(noise).toHaveAttribute('aria-pressed', 'true');
  expect(problems).toEqual([]);
});
