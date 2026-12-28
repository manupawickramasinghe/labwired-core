// Choices that stay on this device: appearance, 3D detail, and which panels are open.
const KEY = 'labwired-viewer';
const DEFAULTS = { theme: 'auto', detail: 'full', closed: [] };

export function readSettings(storage) {
  let saved = {};
  try {
    saved = JSON.parse(storage?.getItem(KEY)) ?? {};
  } catch { /* unreadable or blocked: use the defaults */ }
  return {
    theme: ['light', 'dark'].includes(saved.theme) ? saved.theme : DEFAULTS.theme,
    detail: saved.detail === 'light' ? 'light' : DEFAULTS.detail,
    closed: Array.isArray(saved.closed) ? saved.closed.filter((c) => typeof c === 'string') : [],
  };
}

export function saveSettings(storage, settings) {
  try {
    storage?.setItem(KEY, JSON.stringify(settings));
  } catch { /* private browsing: they last until the page closes */ }
}

export const defaults = () => structuredClone(DEFAULTS);
