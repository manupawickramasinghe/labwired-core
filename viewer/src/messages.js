// What a person should know about the project and its simulation, in one list: problems, warnings and notes.
export const LEVELS = { bad: 'Problems', warning: 'Warnings', info: 'Notes' };

export class Messages {
  #from = new Map(); // source -> its messages
  #listeners = new Set();

  /** All messages of one source, in place of those before. messages: [{ level: 'bad' | 'warning' | 'info', text, ref?: of a part, about?: a short word for the first column }] */
  set(source, messages) {
    const same = JSON.stringify(this.#from.get(source) ?? []) === JSON.stringify(messages);
    if (same) return;
    if (messages.length) this.#from.set(source, messages); else this.#from.delete(source);
    for (const listener of this.#listeners) listener();
  }

  clear() {
    this.#from.clear();
    for (const listener of this.#listeners) listener();
  }

  watch(listener) { this.#listeners.add(listener); }

  /** The worst first, otherwise in the order in which they came */
  get list() {
    const order = Object.keys(LEVELS);
    return [...this.#from].flatMap(([source, messages]) => messages.map((m) => ({ source, ...m }))).sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
  }

  /** { bad, warning, info } */
  get counts() {
    const { list } = this;
    return Object.fromEntries(Object.keys(LEVELS).map((level) => [level, list.filter((m) => m.level === level).length]));
  }
}
