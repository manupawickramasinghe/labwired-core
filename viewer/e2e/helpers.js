// What more than one page test needs.

/** Mean colour of the board around an LED (a 61 px square), which its light falls on. */
export const ledColour = (page, key) => page.evaluate(async (key) => {
  const { scene } = window.labwiredViewer;
  const { x, y } = scene.ledOnScreen(key);
  scene.renderer.render(scene.scene, scene.camera); // the buffer is only readable right after drawing
  const c = Object.assign(document.createElement('canvas'), { width: scene.canvas.width, height: scene.canvas.height });
  const g = c.getContext('2d');
  g.drawImage(scene.canvas, 0, 0);
  const r = devicePixelRatio, d = g.getImageData(x * r - 30, y * r - 30, 61, 61).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
  return sum.map((s) => Math.round(s / (d.length / 4)));
}, key);

/** A small KiCad board, 40 x 30 mm. at: [x, y] in mm from its middle; nets: { pad: net }. A pad with a word for a number has that name too */
export const part = (ref, value, nets, { at = [0, 0], size = 1, footprint = 'x', side = 'F' } = {}) => `(footprint "x:${footprint}" (layer "${side}.Cu") (at ${100 + at[0]} ${100 + at[1]}) (property "Reference" "${ref}") (property "Value" "${value}")
  ${Object.entries(nets).map(([n, net], i) => `(pad "${n}" smd rect (at ${i * size} 0) (size ${size} ${size}) (layers "${side}.Cu") (net "${net}")${/^[A-Z]/.test(n) ? ` (pinfunction "${n}")` : ''})`).join(' ')})`;
export const board = (...parts) => ({ name: 'small.kicad_pcb', mimeType: '', buffer: Buffer.from(`(kicad_pcb (version 20260206) (title_block (title "Small board"))
  (gr_rect (start 80 85) (end 120 115) (layer "Edge.Cuts") (stroke (width 0.1))) ${parts.join('\n')})`) });

/** Open the board, take its circuit as it is, and wait for its 3D model */
export async function openBoard(page, ...files) {
  await page.goto('/');
  await page.locator('#file').setInputFiles(files);
  await page.getByRole('button', { name: 'Use this circuit' }).click();
  await page.locator('html[data-ready=true]').waitFor({ state: 'attached', timeout: 40_000 });
}

/** Brings a panel to the front: 'Selection', 'Instruments', 'Controls', 'Console', 'Oscilloscope' or 'Messages' */
export const showPanel = (page, name) => page.getByRole('tab', { name }).filter({ visible: true }).click();

/** The one choice of what the board shows. name: 'None', 'Heat flow', ... */
export async function chooseResult(page, name) {
  await page.locator('#result-choice').click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}
/** Can this project show it? Then null, else the reason */
export async function whyNotResult(page, name) {
  await page.locator('#result-choice').click();
  const item = page.getByRole('menuitemradio', { name, exact: true });
  const why = (await item.getAttribute('aria-disabled')) ? await item.getAttribute('title') : null;
  await page.keyboard.press('Escape');
  return why;
}

/** The row of a pin in the Explorer, by its name on the board or on the chip */
export const pinRow = (page, name) => page.locator(`#tree [data-kind=pin]:is([data-pin="${name}"], [data-id="${name}"])`);
/** Texts of the list of messages, from one source or from all */
export const messages = (page, source) => page.locator(`#message-list li${source ? `[data-source=${source}]` : ''} .text`);

export async function editCircuit(page) {
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Edit circuit' }).click();
}

/** What the title of the result and its legend say: { title, sub, note, unit, ticks }, or null while nothing is shown */
export const shownResult = (page) => page.evaluate(() => {
  const [title, legend] = ['.result-title', '.legend'].map((c) => document.querySelector(`#stage ${c}`));
  if (title.hidden) return null;
  const [name, sub, note] = title.children;
  return { title: name.textContent, sub: sub.textContent, note: note.textContent, legend: !legend.hidden, unit: legend.querySelector('.legend-unit').textContent, ticks: [...legend.querySelectorAll('.legend-ticks span')].map((t) => t.textContent) };
});
/** The result with its numbers, see results.state() */
export const resultState = (page) => page.evaluate(() => window.labwiredViewer.bench.results.state());
