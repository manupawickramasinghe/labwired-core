// Buttons and lists on the page that run commands. A control only names its command; the rest comes from the command.
import { icon } from './icons.js';

/** 'Mod+K' -> 'Ctrl+K' */
export const keyText = (keys) => keys?.replace('Mod', /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform ?? '') ? 'Cmd' : 'Ctrl').replace(/^ $/, 'Space').replace('Escape', 'Esc');
const tip = ({ title, keys, hint, disabled }) => `${title}${keys ? ` (${keyText(keys)})` : ''}${disabled ? `\n${disabled}` : hint ? `\n${hint}` : ''}`;

/**
 * Buttons with data-command under a place of the page. data-args: JSON. data-show says how the button looks:
 * 'both' icon and title, 'icon', 'text', 'fold' a small cross, 'own' keeps what is written in the button
 */
export function bindControls(place, commands, failed) {
  const controls = [...place.querySelectorAll('button[data-command]:not([role=tab])')]; // a tab shows its own panel
  place.addEventListener('click', (e) => {
    const button = e.target.closest?.('button[data-command]');
    if (button && controls.includes(button)) commands.run(button.dataset.command, JSON.parse(button.dataset.args ?? '{}')).catch(failed);
  });
  const shown = new Map(); // button -> what it looks like now
  const refresh = () => {
    const all = new Map(commands.list().map((c) => [c.id, c]));
    for (const button of controls) {
      const command = all.get(button.dataset.command);
      if (!command) throw new Error(`The page has a button for "${button.dataset.command}", and there is no such command.`);
      const { title, disabled, checked } = command;
      const { show = 'both' } = button.dataset;
      button.disabled = Boolean(disabled);
      if (checked !== undefined && show !== 'fold' && show !== 'own') button.setAttribute(button.hasAttribute('aria-controls') ? 'aria-expanded' : 'aria-pressed', checked);
      const look = `${title} ${command.icon}`;
      if (show !== 'own') button.title = tip(command);
      if (show === 'own' || shown.get(button) === look) continue;
      shown.set(button, look);
      if (show === 'icon' || show === 'fold') button.setAttribute('aria-label', show === 'fold' ? `Close: ${title}` : title);
      button.classList.toggle('icon-only', show === 'icon' || show === 'fold');
      button.replaceChildren(...(show === 'text' ? [] : [icon(show === 'fold' ? 'close' : command.icon)]), ...(show === 'both' || show === 'text' ? [title] : []));
    }
  };
  commands.watch(refresh);
  refresh();
}
