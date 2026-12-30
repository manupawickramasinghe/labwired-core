// The parts of an own KiCad board in 3D: CAD models, packages from the pads, and what the view can do with them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { board, openBoard, part } from './helpers.js';

const strip = fileURLToPath(new URL('../projects/rgb-strip/board.kicad_pcb', import.meta.url));
const scene = (page, read) => page.evaluate(read);
const sources = (page) => scene(page, () => Object.fromEntries(window.labwiredViewer.scene.model.userData.sources.map(({ ref, how, model }) => [ref, model ?? how])));

test('a board gets the CAD models of its parts, each file once', async ({ page }) => {
  const [asked, problems] = [[], []];
  page.on('request', (r) => r.url().endsWith('.glb') && asked.push(r.url().replace(/.*\/|-[\w-]{8}\.glb$/g, '')));
  page.on('pageerror', (e) => problems.push(e.message));
  await openBoard(page, strip);
  const found = await sources(page);
  expect(found).toMatchObject({ U1: 'ESP32-C3-SuperMini', D1: 'LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', D8: 'LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', R1: 'R_0805_2012Metric' });
  expect(asked.filter((name) => /WS2812B/.test(name))).toHaveLength(1);
  expect(asked.length).toBeLessThan(8); // and none that this board does not need
  const names = await scene(page, () => { const all = []; window.labwiredViewer.scene.model.traverse((o) => o.isMesh && all.push(o.userData.name)); return all; });
  for (const name of ['Board, front', 'D1 WS2812B, led', 'D1 WS2812B, part', 'D1 WS2812B, lead', 'R1 330, mark', 'R1 330, part']) expect(names).toContain(name);
  await expect(page.locator('#credit')).toContainText('KiCad libraries, CC BY-SA 4.0');
  expect(problems).toEqual([]);
});

test('without the files of the models, the board shows packages from its pads', async ({ page }) => {
  await page.route('**/*.glb', (route) => route.abort());
  await openBoard(page, strip);
  expect(new Set(Object.values(await sources(page)))).toEqual(new Set(['built']));
  expect(await scene(page, () => window.labwiredViewer.board.leds.length)).toBe(8); // which can still be lit
});

test('views, fit, selection, axes and scale', async ({ page }) => {
  await openBoard(page, board(
    part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 6: 'unconnected-(U1-IO2-Pad6)', 9: 'unconnected-(U1-IO5-Pad9)' }, { at: [-14, -8], size: 3 }),
    part('R1', '10k', { 1: '+3V3', 2: 'GND' }, { at: [6, 6], size: 3 }), part('R2', '10k', { 1: '+3V3', 2: 'GND' }, { at: [6, 6], size: 3, side: 'B' })));
  const see = () => scene(page, () => {
    const { scene: s } = window.labwiredViewer;
    const corners = [[-20, -15], [20, -15], [20, 15], [-20, 15]].map(([x, y]) => s.project([x / 1000, 0.0008, y / 1000]));
    const [w, h] = [s.canvas.clientWidth, s.canvas.clientHeight];
    return { inside: corners.every(({ x, y }) => x > 0 && x < w && y > 0 && y < h), wide: (Math.max(...corners.map((c) => c.x)) - Math.min(...corners.map((c) => c.x))) / w, high: (Math.max(...corners.map((c) => c.y)) - Math.min(...corners.map((c) => c.y))) / h, right: corners[1].x > corners[0].x, axes: Object.fromEntries(s.axes().map((a) => [a.name, a.to.map((v) => Math.round(v) + 0)])), scale: s.scale(100), up: s.camera.position.y > 0 };
  });
  for (const view of ['top', 'bottom', 'three-quarter']) {
    await page.evaluate((v) => window.labwiredViewer.scene.view(v), view);
    const seen = await see();
    expect(seen.inside, view).toBe(true);
    expect(Math.max(seen.wide, seen.high), `${view} fills the picture`).toBeGreaterThan(0.75);
    expect(seen.up).toBe(view !== 'bottom');
    if (view === 'top') {
      expect(seen.axes).toEqual({ x: [1, 0], y: [0, -1], z: [0, 0] });
      // 40 mm of board, measured against the scale
      const pixels = await scene(page, () => { const { scene: s } = window.labwiredViewer; return s.project([0.02, 0.0016, 0]).x - s.project([-0.02, 0.0016, 0]).x; });
      expect((pixels / seen.scale.pixels) * seen.scale.mm / 40).toBeCloseTo(1, 1);
      expect(seen.scale.pixels).toBeLessThanOrEqual(100);
    }
    if (view === 'bottom') expect(seen.right).toBe(false); // turned over like a page
  }
  await page.evaluate(() => { const { scene: s } = window.labwiredViewer; s.camera.position.multiplyScalar(3); s.controls.update(); s.fit(); });
  expect((await see()).inside).toBe(true);
  const select = (ref) => page.evaluate((r) => { const { scene: s } = window.labwiredViewer; const before = s.scene.children.length; const found = s.select(r); return { found, more: s.scene.children.length - before, selected: s.selected }; }, ref);
  expect(await select('R1')).toMatchObject({ found: true, selected: 'R1' });
  expect(await select('R99')).toMatchObject({ found: false, selected: null });
  expect(await select(null)).toMatchObject({ found: true, more: 0, selected: null });
  await expect(page.evaluate(() => window.labwiredViewer.scene.view('inside'))).rejects.toThrow('There is no view "inside"');
});

test('the cross of axes and the scale follow the view', async ({ page }) => {
  await openBoard(page, strip);
  // the page may not have them yet, so they are put there as it would do it
  const source = readFileSync(new URL('../src/view-aids.js', import.meta.url), 'utf8').replace(/^export /gm, '');
  await page.evaluate(`{ ${source}; window.takeAway = mountViewAids(document.getElementById('view').parentElement, window.labwiredViewer.scene); }`);
  const letters = () => page.locator('.view-axes text').evaluateAll((all) => Object.fromEntries(all.map((t) => [t.textContent, [Number(t.getAttribute('x')), Number(t.getAttribute('y'))].map((v) => Math.round(v) + 0)])));
  const look = async (view) => { await page.evaluate((v) => new Promise((done) => { const { scene: s } = window.labwiredViewer; const stop = s.watch(() => { stop(); done(); }); s.view(v); }), view); return letters(); };
  expect((await look('top')).X).toEqual([30, 0]);
  expect((await look('bottom')).X).toEqual([-30, 0]);
  const scale = page.locator('.view-scale');
  await expect(scale).toHaveText(/^(1|2|5|10|20) mm$/);
  const [far, wide] = [parseFloat(await scale.textContent()), (await scale.boundingBox()).width];
  expect(wide).toBeGreaterThan(40);
  await page.evaluate(() => { const { scene: s } = window.labwiredViewer; s.camera.position.sub(s.controls.target).multiplyScalar(0.2).add(s.controls.target); s.controls.update(); });
  await expect.poll(async () => parseFloat(await scale.textContent())).toBeLessThan(far);
  await page.evaluate(() => window.takeAway());
  await expect(page.locator('.view-axes, .view-scale')).toHaveCount(0);
});

test('opening own boards again and again does not pile up memory on the graphics card', async ({ page }) => {
  const files = [strip, board(part('U1', 'ESP32-C3 SuperMini', { 2: 'GND', 3: '+3V3', 9: 'unconnected-(U1-IO5-Pad9)' }), part('R1', '10k', { 1: '+3V3', 2: 'GND' }, { at: [6, 6] }))];
  const memory = async (file) => {
    await page.locator('#file').setInputFiles(file);
    await page.getByRole('button', { name: 'Use this circuit' }).click();
    await page.waitForFunction((n) => { const { scene: s } = window.labwiredViewer; return s.model?.userData.sources?.length === n && document.documentElement.dataset.ready === 'true'; }, file === strip ? 11 : 2);
    return page.evaluate(() => { const { scene: s } = window.labwiredViewer; s.renderer.render(s.scene, s.camera); return { ...s.renderer.info.memory }; });
  };
  await page.goto('/');
  await memory(files[1]);
  const first = await memory(files[0]);
  for (let i = 0; i < 2; i++) { await memory(files[1]); expect(await memory(files[0])).toEqual(first); }
});
