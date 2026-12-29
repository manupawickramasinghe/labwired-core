// Which buttons of the 3D board can be pressed, and what a press does.

const SAME = { reset: ['reset', 'rst'] }; // people write it both ways

/**
 * parts: of the board's model, with buttons as button_<name>. buttons: the controls of the circuit; press_<name> belongs
 * to the button of that name. coldReset: there is no circuit around the chip, so a reset is a fresh start of the chip
 * -> [{ name: of the part, signal, seconds: the least time it stays down } or { name, restart: true }]
 */
export function pressable(parts, { buttons = [], coldReset = false } = {}) {
  return Object.entries(parts).filter(([key]) => key.startsWith('button_')).flatMap(([key, { name }]) => {
    const what = key.slice('button_'.length).toLowerCase();
    const signals = (SAME[what] ?? [what]).map((n) => `ui.press_${n}.on`);
    const found = buttons.find((b) => signals.includes(b.signal.toLowerCase()));
    if (found) return [{ name, signal: found.signal, seconds: found.seconds }];
    return what === 'reset' && coldReset ? [{ name, restart: true }] : [];
  });
}
