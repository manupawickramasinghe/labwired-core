// Real firmware measuring a simulated mains circuit, in the page.
import { expect, test } from '@playwright/test';
import { showPanel } from './helpers.js';

test('the ESPurna board measures the mains, and its wall button switches the heater on', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto('/#/blink');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  await expect(page.locator('#circuit')).toBeHidden(); // the blink example has none
  await page.locator('#choice').selectOption('ESPurna v2: mains meter and relay');
  const button = page.getByRole('button', { name: 'Press the wall button' });
  await showPanel(page, 'Controls');
  await expect(button).toBeDisabled();
  const meter = (name) => page.getByLabel(`${name} reading`);
  const lamp = (label) => page.locator('#lamps div', { has: page.locator('dt', { hasText: label }) }).locator('dd');

  await page.getByRole('button', { name: 'Run' }).click();
  await expect(meter('Voltmeter 1')).toHaveText(/^(229\.[5-9]|230\.\d) V$/, { timeout: 30_000 });
  await expect(page.locator('#serial')).toContainText(/V=2(29|30)\.\d+ I=0\.0\d+ P=\S+ relay=0 /, { timeout: 40_000 });
  await expect(lamp('Relay')).toHaveText('Off');
  await expect(meter('Ammeter 1')).toHaveText('0.00 A');
  const heat = (name) => page.locator('.part-heat', { hasText: name });
  await expect(heat('K1 relay')).toContainText('25 °C or more0 mW');
  await expect(heat('U2 current')).toContainText('50 to 65 mW');
  await expect(heat('ESP32-C3')).toContainText('not known76 to 92 mW');

  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(lamp('Relay')).toHaveText('On', { timeout: 15_000 });
  await expect(lamp('Status LED')).toHaveText('On');
  await expect(button).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 }); // let go by itself
  await expect(meter('Ammeter 1')).toHaveText(/^(3\.9[89]|4\.0[01])\d A$/, { timeout: 15_000 });

  // the relay coil and the load current now warm their parts, and warmer air warms them all
  await expect(heat('K1 relay')).toContainText('50 °C or more360 mW');
  await expect(heat('U2 current')).toContainText('69 to 84 mW');
  await showPanel(page, 'Instruments');
  await page.getByLabel('Air, °C').fill('45');
  await expect(heat('K1 relay')).toContainText('70 °C or more');
  await expect(heat('U3 regulator')).toContainText('49 to 54 °C');

  // both waves are on the scope
  await showPanel(page, 'Oscilloscope');
  await page.waitForTimeout(300);
  const colours = await page.evaluate(() => {
    const c = document.getElementById('scope');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let blue = 0, orange = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      if (d[i + 2] > 200 && d[i] < 140) blue++;
      if (d[i] > 200 && d[i + 2] < 120) orange++;
    }
    return { blue, orange };
  });
  expect(colours.blue).toBeGreaterThan(200);
  expect(colours.orange).toBeGreaterThan(200);

  await page.locator('#choice').selectOption('Blink');
  await expect(page.locator('#circuit')).toBeHidden();
  expect(problems).toEqual([]);
});
