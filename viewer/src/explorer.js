// The Explorer: all parts, nets and pins of the project as one list with groups, a filter, and the level of each pin.
import { matches } from './contents.js';
import { $, make } from './dom.js';
import { icon } from './icons.js';

const LEVELS = [['Off', null, 'Nothing drives the pin'], ['Low', 0, '0 V'], ['High', 1, 'The supply voltage']];
const GROUPS = [['part', 'Parts', 'part'], ['net', 'Nets', 'net'], ['pin', 'Pins', 'pin']];

/** The level of a pin, to read and to set by hand. name: of the group of choices, so that there can be two for one pin */
export function levelSwitch(pin, level, name, set) {
  return make('fieldset', { className: 'levels' }, make('legend', { textContent: pin.id }), ...LEVELS.map(([text, value, hint]) => make('label', { title: hint },
    make('input', { type: 'radio', name, checked: level === value, 'data-command': 'control.pin', 'data-args': JSON.stringify({ pin: pin.id, level: text.toLowerCase() }), onchange: () => set(value) }), make('span', { textContent: text }))));
}
export const showLevel = (fieldset, level) => { fieldset.querySelectorAll('input')[LEVELS.findIndex(([, l]) => l === level)].checked = true; };

export class Explorer {
  #open = { part: true, net: true, pin: true };
  #rows = new Map(); // 'part R1' -> its row
  #volts = new Map(); // id of a net -> the cell with its voltage
  #levels = new Map(); // gpio -> fieldset
  #contents = { parts: [], nets: [], pins: [] };

  /** selection: Selection. choose(kind, id): selects something. set(gpio, level): by hand */
  constructor(selection, choose, set) {
    Object.assign(this, { selection, choose, set });
    $('filter').addEventListener('input', () => this.draw());
    $('filter').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.#focus(this.#visible()[0]); }
      if (e.key === 'Escape' && $('filter').value) { e.stopPropagation(); $('filter').value = ''; this.draw(); }
    });
    $('tree').addEventListener('keydown', (e) => this.#key(e));
    $('tree').addEventListener('click', (e) => {
      const row = e.target.closest('[role=row]');
      if (!row) return;
      if (row.dataset.group) this.#fold(row.dataset.group);
      else if (!e.target.closest('.levels')) choose(row.dataset.kind, row.dataset.id);
      this.#stop(row.dataset.group ? $('tree').querySelector(`[data-group=${row.dataset.group}]`) : row);
    });
    selection.watch(() => this.#mark(true));
  }

  /** contents: from contentsOf(). level(gpio): of a pin now */
  open(contents, level) {
    this.#contents = contents;
    this.level = level;
    $('filter').value = '';
    this.#open = { part: true, net: true, pin: true };
    this.draw();
  }

  draw() {
    const { parts, nets, pins } = this.#contents;
    const words = $('filter').value.trim();
    const lists = {
      part: parts.map((p) => [p, `${p.id} ${p.value} ${p.kind ?? ''} ${p.footprint ?? ''}`, p.value, p.why && p.fitted ? 'warning' : p.fitted === false ? 'absent' : '', p.why]),
      net: nets.map((n) => [n, `${n.id} ${n.pads.map((p) => p.part).join(' ')}`, '', '', '']),
      pin: pins.map((p) => [p, `${p.id} ${p.header ?? ''} ${p.net ?? ''} ${p.users.join(' ')}`, p.users[0] ?? p.net ?? '', '', p.users.join(', ')]),
    };
    this.#rows.clear();
    this.#volts.clear();
    this.#levels.clear();
    $('tree').replaceChildren(...GROUPS.flatMap(([kind, title, name]) => {
      const all = lists[kind];
      const found = words ? all.filter(([, text]) => matches(text, words)) : all;
      if (!all.length || !found.length) return [];
      const open = Boolean(words) || this.#open[kind];
      const head = make('div', { role: 'row', className: 'group-row', 'aria-level': 1, 'aria-expanded': open, tabIndex: -1, 'data-group': kind },
        make('span', { role: 'gridcell' }, icon(open ? 'chevron-down' : 'chevron-right'), make('b', { textContent: title }), make('span', { className: 'count', textContent: words ? `${found.length} of ${all.length}` : all.length })));
      return [head, ...(open ? found : []).map(([thing, , said, mark, hint]) => this.#row(kind, name, thing, said, mark, hint))];
    }));
    if (!$('tree').children.length) $('tree').append(make('p', { className: 'empty', textContent: words ? `Nothing found for "${words}".` : 'Nothing to list yet.' }));
    this.#mark(false);
    if (!$('tree').querySelector('[tabindex="0"]')) $('tree').querySelector('[role=row]')?.setAttribute('tabindex', 0);
    this.showVolts(this.volts);
  }

  #row(kind, iconName, thing, said, mark, hint) {
    const row = make('div', { role: 'row', className: mark, 'aria-level': 2, 'aria-selected': false, tabIndex: -1, 'data-kind': kind, 'data-id': thing.id, 'data-command': `select.${kind}`, 'data-args': JSON.stringify({ [kind]: thing.id }), title: hint ?? '' },
      make('span', { role: 'gridcell', className: 'name' }, icon(mark ? 'warning' : iconName), make('span', { textContent: thing.id })),
      make('span', { role: 'gridcell', className: 'said', textContent: said }));
    if (kind === 'pin') {
      const levels = levelSwitch(thing, this.level(thing.gpio), `gpio${thing.gpio}`, (level) => this.set(thing.gpio, level));
      levels.disabled = !this.byHand;
      for (const input of levels.querySelectorAll('input')) input.tabIndex = -1; // reached with the right arrow key
      this.#levels.set(thing.gpio, levels);
      row.dataset.pin = thing.header ?? thing.id;
      row.append(make('span', { role: 'gridcell' }, levels));
    }
    if (kind === 'net') {
      const volts = make('span', { role: 'gridcell', className: 'number' });
      this.#volts.set(thing.id, volts);
      row.lastChild.replaceWith(volts);
    }
    this.#rows.set(`${kind} ${thing.id}`, row);
    return row;
  }

  showLevel(gpio, level) {
    const levels = this.#levels.get(gpio);
    if (levels) showLevel(levels, level);
  }

  /** While a program is loaded, it drives the pins */
  setByHand(byHand) {
    this.byHand = byHand;
    for (const levels of this.#levels.values()) levels.disabled = !byHand;
  }

  /** volts: Map(id of a net -> text), or undefined for none */
  showVolts(volts) {
    this.volts = volts;
    for (const [net, cell] of this.#volts) cell.textContent = volts?.get(net) ?? '';
  }

  #fold(kind, open = !this.#open[kind]) {
    this.#open[kind] = open;
    this.draw();
  }

  #mark(scroll) {
    for (const row of $('tree').querySelectorAll('[aria-selected=true]')) row.setAttribute('aria-selected', false);
    const { current } = this.selection;
    if (!current) return;
    if (scroll && !this.#rows.has(`${current.kind} ${current.id}`) && !$('filter').value && !this.#open[current.kind]) this.#fold(current.kind, true);
    const row = this.#rows.get(`${current.kind} ${current.id}`);
    if (!row) return;
    row.setAttribute('aria-selected', true);
    this.#stop(row);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }

  // ---- keys ----
  #visible = () => [...$('tree').querySelectorAll('[role=row]')];
  /** The one row that the Tab key stops at */
  #stop(row) {
    for (const other of $('tree').querySelectorAll('[role=row][tabindex="0"]')) other.tabIndex = -1;
    if (row) row.tabIndex = 0;
  }
  #focus(row) {
    if (!row) return;
    this.#stop(row);
    row.focus();
  }

  #key(e) {
    const inLevels = e.target.closest('.levels');
    const row = e.target.closest('[role=row]');
    if (!row) return;
    if (inLevels) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.#focus(row); }
      return; // the arrows change the level
    }
    const rows = this.#visible();
    const at = rows.indexOf(row);
    const { group, kind, id } = row.dataset;
    const step = {
      ArrowDown: () => this.#focus(rows[at + 1]),
      ArrowUp: () => this.#focus(rows[at - 1]),
      Home: () => this.#focus(rows[0]),
      End: () => this.#focus(rows.at(-1)),
      ArrowRight: () => {
        if (group && !this.#open[group]) { this.#fold(group, true); this.#focus($('tree').querySelector(`[data-group=${group}]`)); } else if (group) this.#focus(rows[at + 1]);
        else row.querySelector('.levels:enabled input:checked')?.focus();
      },
      ArrowLeft: () => {
        if (group) { this.#fold(group, false); this.#focus($('tree').querySelector(`[data-group=${group}]`)); } else this.#focus($('tree').querySelector(`[data-group=${kind}]`));
      },
      Enter: () => (group ? row.click() : this.choose(kind, id)),
      ' ': () => (group ? row.click() : this.choose(kind, id)),
    }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation(); // the space bar would run the program
    step();
  }
}
