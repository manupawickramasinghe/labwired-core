// The docks around the board: their tabs, their sizes and whether they are open. On a narrow screen they become tabs under the board.
import { $, make } from './dom.js';
import { SIZES, clampSize } from './settings.js';

const NARROW = matchMedia('(max-width: 860px)');
const STEP = 16; // pixels for one press of an arrow key

export class Docks {
  #tabs = new Map(); // name of a panel -> { dock, panel, tab }
  #narrow = new Map(); // name of a panel or dock -> its tab under the board
  #settings;

  /** changed(change of the settings): keep it. shown(name): a panel came to the front */
  constructor({ changed, shown }) {
    Object.assign(this, { changed, shown });
    for (const dock of ['inspector', 'bottom']) {
      const list = $(dock).querySelector('[role=tablist]');
      const panels = [...$(dock).querySelectorAll('.panel')];
      for (const panel of panels) {
        const name = panel.id.replace('panel-', '');
        const tab = make('button', { type: 'button', role: 'tab', id: `tab-${name}`, 'aria-controls': panel.id, 'data-command': `view.${name}`, onclick: () => this.show(name) }, panel.dataset.title);
        panel.setAttribute('aria-labelledby', tab.id);
        list.append(tab);
        this.#tabs.set(name, { dock, panel, tab });
      }
      this.#arrows(list);
      this.#front(panels[0].id.replace('panel-', ''));
    }
    for (const name of ['explorer', ...this.#tabs.keys()]) {
      const title = this.#tabs.get(name)?.panel.dataset.title ?? 'Explorer';
      const tab = make('button', { type: 'button', role: 'tab', textContent: title, 'aria-controls': this.#tabs.get(name)?.panel.id ?? name, onclick: () => this.show(name) });
      $('narrow-tabs').append(tab);
      this.#narrow.set(name, tab);
    }
    this.#arrows($('narrow-tabs'));
    this.#under('explorer');
    for (const sash of document.querySelectorAll('.sash')) this.#setUpSash(sash);
    NARROW.addEventListener('change', () => this.shown?.());
  }

  use(settings) {
    this.#settings = settings;
    for (const dock of Object.keys(SIZES)) {
      const open = !settings.closed.includes(dock);
      $('bench').toggleAttribute(`data-no-${dock}`, !open);
      const size = settings.sizes[dock] ?? SIZES[dock][1];
      $('bench').style.setProperty(`--${dock}`, `${size}px`);
      const sash = document.querySelector(`[data-sash=${dock}]`);
      for (const [name, value] of Object.entries({ min: SIZES[dock][0], max: SIZES[dock][2], now: size })) sash.setAttribute(`aria-value${name}`, value);
    }
  }

  isOpen(dock) {
    if (NARROW.matches) return dock === 'explorer' ? this.#isUnder('explorer') : [...this.#tabs].some(([name, t]) => t.dock === dock && this.#isUnder(name));
    return !this.#settings.closed.includes(dock);
  }

  /** Is this panel on the screen? */
  isShown(name) {
    const { dock, tab } = this.#tabs.get(name);
    return NARROW.matches ? this.#isUnder(name) : this.isOpen(dock) && tab.getAttribute('aria-selected') === 'true';
  }

  /** Opens or closes a dock. On a narrow screen it can only come to the front */
  toggle(dock, open = !this.isOpen(dock)) {
    if (NARROW.matches) return void (open && this.show(dock === 'explorer' ? dock : [...this.#tabs].find(([, t]) => t.dock === dock && t.tab.getAttribute('aria-selected') === 'true')[0]));
    const closed = this.#settings.closed.filter((c) => c !== dock);
    this.changed({ closed: open ? closed : [...closed, dock] });
    this.shown?.();
  }

  /** Brings a panel to the front, and opens its dock. Without open, only if the dock is open anyway */
  show(name, { open = true } = {}) {
    const { dock = name } = this.#tabs.get(name) ?? {};
    if (dock !== name) this.#front(name);
    this.#under(name);
    if (open && this.#settings?.closed.includes(dock) && !NARROW.matches) this.changed({ closed: this.#settings.closed.filter((c) => c !== dock) });
    this.shown?.(name);
  }

  #front(name) {
    const { dock } = this.#tabs.get(name);
    for (const [other, { dock: its, panel, tab }] of this.#tabs) {
      if (its !== dock) continue;
      tab.setAttribute('aria-selected', other === name);
      tab.tabIndex = other === name ? 0 : -1;
      panel.hidden = other !== name;
    }
  }

  #isUnder = (name) => this.#narrow.get(name).getAttribute('aria-selected') === 'true';

  #under(name) {
    for (const [other, tab] of this.#narrow) {
      tab.setAttribute('aria-selected', other === name);
      tab.tabIndex = other === name ? 0 : -1;
      if (other === name && NARROW.matches) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    $('bench').dataset.under = this.#tabs.get(name)?.dock ?? name;
  }

  #arrows(list) {
    list.addEventListener('keydown', (e) => {
      const tabs = [...list.querySelectorAll('[role=tab]')];
      const now = tabs.indexOf(e.target);
      const to = { ArrowRight: now + 1, ArrowLeft: now - 1, Home: 0, End: -1 }[e.key];
      if (to === undefined || now === -1) return;
      e.preventDefault();
      const tab = tabs.at(to % tabs.length);
      tab.click();
      tab.focus();
    });
  }

  #setUpSash(sash) {
    const dock = sash.dataset.sash;
    const across = dock !== 'bottom';
    const [smaller, larger] = across ? ['ArrowLeft', 'ArrowRight'] : ['ArrowDown', 'ArrowUp'];
    const grows = dock === 'inspector' ? -1 : 1; // the inspector is on the right: dragging left makes it wider
    const resize = (size) => this.changed({ sizes: { ...this.#settings.sizes, [dock]: clampSize(dock, size) } });
    const sizeNow = () => $(dock)[across ? 'offsetWidth' : 'offsetHeight'];
    sash.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      sash.setPointerCapture(e.pointerId);
      const [from, size] = [across ? e.clientX : e.clientY, sizeNow()];
      const move = (m) => resize(size + (across ? m.clientX - from : from - m.clientY) * grows);
      sash.addEventListener('pointermove', move);
      sash.addEventListener('lostpointercapture', () => sash.removeEventListener('pointermove', move), { once: true });
    });
    sash.addEventListener('dblclick', () => resize(SIZES[dock][1]));
    sash.addEventListener('keydown', (e) => {
      if (![smaller, larger].includes(e.key)) return;
      e.preventDefault();
      resize(sizeNow() + (e.key === larger ? STEP : -STEP) * grows);
    });
  }
}
