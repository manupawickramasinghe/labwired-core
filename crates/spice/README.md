# labwired-spice

The circuit solver of LabWired's branch `codex/analog-stm32-v2-adc` (commit
c03d758477) on its own, without the firmware simulator, and a small command
that asks it about a board's circuit.

`labwired_core::analog` runs a circuit together with firmware. This newer copy
adds frequency response, noise, transfer functions, poles and zeros, how far
each part moves a voltage, transmission lines and many SPICE macro-models. It
can go when upstream merges its branch.

```sh
cargo run -q -p labwired-spice -- parts crates/spice/tests/fixtures/boards/mains-sensor.cir AD 50
```

```text
AD 0.354116 V
CA +1% moves it +0.9944%
C2A +1% moves it -0.9942%
RF +1% moves it -0.7060%
RFB +1% moves it +0.7055%
```

That is the mains sensor of ESPurna v2: the capacitors CA and C2A decide how
well it measures, more than its resistors.

| Command | Answers |
| --- | --- |
| `op CIRCUIT` | the voltage of every node at rest |
| `ac CIRCUIT NODE HERTZ...` | size and phase of a node at each frequency |
| `parts CIRCUIT NODE dc\|HERTZ` | how far one per cent more of each resistor, capacitor and coil moves the node |
| `run CIRCUIT STEP STOP NODE...` | the lowest, highest and last voltage over time |

It ends with code 2 and one line of plain text when it cannot answer. What it
wants to add to an answer goes to standard error as a line that starts with
`note:`, such as a model value it does not use.

`run` stops at every edge of a source, takes short steps after an edge or a
switch, and repeats the run with half the step until no figure moves by more
than 0.5 % of the node's range. When five million steps are not enough for
that, it says so. `STEP` is the longest step, so a smaller one only makes it
surer. Starting voltages (`.ic`, `ic=`, `uic`) count for `run` alone: `op`,
`ac` and `parts` look at the circuit at rest.

Values are read as SPICE reads them: `1M` is a thousandth and `1Meg` a
million, `4k7` is 4k. `u`, `µ` and `μ` are all a millionth. A `PULSE` with no
width stays up, as in ngspice; a width written as 0 makes a triangle, where
ngspice would stay up too.

Limits: 512 unknowns (nodes, plus the currents of sources and coils). No
`.include` from the command. MOSFETs and JFETs are level 1 only, larger models
need ngspice. The linear and buck regulator models are those of the branch;
`labwired_core::analog` has later corrections for a lifted reference and for a
lost input.

Checked against ngspice 42 on the two circuits in `tests/fixtures/boards`: the
mains sensor of ESPurna v2 at rest, at 50 Hz and at 1 kHz, and a 1.8 V
output on a 50 ohm line. Also on mains bridges of one and three phases, a
switching stage, a ringing supply and short pulses. `parts` agrees with really changing the part.
