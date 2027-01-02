# Two tracks that somebody measured

`stub-long.csv` and `stub-short.csv` are from [antmicro/gerber2ems](https://github.com/antmicro/gerber2ems) at commit `487f5478ff29cb54a08aacdbd948753000ba0773`, `examples/stub_long/vna.csv` and `examples/stub_short/vna.csv`. Copyright (c) 2023-2026 Antmicro, [Apache-2.0](LICENSE).

Changed: only every fifth line was kept, and only the first three columns: MHz, and S11 as real and imaginary part. A network analyser measured them on real boards, 0.2 to 6 GHz, 50 ohm. No code of gerber2ems is used.

Each is a track with a side branch that has an open end. The sizes in `lines-chain.test.js` were read from the Gerber files beside them and from their stack-up.
