// Every board of the catalogue on the bench, and the way from one to another.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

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
    await expect(page.locator('#pins fieldset')).toHaveCount(gpios.size);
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
    await page.locator('#pins fieldset').filter({ has: page.locator('legend', { hasText: new RegExp(`^GPIO${gpio}$`) }) }).getByLabel('High').check();
    expect(await page.evaluate((g) => window.labwiredViewer.board.level(g), gpio)).toBe(1);
    await page.locator('#home').click();
  }
});

test('changing boards many times does not pile up memory on the graphics card', async ({ page }) => {
  await page.goto(`/#/board/${models[0].id}`);
  await ready(page);
  const memory = () => page.evaluate(() => ({ ...window.labwiredViewer.scene.renderer.info.memory }));
  const visit = async (id) => {
    await page.evaluate((h) => (location.hash = h), `#/board/${id}`);
    await expect(page.locator('#title')).toHaveText(models.find((m) => m.id === id).title);
    await ready(page);
    await page.waitForTimeout(150); // one drawing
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
  await expect(page.locator('#names')).toBeHidden(); // it has no header
  await expect(page.locator('fieldset', { hasText: 'GPIO10' })).toContainText('K1 SRD-05VDC-SL-C relay');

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
