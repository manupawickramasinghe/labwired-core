// Text from the chip, without the colour codes that ESP-IDF adds for terminals.
export class SerialText {
  #rest = '';

  /** A code can be cut in two between calls, so its start is kept for the next one. */
  clean(text) {
    const all = this.#rest + text;
    const cut = all.search(/\x1b(\[[0-9;]*)?$/);
    this.#rest = cut === -1 ? '' : all.slice(cut);
    return (cut === -1 ? all : all.slice(0, cut)).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r(?=\n)/g, '');
  }
}
