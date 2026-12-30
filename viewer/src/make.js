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
