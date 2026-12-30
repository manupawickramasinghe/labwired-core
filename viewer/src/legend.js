// The legend of a result: a vertical colour bar with round values, the unit on top, and a mark at the value under the
// pointer. Its settings: the range, automatic or by hand, and colours that are smooth or in steps.
//
//   const legend = new Legend(container, { changed({ low, high, stepped }) {} });  // low and high are null for an automatic range
//   legend.show(range, { name, above, below });  legend.mark(value, text);  legend.hide();
//   legend.extra.replaceChildren(...)            // more settings that belong to this result, such as the air
import { iconButton, make } from './make.js';
import { cssOf, placeIn } from './result-range.js';

/** The bar as a CSS picture, from the low end up */
export function gradientOf(range) {
  const { low, high, bands } = range;
  const edges = bands ? [...new Set([low, ...bands, high])] : null;
  const percent = (v) => `${Number((((v - low) / (high - low)) * 100).toFixed(2))}%`;
  const stops = edges
    ? edges.slice(1).map((to, i) => `${cssOf(range, (edges[i] + to) / 2)} ${percent(edges[i])} ${percent(to)}`)
    : Array.from({ length: 33 }, (_, i) => cssOf(range, low + (i / 32) * (high - low)));
  return `linear-gradient(to top, ${stops.join(', ')})`;
}

export class Legend {
  #range = null;
  #auto = true;

  constructor(container, { changed }) {
    this.changed = changed;
    const number = (label) => make('input', { type: 'number', step: 'any', 'aria-label': `${label} value of the legend`, onchange: () => this.#say() });
    this.unit = make('b', { className: 'legend-unit' });
    this.bar = make('div', { className: 'legend-bar' });
    this.ticks = make('div', { className: 'legend-ticks' });
    this.pointer = make('output', { className: 'legend-mark', hidden: true });
    this.auto = make('input', { type: 'checkbox', checked: true, onchange: () => this.#say() });
    [this.low, this.high] = [number('Lowest'), number('Highest')];
    this.stepped = make('select', { 'aria-label': 'Colours of the legend', onchange: () => this.#say() }, make('option', { textContent: 'Smooth' }), make('option', { textContent: 'In steps' }));
    this.extra = make('div', { className: 'legend-extra' });
    this.settings = make('form', { className: 'legend-settings', hidden: true, onsubmit: (e) => e.preventDefault() },
      make('label', { className: 'tick' }, this.auto, ' Automatic range'),
      make('label', { className: 'field' }, make('span', { textContent: 'Highest' }), this.high),
      make('label', { className: 'field' }, make('span', { textContent: 'Lowest' }), this.low),
      make('label', { className: 'field' }, make('span', { textContent: 'Colours' }), this.stepped), this.extra);
    this.note = make('p', { className: 'legend-note', hidden: true });
    this.more = iconButton('settings', 'Range and colours of the legend', { className: 'legend-more', text: 'Range', 'aria-expanded': false, onclick: () => this.#open(this.settings.hidden) });
    this.box = make('section', { className: 'legend', data: { region: 'legend' }, 'aria-label': 'Legend', hidden: true },
      this.unit, make('div', { className: 'legend-scale' }, this.bar, this.ticks, this.pointer), this.note, this.more, this.settings);
    this.box.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.settings.hidden) return;
      e.stopPropagation();
      this.#open(false);
      this.more.focus();
    });
    container.append(this.box);
  }

  #open(open) {
    this.settings.hidden = !open;
    this.more.setAttribute('aria-expanded', open);
  }

  /** What the visitor set by hand goes out in the unit of the result, not in that of the legend */
  #say() {
    this.#auto = this.auto.checked;
    const by = this.#range?.by ?? 1;
    const [low, high] = [this.low, this.high].map((e) => e.valueAsNumber / by);
    const wrong = !this.#auto && !(high > low);
    this.high.setCustomValidity(wrong ? 'The highest value must be above the lowest.' : '');
    for (const e of [this.low, this.high]) e.disabled = this.#auto;
    if (wrong) return void this.high.reportValidity();
    this.changed({ low: this.#auto ? null : low, high: this.#auto ? null : high, stepped: this.stepped.selectedIndex === 1 });
  }

  /** range: from rangeOf(). above, below: true if the result goes beyond the range. note: a few words below the bar */
  show(range, { name = '', above = false, below = false, auto = true, note = '' } = {}) {
    this.#range = range;
    this.box.hidden = false;
    this.box.setAttribute('aria-label', `Legend: ${name}, ${range.unit}`);
    this.unit.textContent = range.unit;
    this.bar.style.background = gradientOf(range);
    const part = (v) => (v - range.low) / (range.high - range.low);
    const { ticks } = range;
    this.ticks.replaceChildren(...ticks.map((v, i) => make('span', {
      textContent: `${above && i === ticks.length - 1 ? '≥ ' : below && !i ? '≤ ' : ''}${range.text(v)}`,
      style: `bottom: ${part(v) * 100}%`,
    })));
    this.note.textContent = note;
    this.note.hidden = !note;
    this.auto.checked = auto;
    this.stepped.selectedIndex = range.bands ? 1 : 0;
    for (const [e, v] of [[this.low, range.low], [this.high, range.high]]) {
      e.disabled = auto;
      if (document.activeElement !== e) e.value = Number((v * range.by).toPrecision(6));
    }
  }

  /** The value under the pointer, or null. text: as it is said, without it the number of the legend */
  mark(value, text) {
    this.pointer.hidden = value === null || !this.#range;
    if (this.pointer.hidden) return;
    this.pointer.textContent = text ?? this.#range.text(value, 1);
    const { low, high } = this.#range;
    this.pointer.style.bottom = `${placeIn({ low, high }, value) * 100}%`;
  }

  hide() {
    this.box.hidden = true;
    this.#open(false);
    this.mark(null);
  }
}
