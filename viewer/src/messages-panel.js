// The list of messages, and their numbers in its tab and in the status bar.
import { $, make } from './dom.js';
import { icon } from './icons.js';
import { LEVELS } from './messages.js';

const ICONS = { bad: 'error', warning: 'warning', info: 'info' };
const ONE = { bad: 'Problem', warning: 'Warning', info: 'Note' };

/** messages: Messages. choose(ref): selects the part that a message is about */
export function setUpMessages(messages, choose) {
  let only = null; // a level
  const badge = make('span', { className: 'badge' });
  const all = make('button', { type: 'button', textContent: 'All', onclick: () => { only = null; draw(); } });
  const levels = Object.entries(LEVELS).map(([level, title]) => [level, make('button', { type: 'button', onclick: () => { only = only === level ? null : level; draw(); } }, icon(ICONS[level]), make('span', { textContent: title }), make('b'))]);
  $('message-filter').append(all, ...levels.map(([, button]) => button));

  function draw() {
    const { counts, list } = messages;
    all.setAttribute('aria-pressed', only === null);
    for (const [level, button] of levels) {
      button.lastChild.textContent = counts[level];
      button.setAttribute('aria-pressed', only === level);
    }
    const shown = list.filter((m) => !only || m.level === only);
    $('message-list').replaceChildren(...shown.map(({ level, text, ref, about, source }) => {
      const kind = icon(ICONS[level], ONE[level]);
      kind.setAttribute('role', 'img');
      return make('li', { className: level, 'data-source': source }, kind,
        ref ? make('button', { type: 'button', className: 'link about', textContent: ref, title: `Select ${ref}`, 'data-command': 'select.part', 'data-args': JSON.stringify({ part: ref }), onclick: () => choose(ref) }) : make('span', { className: 'about', textContent: about ?? '' }),
        make('span', { className: 'text', textContent: text }));
    }), ...(shown.length ? [] : [make('li', { className: 'empty', textContent: 'No messages.' })]));
    const said = Object.keys(LEVELS).filter((level) => counts[level]);
    badge.textContent = list.length || '';
    badge.className = `badge ${counts.bad ? 'bad' : ''}`;
    $('status-messages').replaceChildren(...said.flatMap((level) => [make('span', { className: level }, icon(ICONS[level]), String(counts[level]))]), ...(said.length ? [] : ['No messages']));
    $('status-messages').setAttribute('aria-label', said.length ? `Messages: ${said.map((level) => `${counts[level]} ${counts[level] === 1 ? ONE[level].toLowerCase() : LEVELS[level].toLowerCase()}`).join(', ')}` : 'No messages');
    $('status-messages').title = 'Show the messages';
  }
  $('tab-messages').append(badge);
  messages.watch(draw);
  draw();
}
