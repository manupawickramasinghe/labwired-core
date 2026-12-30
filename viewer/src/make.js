import { icon } from './icons.js';

/**
 * make('button', { type: 'button', 'aria-label': 'Close', data: { command: 'x' }, onclick }, 'text', element, ...): names with '-', role, style
 * and list become attributes, the others properties. What is undefined, and children that are null, are left out
 */
export function make(tag, properties = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(properties)) {
    if (v === undefined) continue;
    if (k === 'data') Object.assign(e.dataset, v);
    else if (k.includes('-') || ['role', 'style', 'list'].includes(k)) e.setAttribute(k, v);
    else e[k] = v;
  }
  e.append(...children.filter((c) => c !== undefined && c !== null));
  return e;
}

/** A button with an icon of icons.js. With `text` it shows a word too; the label is what it does, for the tooltip and for screen readers */
export const iconButton = (name, label, { text, className = '', ...more } = {}) => make('button', { type: 'button', className: `icon-button ${className}`.trim(), title: label, 'aria-label': label, ...more }, icon(name), ...(text ? [make('span', { textContent: text })] : []));
