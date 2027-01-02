// Opening, changing and saving your own circuit.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { editCircuit, messages, showPanel } from './helpers.js';

const BLINK = new URL('../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf', import.meta.url).pathname;
const divider = { name: 'divider.cir', mimeType: '', buffer: Buffer.from('My divider\nV1 in 0 5\nR1 in GPIO3 10k\nR2 GPIO3 0 10k\nSload GPIO3 0 heavy_load ron=10k roff=1g\n.tran 10u\n.end\n') };
const reads = (page, name) => page.getByLabel(`${name} reading`);
const ready = (page) => expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });

test('start with the example, change it, and see the difference', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'New circuit' }).click();
  const text = page.getByLabel('Circuit', { exact: true });
  await expect(text).toHaveValue(/R1 3V3 led 330/);
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await ready(page);
  await expect(page.locator('#project-name')).toHaveText('my-circuit.cir');
  await expect(messages(page, 'project').first()).toContainText('runs the Blink example');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('LED ON', { timeout: 30_000 });
  const meter = page.getByRole('region', { name: 'Voltmeter 1' });
  await meter.getByLabel('Red lead').selectOption('3V3');
  await expect(reads(page, 'Voltmeter 1')).toHaveText('3.300 V', { timeout: 20_000 });
  await showPanel(page, 'Controls');
  await expect(page.getByRole('button', { name: 'Press BOOT' })).toBeEnabled();

  // a mistake keeps the editor open, with the reason
  await editCircuit(page);
  await text.fill('* pin GPIO8 = nothing\nR1 a b 1k');
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await expect(page.locator('#circuit-error')).toContainText('no part is connected to "nothing"');
  await text.fill('V1 3V3 0 3.0\nR1 GPIO8 0 1k');
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await expect(page.locator('#circuit-editor')).toBeHidden();
  await page.getByRole('button', { name: 'Run' }).click();
  await showPanel(page, 'Instruments');
  await meter.getByLabel('Red lead').selectOption('3V3');
  await expect(reads(page, 'Voltmeter 1')).toHaveText('3.000 V', { timeout: 20_000 });
  expect(problems).toEqual([]);
});

test('a circuit file and a program can be opened together, and each replaced alone', async ({ page }) => {
  await page.goto('/#/blink');
  await ready(page);
  const file = page.locator('#file');
  await file.setInputFiles([divider, { name: 'mine.elf', mimeType: '', buffer: readFileSync(BLINK) }]);
  await expect(page.locator('#project-name')).toHaveText('mine.elf + divider.cir');
  await page.locator('#speed').selectOption('slow');
  await page.getByRole('button', { name: 'Run' }).click();
  // 5 V through two equal resistors
  await expect(reads(page, 'Voltmeter 1')).toHaveText('2.500 V', { timeout: 30_000 });
  await showPanel(page, 'Controls');
  const load = page.getByRole('button', { name: 'heavy_load' });
  await load.click(); // a switch that stays on
  await expect(load).toHaveAttribute('aria-pressed', 'true');
  await expect(reads(page, 'Voltmeter 1')).toHaveText('1.667 V', { timeout: 20_000 });
  await load.click();
  await expect(reads(page, 'Voltmeter 1')).toHaveText('2.500 V', { timeout: 20_000 });

  await file.setInputFiles({ ...divider, name: 'other.cir', buffer: Buffer.from('V1 GPIO3 0 1.2\nR1 GPIO3 0 1k\n') });
  await expect(page.locator('#project-name')).toHaveText('mine.elf + other.cir');
});

test('what the simulator does not know is said with its line, and a bad file changes nothing', async ({ page }) => {
  await page.goto('/#/blink');
  await ready(page);
  const file = page.locator('#file');
  await file.setInputFiles({ name: 'empty.cir', mimeType: '', buffer: Buffer.from('nothing here') });
  await expect(page.locator('#program-error')).toContainText('empty.cir: There are no parts in this circuit');
  await expect(page.locator('#project-name')).toHaveText('Blink');
  await file.setInputFiles({ name: 'big.cir', mimeType: '', buffer: Buffer.from('* big\nR1 GPIO8 0 1k\n.include parts.lib\n') });
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#program-error')).toHaveText('Line 3: ".include parts.lib" cannot be simulated in the browser. The command line can, with ngspice.', { timeout: 30_000 });
});

test('the circuit can be saved', async ({ page }) => {
  await page.goto('/#/blink');
  await ready(page);
  await page.locator('#file').setInputFiles(divider);
  await editCircuit(page);
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save to a file' }).click();
  const saved = await waiting;
  expect(saved.suggestedFilename()).toBe('divider.cir');
  expect(readFileSync(await saved.path(), 'utf8')).toBe(divider.buffer.toString());
});

test('a Wi-Fi burst on a weak supply resets the chip, and a capacitor cures it', async ({ page }) => {
  const HELLO = new URL('../../crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin', import.meta.url).pathname;
  const burst = page.getByRole('button', { name: /Wi-Fi burst/ });
  const meter = page.getByRole('region', { name: 'Ammeter 1' });
  await page.goto('/#/blink');
  await ready(page);
  await page.locator('#file').setInputFiles([{ name: 'weak.cir', mimeType: '', buffer: Buffer.from('V1 battery 0 3.3\nR1 battery 3V3 3\nR2 GPIO8 0 1meg\n') }]);
  await page.locator('#file').setInputFiles(HELLO); // keeps the circuit
  await page.getByRole('button', { name: 'Run' }).click();
  await page.locator('#meters').getByRole('button', { name: 'Add an ammeter' }).click();
  await meter.getByLabel('Reading', { exact: true }).selectOption('DC, average');
  await expect(meter.getByLabel('Wire').locator('option:checked')).toHaveText('The chip');
  await expect(reads(page, 'Ammeter 1')).toHaveText(/^27\.\d\d mA$/, { timeout: 30_000 });
  await expect(page.locator('#chip-state')).toHaveText('Running.');
  await showPanel(page, 'Controls');
  await burst.click();
  await expect(page.locator('#chip-state')).toHaveText('Running. Restarted once by its supply.', { timeout: 20_000 });

  await editCircuit(page);
  await page.getByLabel('Circuit', { exact: true }).fill('V1 battery 0 3.3\nR1 battery 3V3 3\nC1 3V3 0 1000u ic=3.2\nR2 GPIO8 0 1meg\n');
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.getByRole('button', { name: 'Run' }).click();
  await showPanel(page, 'Controls');
  await expect(burst).toBeEnabled({ timeout: 20_000 });
  const seconds = async () => { const [, n, unit] = /([\d.]+) (m?s) of/.exec(await page.locator('#time').textContent()) ?? []; return unit === 'ms' ? n / 1000 : Number(n); };
  await expect.poll(seconds, { timeout: 20_000 }).toBeGreaterThan(0.01);
  await burst.click();
  const then = await seconds();
  await expect.poll(seconds, { timeout: 20_000 }).toBeGreaterThan(then + 0.03); // the burst takes 0.001 s
  await expect(page.locator('#chip-state')).toHaveText('Running.');
});

const pads = (nets) => Object.entries(nets).map(([n, net]) => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "${net}"))`).join(' ');
const part = (ref, value, nets) => `(footprint "x:${value}" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (property "Value" "${value}") ${pads(nets)})`;
const board = (...parts) => ({ name: 'small.kicad_pcb', mimeType: '', buffer: Buffer.from(`(kicad_pcb (version 20260206) (title_block (title "Small board")) ${parts.join('\n')})`) });

test('a KiCad board opens as a circuit, says what is missing, and runs', async ({ page }) => {
  await page.goto('/');
  await page.locator('#file').setInputFiles(board(
    part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 5: 'SENSE', 12: 'LED_K' }),
    part('R1', '10k', { 1: '+3V3', 2: 'SENSE' }), part('R2', '20k', { 1: 'SENSE', 2: 'GND' }),
    part('R3', '330', { 1: '+3V3', 2: 'LED_A' }), part('D1', 'LED', { 1: 'LED_K', 2: 'LED_A' }),
    part('J1', 'plug', { 1: '+3V3', 2: 'GND' }), part('U2', 'BME280', { 1: '+3V3', 2: 'GND' })));
  const editor = page.locator('#circuit-editor');
  await expect(editor).toBeVisible();
  await expect(page.locator('#circuit-left-title')).toHaveText('2 parts of small.kicad_pcb not simulated');
  await expect(page.locator('#circuit-left-list li')).toHaveText(['J1 plug: connector: add what is plugged in here', 'U2 BME280: its pins SDA and SCL are not known']);
  await expect(page.getByLabel('Circuit', { exact: true })).toHaveValue(/\* pin GPIO3 = SENSE\n[\s\S]*R2 SENSE 0 20000/);
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await expect(page.locator('#project-name')).toHaveText('small.cir');
  await page.getByRole('button', { name: 'Run' }).click();
  const meter = page.getByRole('region', { name: 'Voltmeter 1' });
  await expect(meter.getByLabel('Red lead').locator('option:checked')).toHaveText('SENSE (GPIO3)');
  await expect(reads(page, 'Voltmeter 1')).toHaveText('2.200 V', { timeout: 30_000 });
});

test('a KiCad file that cannot be used says why', async ({ page }) => {
  await page.goto('/');
  const file = page.locator('#file');
  await file.setInputFiles({ name: 'a.kicad_sch', mimeType: '', buffer: Buffer.from('(kicad_sch (version 1))') });
  await expect(page.locator('#start-error')).toContainText('Open the board file (.kicad_pcb) instead');
  await file.setInputFiles({ name: 'old.kicad_pcb', mimeType: '', buffer: Buffer.from('(kicad_pcb (version 20171130))') });
  await expect(page.locator('#start-error')).toContainText('old.kicad_pcb: This board was saved by KiCad 5 or older.');
  await file.setInputFiles(board(part('R1', '10k', { 1: 'A', 2: 'B' })));
  await expect(page.locator('#circuit-editor')).toBeVisible();
  await expect(page.locator('#circuit-name')).toHaveText('small.cir');
});

test('the opened board itself is on show in 3D, with the names of its parts', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const placed = (text, at, side = 'F') => text.replace('(layer "F.Cu") (at 0 0)', `(layer "${side}.Cu") (at ${at})`).replaceAll('(at 0 0) (size 1 1) (layers "F.Cu")', `(at 0 0) (size 12 12) (layers "${side}.Cu")`);
  const parts = [
    placed(part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 5: 'SENSE' }), '100 100'),
    placed(part('R1', '10k', { 1: '+3V3', 2: 'SENSE' }), '100 100', 'B'),
    placed(part('U9', 'ESP-12F', { 1: 'SENSE', 2: 'GND' }), '100 100'),
  ];
  const file = page.locator('#file');
  const useIt = page.getByRole('button', { name: 'Use this circuit' });
  await page.goto('/');
  await file.setInputFiles(board('(gr_rect (start 80 85) (end 120 115) (layer "Edge.Cuts") (stroke (width 0.1)))', ...parts));
  await useIt.click();
  await ready(page);
  await expect(page.locator('#title')).toHaveText('Small board');
  await expect(page.locator('#size')).toHaveText('40 × 30 mm');
  await expect(page.locator('#credit')).toHaveText('Drawn from small.kicad_pcb. Part models: KiCad libraries, CC BY-SA 4.0');
  const box = await page.locator('#view').boundingBox();
  // the middle of the board, where both parts are, on the side that is seen
  const middle = async () => {
    const at = await page.evaluate(() => { const { scene } = window.labwiredViewer; return scene.project([0, scene.camera.position.y > 0 ? 0.0016 : 0, 0]); });
    await page.mouse.move(box.x + at.x + Math.random(), box.y + at.y);
  };
  await middle();
  await expect(page.locator('#part')).toHaveText('U1 ESP32-C3 SuperMini'); // not U9, which is not fitted
  await page.getByRole('button', { name: 'Turn over' }).click();
  await middle();
  await expect(page.locator('#part')).toHaveText('R1 10k');

  // without an outline there is no board to show, but the circuit still works
  await file.setInputFiles(board(...parts));
  await useIt.click();
  await expect(messages(page, 'project').first()).toContainText('Your board is not shown in 3D: This board has no outline.');
  await expect(page.locator('#title')).toHaveText('ESP32-C3 SuperMini');
  await ready(page);
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('LED ON', { timeout: 30_000 });
  expect(problems).toEqual([]);
});
