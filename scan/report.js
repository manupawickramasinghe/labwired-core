// The report for people: one HTML file with everything inside. It opens without this program and without a network. Everything that
// comes from a board is text of a stranger, so all of it goes through safe(), and the page may load and run nothing.
import { withUnit } from '../viewer/src/waves.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const safe = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const fixed = (v) => Number(v.toFixed(2));
const short = (value, unit) => withUnit(Number(value.toPrecision(3)), unit).replace(/(\.\d*?)0+(?= )/, '$1').replace(/\.(?= )/, '');

// The colours of the viewer, src/css/tokens.css. State is never told by colour alone: each has its word
const STYLE = `
:root{color-scheme:light dark;--back:#f4f5f7;--card:#fff;--line:#d5dae1;--text:#1b1f24;--less:#56606d;--bad:#b3261e;--bad-soft:#fbeae9;--warn:#8a5a00;--warn-soft:#fdf3df;--open:#3b5b92;--open-soft:#e9eff9;--part:#c9d0da}
@media (prefers-color-scheme:dark){:root{--back:#15181c;--card:#1f242a;--line:#343b45;--text:#e6e9ed;--less:#aab3be;--bad:#ff8a80;--bad-soft:#3a2221;--warn:#f0b849;--warn-soft:#352b19;--open:#8fb4ff;--open-soft:#1f2b40;--part:#3a434e}}
*{box-sizing:border-box}body{margin:0;background:var(--back);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1040px;margin:0 auto;padding:24px 16px 64px}h1{font-size:28px;line-height:1.2;margin:0 0 4px}h2{font-size:20px;margin:40px 0 12px}h3{font-size:17px;line-height:1.35;margin:0}
p{margin:8px 0}.less{color:var(--less)}.small{font-size:14px}code{font:13px ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere}
.verdict{border:1px solid var(--line);border-left:6px solid var(--open);background:var(--open-soft);border-radius:8px;padding:16px 20px;margin:20px 0}.verdict.bad{border-left-color:var(--bad);background:var(--bad-soft)}
.verdict strong{display:block;font-size:22px;line-height:1.3}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px 20px;margin:12px 0}.card.bad{border-left:6px solid var(--bad)}.card.warn{border-left:6px solid var(--warn)}
.tag{display:inline-block;font-size:13px;font-weight:600;border-radius:4px;padding:1px 8px;margin-right:8px}.tag.bad{color:var(--bad);background:var(--bad-soft)}.tag.warn{color:var(--warn);background:var(--warn-soft)}.tag.open{color:var(--open);background:var(--open-soft)}
.where{font-weight:600}dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:12px 0 0}dt{color:var(--less)}dd{margin:0;overflow-wrap:anywhere}
.pictures{display:flex;flex-wrap:wrap;gap:16px;margin-top:16px}figure{margin:0;flex:1 1 280px;min-width:0;max-width:360px}figcaption{font-size:14px;color:var(--less);margin-top:4px}
img,svg{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:6px;background:var(--card)}.wide{flex-basis:440px;max-width:560px}a{color:var(--open)}
ul{margin:8px 0;padding-left:20px}li{margin:6px 0;overflow-wrap:anywhere}details{margin:12px 0}summary{cursor:pointer;font-weight:600}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 12px 6px 0;border-bottom:1px solid var(--line);vertical-align:top}td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.board{fill:var(--back);stroke:var(--less)}.hole{fill:var(--card);stroke:var(--less)}.other{fill:var(--part)}.mark{fill:var(--bad);fill-opacity:.35;stroke:var(--bad)}.name{fill:var(--text);font:600 12px system-ui,sans-serif;paint-order:stroke;stroke:var(--card);stroke-width:3px}
.axis{stroke:var(--line)}.wave{fill:none;stroke:var(--open);stroke-width:2}.limit{stroke:var(--bad);stroke-width:1.5;stroke-dasharray:6 4}.said{fill:var(--less);font:12px system-ui,sans-serif}.said.bad{fill:var(--bad);font-weight:600}
@media print{body{background:#fff}.card,.verdict{break-inside:avoid}details>*{display:block}}@media (max-width:560px){dl{grid-template-columns:1fr;gap:0}dd{margin-bottom:8px}h1{font-size:24px}}
`;

/** 4 round values from low to high */
function marks(low, high) {
  const step = (high - low) / 4 || 1;
  const round = 10 ** Math.floor(Math.log10(step));
  const size = [1, 2, 5, 10].map((n) => n * round).find((s) => s >= step);
  return Array.from({ length: 7 }, (_, i) => (Math.ceil(low / size) + i) * size).filter((v) => v <= high + 1e-9);
}

/** wave: { t: [s], v: [], limit, unit, what } -> an SVG with the moment of the fault, or '' if there is nothing to draw */
export function waveOf(wave) {
  if (!wave || wave.t.length < 2) return '';
  const { t, v, limit, unit, what } = wave;
  const [w, h, left, right, top, foot] = [560, 220, 62, 12, 14, 30];
  const [t0, t1] = [t[0], t.at(-1)];
  let [low, high] = [Math.min(0, limit, ...v), Math.max(0, limit, ...v)];
  high += (high - low) * 0.06 || 1;
  const x = (s) => fixed(left + ((s - t0) / (t1 - t0 || 1)) * (w - left - right));
  const y = (a) => fixed(top + ((high - a) / (high - low)) * (h - top - foot));
  const most = v.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  const name = `${what} over time. It goes to ${short(most, unit)}, and its limit is ${short(limit, unit)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${safe(name)}">${
    marks(low, high).map((a) => `<line class="axis" x1="${left}" x2="${w - right}" y1="${y(a)}" y2="${y(a)}"/><text class="said" x="${left - 6}" y="${y(a) + 4}" text-anchor="end">${safe(short(a, unit))}</text>`).join('')}${
    [t0, (t0 + t1) / 2, t1].map((s, i) => `<text class="said" x="${x(s)}" y="${h - 8}" text-anchor="${['start', 'middle', 'end'][i]}">${(s * 1000).toFixed(2)} ms</text>`).join('')
  }<line class="limit" x1="${left}" x2="${w - right}" y1="${y(limit)}" y2="${y(limit)}"/><text class="said bad" x="${w - right}" y="${y(limit) - 5}" text-anchor="end">Limit ${safe(short(limit, unit))}</text><polyline class="wave" points="${t.map((s, i) => `${x(s)},${y(v[i])}`).join(' ')}"/></svg>`;
}

/** curve: { antenna, label, ghz: [], s11_db: [], least_return_loss_db, min_return_loss_db, resonant_ghz } -> inline SVG of |S11| in dB vs GHz, or '' */
export function rfChartOf(curve) {
  if (!curve || !Array.isArray(curve.ghz) || !Array.isArray(curve.s11_db) || curve.ghz.length < 2 || curve.ghz.length !== curve.s11_db.length) return '';
  const { ghz, s11_db: s11, least_return_loss_db: leastRl, antenna, label, resonant_ghz: resGhz, min_return_loss_db: minRl } = curve;
  const [w, h, left, right, top, foot] = [560, 220, 62, 16, 16, 30];
  const [f0, f1] = [ghz[0], ghz.at(-1)];
  const limitDb = typeof leastRl === 'number' && Number.isFinite(leastRl) && leastRl > 0 ? -leastRl : null;
  const low = Math.min(-25, limitDb === null ? 0 : limitDb - 5, ...s11) - 2;
  const high = Math.max(0, ...s11);
  const x = (f) => fixed(left + ((f - f0) / (f1 - f0 || 1)) * (w - left - right));
  const y = (db) => fixed(top + ((high - db) / (high - low || 1)) * (h - top - foot));
  const about = `${label || antenna || 'Antenna'} S11 return loss from ${f0} to ${f1} GHz${minRl == null ? '' : `, minimum return loss ${fixed(minRl)} dB`}${resGhz == null ? '' : `, dip at ${fixed(resGhz)} GHz`}`;
  const ticks = [f0, (f0 + f1) / 2, f1];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${safe(about)}">${
    marks(low, high).map((db) => `<line class="axis" x1="${left}" x2="${w - right}" y1="${y(db)}" y2="${y(db)}"/><text class="said" x="${left - 6}" y="${y(db) + 4}" text-anchor="end">${safe(`${Number(db.toFixed(1))} dB`)}</text>`).join('')}${
    ticks.map((f, i) => `<text class="said" x="${x(f)}" y="${h - 8}" text-anchor="${['start', 'middle', 'end'][i]}">${safe(`${Number(f.toFixed(2))} GHz`)}</text>`).join('')}${
    limitDb === null ? '' : `<line class="limit" x1="${left}" x2="${w - right}" y1="${y(limitDb)}" y2="${y(limitDb)}"/><text class="said bad" x="${w - right}" y="${y(limitDb) - 5}" text-anchor="end">Limit ${safe(`${Number(limitDb.toFixed(1))} dB`)}</text>`
  }<polyline class="wave" points="${ghz.map((f, i) => `${x(f)},${y(s11[i])}`).join(' ')}"/></svg>`;
}

/** shape: from readShape(), or null. refs: parts to mark -> an SVG of the side with most of them, or '' if none is on the board */
export function whereOf(shape, refs) {
  const found = shape?.parts.filter((p) => refs.includes(p.ref)) ?? [];
  if (!found.length) return '';
  const back = found.filter((p) => p.side === 'back').length > found.length / 2;
  const [w, room] = [360, 8];
  const scale = (w - 2 * room) / shape.width;
  const h = fixed(shape.height * scale + 2 * room);
  const at = ([x, y]) => [fixed(w / 2 + (back ? -1 : 1) * x * scale), fixed(h / 2 + y * scale)];
  const path = (points) => `M${points.map((p) => at(p).join(' ')).join('L')}Z`;
  const box = ([x1, y1, x2, y2], name, least = 0) => {
    const [a, b] = [at([x1, y1]), at([x2, y2])];
    const [bw, bh] = [Math.max(Math.abs(a[0] - b[0]), least), Math.max(Math.abs(a[1] - b[1]), least)];
    const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return { svg: `<rect class="${name}" x="${fixed(mx - bw / 2)}" y="${fixed(my - bh / 2)}" width="${fixed(bw)}" height="${fixed(bh)}" rx="1.5"/>`, x: mx, y: my };
  };
  const others = shape.parts.filter((p) => !refs.includes(p.ref) && (p.side === 'back') === back).map((p) => box(p.box, 'other').svg);
  const marked = found.map((p) => { const m = box(p.box, 'mark', 7); return `${m.svg}<text class="name" x="${fixed(m.x)}" y="${fixed(m.y + 4)}" text-anchor="middle">${safe(p.ref)}</text>`; });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${safe(`Where ${found.map((p) => p.ref).join(', ')} is on the board, from ${back ? 'below' : 'above'}`)}"><path class="board" d="${path(shape.outline)}"/>${shape.holes.map((hole) => `<path class="hole" d="${path(hole)}"/>`).join('')}${others.join('')}${marked.join('')}</svg>`;
}

/** Under the map: which of the marked parts are on the side that it does not show */
function whereText(shape, refs) {
  const found = shape?.parts.filter((p) => refs.includes(p.ref)) ?? [];
  const back = found.filter((p) => p.side === 'back').length > found.length / 2;
  const hidden = found.filter((p) => (p.side === 'back') !== back).map((p) => p.ref);
  return `Where it is, seen from ${back ? 'below' : 'above'}.${hidden.length ? ` ${hidden.join(', ')} ${hidden.length > 1 ? 'are' : 'is'} on the other side.` : ''}`;
}

const figure = (inside, caption, wide, id) => (inside ? `<figure${wide ? ' class="wide"' : ''}${id ? ` id="${id}"` : ''}>${inside}<figcaption>${safe(caption)}</figcaption></figure>` : '');
const list = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const start = (text) => text && `${text[0].toUpperCase()}${text.slice(1)}`;
const cut = (text) => { const [, first, rest] = /^(.*?[^.]\.)(?: (.*))?$/s.exec(text) ?? [null, text]; return [first, rest]; };

/**
 * r: from resultOf(). title: of the board. shape: from readShape(), or null. pictures: Map(name -> bytes of a .png), with the names of loads.js
 * and 3d. -> the whole page
 */
export function reportOf(r, { title = '', shape = null, pictures = new Map(), date = '' } = {}) {
  const image = (name, about) => (pictures.has(name) ? `<img alt="${safe(about)}" src="data:image/png;base64,${pictures.get(name).toString('base64')}">` : '');
  const [faults, warnings] = [r.findings.filter((f) => f.result === 'fail'), r.findings.filter((f) => f.result !== 'fail')];
  const [important, others] = [r.not_checked.filter((n) => n.important), r.not_checked.filter((n) => !n.important)];
  const verdict = faults.length ? [`${many(faults.length, 'fault')} found`, `Do not order or switch on this board before ${faults.length === 1 ? 'it is' : 'they are'} repaired.`]
    : important.length ? ['No fault found, but the check is not complete', `${many(important.length, 'important thing')} ${important.length === 1 ? 'was' : 'were'} not checked. See below what is missing.`]
      : ['No fault found', 'Everything important that this program can check was checked.'];
  const placeOf = (f) => [...f.parts, ...f.nets].join(', ') || (f.places[0]?.x_mm == null ? '' : `${f.places[0].x_mm}, ${f.places[0].y_mm} mm`);
  const card = (f) => {
    const bad = f.result === 'fail';
    const [name] = /^images\/(.+)\.png$/.exec(f.image ?? '')?.slice(1) ?? [];
    const seen = [figure(whereOf(shape, f.parts), whereText(shape, f.parts)), figure(waveOf(f.wave), f.wave ? `${f.wave.what} of ${f.wave.ref}, simulated` : '', true), name === 'heat' && figure(image(name, f.found), 'How warm the board gets. An estimate', true)].filter(Boolean).join('');
    const rows = [['Why it matters', f.why], ['What to do', f.fix], ['Limit', f.limit], ['Known from', start(f.basis)], ['Seen', f.count > 1 ? `${f.count} times` : ''], ['Picture', null], ['Rule', null]];
    return `<article class="card ${bad ? 'bad' : 'warn'}"><h3><span class="tag ${bad ? 'bad' : 'warn'}">${bad ? 'Fault' : 'Warning'}</span>${safe(f.found)}</h3>${placeOf(f) ? `<p class="where">${safe(placeOf(f))}</p>` : ''}<dl>${
      rows.map(([head, text]) => (head === 'Picture' ? (name && name !== 'heat' && pictures.has(name) ? `<dt>Picture</dt><dd><a href="#picture-${name}">Where the current runs</a></dd>` : '') : head === 'Rule' ? `<dt>Rule</dt><dd><code>${safe(f.rule)}</code></dd>` : text ? `<dt>${head}</dt><dd>${safe(text)}</dd>` : '')).join('')}</dl>${seen ? `<div class="pictures">${seen}</div>` : ''}</article>`;
  };
  const gaps = (rows) => list(rows.map((n) => { const [first, rest] = cut(start(n.why)); return `${safe(first)}${rest ? ` ${safe(rest)}` : ''} <code>${safe(n.check)}</code>`; }));
  const rfViews = (r.rf_curves ?? []).map((c) => figure(rfChartOf(c), `${c.label || c.antenna}: openEMS full-wave |S11| (not measured)${c.resonant_ghz == null ? '' : `, dip at ${Number(c.resonant_ghz.toFixed(3))} GHz`}${c.min_return_loss_db == null ? '' : `, worst return loss ${Number(c.min_return_loss_db.toFixed(2))} dB`}.`, true)).filter(Boolean);
  const views = [['3d', 'The board in 3D, drawn by KiCad'], ['heat', 'How warm the board gets with its loads. An estimate'], ['current', 'Where the current of the loads runs, from above'], ['current-bottom', 'The same from below']]
    .map(([name, about]) => figure(image(name, about), about, true, `picture-${name}`)).filter(Boolean);
  const loads = r.part_loads ?? [];
  const table = (rows) => `<div class="scroll"><table><thead><tr><th>Part</th><th>What</th><th class="n">Seen</th><th class="n">Limit</th><th class="n">Used</th><th>Limit from</th></tr></thead><tbody>${rows.map((p) => `<tr><td>${safe(p.ref)}</td><td>${safe(p.what)}</td><td class="n">${safe(short(p.found, p.unit))}</td><td class="n">${safe(short(p.limit, p.unit))}</td><td class="n">${p.percent} %</td><td>${safe(p.source)}</td></tr>`).join('')}</tbody></table></div>`;
  const seen = new Set();
  const used = loads.filter((p) => p.percent > 0 && !seen.has(`${p.ref} ${p.what}`) && seen.add(`${p.ref} ${p.what}`)); // the fuller one of high and low
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(`${verdict[0]}: ${title || r.board}`)}</title><style>${STYLE}</style></head><body><main>
<header><h1>${safe(title || r.board)}</h1><p class="less">${safe([r.board, r.kicad && `KiCad ${r.kicad}`, `${r.tool} ${r.version}`, date].filter(Boolean).join(' · '))}</p></header>
<section class="verdict${faults.length ? ' bad' : ''}"><strong>${verdict[0]}</strong>${verdict[1]}${warnings.length ? ` There ${warnings.length === 1 ? 'is' : 'are'} also ${many(warnings.length, 'warning')}.` : ''}</section>
<section><h2>Before you rely on this</h2>
${r.ignored.length ? `<div class="card warn"><h3><span class="tag warn">Ignored</span>${many(r.ignored.length, 'fault')} ${r.ignored.length === 1 ? 'is' : 'are'} not counted</h3>${list(r.ignored.map((f) => `<strong>${safe(placeOf(f))}</strong>: ${safe(f.found)} <span class="less">Ignored by ${safe(f.ignored_by)}: ${safe(f.reason)}</span> <code>${safe(f.rule)}</code>`))}</div>` : ''}
${important.length ? `<div class="card"><h3><span class="tag open">Not checked</span>${many(important.length, 'important thing')}</h3>${gaps(important)}</div>` : ''}
${r.assumptions.length ? `<div class="card"><h3><span class="tag open">Assumed</span>This is what the answers rest on</h3>${list(r.assumptions.map(safe))}</div>` : ''}
${others.length ? `<details class="card"><summary>${many(others.length, 'more thing')} not checked</summary>${gaps(others)}</details>` : ''}</section>
${faults.length ? `<section><h2>Faults</h2>${faults.map(card).join('')}</section>` : ''}
${warnings.length ? `<section><h2>Warnings</h2>${warnings.map(card).join('')}</section>` : ''}
${rfViews.length ? `<section><h2>Antenna return loss</h2><div class="pictures">${rfViews.join('')}</div></section>` : ''}
${views.length ? `<section><h2>Pictures</h2><div class="pictures">${views.join('')}</div></section>` : ''}
${used.length ? `<section><h2>How much of its limit each part uses</h2><p class="less">The highest value in a simulated run without a program. ${loads.length > used.length ? `${loads.length} limits were looked at.` : ''}</p>${table(used.slice(0, 10))}${used.length > 10 ? `<details><summary>${used.length - 10} more</summary>${table(used.slice(10))}</details>` : ''}</section>` : ''}
<footer><h2>About this report</h2><p>${safe(r.note)}</p><details><summary>The files that were checked</summary>${list(r.files.map((f) => `${safe(f.name)}<br><code>SHA-256 ${safe(f.sha256)}</code>`))}</details></footer>
</main></body></html>
`;
}
