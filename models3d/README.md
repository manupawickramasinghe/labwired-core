# 3D models

Models of real boards and parts, made from CAD with real dimensions. The viewer loads the `.glb` files in [`glb/`](glb).

![The six boards](preview/all.jpg)

| Model | Size of the bare board | Source | Licence |
|---|---|---|---|
| `esp32-c3-supermini` | 17.93 x 22.52 x 1.00 mm | [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad), drawn in FreeCAD from the maker's dimension drawing | MIT |
| `esp32-s3-supermini` | 18.00 x 23.50 x 1.00 mm | [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad), drawn in FreeCAD from the maker's dimension drawing and photos | MIT |
| `esp32-c6-supermini` | 18.00 x 26.04 x 1.00 mm | [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad), drawn in FreeCAD from the maker's dimension drawing and photos | MIT |
| `esp32-h2-supermini` | 18.00 x 23.50 x 1.00 mm | [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad), drawn in FreeCAD from the maker's circuit diagram and board photos | MIT |
| `esp32-c5-supermini` | 17.78 x 27.90 x 1.00 mm | [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad), drawn in FreeCAD from the maker's dimension drawing and photos | MIT |
| `esp32-s31-zero` | 18.00 x 28.00 x 1.60 mm | [esp32-unified-supermini-kicad](https://github.com/Zektopic/esp32-unified-supermini-kicad), drawn in FreeCAD from the maker's design files and photos | MIT |
| `espurna-h-v2` | 50.00 x 43.20 x 1.51 mm | [espurna-board](https://github.com/Zektopic/espurna-board), drawn in KiCad, with the C3 SuperMini on its lower side | No licence file yet; KiCad part models CC-BY-SA 4.0 with the [KiCad exception](https://www.kicad.org/libraries/license/) |

**Single parts**, such as resistors, chips and connectors, are in [`parts/`](parts). They come from KiCad's library and have their own licence, CC BY-SA 4.0.

How each dimension was found, and how sure it is, is in that project's [verification record](https://github.com/Zektopic/esp32-unified-supermini-kicad/blob/main/docs/verification.md).

## How it works

`models.json` lists each model: where its STEP file comes from (commit and SHA-256), its real size, its pins, and the parts that do something, such as "the blue LED is on GPIO8 and lights when the pin is low".

Which level lights an LED comes from these places. Sellers build SuperMini boards in slightly different ways, so yours may differ.

| Board | Source |
|---|---|
| C3 (low), C5 (low) | The CAD repository's own pin tables |
| H2 (high) | [Zephyr's board file](https://github.com/zephyrproject-rtos/zephyr/blob/96283452d1fb6c816892f9aef7de88a81f5e5885/boards/others/esp32h2_supermini/esp32h2_supermini.dts) |
| C6 (high), S3 (high) | One write-up of the circuit by DeepBlueMbedded, [C6](https://deepbluembedded.com/esp32-c6-super-mini-pinout-datasheet-schematic/) and [S3](https://deepbluembedded.com/esp32-s3-super-mini-pinout-datasheet-schematic/): from the pin through 1 kohm to ground |

`build.py` turns the STEP file into a `.glb`:

1. Checks the STEP file against its SHA-256.
2. Converts it, keeping every part as its own named object.
3. Lays the board flat. CAD points z up, the web points y up.
4. Gives each surface its finish. STEP stores colours but not materials, so gold, steel and solder get metal settings here. Colours are never changed.

```sh
pip install -r models3d/requirements.txt
python3 models3d/build.py           # build
python3 models3d/build.py --check   # are the committed files up to date?
python3 -m pytest models3d          # check sizes, parts, pins and materials
```

## Axes and units

Metres. The origin is the middle of the board on its underside. x points right, y points up from the board, and the USB connector points to -z.

Pin positions in `models.json` are in millimetres, as in the KiCad footprint: x from the middle, y down from the USB edge.

## Adding a model

1. Use a source that states its dimensions and whose licence allows it. No models drawn by eye, and none from Slabvolt or Velxio.
2. End every part name in the CAD file with `, <finish>`, for example `U1 ESP32-C3FN4, ic`. The list is `FINISH` in `build.py`.
3. Add an entry to `models.json`, run `build.py` and the tests, and add a preview picture.

## Boards from KiCad

A STEP file that KiCad exports works too. Set `"made_with": "KiCad"` in `models.json` and give:

- `labels`: what each part is, by its reference, from the parts list. The build stops if a part is missing here.
- `module`: the reference of a finished board that sits on this one and already has names and finishes, such as the SuperMini.
- `gpios`: the chip's GPIOs, when the board has no header with pins.

KiCad says nothing about how a surface looks, so `KICAD_COLOURS` in `build.py` picks a finish by colour. The build stops at a colour it does not know. Copper tracks and printing are only there if they were included in the export.
