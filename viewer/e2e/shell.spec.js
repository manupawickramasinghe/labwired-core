// The shell: menus, search, docks, one selection for everything, messages, and the keyboard.
import { expect, test } from '@playwright/test';
import { stateMistakes } from '../src/agent-api.js';
import { board, messages, openBoard, part, pinRow, showPanel } from './helpers.js';

const ready = (page) => expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
const state = (page) => page.evaluate(() => window.labwired.state());
const camera = (page) => page.evaluate(() => { const [x, y, z] = window.labwiredViewer.scene.camera.position.toArray(); return { x, y, z, away: Math.hypot(x, y, z) }; });
let problems;
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
});
test.afterEach(() => expect(problems).toEqual([]));

test('the menus work with the keyboard alone, and say why something is not possible', async ({ page }) => {
  await page.goto('/#/blue-pill');
  await ready(page);
  const top = (name) => page.getByRole('menubar').getByRole('menuitem', { name });
  await top('File').focus();
  await page.keyboard.press('ArrowRight');
  await expect(top('View')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(top('View')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menuitem', { name: 'Fit to view' })).toBeFocused();
  await page.keyboard.press('t'); // the first item that begins with it
  await expect(page.getByRole('menuitem', { name: 'Three-quarter view' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp'); // round to the end
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('ArrowRight'); // the next menu, open too
  await expect(page.getByRole('menu', { name: 'Simulation' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Restart' })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('menuitem', { name: 'Restart' })).toHaveAttribute('title', 'Run the program first.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(top('Simulation')).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  const inspector = page.getByRole('menuitemcheckbox', { name: 'Inspector' });
  await expect(inspector).toHaveAttribute('aria-checked', 'true');
  await inspector.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#inspector')).toBeHidden();
  await expect(top('View')).toBeFocused();
});

test('the search finds commands and the parts, nets and pins of the project', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox', { name: /^Search/ });
  await expect(input).toBeFocused();
  await input.fill('fit');
  await expect(page.locator('#search-list').getByRole('option', { name: /^Fit to view/ })).toHaveAttribute('aria-disabled', 'true'); // no board here
  await page.keyboard.press('Escape');
  await expect(input).toBeHidden();

  await page.goto('/#/blue-pill');
  await ready(page);
  await page.keyboard.press('Control+k');
  await input.fill('r1');
  await expect(page.locator('#search-list').getByRole('option').first()).toContainText('R1 330');
  await page.keyboard.press('Enter');
  await expect(page.locator('#status-selection')).toHaveText('R1 330');
  await page.keyboard.press('Control+k');
  await input.fill('light');
  await expect(page.locator('#search-list').getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await input.fill('dark or');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('Control+k');
  await input.fill('no such thing');
  await expect(page.locator('#search-list')).toHaveText('Nothing found for "no such thing".');
});

test('keys: views, probe and docks; they do nothing while somebody writes', async ({ page }) => {
  await page.goto('/#/blue-pill');
  await ready(page);
  const first = await camera(page);
  await page.keyboard.press('t');
  const above = await camera(page);
  expect(above.y / above.away).toBeGreaterThan(0.999);
  await page.keyboard.press('b');
  expect((await camera(page)).y).toBeLessThan(0);
  await page.keyboard.press('q');
  expect((await camera(page)).y).toBeCloseTo(first.y, 5);
  await page.keyboard.press('p');
  await expect(page.locator('#probe')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#probe')).toBeHidden();
  await page.keyboard.press('c');
  await expect(page.locator('#bottom')).toBeHidden();
  await page.keyboard.press('c');
  await showPanel(page, 'Messages');
  await page.keyboard.press('c'); // from another tab it comes to the front
  await expect(page.locator('#serial')).toBeVisible();
  await page.locator('#filter').fill('');
  await page.keyboard.type('pet');
  await expect(page.locator('#filter')).toHaveValue('pet');
  await expect(page.locator('#probe')).toBeHidden();
  await expect(page.locator('#explorer')).toBeVisible();
  await page.locator('#title').click();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keys and mouse' })).toContainText('Fit to view');
});

test('a part, a net or a pin is selected everywhere at once', async ({ page }) => {
  await page.goto('/#/blue-pill');
  await ready(page);
  const row = (kind, id) => page.locator(`#tree [data-kind=${kind}][data-id="${id}"]`);
  const selection = page.locator('#panel-selection');
  // on the board
  const at = await page.evaluate(() => window.labwiredViewer.scene.ledOnScreen('led_D1'));
  await page.locator('#view').click({ position: at });
  await expect(row('part', 'D1')).toHaveAttribute('aria-selected', 'true');
  await expect(selection.getByRole('heading')).toHaveText('D1');
  await expect(page.locator('#status-selection')).toHaveText('D1 LED red');
  expect((await state(page)).selection).toEqual({ kind: 'part', name: 'D1' });
  // from its table to a net, from there to a part and a pin
  await selection.getByRole('button', { name: 'LED_A' }).click();
  await expect(row('net', 'LED_A')).toHaveAttribute('aria-selected', 'true');
  await expect(row('part', 'D1')).toHaveAttribute('aria-selected', 'false');
  await selection.getByRole('button', { name: 'R1' }).click();
  await expect(selection).toContainText('Resistor');
  await selection.getByRole('button', { name: 'LED', exact: true }).click();
  await selection.getByRole('button', { name: 'PA5' }).click();
  await expect(pinRow(page, 'PA5')).toHaveAttribute('aria-selected', 'true');
  // the level by hand, here and in the list
  await selection.getByLabel('High').check();
  await expect(pinRow(page, 'PA5').getByLabel('High')).toBeChecked();
  // from the table of temperatures
  await showPanel(page, 'Tables');
  await page.locator('.part-heat', { hasText: 'R1' }).click();
  await expect(row('part', 'R1')).toHaveAttribute('aria-selected', 'true');
  // values while it runs: 3.3 V over the LED and 330 ohm
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(selection.locator('.facts')).toContainText(/Power\d+ mW/, { timeout: 30_000 });
  await expect(selection.locator('tbody')).toContainText(/LED_A1\.8\d+ V/);
  await expect(row('net', '+3V3')).toContainText('3.300 V');
  await page.keyboard.press('Escape');
  await expect(page.locator('#tree [aria-selected=true]')).toHaveCount(0);
  await expect(selection).toContainText('Blue Pill example');
});

test('a click on a track selects its net, and what is not simulated says why', async ({ page }) => {
  await openBoard(page, board(
    part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 5: 'SENSE' }, { at: [-14, -10], size: 3 }),
    part('R1', '10k', { 1: '+3V3', 2: 'SENSE' }, { at: [0, 5], size: 2 }), part('R2', '20k', { 1: 'SENSE', 2: 'GND' }, { at: [10, 5], size: 2 }),
    part('U7', 'XYZ1', { 1: '+3V3', 2: 'GND' }, { at: [10, -5], size: 2 })));
  await page.locator('#tree [data-id=U7]').click();
  await expect(page.locator('#panel-selection .notice')).toHaveText('Not simulated: type of part not known');
  await showPanel(page, 'Messages');
  const said = messages(page, 'left');
  await expect(said).toHaveText(['XYZ1: not simulated, type of part not known']);
  await expect(page.getByRole('button', { name: /^Messages: 1 warning, \d notes$/ })).toBeVisible();
  await page.locator('#tree [data-id=R1]').click();
  await page.locator('#message-list').getByRole('button', { name: 'U7' }).click();
  await expect(page.locator('#status-selection')).toHaveText('U7 XYZ1');
  await page.getByRole('button', { name: /^Warnings/ }).click();
  await expect(page.locator('#message-list li')).toHaveCount(1);
});

test('the Explorer: groups fold, the filter finds, and arrow keys reach the level of a pin', async ({ page }) => {
  await page.goto('/#/blink');
  await ready(page);
  const tree = page.getByRole('treegrid', { name: 'Parts, nets and pins' });
  const group = tree.getByRole('row', { name: /^Pins/ });
  await page.locator('#filter').fill('io8');
  await expect(tree.locator('[data-kind]')).toHaveCount(2); // the LED on it, and the pin
  await page.locator('#filter').fill('');
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(tree.locator('[data-kind=pin]')).toHaveCount(0);
  await group.focus();
  await page.keyboard.press('ArrowRight');
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(pinRow(page, 'GPIO0')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pinRow(page, 'GPIO0')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight'); // into its level
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => window.labwiredViewer.board.level(0))).toBe(0);
  await page.keyboard.press('Escape');
  await expect(pinRow(page, 'GPIO0')).toBeFocused();
});

test('docks change their size with the mouse and with keys, and keep it', async ({ page }) => {
  await page.goto('/#/blue-pill');
  await ready(page);
  const width = () => page.locator('#explorer').evaluate((e) => e.offsetWidth);
  const sash = page.getByRole('separator', { name: 'Width of the explorer' });
  const before = await width();
  const { x, y } = await sash.boundingBox();
  await page.mouse.move(x, y + 200);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 200, { steps: 4 });
  await page.mouse.up();
  expect(await width()).toBeCloseTo(before + 40, -1);
  await sash.focus();
  await page.keyboard.press('ArrowLeft');
  const now = await width();
  expect(now).toBeLessThan(before + 40);
  await expect(sash).toHaveAttribute('aria-valuenow', String(now));
  await page.reload();
  await ready(page);
  expect(await width()).toBe(now);
  await sash.dblclick();
  expect(await width()).toBe(before);
});

test('what was open comes back as a recent project', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#recent')).toBeHidden();
  await page.getByRole('link', { name: /Blue Pill: Blink/ }).click();
  await ready(page);
  await page.locator('#home').click();
  await expect(page.locator('#recent-list a')).toHaveText([/Blue Pill: Blink on an STM32/]);
  await page.locator('#recent-list a').click();
  await expect(page.locator('#project-name')).toHaveText('Blue Pill: Blink on an STM32');
});

test('on a phone the docks are tabs under the board, and all of them can be reached', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/espurna-v2');
  await ready(page);
  const tabs = page.getByRole('tablist', { name: 'Panels' }).getByRole('tab');
  await expect(tabs).toHaveText(['Explorer', 'Selection', 'Instruments', 'Controls', 'Console', 'Oscilloscope', 'Tables', 'Messages']);
  for (const [name, panel] of [['Explorer', '#explorer'], ['Selection', '#panel-selection'], ['Instruments', '#panel-instruments'], ['Controls', '#panel-controls'], ['Console', '#panel-console'], ['Oscilloscope', '#panel-scope'], ['Tables', '#panel-tables'], ['Messages', '#panel-messages']]) {
    await tabs.filter({ hasText: name }).click();
    await expect(page.locator(panel)).toBeVisible();
    const [stage, below] = [await page.locator('#stage').boundingBox(), await page.locator(panel).boundingBox()];
    expect(below.y, `${name} does not cover the board`).toBeGreaterThanOrEqual(stage.y + stage.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Keys and mouse' }).click();
  await expect(page.getByRole('dialog', { name: 'Keys and mouse' })).toBeVisible();
});

test('every button of the page that runs a command names one that exists', async ({ page }) => {
  await page.goto('/#/espurna-v2');
  await ready(page);
  await page.keyboard.press('Control+k');
  const { used, regions } = await page.evaluate(() => ({ used: [...new Set([...document.querySelectorAll('[data-command]')].map((e) => e.dataset.command))], regions: [...document.querySelectorAll('[data-region]')].map((e) => e.dataset.region) }));
  for (const name of used) expect(name).toMatch(/^(file|sim|result|measure|view|select|control|app)\.[a-z-]+$/);
  for (const name of ['toolbar', 'explorer', 'viewport', 'inspector', 'selection', 'instruments', 'controls', 'console', 'oscilloscope', 'tables', 'messages', 'status-bar']) expect(regions).toContain(name);
});

test('window.labwired: the state is as described, and an agent can do what a person does', async ({ page, request, baseURL }) => {
  await page.goto('/');
  expect(stateMistakes(await state(page))).toEqual([]);
  expect((await state(page)).project).toBe(null);
  await expect(page.locator('head link[rel=alternate]')).toHaveAttribute('href', './llms.txt');
  expect(await (await request.get(`${baseURL}/llms.txt`)).text()).toContain('labwired.state()');

  await page.goto('/#/blue-pill');
  await ready(page);
  const run = (id, args) => page.evaluate(([i, a]) => window.labwired.run(i, a), [id, args]);
  await run('select.part', { part: 'R1' });
  await run('sim.run');
  await page.evaluate(() => window.labwired.waitFor({ serial: 'LED ON' }, 30_000));
  await run('result.current-density');
  await run('measure.probe', { pad: 'R1.1', black: 'R1.2' });
  await expect(page.locator('#probe .probe-leads')).toHaveText('Red leadLED, R1 pad 1Black leadLED_A, R1 pad 2');
  await expect(page.getByLabel('Probe, DC')).toHaveText(/^1\.2\d+ V$/, { timeout: 20_000 });
  await expect.poll(async () => (await state(page)).result.highest?.place, { timeout: 20_000 }).toMatch(/^LED/);
  const now = await state(page);
  expect(stateMistakes(now)).toEqual([]);
  expect(now.project).toMatchObject({ title: 'Blue Pill: Blink on an STM32', kind: 'example', chip: 'STM32F103C8', not_simulated: [{ ref: 'J1' }] });
  expect(now.simulation.state).toBe('running');
  expect(now.simulation.chip_ms).toBeGreaterThan(0);
  expect(now.selection).toEqual({ kind: 'part', name: 'R1' });
  expect(now.result).toMatchObject({ id: 'current-density', title: 'Current density', unit: 'A/mm²', highest: { place: expect.stringMatching(/^LED/) } });
  expect(now.readings[0]).toMatchObject({ name: 'Voltmeter 1', unit: 'V', mode: 'dc' });
  const probe = now.readings.find((r) => r.name === 'Probe');
  expect(probe).toMatchObject({ unit: 'V', mode: 'dc', at: 'LED, R1 pad 1 to LED_A, R1 pad 2' });
  expect(probe.value).toBeCloseTo(1.245, 1);
  await expect(run('measure.probe', { pad: 'R99.1' })).rejects.toThrow(/There is no pad "R99\.1"/);
  await expect(run('result.rainbow')).rejects.toThrow(/There is no command/);
});

test('mistakes in a circuit are listed before it runs', async ({ page }) => {
  await openBoard(page, board(
    part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)', 12: 'BLINK' }, { at: [-14, -10], size: 3 }),
    part('D1', 'LED_GREEN', { 2: '+3V3', 1: 'GND' }, { at: [8, -8] }), part('D2', 'LED', { 2: '+3V3', 1: 'BLINK' }, { at: [8, 8] })));
  const said = messages(page, 'checks');
  await expect(said).toHaveText([/^D1 has no resistor in series, from \+3V3 to GND\. Nothing limits the current\..*Put a resistor in series/, /^D2 has no resistor in series/]);
  await showPanel(page, 'Messages');
  await page.locator('#message-list').getByRole('button', { name: 'D1' }).click();
  await expect(page.locator('#status-selection')).toHaveText('D1 LED_GREEN');
});
