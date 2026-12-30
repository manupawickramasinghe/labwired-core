# Backlog of this fork

What comes next, in this order. What already works is in [PHYSICS.md](PHYSICS.md) and [viewer/README.md](../viewer/README.md).

The [test of all Zektopic boards](BOARD-TESTS.md) added more: a [checklist](CHECKLIST.md) of what is missing, and [features](FEATURES.md) with files, acceptance tests and an order, ready for a coding agent. The points below are part of them: 1 is F26, 2 is F21 and F24, 4 goes with F17, and "checks before the start" is F40. Points 3, 5 and 6 and the CAD models are only here.

## Next

1. **Interrupts of Rust programs on the ESP32-C3.** Five of upstream's tests with `esp-hal` and Embassy fail as soon as the event scheduler is on, as it is in the browser and on the command line (`cargo test -p labwired-core --features event-scheduler --test esp c3_esp_hal_interrupts`). The programs start, but their interrupts never run. Upstream runs these tests without the scheduler only, so it does not see it.
2. **Speed.** An ESP32-C3 with a circuit runs about 30 times slower than real life on a small computer.
3. **The whole power supply.** USB socket, battery, charger and more regulators, so that a board runs from its real input.
4. **More of the STM32 and WCH chips:** their own current, a reset by a low supply, a warning about too much voltage, NRST and BOOT0, 5 V for the CH32V003, and sensors and displays on the board.
5. **More chips.** The simulator knows many already. Those with a complete pin list come first: CH32V307, CH32X035, STM32G0, STM32L4, STM32F411.
6. **Import from GitHub for STM32 and WCH projects.** Today the import looks for ESP32-C3 boards and programs.
7. **Pins that connect as soon as a part is added next to them.** Of 670 real ESP32-C3 designs, 26 % still have no connected pin.

## Later

- LED strips: their current and supply, a warning when 3.3 V is too low for their data input, APA102, and STM32 and WCH chips.
- Checks before the start, in plain language: a missing pull-up, an LED without a resistor, a pin that must not be low at the start.
- Tests that are recorded by clicking, and run again by the MCP server.
- Sensors and displays on the SPI bus, and the missing sensor models.
- Heat fed back into the circuit, a case around the board, and a comparison with a measured board.
- Inductance of the copper, and the antenna: steps 5 and 7 of the plan.
- CAD models for the Blue Pill and Black Pill, as accurate as those of the ESP32 boards.
