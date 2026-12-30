"""Checks on the committed models. Standard library and pytest only.

    python3 -m pytest models3d
"""
import hashlib
import json
import pathlib
import re

import pytest

import build
import glb
import parts

HERE = pathlib.Path(__file__).resolve().parent
MODELS = json.loads((HERE / "models.json").read_text())["models"]


@pytest.fixture(params=MODELS, ids=lambda m: m["id"])
def model(request):
    m = request.param
    doc, blob = glb.read((HERE / "glb" / f"{m['id']}.glb").read_bytes())
    return m, doc, blob


def names(doc):
    return [n["name"] for n in doc["nodes"] if "mesh" in n]


def is_bare_board(name):
    """The board itself, not the one of a module that sits on it"""
    return name.endswith(", pcb") and ": " not in name


def size_mm(doc, keep):
    lo, hi = glb.bounds(doc, keep)
    return [(h - l) * 1000 for l, h in zip(lo, hi)]


def test_every_model_has_a_pinned_source_and_a_licence():
    assert MODELS and len({m["id"] for m in MODELS}) == len(MODELS)
    for m in MODELS:
        s = m["source"]
        assert re.fullmatch(r"[0-9a-f]{40}", s["commit"]) and re.fullmatch(r"[0-9a-f]{64}", s["sha256"])
        assert s["repo"].startswith("https://") and s["license"] and s["credit"]


def test_no_model_is_committed_without_an_entry():
    assert {p.stem for p in (HERE / "glb").glob("*.glb")} == {m["id"] for m in MODELS}


def test_bare_board_has_its_real_size_and_lies_flat(model):
    m, doc, _ = model
    width, length, thickness = m["board_mm"]
    x, y, z = size_mm(doc, is_bare_board)
    # glTF: x is the width, y is up, z is the length. 0.02 mm is below the CAD tolerance.
    assert (x, y, z) == pytest.approx((width, thickness, length), abs=0.02)


def test_board_rests_on_the_ground_plane(model):
    m, doc, _ = model
    lo, hi = glb.bounds(doc, is_bare_board)
    assert lo[1] * 1000 == pytest.approx(0, abs=0.01)
    assert (lo[0] + hi[0]) * 1000 == pytest.approx(0, abs=0.02)


def test_usb_connector_points_to_minus_z(model):
    m, doc, _ = model
    if "usb" not in m["parts"]:
        pytest.skip("no USB connector")
    usb_lo, _ = glb.bounds(doc, lambda n: n.startswith(m["parts"]["usb"]["name"]))
    pcb_lo, _ = glb.bounds(doc, is_bare_board)
    assert usb_lo[2] < pcb_lo[2]  # it sticks out over the edge


def test_every_listed_part_exists_and_sits_on_the_board(model):
    m, doc, _ = model
    width, length, thickness = m["board_mm"]
    for key, part in m["parts"].items():
        own = lambda n, p=part["name"]: n.startswith(p + ", ")
        assert any(map(own, names(doc))), f"{key}: no mesh named {part['name']!r}"
        lo, hi = glb.bounds(doc, own)
        cx, cz = (lo[0] + hi[0]) * 500, (lo[2] + hi[2]) * 500
        assert abs(cx) < width / 2 and abs(cz) < length / 2, key
        above, below = hi[1] * 1000 > thickness, lo[1] < 0
        assert above or (below and m.get("made_with") == "KiCad"), key  # only that one has parts on both sides


def test_led_lenses_can_be_lit_on_their_own(model):
    """The viewer changes one material per LED, so a lens must not share it with other parts."""
    m, doc, _ = model
    leds = [p for k, p in m["parts"].items() if k.startswith("led_")]
    assert leds
    for led in leds:
        lens = [n for n in doc["nodes"] if "mesh" in n and n["name"].startswith(led["name"] + ", led")]
        assert len(lens) == 1, led["name"]
        used = {p["material"] for p in doc["meshes"][lens[0]["mesh"]]["primitives"]}
        others = {p["material"] for n in doc["nodes"] if "mesh" in n and n is not lens[0]
                  for p in doc["meshes"][n["mesh"]]["primitives"]}
        assert not used & others, led["name"]


def test_pins_lie_on_the_gold_pads(model):
    m, doc, _ = model
    if not m["pins"]:
        pytest.skip("no header")
    _, length, _ = m["board_mm"]
    lo, hi = glb.bounds(doc, lambda n: n == "Header pads top, gold")
    assert len({p["name"] for p in m["pins"]}) == len(m["pins"])
    for pin in m["pins"]:
        # KiCad: y runs down from the USB edge. glTF: z = 0 is the middle, USB at -z.
        x, z = pin["at"][0] / 1000, (pin["at"][1] - length / 2) / 1000
        assert lo[0] <= x <= hi[0] and lo[2] <= z <= hi[2], pin["name"]


def test_metal_is_metal_and_plastic_is_not(model):
    _, doc, _ = model
    for material in doc["materials"]:
        pbr = material["pbrMetallicRoughness"]
        assert (pbr["metallicFactor"], pbr["roughnessFactor"]) == build.FINISH[material["name"]]
    metals = {m["name"] for m in doc["materials"] if m["pbrMetallicRoughness"]["metallicFactor"] == 1}
    assert {"gold", "steel", "solder"} <= metals and not {"pcb", "ic", "silk"} & metals


def test_file_is_whole_credited_and_small_enough_for_the_web(model):
    m, doc, blob = model
    assert sum(b["byteLength"] for b in doc["buffers"]) <= len(blob)
    assert all("uri" not in b for b in doc["buffers"])
    assert m["source"]["repo"] in doc["asset"]["copyright"]
    assert glb.triangles(doc) < 100_000
    assert (HERE / "glb" / f"{m['id']}.glb").stat().st_size < 3_500_000


def test_a_step_file_with_the_wrong_hash_is_refused(tmp_path):
    source = MODELS[0]["source"]
    (tmp_path / pathlib.PurePosixPath(source["path"]).name).write_bytes(b"not the file")
    with pytest.raises(SystemExit, match="SHA-256"):
        build.fetch(source, tmp_path)


def test_a_kicad_board_has_every_part_of_its_parts_list_by_name(model):
    m, doc, _ = model
    if m.get("made_with") != "KiCad":
        pytest.skip("not from KiCad")
    found = {n.split(", ")[0].split(": ")[0] for n in names(doc)} - {"Board"}
    assert found == {f"{ref} {label}" for ref, label in m["labels"].items()}


def test_a_colour_that_is_not_known_is_refused():
    doc = {"nodes": [{"name": "top", "children": [1]}, {"name": "R1", "mesh": 0}], "scenes": [{"nodes": [0]}],
           "meshes": [{"primitives": [{"material": 0, "attributes": {}}]}],
           "materials": [{"pbrMetallicRoughness": {"baseColorFactor": [0.3, 0.9, 0.9, 1]}}]}
    with pytest.raises(SystemExit, match="R1 1k has the unknown colour"):
        build.name_kicad_parts(doc, {"id": "x", "labels": {"R1": "1k"}})


# --- single parts from KiCad's library, see parts/README.md ---

PARTS = HERE / "parts"
SOURCES = json.loads((PARTS / "sources.json").read_text())
INDEX = json.loads((PARTS / "index.json").read_text())


def test_every_part_has_a_source_a_hash_and_the_licence():
    names = {p.stem for p in (PARTS / "glb").glob("*.glb")}
    assert names == set(SOURCES["parts"]) == set(INDEX) and len(names) > 300
    commit = SOURCES["source"]["commit"]
    assert re.fullmatch(r"[0-9a-f]{40}", commit) and re.fullmatch(r"[0-9a-f]{40}", SOURCES["footprints"]["commit"])
    for name, part in SOURCES["parts"].items():
        assert part["url"].startswith(f"{SOURCES['source']['repo']}/-/raw/{commit}/"), name
        assert re.fullmatch(r"[0-9a-f]{64}", part["sha256"]), name
        data = (PARTS / "glb" / f"{name}.glb").read_bytes()
        assert hashlib.sha256(data).hexdigest() == part["glb_sha256"], name
        assert "CC BY-SA 4.0" in glb.read(data)[0]["asset"]["copyright"], name
    licence = (PARTS / "LICENSE").read_text()
    assert "Attribution-ShareAlike 4.0 International" in licence and "waives article 3" in licence
    assert "MIT" in (PARTS / "README.md").read_text()


def test_the_parts_are_small():
    sizes = [p.stat().st_size for p in (PARTS / "glb").glob("*.glb")]
    assert sum(sizes) < 8_000_000 and max(sizes) < 150_000


# real sizes from the names and data sheets: width, height above the board, depth in mm
SIZES = {
    "R_0402_1005Metric": (1.0, 0.35, 0.5), "R_0805_2012Metric": (2.0, None, 1.25), "C_1206_3216Metric": (3.2, None, 1.6),
    "LQFP-48_7x7mm_P0.5mm": (9.0, 1.6, 9.0), "LQFP-100_14x14mm_P0.5mm": (16.0, 1.6, 16.0), "SOIC-8_3.9x4.9mm_P1.27mm": (6.0, 1.75, 4.9),
    "QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm": (5.0, None, 5.0), "ESP32-C3-WROOM-02": (18.0, 3.2, 20.0),
}


@pytest.mark.parametrize("name", SIZES)
def test_parts_have_their_real_size(name):
    lo, hi = part_bounds(name)
    for got, want in zip((hi[0] - lo[0], hi[1], hi[2] - lo[2]), SIZES[name]):
        assert want is None or got == pytest.approx(want, abs=0.12)


def part_bounds(name):
    corners = parts.corners_of((PARTS / "glb" / f"{name}.glb").read_bytes(), "")
    return corners.min(axis=0), corners.max(axis=0)


@pytest.mark.parametrize("name", sorted(INDEX))
def test_every_lead_stands_on_its_pad(name):
    """In KiCad's own footprint, every pad has a corner of the part on it, or beside it by at most 0.15 mm"""
    entry = INDEX[name]
    corners = parts.placed(parts.corners_of((PARTS / "glb" / f"{name}.glb").read_bytes(), ""), entry.get("place"))
    low = corners[corners[:, 1] < 0.12]
    # a large pad under the middle is met by a flat face, whose corners are elsewhere, and is often drawn as many small ones
    numbers = [pad[0] for pad in entry["pads"]]
    leads = [pad for pad in entry["pads"] if numbers.count(pad[0]) < 5 and pad[0]]
    empty = [pad[0] for pad in leads if not parts.over(low, pad, 0.15).any()]
    assert empty == ODD.get(name, [])


# the coin itself is the contact, and is not part of the holder
ODD = {"BatteryHolder_Keystone_3034_1x20mm": ["2"]}
