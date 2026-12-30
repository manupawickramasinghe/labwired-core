# Part models from KiCad

406 packages that many boards use, from 0201 resistors to ESP32 modules: 7.9 MB in all, up to 140 kB each. The viewer loads a model when a board needs it.

**Licence: [CC BY-SA 4.0 with KiCad's exception](LICENSE), for everything in this folder. The rest of the repository is MIT.** Boards that you draw or show with these models are not affected by the licence. If you pass on the models themselves, keep this file, the licence and the credit.

- **Source:** [kicad-packages3D](https://gitlab.com/kicad/libraries/kicad-packages3D), KiCad's official library, at one fixed commit.
- **Changed:** converted from STEP to glTF by [`../parts.py`](../parts.py): fewer triangles (within 0.03 mm), small numbers, repeated leads stored once, names and finishes for the surfaces.
- **[`sources.json`](sources.json):** for each model the address of the original, its SHA-256 and that of the converted file.
- **[`index.json`](index.json):** the pads of [KiCad's own footprint](https://gitlab.com/kicad/libraries/kicad-footprints) for each model, so that the viewer can check that the leads stand on the pads.

## Credit

The KiCad Libraries contributors. The credits files of the library name for these folders: Maurice (easyw), Frank Severinsen (Shackmeister), Joan (Obijuan), Rene Poeschl, Stefan Olsson, Terje Io, Jan Krieger, Gregor Christandl, Sandhan Sarma, strombom, grob6000, Rasaj, hyOzd, and others in the scripts that made the models. The full lists are in `CREDITS.md` of each folder of the library.

## Adding a part

```sh
python3 models3d/parts.py --add Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step
```

If the footprint has another name than the model, add it after `=`: `...step=Package_TO_SOT_SMD.pretty/SOT-223.kicad_mod`. Run the tests afterwards. Models from GrabCAD or SnapEDA cannot be added: their terms do not allow it.
