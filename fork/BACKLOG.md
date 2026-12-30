# Backlog of this fork

What comes next, in this order. What already works is in [PHYSICS.md](PHYSICS.md) and [viewer/README.md](../viewer/README.md).

**First comes [FEATURES.md](FEATURES.md):** the [test of all Zektopic boards](BOARD-TESTS.md) showed what is missing, and it lists the work with files, acceptance tests and an order, starting with F01. The [checklist](CHECKLIST.md) keeps count. This page holds only what is not there.

## Next

1. **Speed.** An ESP32-C3 with a circuit runs about 30 times slower than real life on a small computer.
2. **More of the STM32 and WCH chips:** their own current, a reset by a low supply, a warning about too much voltage, NRST and BOOT0, 5 V for the CH32V003, and sensors and displays on the board.
3. **Import from GitHub for STM32 and WCH projects.** Today the import looks for ESP32-C3 boards and programs.
4. **Pins that connect as soon as a part is added next to them.** Of 670 real ESP32-C3 designs, 26 % still have no connected pin.
5. **Heat that leaves through the parts.** The heat map of the board lets all heat go through the copper and the board, so it is too warm under tall parts: 85 °C at the warmest spot under the ESPurna's relay. A rough calculation with the relay's own surface halves its share.

## Later

- LED strips on STM32 and WCH chips. The rest is F26.
- Tests that are recorded by clicking, and run again by the MCP server.
- Sensors and displays on the SPI bus, and the missing sensor models.
- Heat fed back into the circuit, a case around the board, and a comparison with a measured board.
- Inductance of the copper, and the antenna: steps 5 and 7 of the plan.
- CAD models for the Blue Pill and Black Pill, as accurate as those of the ESP32 boards.
