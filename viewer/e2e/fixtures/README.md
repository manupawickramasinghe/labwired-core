# Programs for the page tests

| File | What it is | Source and licence |
|---|---|---|
| `xiao-bme280-flash.bin` | Arduino sketch that reads a BME280 over I2C (GPIO6 and 7, address 0x77) and prints the temperature | [`examples/xiao-esp32c3-bme280`](../../../examples/xiao-esp32c3-bme280/README.md) in this repository, MIT. It contains the Arduino core (LGPL-2.1-or-later) and ESP-IDF (Apache-2.0), unchanged |
| `oled-picture.txt` | The picture that `crates/wasm/tests/fixtures/esp32c3-oled-demo-flash.bin` draws, from [`examples/esp32c3-oled-demo`](../../../examples/esp32c3-oled-demo/main/main.c) | Taken from the simulator and compared by eye with the source |

`xiao-bme280-flash.bin` is the app from `tests/fixtures/tier1/seeed-xiao-esp32c3-bme280.elf`, made with `esptool --chip esp32c3 elf2image --flash-mode dio --flash-freq 80m --flash-size 4MB` (esptool 5.4.0), joined with that ELF's partition table and with the ESP-IDF bootloader from `crates/wasm/tests/fixtures/esp32c3-hello-world-flash.bin`. The flash size in the bootloader's header was changed from 2 to 4 MB, and its checksum with it.
