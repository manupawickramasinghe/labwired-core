import { icon } from './icons.js';

/** An element with its properties and children. 'aria-...', role and other attributes, and data: { name: value }, work too */
export function make(tag, properties = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(properties)) {
    if (k === 'data') Object.assign(e.dataset, v);
    else if (k.includes('-') || ['role', 'style', 'list'].includes(k)) e.setAttribute(k, v);
    else e[k] = v;
  }
  e.append(...children);
  return e;
}

/** A button with an icon of icons.js. With `text` it shows a word too; the label is what it does, for the tooltip and for screen readers */
export const iconButton = (name, label, { text, className = '', ...more } = {}) => make('button', { type: 'button', className: `icon-button ${className}`.trim(), title: label, 'aria-label': label, ...more }, icon(name), ...(text ? [make('span', { textContent: text })] : []));
