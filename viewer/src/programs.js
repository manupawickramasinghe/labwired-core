// Programs that come with the viewer, and programs that people open.
import blinkElf from '../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf?url';
import blinkSystem from '../../examples/esp32c3-blinky/system.yaml?raw';
import dromUrl from '../../crates/core/roms/esp32c3/esp32c3_drom.bin?url';
import iromUrl from '../../crates/core/roms/esp32c3/esp32c3_rom.bin?url';
import c3 from '../../configs/chips/esp32c3.yaml?raw';
import { identify } from './firmware.js';

async function get(url) {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`a file is missing from this page (${reply.status})`);
  return new Uint8Array(await reply.arrayBuffer());
}

export const programs = [
  {
    title: 'Blink',
    board: 'esp32-c3-supermini',
    note: 'This program prints LED ON when it sets GPIO8 high. On this board the blue LED lights when GPIO8 is low, so the light and the text are opposite, as on the real board.',
    system: blinkSystem,
    chip: c3,
    parts: async () => ({ firmware: await get(blinkElf) }),
    clockHz: 160_000_000,
    slowMotion: 200_000, // cycles a second: about one blink a second
  },
];

/** A program from the visitor's own file. It stays in the browser. */
export function openProgram(name, bytes) {
  const kind = identify(bytes);
  return {
    title: name,
    note: 'Your file stays on this device. Only the chip is simulated: a pin that nothing drives reads low, so a button that relies on an outside pull-up looks pressed.',
    system: 'name: opened-file\nchip: esp32c3\nexternal_devices: []\n',
    chip: c3,
    clockHz: 160_000_000,
    slowMotion: 200_000,
    startFast: true, // an operating system takes a while to start
    parts: async () => (kind === 'elf' ? { firmware: bytes } : {
      blobs: { esp32c3_flash: bytes, esp32c3_irom: await get(iromUrl), esp32c3_drom: await get(dromUrl) },
    }),
  };
}
