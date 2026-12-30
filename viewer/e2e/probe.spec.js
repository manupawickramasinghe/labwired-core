// A probe on the 3D board: voltages, currents, both sides, and what it says when it cannot tell.
import { expect, test } from '@playwright/test';

const part = (ref, value, at, pads, side = 'F') => `(footprint "x:${value}" (layer "${side}.Cu") (at ${at}) (property "Reference" "${ref}") (property "Value" "${value}") ${pads.map(([n, x, net]) => `(pad "${n}" smd rect (at ${x} 0) (size 1.6 1.6) (layers "${side}.Cu") (net "${net}"))`).join(' ')})`;
// 5 V over R1 + R2 = 2 + 3 ohm: 1 A, 3 V in the middle. 70 x 30 mm, its middle at 125, 100
const BOARD = `(kicad_pcb (version 20260206) (general (thickness 1.6)) (title_block (title "Divider")) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
  (gr_rect (start 90 85) (end 160 115) (layer "Edge.Cuts") (stroke (width 0.1)))
  ${part('J1', 'plug', '96 100', [['1', 0, 'IN'], ['2', -4, 'GND']])}
  ${part('R1', '2', '110 100', [['1', 0, 'IN'], ['2', 5, 'MID']])}
  ${part('R2', '3', '140 100', [['1', 0, 'MID'], ['2', 5, 'GND']])}
  ${part('U7', 'XYZ1', '110 90', [['1', 0, 'ALONE'], ['2', 8, 'ALONE']])}
  ${part('U1', 'ESP32-C3 SuperMini', '120 110', [['2', 0, 'GND'], ['3', 4, '+3V3']])}
  ${part('R3', '10k', '135 110', [['1', 0, '+3V3'], ['2', 4, 'GND']])}
  (segment (start 96 100) (end 110 100) (width 1) (layer "F.Cu") (net "IN"))
  (segment (start 115 100) (end 140 100) (width 1) (layer "F.Cu") (net "MID"))
  (segment (start 110 90) (end 118 90) (width 1) (layer "F.Cu") (net "ALONE"))
  (via (at 128 100) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net "MID"))
  (segment (start 128 100) (end 128 92) (width 2) (layer "B.Cu") (net "MID")))`;

/** Where a place of the file is on the page. y counts from the middle of the board, as in the scene */
const spot = (page, x, y, front = true) => page.evaluate(([x, y, front]) => {
  const { scene, board } = window.labwiredViewer;
  const p = scene.project([(x - 125) / 1000, front ? board.model.board_mm[2] / 1000 : 0, (y - 100) / 1000]);
  const box = scene.canvas.getBoundingClientRect();
  return { x: box.x + p.x, y: box.y + p.y };
}, [x, y, front]);
const touch = async (page, x, y, { front, shift } = {}) => {
  const at = await spot(page, x, y, front);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  if (shift) await page.keyboard.up('Shift');
};

test('voltage and current of a pad, a track and the other side', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'divider.kicad_pcb', mimeType: '', buffer: Buffer.from(BOARD) });
  const text = page.getByLabel('Circuit', { exact: true });
  await text.fill((await text.inputValue()).replace(/\.end$/, 'V5 IN 0 5'));
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });

  await page.getByRole('button', { name: 'Probe', exact: true }).click();
  const [leads, note] = [page.locator('#probe .probe-leads'), page.locator('#probe .hint[role=status]')];
  const [volts, ac, current, density] = ['DC', 'AC, RMS', 'Current, RMS', 'Density'].map((name) => page.getByLabel(`Probe, ${name}`, { exact: true }));
  await touch(page, 120, 100);
  await expect(leads).toHaveText('Red leadMID, Track, 1.00 mm wideBlack leadBoard ground');
  await expect(note).toHaveText('Run the program to measure.');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(volts).toHaveText('3.000 V', { timeout: 30_000 });
  await expect(ac).toHaveText('0.00 V');
  await expect(current).toHaveText('1.000 A');
  await expect(density).toHaveText('29 A/mm²'); // 1 A / (1 mm x 0.035 mm)

  // the pad of R1, against the middle: 2 V over 2 ohm
  await touch(page, 110.3, 100);
  await expect(leads).toContainText('IN, R1 pad 1');
  await touch(page, 122, 100, { shift: true });
  await expect(leads).toContainText('Black leadMID, Track');
  await expect(volts).toHaveText('2.000 V');
  await expect(current).toHaveText('1.000 A');
  await page.getByRole('button', { name: 'Add to the instruments' }).click();
  await expect(page.getByLabel('Voltmeter 2 reading')).toHaveText('2.000 V');
  await page.screenshot({ path: process.env.SHOT ?? test.info().outputPath('probe.png') });

  // the label under the pointer
  const over = await spot(page, 125, 100);
  await page.mouse.move(over.x, over.y);
  await expect(page.locator('#part')).toHaveText('MID: Track, 1.00 mm wide, 3.000 V');

  // turning the board is no click
  await page.mouse.down();
  await page.mouse.move(over.x + 40, over.y);
  await page.mouse.up();
  await expect(leads).toContainText('IN, R1 pad 1');

  await page.getByRole('button', { name: 'Remove the leads', exact: true }).click();
  await expect(leads).toHaveText('Red leadClick on the boardBlack leadBoard ground');
  await touch(page, 114, 90);
  await expect(note).toHaveText('Nothing on this net is simulated: U7 has no model.');
  await touch(page, 100, 110);
  await expect(note).toHaveText('There is no copper at this place.');
  await page.waitForTimeout(1500); // the numbers are drawn again meanwhile
  await expect(note).toHaveText('There is no copper at this place.');

  await page.getByRole('button', { name: 'Turn over' }).click();
  await touch(page, 128, 94, { front: false });
  await expect(leads).toContainText('MID, Track, 2.00 mm wide');
  await expect(volts).toHaveText('3.000 V');
  await expect(current).toHaveText('0.00 A'); // it leads nowhere

  await page.keyboard.press('Escape');
  await expect(page.locator('#probe')).toBeHidden();
  expect(problems).toEqual([]);
});

test('on mains the label says so: its average is 0 V', async ({ page }) => {
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'mains.kicad_pcb', mimeType: '', buffer: Buffer.from(BOARD) });
  const text = page.getByLabel('Circuit', { exact: true });
  await text.fill((await text.inputValue()).replace(/\.end$/, 'V5 IN 0 SIN(0 325.27 50)'));
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });
  await page.getByLabel('Speed').selectOption('full');
  await page.getByRole('button', { name: 'Run' }).click();
  await page.keyboard.press('p');
  const over = await spot(page, 103, 100);
  await expect(async () => {
    await page.mouse.move(over.x + 1, over.y);
    await page.mouse.move(over.x, over.y);
    await expect(page.locator('#part')).toHaveText(/^IN: Track, 1\.00 mm wide, .* DC and 2(29|30)\.\d V AC$/, { timeout: 500 });
  }).toPass({ timeout: 40_000 });
});

test('a CAD model has header pins to touch, and no tracks', async ({ page }) => {
  await page.goto('/');
  await page.locator('#file').setInputFiles({ name: 'pin.cir', mimeType: '', buffer: Buffer.from('* pin\nV1 3V3 0 3.3\nR1 3V3 GPIO5 1k\nR2 GPIO5 0 2k\n') });
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });
  await expect(page.locator('#project-name')).toHaveText('pin.cir');
  await page.keyboard.press('p');
  const pin = await page.evaluate(() => {
    const { scene, board } = window.labwiredViewer;
    const box = scene.canvas.getBoundingClientRect();
    const [io5, io7] = ['IO5', 'IO7'].map((name) => { const p = scene.pinOnScreen(board.model.pins.find((q) => q.name === name)); return [box.x + p.x, box.y + p.y]; });
    const middle = scene.project([0, board.model.board_mm[2] / 1000, 0.002]);
    return { io5, io7, middle: [box.x + middle.x, box.y + middle.y] };
  });
  await page.mouse.click(...pin.io5);
  await expect(page.locator('#probe .probe-leads')).toContainText('Pin IO5');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByLabel('Probe, DC')).toHaveText('2.200 V', { timeout: 30_000 });
  await page.mouse.click(...pin.io7);
  await expect(page.locator('#probe .hint[role=status]')).toHaveText('Nothing of the circuit is connected to this pin.');
  await page.mouse.click(...pin.middle);
  await expect(page.locator('#probe .hint[role=status]')).toContainText('This 3D model has no copper data.');
});
