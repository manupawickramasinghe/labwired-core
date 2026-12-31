# labwired-spice

The circuit solver of LabWired's branch `codex/analog-stm32-v2-adc` (commit
c03d758477) on its own, without the firmware simulator, and a small command
that asks it about a board's circuit.

`labwired_core::analog` runs a circuit together with firmware. This newer copy
adds frequency response, noise, transfer functions, poles and zeros, how far
each part moves a voltage, transmission lines and many SPICE macro-models. It
can go when upstream merges its branch.

```sh
cargo run -q -p labwired-spice -- parts crates/spice/tests/fixtures/boards/espurna-v2.cir V_SENSE 50
```

```text
V_SENSE 0.354118 V
C8 +1% moves it -0.9944%
C1 +1% moves it +0.9944%
R7 +1% moves it -0.7060%
R8 +1% moves it +0.7055%
```

So C1 and C8 decide how well that board measures the mains.

| Command | Answers |
| --- | --- |
| `op CIRCUIT` | the voltage of every node at rest |
| `ac CIRCUIT NODE HERTZ...` | size and phase of a node at each frequency |
| `parts CIRCUIT NODE dc\|HERTZ` | how far one per cent more of each resistor, capacitor and coil moves the node |
| `run CIRCUIT STEP STOP NODE...` | the lowest, highest and last voltage over time |

It ends with code 2 and one line of plain text when it cannot answer.

Limits: 512 unknowns (nodes, plus the currents of sources and coils). No
`.include` from the command. MOSFETs and JFETs are level 1 only, larger models
need ngspice. The linear and buck regulator models are those of the branch;
`labwired_core::analog` has later corrections for a lifted reference and for a
lost input.

Checked against ngspice 42 on the two circuits in `tests/fixtures/boards`: the
divider that measures the mains on ESPurna v2 at rest and at 50 Hz, and a 1.8 V
output on a 50 ohm line. `parts` agrees with really changing the part.
