// Choices that stay on this device: appearance, 3D detail, which docks are open and how large they are, and the recent projects.
const KEY = 'labwired-viewer';
const RECENT = 8;
/** Pixels: [smallest, usual, largest] */
export const SIZES = { explorer: [200, 264, 480], inspector: [260, 320, 560], bottom: [96, 288, 600] };
const DEFAULTS = { theme: 'dark', detail: 'full', closed: [], sizes: {}, recent: [] };

export const clampSize = (dock, size) => Math.round(Math.min(SIZES[dock][2], Math.max(SIZES[dock][0], size)));

export function readSettings(storage) {
  let saved = {};
  try {
    saved = JSON.parse(storage?.getItem(KEY)) ?? {};
  } catch { /* unreadable or blocked: use the defaults */ }
  return {
    theme: ['light', 'dark', 'auto'].includes(saved.theme) ? saved.theme : DEFAULTS.theme,
    detail: saved.detail === 'light' ? 'light' : DEFAULTS.detail,
    closed: Array.isArray(saved.closed) ? saved.closed.filter((c) => c in SIZES) : [],
    sizes: Object.fromEntries(Object.entries(saved.sizes ?? {}).filter(([dock, size]) => dock in SIZES && Number.isFinite(size)).map(([dock, size]) => [dock, clampSize(dock, size)])),
    recent: Array.isArray(saved.recent) ? saved.recent.filter((r) => typeof r?.title === 'string' && /^#\/[^"<>]+$/.test(r.address)).slice(0, RECENT) : [],
  };
}

export function saveSettings(storage, settings) {
  try {
    storage?.setItem(KEY, JSON.stringify(settings));
  } catch { /* private browsing: they last until the page closes */ }
}

/** The project that was just opened goes to the front of the list. project: { address: '#/blink', title } */
export const withRecent = (settings, { address, title }) => ({ ...settings, recent: [{ address, title }, ...settings.recent.filter((r) => r.address !== address)].slice(0, RECENT) });

export const defaults = () => structuredClone(DEFAULTS);
