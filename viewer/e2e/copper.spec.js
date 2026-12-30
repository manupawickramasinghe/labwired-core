// The copper of an opened KiCad board: resistances, losses while it runs, the same inside the circuit, and as colours.
import { expect, test } from '@playwright/test';
import { chooseResult, resultState, showPanel, whyNotResult } from './helpers.js';

const part = (ref, value, at, pads) => `(footprint "x:${value}" (layer "F.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.map(([n, x, net]) => `(pad "${n}" smd rect (at ${x} 0) (size 1 1) (layers "F.Cu") (net "${net}"))`).join(' ')})`;
// IN runs 50 mm at 0.5 mm wide, from the edge of the plug's pad to that of R1: 100 squares of 0.4926 mOhm
const BOARD = `(kicad_pcb (version 20260206) (general (thickness 1.6)) (title_block (title "One track")) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
  (gr_rect (start 90 85) (end 160 115) (layer "Edge.Cuts") (stroke (width 0.1)))
  ${part('J1', 'plug', '100 100', [['1', 0, 'IN'], ['2', -4, 'GND']])}
  ${part('R1', '5', '151 100', [['1', 0, 'IN'], ['2', 4, 'GND']])}
  ${part('U1', 'ESP32-C3 SuperMini', '120 110', [['2', 0, 'GND'], ['3', 4, '+3V3']])}
  ${part('R2', '10k', '130 110', [['1', 0, '+3V3'], ['2', 4, 'GND']])}
  (segment (start 100 100) (end 151 100) (width 0.5) (layer "F.Cu") (net "IN")))`;

test('one track: its resistance, what it loses, and the circuit with it', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'track.kicad_pcb', mimeType: '', buffer: Buffer.from(BOARD) });
  await expect(page.locator('#circuit-editor')).toBeVisible();
  const text = page.getByLabel('Circuit', { exact: true });
  await text.fill((await text.inputValue()).replace(/\.end$/, 'V5 IN 0 5'));
  await page.getByRole('button', { name: 'Use this circuit' }).click();

  await showPanel(page, 'Tables');
  const row = page.locator('#copper-list tbody tr', { has: page.getByRole('rowheader', { name: 'IN', exact: true }) });
  await expect(row).toHaveText('IN49.26 mΩ––', { timeout: 20_000 });
  await expect(row.locator('+ tr')).toHaveText('J1.1 to R1.1. 50 mm of track, 0.50 mm at the narrowest place on that way.');
  await expect(page.locator('.copper-note')).toHaveText('The file does not say how thick the copper is, so it counts as 35 µm.');

  // 5 V over 5 ohm: 1 A
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(row).toHaveText('IN49.26 mΩ49.26 mV49.26 mW', { timeout: 30_000 });
  await expect(row.locator('+ tr')).toContainText('Its warmest place, 0.50 mm wide, gets about 4 °C warmer than the board.');

  // coloured: the middle of the board is on the track. The legend says how much it is
  const { x, y, width, height } = await page.locator('#view').boundingBox();
  const spot = { x: x + width / 2 - 60, y: y + height / 2 - 60, width: 120, height: 120 };
  const before = await page.screenshot({ clip: spot });
  await chooseResult(page, 'Current density');
  await expect.poll(async () => (await resultState(page)).highest?.value ?? 0, { timeout: 10_000 }).toBeCloseTo(57.1, 0); // 1 A / (0.5 mm x 0.035 mm)
  await page.waitForTimeout(300);
  expect((await page.screenshot({ clip: spot })).equals(before)).toBe(false);

  // in the circuit the track takes its share: 5 V over 5.04926 ohm
  await page.getByLabel('Put this copper into the circuit').check();
  await expect(page.locator('.copper-said')).toHaveText('From the next start. Only nets that have lost 1 mV or more by then.');
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(page.locator('.copper-said')).toHaveText('In the circuit now: IN.');
  await expect(row).toHaveText('IN49.26 mΩ48.78 mV48.30 mW', { timeout: 30_000 });
  await page.getByLabel('Put this copper into the circuit').uncheck();
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(row).toHaveText('IN49.26 mΩ49.26 mV49.26 mW', { timeout: 30_000 });
  expect(problems).toEqual([]);
});

test('a project that is not from a KiCad board has no copper to show', async ({ page }) => {
  await page.goto('/#/espurna-v2');
  await expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
  await showPanel(page, 'Tables');
  await expect(page.locator('#copper')).toBeHidden();
  await expect(page.locator('#temperature')).toBeVisible();
  expect(await whyNotResult(page, 'Current density')).toContain('Only for a board from a KiCad file');
});
