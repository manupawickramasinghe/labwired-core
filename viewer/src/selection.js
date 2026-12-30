// The one thing that is selected: a part, a net or a pin. The board, the lists and the inspector all look here.
export class Selection {
  #listeners = new Set();
  /** { kind: 'part' | 'net' | 'pin', id }, or null */
  current = null;

  choose(kind, id) {
    this.#set({ kind, id });
  }

  nothing() {
    this.#set(null);
  }

  is(kind, id) {
    return this.current?.kind === kind && this.current.id === id;
  }

  watch(listener) { this.#listeners.add(listener); }

  #set(next) {
    if (next?.kind === this.current?.kind && next?.id === this.current?.id) return;
    this.current = next;
    for (const listener of this.#listeners) listener(next);
  }
}
