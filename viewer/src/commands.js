// Everything that can be done on the page, once. The toolbar, the menus, the keyboard, the command search and AI
// agents (window.labwired) all run the same commands, so they can never do different things.

/** 'Mod+Shift+K' for a key press; Mod is Ctrl, or Cmd on a Mac */
export const keysOf = ({ key, ctrlKey, metaKey, shiftKey, altKey }) =>
  [(ctrlKey || metaKey) && 'Mod', altKey && 'Alt', shiftKey && key.length > 1 && 'Shift', key.length === 1 ? key.toUpperCase() : key].filter(Boolean).join('+');

export class Commands {
  #all = new Map();
  #listeners = new Set();

  /**
   * command: {
   *   id: 'result.temperature', title: 'Temperature', group: 'Results', hint: what it does, in one sentence,
   *   icon: name in icons.js, keys: 'T',
   *   run: (args) => what an agent gets back, or a promise of it,
   *   args: { name: 'what it is' } for commands that need more than a click,
   *   enabled: () => true, or a sentence that says why not, checked: () => boolean for a switch }
   */
  add(...commands) {
    for (const command of commands) {
      if (!/^[a-z]+(\.[a-z0-9-]+)+$/.test(command.id)) throw new Error(`"${command.id}" is not a name for a command`);
      if (this.#all.has(command.id)) throw new Error(`the command ${command.id} exists already`);
      const twin = command.keys && [...this.#all.values()].find((c) => c.keys === command.keys);
      if (twin) throw new Error(`${command.id} and ${twin.id} both use ${command.keys}`);
      this.#all.set(command.id, command);
    }
    this.changed();
  }

  /** null, or why the command cannot run now */
  whyNot(id) {
    const command = this.#all.get(id);
    if (!command) return `There is no command "${id}".`;
    const enabled = command.enabled?.() ?? true;
    return enabled === true ? null : enabled || 'Not possible now.';
  }

  async run(id, args = {}) {
    const why = this.whyNot(id);
    if (why) throw new Error(why);
    const command = this.#all.get(id);
    const missing = Object.keys(command.args ?? {}).filter((name) => args[name] === undefined && !command.args[name].startsWith('optional'));
    if (missing.length) throw new Error(`${id} needs ${missing.join(' and ')}: ${missing.map((name) => command.args[name]).join('; ')}.`);
    const result = await command.run(args);
    this.changed();
    return result;
  }

  /** [{ id, title, group, hint, icon, keys, args, checked, disabled: why, or null }] */
  list() {
    return [...this.#all.values()].map(({ id, title, group, hint, icon, keys, args, checked }) => ({ id, title, group, hint, icon, keys, args, checked: checked?.(), disabled: this.whyNot(id) }));
  }

  /** The commands for what somebody typed, the best first. Commands that cannot run now come last */
  search(text) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const score = ({ title, group = '', hint = '', id }) => {
      const [name, all] = [title.toLowerCase(), `${title} ${group} ${hint} ${id}`.toLowerCase()];
      if (!words.every((word) => all.includes(word))) return 0;
      return words.reduce((sum, word) => sum + (name.startsWith(word) ? 4 : name.includes(` ${word}`) ? 3 : name.includes(word) ? 2 : 1), 1);
    };
    return this.list().map((c) => ({ ...c, score: score(c) - (c.disabled ? 0.5 : 0) })).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
  }

  /** Runs the command for a key press. -> did it? */
  press(event) {
    const command = [...this.#all.values()].find((c) => c.keys === keysOf(event));
    if (!command || this.whyNot(command.id)) return false;
    this.run(command.id);
    return true;
  }

  /** Calls back when a command was run or added, or when changed() says that a state moved */
  watch(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  changed() {
    for (const listener of this.#listeners) listener();
  }
}

export const commands = new Commands();
