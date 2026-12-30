// The search over everything: commands, and the parts, nets and pins of the project.
import { keyText } from './controls.js';
import { $, make } from './dom.js';
import { icon } from './icons.js';

const MOST = 40;
/** A command that needs more than a click is for agents: people find the thing itself */
const isClick = ({ args = {} }) => Object.values(args).every((said) => said.startsWith('optional'));

/** things(text): [{ title, group, icon, run }] of the project that is open */
export function setUpSearch(commands, things, failed) {
  const dialog = $('search');
  const input = make('input', { type: 'text', role: 'combobox', placeholder: 'Search commands, parts, nets and pins', 'aria-label': 'Search commands, parts, nets and pins', 'aria-expanded': true, 'aria-controls': 'search-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: false });
  const list = make('div', { id: 'search-list', role: 'listbox', 'aria-label': 'Found' });
  dialog.append(make('div', { className: 'search-head' }, icon('search'), input), list);
  let rows = [];
  let at = 0;

  function mark(next) {
    at = rows.length ? (next + rows.length) % rows.length : 0;
    [...list.querySelectorAll('[role=option]')].forEach((row, i) => row.setAttribute('aria-selected', i === at));
    const row = list.querySelector('[aria-selected=true]');
    row?.scrollIntoView({ block: 'nearest' });
    if (row) input.setAttribute('aria-activedescendant', row.id); else input.removeAttribute('aria-activedescendant');
  }
  function show() {
    const text = input.value.trim();
    const found = commands.search(text).filter(isClick).filter(({ id }) => id !== 'app.search').map((c) => ({ ...c, run: () => commands.run(c.id) }));
    rows = [...found, ...(text ? things(text) : [])].slice(0, MOST);
    list.replaceChildren(...rows.map((row, i) => make('div', { id: `found-${i}`, className: 'found', role: 'option', title: row.disabled || row.hint || '', ...(row.id ? { 'data-command': row.id } : {}), ...(row.disabled ? { 'aria-disabled': true } : {}), onclick: () => choose(row), onpointermove: () => at !== i && mark(i) },
      icon(row.icon), make('span', { className: 'title', textContent: row.title }), make('span', { className: 'group', textContent: row.group }), make('span', { className: 'key', textContent: keyText(row.keys) ?? '' }))),
    ...(rows.length ? [] : [make('p', { className: 'empty', textContent: `Nothing found for "${text}".` })]));
    mark(0);
  }
  function choose(row) {
    if (!row || row.disabled) return;
    dialog.close();
    Promise.resolve(row.run()).catch(failed);
  }
  input.addEventListener('input', show);
  input.addEventListener('keydown', (e) => {
    const step = { ArrowDown: () => mark(at + 1), ArrowUp: () => mark(at - 1), Enter: () => choose(rows[at]) }[e.key];
    if (!step) return;
    e.preventDefault();
    step();
  });
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  return {
    open() {
      if (dialog.open) return;
      input.value = '';
      dialog.showModal();
      show();
      input.focus();
    },
  };
}
