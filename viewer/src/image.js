// Program files that are not .elf, made into one: the simulator starts .elf files.
const FLASH = 0x08000000;
const MOST = 16 * 1024 * 1024;

const word = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

/** Intel HEX -> [{ at: address, bytes }], one for each piece without a gap, by address. Throws if the file is damaged */
export function readHex(text) {
  const pieces = [];
  let high = 0;
  let ended = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || ended) return;
    const bad = (why) => new Error(`Line ${i + 1} of this .hex file ${why}. The file is damaged: build or download it again.`);
    if (!/^:([\da-f]{2}){5,}$/i.test(line)) throw bad('is not Intel HEX');
    const all = Uint8Array.from(line.slice(1).match(/../g), (two) => parseInt(two, 16));
    if (all.length !== all[0] + 5) throw bad('has the wrong length');
    if (all.reduce((sum, b) => sum + b, 0) & 255) throw bad('has a wrong checksum');
    const [data, at, kind] = [all.subarray(4, -1), (all[1] << 8) | all[2], all[3]];
    if (kind === 1) ended = true;
    if (kind === 2) high = ((data[0] << 8) | data[1]) * 16;
    if (kind === 4) high = ((data[0] << 8) | data[1]) * 65536;
    if (kind === 0 && data.length) pieces.push({ at: high + at, bytes: data });
  });
  if (!ended) throw new Error('The end of this .hex file is missing. Build or download it again.');
  pieces.sort((a, b) => a.at - b.at);
  const joined = [];
  for (const piece of pieces) {
    const last = joined.at(-1);
    if (last && last.at + last.size === piece.at) {
      last.parts.push(piece.bytes);
      last.size += piece.bytes.length;
    } else joined.push({ at: piece.at, size: piece.bytes.length, parts: [piece.bytes] });
  }
  return joined.map(({ at, size, parts }) => {
    const bytes = new Uint8Array(size);
    let to = 0;
    for (const part of parts) { bytes.set(part, to); to += part.length; }
    return { at, bytes };
  });
}

/** Does this flash image start like one for a Cortex-M: the end of the stack in RAM, and a first instruction in flash? */
export function startsLikeArm(bytes, flashBase = FLASH) {
  const [stack, first] = [word(bytes, 0), word(bytes, 4)];
  return bytes.length >= 8 && stack > 0x20000000 && stack <= 0x20100000 && stack % 4 === 0 && first % 2 === 1 && ((first >= flashBase && first < flashBase + MOST) || first < MOST);
}

/** pieces: from readHex()/readUf2(), or one for a .bin -> the bytes of an .elf file. arm: or else RISC-V */
export function elfOf(pieces, arm, flashBase = FLASH) {
  // programs may be written for address 0, where the chip shows its flash memory too
  const placed = pieces.map(({ at, bytes }) => ({ at: flashBase !== 0 && at < MOST ? at + flashBase : at, bytes }));
  const first = placed.find(({ at, bytes }) => at <= flashBase && at + bytes.length >= flashBase + 8);
  if (!first) throw new Error(`This program has nothing at the start of the flash memory, 0x${flashBase.toString(16).padStart(8, '0')}, where the chip begins.`);
  const vecOffset = flashBase === 0x10000000 && first.bytes.length >= 0x108 && flashBase - first.at + 0x108 <= first.bytes.length ? 0x100 : 0;
  const entry = arm ? word(first.bytes, flashBase - first.at + vecOffset + 4) : flashBase;
  const HEAD = 52 + 32 * placed.length;
  const file = new Uint8Array(HEAD + placed.reduce((sum, p) => sum + p.bytes.length, 0));
  const view = new DataView(file.buffer);
  file.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
  [[16, 2], [18, arm ? 40 : 243], [40, 52], [42, 32], [44, placed.length], [46, 40]].forEach(([at, v]) => view.setUint16(at, v, true));
  [[20, 1], [24, entry], [28, 52]].forEach(([at, v]) => view.setUint32(at, v, true));
  let from = HEAD;
  placed.forEach(({ at, bytes }, i) => {
    [1, from, at, at, bytes.length, bytes.length, 5, 4].forEach((v, k) => view.setUint32(52 + i * 32 + k * 4, v, true)); // to load, may be read and run
    file.set(bytes, from);
    from += bytes.length;
  });
  return file;
}

/** What an .elf file says about itself: { arm, small: only 16 registers, as on the CH32V003, first: lowest address in flash, stack: where it ends, for a Cortex-M } */
export function aboutElf(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const [from, size, count] = [view.getUint32(28, true), view.getUint16(42, true), view.getUint16(44, true)];
  const loads = Array.from({ length: count }, (_, i) => from + i * size).filter((at) => at + 32 <= bytes.length && view.getUint32(at, true) === 1 && view.getUint32(at + 16, true))
    .map((at) => ({ offset: view.getUint32(at + 4, true), at: view.getUint32(at + 12, true) })).sort((a, b) => a.at - b.at);
  const arm = view.getUint16(18, true) === 40;
  return { arm, small: !arm && Boolean(view.getUint32(36, true) & 8), first: loads[0]?.at, stack: arm && loads[0] && loads[0].offset + 4 <= bytes.length ? word(bytes, loads[0].offset) : undefined };
}
