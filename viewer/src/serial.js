// Text from the chip, without the colour codes that ESP-IDF adds for terminals.

const linesOf = (text) => text.split('\n').slice(0, -1);

/** What a program says only on the chip's own USB port. Many programs say the same on UART0 too, and that is there already */
export class UsbText {
  #onUart = new Map(); // line -> how often UART0 said it
  #rest = '';
  #before = '';
  #done = 0;
  #usbRest = '';
  #pending = [];

  uart(text) {
    const lines = (this.#rest + text).split('\n');
    this.#rest = lines.pop();
    for (const line of lines) this.#onUart.set(line, (this.#onUart.get(line) ?? 0) + 1);
  }

  /** Delta variant for drained USB-Serial-JTAG streams: holds complete lines one poll so slower UART0 can match them first. */
  push(text) {
    const lines = (this.#usbRest + text).split('\n');
    this.#usbRest = lines.pop();
    const ready = this.#pending;
    this.#pending = lines;
    return ready.filter((line) => {
      const count = this.#onUart.get(line) ?? 0;
      if (count) this.#onUart.set(line, count - 1);
      return !count;
    }).map((line) => `${line}\n`).join('');
  }

  /** all: everything said on USB that UART0 did not say first. Call it now and then: a line counts once it was there the time before too, because UART0 is slower */
  read(all) {
    if (!all.startsWith(this.#before)) [this.#before, this.#done] = ['', 0];
    const lines = linesOf(this.#before).slice(this.#done);
    this.#before = all;
    this.#done += lines.length;
    return lines.filter((line) => {
      const count = this.#onUart.get(line) ?? 0;
      if (count) this.#onUart.set(line, count - 1);
      return !count;
    }).map((line) => `${line}\n`).join('');
  }
}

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
