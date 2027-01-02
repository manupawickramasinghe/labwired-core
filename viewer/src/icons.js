// One family of 16 px icons for the toolbar, menus, panels and instruments: 1.5 px strokes on whole or half pixels.

const SVG_NS = 'http://www.w3.org/2000/svg';

export const ICONS = {
  // Simulation
  run: '<path d="M4.5 3L13 8L4.5 13Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="4" y="3" width="2.5" height="10" rx="0.5"/><rect x="9.5" y="3" width="2.5" height="10" rx="0.5"/>',
  restart: '<path d="M4 5A5 5 0 1 1 4 11"/><path d="M4 2V5H7"/>',
  step: '<path d="M3.5 3.5L9.5 8L3.5 12.5Z"/><line x1="12" y1="3.5" x2="12" y2="12.5"/>',
  speed: '<path d="M4 12.5A5 5 0 1 1 12 12.5"/><line x1="8" y1="9.5" x2="10.5" y2="6.5"/><circle cx="8" cy="9.5" r="1" fill="currentColor" stroke="none"/>',
  stop: '<rect x="3.5" y="3.5" width="9" height="9" rx="1"/>',

  // File and project
  open: '<path d="M2 4H6L7.5 5.5H14V12.5H2Z"/><line x1="2" y1="7.5" x2="14" y2="7.5"/>',
  import: '<path d="M2.5 9.5H5.5L6.5 11H9.5L10.5 9.5H13.5V13.5H2.5Z"/><line x1="8" y1="2" x2="8" y2="7.5"/><path d="M5.5 5L8 7.5L10.5 5"/>',
  save: '<line x1="8" y1="2.5" x2="8" y2="10.5"/><path d="M5 7.5L8 10.5L11 7.5"/><line x1="3" y1="13.5" x2="13" y2="13.5"/>',
  edit: '<path d="M11 2.5L13.5 5L5.5 13H3V10.5Z"/><line x1="9.5" y1="4" x2="12" y2="6.5"/>',
  file: '<path d="M3.5 2H10L13 5V14H3.5Z"/><path d="M10 2V5H13"/>',
  'github-link': '<path d="M6.5 5.5H5A2.5 2.5 0 0 0 5 10.5H6.5"/><path d="M9.5 5.5H11A2.5 2.5 0 0 1 11 10.5H9.5"/><line x1="5.5" y1="8" x2="10.5" y2="8"/>',
  'start-page': '<rect x="2.5" y="2.5" width="4" height="4" rx="1"/><rect x="9.5" y="2.5" width="4" height="4" rx="1"/><rect x="2.5" y="9.5" width="4" height="4" rx="1"/><rect x="9.5" y="9.5" width="4" height="4" rx="1"/>',

  // Results
  result: '<rect x="2" y="3" width="8" height="10" rx="1"/><rect x="4.5" y="6" width="3" height="4" rx="0.5"/><rect x="12" y="3" width="2" height="10" rx="0.5"/><line x1="12" y1="8" x2="14" y2="8"/>',
  temperature: '<path d="M6.5 9.5V4A1.5 1.5 0 0 1 9.5 4V9.5A2.5 2.5 0 1 1 6.5 9.5Z"/><line x1="8" y1="6.5" x2="8" y2="11.5"/><circle cx="8" cy="11.5" r="1" fill="currentColor" stroke="none"/>',
  'parts-temperature': '<path d="M2.5 6.5H8.5V12.5H2.5Z"/><path d="M4.5 4V6.5M4.5 12.5V14.5M6.5 12.5V14.5"/><path d="M10.5 9V3.5A1 1 0 0 1 12.5 3.5V9A2.5 2.5 0 1 1 10.5 9Z"/>',
  'parts-heat': '<rect x="3.5" y="9" width="9" height="4.5" rx="1"/><path d="M2 10.5H3.5M2 12.5H3.5M12.5 10.5H14M12.5 12.5H14"/><path d="M5 6.5Q3.5 5.5 5 4.5Q6.5 3.5 5 2.5M8 6.5Q6.5 5.5 8 4.5Q9.5 3.5 8 2.5M11 6.5Q9.5 5.5 11 4.5Q12.5 3.5 11 2.5"/>',
  'heat-flow': '<path d="M2 4Q3.5 2.5 5 4Q6.5 5.5 8 4Q9.5 2.5 11 4Q12.5 5.5 14 4"/><path d="M2 7.5Q3.5 6 5 7.5Q6.5 9 8 7.5Q9.5 6 11 7.5Q12.5 9 14 7.5"/><line x1="2.5" y1="11.5" x2="13.5" y2="11.5"/><path d="M11 9.5L13.5 11.5L11 13.5"/>',
  'current-density': '<line x1="2.5" y1="2.5" x2="2.5" y2="13.5"/><line x1="5" y1="2.5" x2="5" y2="13.5"/><line x1="8.5" y1="2.5" x2="8.5" y2="13.5"/><line x1="13.5" y1="2.5" x2="13.5" y2="13.5"/>',
  'current-flow': '<circle cx="3.5" cy="12" r="1.5"/><path d="M4.5 11L7.5 8H13.5"/><path d="M8 5.5L10.5 8L8 10.5"/><path d="M11 5.5L13.5 8L11 10.5"/>',
  'voltage-drop': '<path d="M2 4H5.5V8.5H9V13H13.5"/><line x1="12" y1="2.5" x2="12" y2="8"/><path d="M10 6L12 8L14 6"/>',
  impedance: '<path d="M2 10H4.5L6 4L8 12L10 4L11.5 10H14"/><line x1="2" y1="13" x2="14" y2="13"/>',
  none: '<circle cx="8" cy="8" r="5.5"/><line x1="4" y1="12" x2="12" y2="4"/>',

  // Measure
  probe: '<rect x="2" y="11.5" width="7" height="2.5" rx="1"/><line x1="5.5" y1="11.5" x2="8" y2="9"/><path d="M7 8L11.5 3.5L13.5 5.5L9 10Z"/><line x1="12.5" y1="4.5" x2="14" y2="3"/>',
  voltmeter: '<circle cx="8" cy="8" r="5.5"/><line x1="8" y1="10.5" x2="10.5" y2="5.5"/><circle cx="8" cy="10.5" r="1" fill="currentColor" stroke="none"/><path d="M5 6L5.5 6.5M8 4.5V5.5"/>',
  ammeter: '<circle cx="8" cy="8" r="5"/><line x1="2" y1="8" x2="14" y2="8"/><path d="M8.5 5.5L11 8L8.5 10.5"/>',
  scope: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M3.5 8C4.5 4 6.5 4 8 8C9.5 12 11.5 12 12.5 8"/>',
  clear: '<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M5.5 5.5L10.5 10.5M10.5 5.5L5.5 10.5"/>',

  // View
  fit: '<path d="M2.5 5.5V2.5H5.5M10.5 2.5H13.5V5.5M13.5 10.5V13.5H10.5M5.5 13.5H2.5V10.5"/>',
  'view-top': '<path d="M8 2.5L13.5 5.5L8 8.5L2.5 5.5Z"/><path d="M2.5 9.5L8 12.5L13.5 9.5"/><circle cx="8" cy="5.5" r="1" fill="currentColor" stroke="none"/>',
  'view-bottom': '<path d="M2.5 6.5L8 3.5L13.5 6.5"/><path d="M8 7.5L13.5 10.5L8 13.5L2.5 10.5Z"/><circle cx="8" cy="10.5" r="1" fill="currentColor" stroke="none"/>',
  'view-three-quarter': '<path d="M8 2L13.5 5V11L8 14L2.5 11V5Z"/><path d="M2.5 5L8 8L13.5 5M8 8V14"/>',
  'turn-over': '<rect x="3.5" y="9" width="8" height="4.5" rx="1"/><path d="M3 6.5A4.5 4 0 0 1 12 6.5"/><path d="M10 4.5L12 6.5L14 4.5"/>',
  'pin-names': '<path d="M2.5 2.5H8L13.5 8L8 13.5L2.5 8Z"/><circle cx="5.5" cy="5.5" r="1" fill="currentColor" stroke="none"/>',
  'zoom-in': '<circle cx="7" cy="7" r="4.5"/><line x1="10.5" y1="10.5" x2="13.5" y2="13.5"/><path d="M7 5V9M5 7H9"/>',
  'zoom-out': '<circle cx="7" cy="7" r="4.5"/><line x1="10.5" y1="10.5" x2="13.5" y2="13.5"/><line x1="5" y1="7" x2="9" y2="7"/>',

  // Panels and app
  explorer: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="6" y1="2.5" x2="6" y2="13.5"/>',
  inspector: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="10" y1="2.5" x2="10" y2="13.5"/>',
  console: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="2" y1="7" x2="14" y2="7"/><path d="M4.5 9L6.5 10.5L4.5 12"/><line x1="8.5" y1="12" x2="11" y2="12"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><line x1="10.5" y1="10.5" x2="13.5" y2="13.5"/>',
  settings: '<path d="M2.5 5H8M12 5H13.5"/><circle cx="10" cy="5" r="2"/><path d="M2.5 11H4M8 11H13.5"/><circle cx="6" cy="11" r="2"/>',
  keys: '<rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="M4.5 6.5H5.5M7.5 6.5H8.5M10.5 6.5H11.5"/><line x1="5" y1="9.5" x2="11" y2="9.5"/>',
  help: '<circle cx="8" cy="8" r="6"/><path d="M6.5 6A1.5 1.5 0 1 1 8 7.5V9"/><circle cx="8" cy="11.5" r="1" fill="currentColor" stroke="none"/>',
  info: '<circle cx="8" cy="8" r="6"/><line x1="8" y1="7.5" x2="8" y2="11.5"/><circle cx="8" cy="5" r="1" fill="currentColor" stroke="none"/>',
  theme: '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5A5.5 5.5 0 0 0 8 13.5Z" fill="currentColor" stroke="none"/>',
  menu: '<line x1="2.5" y1="4" x2="13.5" y2="4"/><line x1="2.5" y1="8" x2="13.5" y2="8"/><line x1="2.5" y1="12" x2="13.5" y2="12"/>',
  more: '<circle cx="3.5" cy="8" r="1.5" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.5" fill="currentColor" stroke="none"/>',

  // Parts, nets and controls
  part: '<rect x="4.5" y="4.5" width="7" height="7" rx="1"/><path d="M6.5 2V4.5M9.5 2V4.5M6.5 11.5V14M9.5 11.5V14M2 6.5H4.5M2 9.5H4.5M11.5 6.5H14M11.5 9.5H14"/>',
  net: '<circle cx="4" cy="4" r="1.5"/><circle cx="4" cy="12" r="1.5"/><circle cx="12.5" cy="8" r="1.5"/><path d="M5 5L8 8L5 11M8 8H11"/>',
  pin: '<rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><circle cx="8" cy="8" r="2.5"/>',
  led: '<path d="M5 9.5V6.5A3 3 0 0 1 11 6.5V9.5"/><line x1="3.5" y1="9.5" x2="12.5" y2="9.5"/><path d="M6.5 9.5V13.5M9.5 9.5V12.5"/><path d="M2.5 3.5L3.5 4.5M13.5 3.5L12.5 4.5"/>',
  button: '<rect x="3.5" y="8.5" width="9" height="4.5" rx="1"/><rect x="5.5" y="3.5" width="5" height="2.5" rx="0.5"/><path d="M8 6V8.5M2 11H3.5M12.5 11H14"/>',
  sensor: '<rect x="2.5" y="4.5" width="5" height="7" rx="1"/><circle cx="5" cy="8" r="1" fill="currentColor" stroke="none"/><path d="M9.5 5.5A3.5 3.5 0 0 1 9.5 10.5"/><path d="M11.5 3.5A6 6 0 0 1 11.5 12.5"/>',
  display: '<rect x="2" y="2.5" width="12" height="8.5" rx="1"/><path d="M4.5 5.5H8.5M4.5 8H11.5"/><path d="M5 11V13.5M8 11V13.5M11 11V13.5"/>',
  supply: '<rect x="2" y="4.5" width="10" height="7" rx="1"/><line x1="14" y1="6.5" x2="14" y2="9.5"/><path d="M5.5 6.5V9.5M8.5 6.5V9.5"/>',
  strip: '<rect x="2" y="5" width="12" height="6" rx="1"/><circle cx="5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="11" cy="8" r="1" fill="currentColor" stroke="none"/>',
  noise: '<path d="M2 8H3.5L5 3.5L7 12.5L9 5L11 11L12.5 8H14"/>',
  wifi: '<path d="M2 6.5A9 9 0 0 1 14 6.5"/><path d="M3.5 8.5A6.5 6.5 0 0 1 12.5 8.5"/><path d="M5.5 10.5A3.5 3.5 0 0 1 10.5 10.5"/><circle cx="8" cy="13" r="1" fill="currentColor" stroke="none"/>',

  // Status and actions
  ok: '<path d="M3 8.5L6.5 12L13 4.5"/>',
  warning: '<path d="M8 2L14 14H2Z"/><line x1="8" y1="6" x2="8" y2="9"/><circle cx="8" cy="11.5" r="1" fill="currentColor" stroke="none"/>',
  error: '<path d="M5.5 2H10.5L14 5.5V10.5L10.5 14H5.5L2 10.5V5.5Z"/><path d="M6 6L10 10M10 6L6 10"/>',
  close: '<path d="M4 4L12 12M12 4L4 12"/>',
  add: '<path d="M8 3V13M3 8H13"/>',
  'chevron-right': '<path d="M6 3.5L10.5 8L6 12.5"/>',
  'chevron-down': '<path d="M3.5 6L8 10.5L12.5 6"/>',
  'chevron-up': '<path d="M3.5 10L8 5.5L12.5 10"/>',
  external: '<path d="M13 9V13.5H2.5V3H7"/><path d="M9.5 2.5H13.5V6.5"/><line x1="7.5" y1="8.5" x2="13.5" y2="2.5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M5.5 10.5H2.5V2.5H10.5V5.5"/>',
  download: '<path d="M3 10.5V13.5H13V10.5"/><line x1="8" y1="2.5" x2="8" y2="10.5"/><path d="M5 7.5L8 10.5L11 7.5"/>',
  lock: '<rect x="3.5" y="7.5" width="9" height="6" rx="1"/><path d="M5.5 7.5V5A2.5 2.5 0 0 1 10.5 5V7.5"/><circle cx="8" cy="10.5" r="1" fill="currentColor" stroke="none"/>',
  unlock: '<rect x="3.5" y="7.5" width="9" height="6" rx="1"/><path d="M5.5 7.5V5A2.5 2.5 0 0 1 10.5 5"/><circle cx="8" cy="10.5" r="1" fill="currentColor" stroke="none"/>',
  eye: '<path d="M2 8C4.5 3.5 11.5 3.5 14 8C11.5 12.5 4.5 12.5 2 8Z"/><circle cx="8" cy="8" r="2"/>',
  'eye-off': '<path d="M2 8C4.5 3.5 11.5 3.5 14 8C11.5 12.5 4.5 12.5 2 8Z"/><circle cx="8" cy="8" r="2"/><line x1="3" y1="13" x2="13" y2="3"/>',
  filter: '<path d="M2.5 3H13.5L9.5 8V13.5L6.5 12V8Z"/>',
  freeze: '<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><line x1="6.5" y1="5.5" x2="6.5" y2="10.5"/><line x1="9.5" y1="5.5" x2="9.5" y2="10.5"/>',
  cursors: '<line x1="5" y1="2.5" x2="5" y2="13.5"/><line x1="11" y1="2.5" x2="11" y2="13.5"/><path d="M3.5 2.5H6.5M3.5 13.5H6.5M9.5 2.5H12.5M9.5 13.5H12.5"/>',
  trigger: '<path d="M2.5 12.5H8V3.5H13.5"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/>',
};

const BASE_ATTRS = [
  ['class', 'icon'],
  ['viewBox', '0 0 16 16'],
  ['width', '16'],
  ['height', '16'],
  ['fill', 'none'],
  ['stroke', 'currentColor'],
  ['stroke-width', '1.5'],
  ['stroke-linecap', 'round'],
  ['stroke-linejoin', 'round'],
];

/** Builds a 16x16 <svg> element; decorative without a title, or labelled with <title> when given */
export function icon(name, title) {
  if (!Object.hasOwn(ICONS, name)) throw new Error(`There is no icon "${name}".`);
  const markup = ICONS[name];
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [key, value] of BASE_ATTRS) svg.setAttribute(key, value);
  if (title) {
    svg.setAttribute('role', 'img');
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  if (svg.appendChild) {
    if (title) {
      const label = document.createElementNS(SVG_NS, 'title');
      label.textContent = title;
      svg.appendChild(label);
    }
    for (const [, tag, attrs] of markup.matchAll(/<([a-z]+)\s+([^>]+?)\/>/g)) {
      const shape = document.createElementNS(SVG_NS, tag);
      for (const [, key, value] of attrs.matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/g)) shape.setAttribute(key, value);
      svg.appendChild(shape);
    }
  } else {
    const label = title ? `<title>${String(title).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</title>` : '';
    svg.innerHTML = label + markup;
  }
  return svg;
}
