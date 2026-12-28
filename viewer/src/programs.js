// Programs that come with the viewer.
import blinkElf from '../../examples/esp32c3-blinky/firmware/esp32c3_blinky.elf?url';
import blinkSystem from '../../examples/esp32c3-blinky/system.yaml?raw';
import c3 from '../../configs/chips/esp32c3.yaml?raw';

export const programs = [
  {
    title: 'Blink',
    board: 'esp32-c3-supermini',
    note: 'This program prints LED ON when it sets GPIO8 high. On this board the blue LED lights when GPIO8 is low, so the light and the text are opposite, as on the real board.',
    system: blinkSystem,
    chip: c3,
    firmware: blinkElf,
    clockHz: 160_000_000,
    slowMotion: 200_000, // cycles a second: about one blink a second
  },
];
