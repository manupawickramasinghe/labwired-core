// Small helpers to make and find elements.
export const $ = (id) => document.getElementById(id);

/** make('button', { type: 'button', 'aria-label': 'Close', 'data-x': 1, onclick }, 'text', element, ...) */
export function make(tag, properties = {}, ...children) {
  const e = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (value === undefined) continue;
    if (/^(aria|data)-|^(role|for)$/.test(name)) e.setAttribute(name, value); else e[name] = value;
  }
  e.append(...children.filter((c) => c !== undefined && c !== null));
  return e;
}

/** Is it a place where keys are for writing? */
export const isWriting = (target) => Boolean(target?.closest?.('input:not([type=radio], [type=checkbox], [type=range]), textarea, select'));
