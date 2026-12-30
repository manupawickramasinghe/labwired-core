# Rainbow on eight WS2812 LEDs

An ESP32-C3 SuperMini sends colours to eight WS2812B LEDs on GPIO8, through 330 ohm.

- `board.kicad_pcb`: the board, drawn for this example.
- `sketch/sketch.ino`: the program. It uses only functions of the Arduino core.
- `firmware.bin`: the sketch as a flash image, built with version 3.3.13 of Espressif's [Arduino core](https://github.com/espressif/arduino-esp32) (LGPL-2.1, with ESP-IDF, Apache-2.0), and without the empty end of the flash.

To build it again:

```sh
arduino-cli core install esp32:esp32@3.3.13 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli compile -b esp32:esp32:esp32c3 --build-path out sketch
```

The flash image is `out/sketch.ino.merged.bin`.
