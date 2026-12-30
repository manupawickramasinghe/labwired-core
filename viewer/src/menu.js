// Menus: the bar at the top, and lists that open from a button. Keys as in the menu pattern of the ARIA guide.
import { keyText } from './controls.js';
import { $, make } from './dom.js';
import { icon } from './icons.js';

let open = null; // { list, button, close }

/**
 * Opens a menu under a button. items: '-' for a line, { heading }, { href, title }, or { id: of a command, args, title, checked: () => boolean, radio }
 * turned(step): the arrow keys left and right, for a menu that has neighbours
 */
function openMenu(button, items, commands, { failed, turned, focus = 'first' }) {
  closeMenu();
  const all = new Map(commands.list().map((c) => [c.id, c]));
  const list = make('div', { className: 'menu', role: 'menu', 'aria-label': button.dataset.title ?? button.textContent });
  for (const item of items) {
    if (item === '-') {
      list.append(make('div', { className: 'line', role: 'separator' }));
      continue;
    }
    if (item.heading) {
      list.append(make('div', { className: 'heading', role: 'presentation', textContent: item.heading }));
      continue;
    }
    const command = all.get(item.id) ?? {};
    const checked = item.checked ? item.checked() : command.checked;
    const disabled = item.disabled ?? command.disabled;
    const radio = item.radio ?? false;
    const entry = make(item.href ? 'a' : 'div', {
      className: 'entry', role: checked === undefined ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox', tabIndex: -1, 'aria-label': item.title ?? command.title,
      ...(command.keys && !item.args ? { 'aria-keyshortcuts': command.keys.replace(/^ $/, 'Space').replace('Mod', 'Control') } : {}),
      ...(item.href ? { href: item.href, target: '_blank', rel: 'noopener' } : { 'data-command': item.id }),
      ...(item.args ? { 'data-args': JSON.stringify(item.args) } : {}),
      ...(checked === undefined ? {} : { 'aria-checked': checked }),
      ...(disabled ? { 'aria-disabled': true, title: disabled } : {}),
    }, make('span', { className: 'mark' }, checked ? icon('ok') : null), icon(item.icon ?? command.icon ?? 'external'), make('span', { className: 'title', textContent: item.title ?? command.title }),
    make('span', { className: 'key', textContent: keyText(item.args ? undefined : command.keys) ?? '' }));
    entry.addEventListener('click', () => {
      if (disabled) return;
      closeMenu(true);
      if (item.id) commands.run(item.id, item.args).catch(failed);
    });
    entry.addEventListener('pointerenter', () => entry.focus({ preventScroll: true }));
    list.append(entry);
  }
  document.body.append(list);
  const at = button.getBoundingClientRect();
  list.style.left = `${Math.max(4, Math.min(at.left, innerWidth - list.offsetWidth - 4))}px`;
  list.style.top = `${at.bottom}px`;
  list.style.maxHeight = `${innerHeight - at.bottom - 8}px`;
  button.setAttribute('aria-expanded', true);

  const entries = [...list.querySelectorAll('.entry')];
  const move = (to) => entries[(to + entries.length) % entries.length]?.focus();
  let typed = '';
  let typing;
  list.addEventListener('keydown', (e) => {
    const now = entries.indexOf(document.activeElement);
    const step = { ArrowDown: () => move(now + 1), ArrowUp: () => move(now === -1 ? -1 : now - 1), Home: () => move(0), End: () => move(-1), Escape: () => closeMenu(true), Tab: () => closeMenu(true), Enter: () => document.activeElement.click(), ' ': () => document.activeElement.click(), ArrowRight: () => turned?.(1), ArrowLeft: () => turned?.(-1) }[e.key];
    e.stopPropagation(); // a letter here is not a key of a command
    if (step) {
      e.preventDefault();
      step();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      clearTimeout(typing);
      typing = setTimeout(() => { typed = ''; }, 600);
      typed += e.key.toLowerCase();
      const from = typed.length === 1 ? now + 1 : Math.max(now, 0);
      const order = [...entries.slice(from), ...entries.slice(0, from)];
      order.find((entry) => entry.querySelector('.title').textContent.toLowerCase().startsWith(typed))?.focus();
    }
  });
  open = { list, button };
  if (focus === 'first') move(0);
  if (focus === 'last') move(-1);
  if (focus === 'checked') (entries.find((entry) => entry.getAttribute('aria-checked') === 'true') ?? entries[0]).focus();
}

export function closeMenu(back = false) {
  if (!open) return;
  const { list, button } = open;
  open = null;
  list.remove();
  button.setAttribute('aria-expanded', false);
  if (back) button.focus();
}
document.addEventListener('pointerdown', (e) => {
  if (open && !open.list.contains(e.target) && !open.button.contains(e.target)) closeMenu();
}, { capture: true });
addEventListener('resize', () => closeMenu());
addEventListener('blur', () => closeMenu());

/** A button that opens a menu. items: a function, asked each time. focus: where it begins, 'first' or 'checked' */
export function menuButton(button, items, commands, failed, focus = 'checked') {
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', false);
  const show = (at) => openMenu(button, items(), commands, { failed, focus: at });
  button.addEventListener('click', () => (open?.button === button ? closeMenu(true) : show(focus)));
  button.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    show(e.key === 'ArrowUp' ? 'last' : focus);
  });
}

/** menus: { File: () => items, ... } */
export function menuBar(bar, menus, commands, failed) {
  const buttons = Object.keys(menus).map((title, i) => make('button', { type: 'button', role: 'menuitem', textContent: title, tabIndex: i ? -1 : 0, 'aria-haspopup': 'menu', 'aria-expanded': false }));
  const show = (i, focus) => {
    const button = buttons[(i + buttons.length) % buttons.length];
    go(button);
    openMenu(button, menus[button.textContent](), commands, { failed, focus, turned: (step) => show(buttons.indexOf(button) + step, 'first') });
  };
  const go = (button) => {
    for (const other of buttons) other.tabIndex = other === button ? 0 : -1;
    button.focus();
  };
  buttons.forEach((button, i) => {
    button.addEventListener('click', () => (open?.button === button ? closeMenu(true) : show(i, 'none')));
    button.addEventListener('pointerenter', () => open && buttons.includes(open.button) && open.button !== button && show(i, 'none'));
    button.addEventListener('keydown', (e) => {
      const step = { ArrowRight: () => (open ? show(i + 1, 'none') : go(buttons[(i + 1) % buttons.length])), ArrowLeft: () => (open ? show(i - 1, 'none') : go(buttons.at(i - 1))), ArrowDown: () => show(i, 'first'), ArrowUp: () => show(i, 'last'), Enter: () => show(i, 'first'), ' ': () => show(i, 'first'), Home: () => go(buttons[0]), End: () => go(buttons.at(-1)), Escape: () => closeMenu(true) }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      step();
    });
  });
  bar.append(...buttons);
  // a narrow screen has one button for all of them
  const all = $('menu-all');
  all.replaceChildren(icon('menu'));
  menuButton(all, () => Object.entries(menus).flatMap(([title, items], i) => [...(i ? ['-'] : []), { heading: title }, ...items().filter((item) => item !== '-')]), commands, failed, 'first');
}
