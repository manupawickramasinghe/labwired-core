// Sensors and displays of an own KiCad board, with real programs.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { board, openBoard, part, showPanel } from './helpers.js';

const root = (path) => new URL(`../../${path}`, import.meta.url).pathname;
const program = (path) => ({ name: path.split('/').pop(), mimeType: '', buffer: readFileSync(root(path)) });
const chip = (bus) => part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 13: 'unconnected-(U1-IO9-Pad13)', ...bus }, { at: [-14, -10], size: 3 });
const pullUps = [part('R1', '4k7', { 1: '+3V3', 2: 'SDA' }, { at: [-12, 0] }), part('R2', '4k7', { 1: '+3V3', 2: 'SCL' }, { at: [-12, 4] })];
const problems = [];
test.beforeEach(({ page }) => { problems.length = 0; page.on('pageerror', (e) => problems.push(e.message)); });
test.afterEach(() => expect(problems).toEqual([]));

test('a sketch reads the temperature that is set on the BME280 of the board', async ({ page }) => {
  test.setTimeout(120_000);
  const sensor = part('U2', 'BME280', { VDD: '+3V3', GND: 'GND', SDA: 'SDA', SCL: 'SCL', SDO: '+3V3' }, { at: [4, 0] });
  await openBoard(page, board(chip({ 10: 'SDA', 11: 'SCL' }), pullUps[0], sensor), program('viewer/e2e/fixtures/xiao-bme280-flash.bin'));
  await showPanel(page, 'Controls');
  const device = page.getByRole('region', { name: 'U2' });
  await expect(device).toContainText('SDA on GPIO6, SCL on GPIO7, address 0x77.');
  await expect(page.locator('#bus-note')).toContainText('No pull-up resistor was found on SCL (GPIO7). This simulation cannot notice that.');
  const temperature = page.getByLabel('U2 Temperature, °C', { exact: true });
  await expect(temperature).toHaveValue('25');
  await temperature.fill('31.0');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('BME280_TEMP_CENTI_C=3100', { timeout: 90_000 });
});

test('a display shows its picture in the panel and on the board', async ({ page }) => {
  test.setTimeout(120_000);
  await openBoard(page, board(chip({ 4: 'SDA', 9: 'SCL' }), ...pullUps, part('J1', 'SSD1306', { 1: 'GND', 2: '+3V3', 3: 'SCL', 4: 'SDA' }, { at: [0, 4], size: 5 })), program('crates/wasm/tests/fixtures/esp32c3-oled-demo-flash.bin'));
  await page.getByRole('button', { name: 'Run' }).click();
  const dots = () => page.getByLabel('Picture on J1').evaluate((c) => {
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    return Array.from({ length: c.height }, (_, y) => Array.from({ length: c.width }, (_, x) => (data[(y * c.width + x) * 4] > 100 ? '#' : '.')).join('')).join('\n');
  });
  await expect(page.locator('#serial')).toContainText('OLED painted', { timeout: 90_000 });
  await expect.poll(dots).toBe(readFileSync(root('viewer/e2e/fixtures/oled-picture.txt'), 'utf8').trim());
  const onBoard = () => page.evaluate(() => { const { scene } = window.labwiredViewer; return scene.scene.children.filter((c) => c.visible && c.material?.map?.image?.width === 128).length; });
  expect(await onBoard()).toBe(1);
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect.poll(onBoard).toBe(0); // dark again
});

test('a value changed while the program runs reaches the program', async ({ page }) => {
  const sensor = (ref, value) => part(ref, value, { 1: 'GND', 2: '+3V3', 3: 'SCL', 4: 'SDA' });
  await openBoard(page, board(chip({ 4: 'SDA', 9: 'SCL' }), ...pullUps, sensor('U2', 'SCD41'), sensor('U3', 'SGP41'), sensor('U4', 'SPS30'), sensor('U5', 'VEML7700'), sensor('U6', 'MLX90614'), sensor('J1', 'SSD1306')), program('examples/esp32c3-leo-airquality/firmware/leo_airquality.elf'));
  await page.locator('#speed').selectOption('slow');
  await page.getByRole('button', { name: 'Run' }).click();
  const serial = page.locator('#serial');
  await expect(serial).toContainText('CO2=450ppm', { timeout: 30_000 });
  await showPanel(page, 'Controls');
  await page.getByLabel('U2 CO₂, ppm', { exact: true }).fill('2000');
  await expect(serial).toContainText('CO2=2000ppm', { timeout: 30_000 });
});
