// Every board of the catalogue on the bench, and the way from one to another.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { rangeOf, rgbOf } from '../src/result-range.js';
import { chooseResult, pinRow, resultState, showPanel, whyNotResult } from './helpers.js';

const { models } = JSON.parse(readFileSync(new URL('../../models3d/models.json', import.meta.url)));
const ready = (page) => expect(page.locator('html[data-ready=true]')).toBeAttached({ timeout: 40_000 });
let problems;
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver/.test(m.text()) && problems.push(m.text()));
});
test.afterEach(() => expect(problems).toEqual([]));

test('each board opens from its card with its own pins, names and 3D model', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.locator('#boards .card')).toHaveCount(models.length);
  for (const model of models) {
    await page.locator('#boards').getByRole('link', { name: model.title }).click();
    await expect(page.locator('#title')).toHaveText(model.title);
    await ready(page);
    const gpios = new Set([...model.pins, ...Object.values(model.parts)].map((p) => p.gpio).concat(model.gpios).filter((g) => g !== undefined));
    await expect(page.locator('#tree [data-kind=pin]')).toHaveCount(gpios.size);
    await expect(page.locator('#labels .tag')).toHaveCount(model.pins.length);
    await expect(page.locator('#run')).toBeDisabled();
    const shown = await page.evaluate(() => {
      const { scene, board } = window.labwiredViewer;
      let boards = 0;
      scene.scene.traverse((o) => { if (o.userData.name === board.model.parts.chip.name + ', ic') boards += 1; });
      return { same: scene.board === board, boards, chip: board.model.parts.chip.name };
    });
    expect(shown, model.id).toEqual({ same: true, boards: 1, chip: model.parts.chip.name });
    const gpio = [...gpios][0];
    await pinRow(page, `GPIO${gpio}`).getByLabel('High').check();
    expect(await page.evaluate((g) => window.labwiredViewer.board.level(g), gpio)).toBe(1);
    await page.locator('#home').click();
  }
});

test('changing boards many times does not pile up memory on the graphics card', async ({ page }) => {
  await page.goto(`/#/board/${models[0].id}`);
  await ready(page);
  const memory = () => page.evaluate(() => {
    const { scene } = window.labwiredViewer;
    scene.renderer.render(scene.scene, scene.camera); // a slow machine may not have drawn this board yet
    return { ...scene.renderer.info.memory };
  });
  const visit = async (id) => {
    await page.evaluate((h) => (location.hash = h), `#/board/${id}`);
    await expect(page.locator('#title')).toHaveText(models.find((m) => m.id === id).title);
    await ready(page);
    await memory(); // drawn at least once
  };
  await visit(models[1].id);
  const first = await memory();
  for (let i = 0; i < 3; i++) {
    await visit(models[0].id);
    await visit(models[1].id);
  }
  expect(await memory()).toEqual(first);
});

test('the last board asked for wins, however fast they are chosen, and a program brings its own board', async ({ page }) => {
  await page.goto(`/#/board/${models[1].id}`);
  await ready(page);
  await page.evaluate((ids) => ids.forEach((id) => (location.hash = `#/board/${id}`)), models.map((m) => m.id));
  await page.evaluate(() => (location.hash = '#/blink'));
  await expect(page.locator('#title')).toHaveText('ESP32-C3 SuperMini');
  await ready(page);
  expect(await page.evaluate(() => window.labwiredViewer.scene.board.model.id)).toBe('esp32-c3-supermini');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('LED ON', { timeout: 30_000 });
});

test('the ESPurna project runs on its own board, whose LEDs shine from the lower side', async ({ page }) => {
  await page.goto('/#/espurna-v2');
  await ready(page);
  await expect(page.locator('#title')).toHaveText('ESPurna-H v2.0');
  await expect(page.getByRole('button', { name: 'Pin names' })).toBeDisabled(); // it has no header
  await expect(pinRow(page, 'GPIO10')).toContainText('K1 SRD-05VDC-SL-C relay');

  // light around the blue LED, from below: brighter once GPIO8 is low
  await page.getByRole('button', { name: 'Turn over' }).click();
  const blue = () => page.evaluate(async () => {
    const { scene } = window.labwiredViewer;
    scene.draw();
    await new Promise((done) => (scene.onDraw = done));
    const { x, y } = scene.ledOnScreen('led_user');
    const c = Object.assign(document.createElement('canvas'), { width: 61, height: 61 });
    const g = c.getContext('2d');
    const k = scene.canvas.width / scene.canvas.clientWidth;
    scene.renderer.render(scene.scene, scene.camera); // the picture is only there right after drawing
    g.drawImage(scene.canvas, x * k - 30, y * k - 30, 61, 61, 0, 0, 61, 61);
    const d = g.getImageData(0, 0, 61, 61).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i + 2];
    return sum / 61 / 61;
  });
  const dark = await blue();
  await page.evaluate(() => window.labwiredViewer.board.setLevel(8, 0));
  expect(await blue()).toBeGreaterThan(dark + 8);

  await page.getByRole('button', { name: 'Turn over' }).click(); // and back
  expect(await page.evaluate(() => window.labwiredViewer.scene.camera.position.y)).toBeGreaterThan(0);
});

test('the heat view colours the parts with a known temperature, follows it, and goes away again', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/#/blink');
  await ready(page);
  expect(await whyNotResult(page, 'Temperature of the parts')).toContain('no circuit'); // nothing to show there
  await page.evaluate(() => (location.hash = '#/espurna-v2'));
  await expect(page.locator('#title')).toHaveText('ESPurna-H v2.0');
  await ready(page);
  const colour = (part) => page.evaluate((start) => {
    let found;
    window.labwiredViewer.scene.model.traverse((o) => { if (o.isMesh && o.userData.name.startsWith(start)) found ??= '#' + o.material.color.getHexString(); });
    return found;
  }, part);
  const before = await Promise.all(['K1 ', 'U1 ', 'U5 '].map(colour));
  await chooseResult(page, 'Temperature of the parts');
  await expect(page.locator('#stage .legend')).toBeVisible();
  const grey = await colour('U1 '); // the supply module is not worked out
  expect(await colour('U5 ')).toBe(grey); // and Espressif gives no figure for the chip
  const cool = await colour('K1 ');
  expect(cool).not.toBe(grey);

  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.locator('#serial')).toContainText('relay=0', { timeout: 120_000 });
  await showPanel(page, 'Controls');
  await page.getByRole('button', { name: 'Press the wall button' }).click();
  await expect.poll(() => colour('K1 '), { timeout: 20_000 }).not.toBe(cool);
  expect(await colour('U1 ')).toBe(grey);
  // the relay on the screen has the colour of the legend at 50 °C, near enough to compare by eye
  const { low, high, highest } = await resultState(page);
  expect(highest.value).toBeCloseTo(50.2, 0);
  const want = rgbOf(rangeOf({ low, high, scale: 'warm', unit: '°C' }), highest.value);
  const off = await page.evaluate(() => {
    const { scene } = window.labwiredViewer;
    scene.resetView();
    scene.renderer.render(scene.scene, scene.camera);
    const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    const at = scene.project([-0.0059, 0.0172, 0.0135]); // the middle of the relay's lid
    const k = scene.canvas.width / scene.canvas.clientWidth;
    g.drawImage(scene.canvas, at.x * k, at.y * k, 1, 1, 0, 0, 1, 1);
    const seen = [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
    return { part: scene.partAt(at.x, at.y), seen };
  });
  expect(off.part).toBe('K1 SRD-05VDC-SL-C relay');
  for (const i of [0, 1, 2]) expect(Math.abs(off.seen[i] - want[i]), JSON.stringify(off)).toBeLessThan(40);

  await chooseResult(page, 'None');
  await expect(page.locator('#stage .legend')).toBeHidden();
  expect(await Promise.all(['K1 ', 'U1 ', 'U5 '].map(colour))).toEqual(before);
});
