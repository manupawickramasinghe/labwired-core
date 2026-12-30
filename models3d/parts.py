#!/usr/bin/env python3
"""Make the small part models in models3d/parts from KiCad's official 3D library.

    pip install -r models3d/requirements.txt
    python3 models3d/parts.py              # every part in parts/sources.json
    python3 models3d/parts.py --check      # rebuild, and fail if the committed files differ
    python3 models3d/parts.py --add Resistor_SMD.3dshapes/R_0402_1005Metric.step ...   # new parts, pinned as they are now
    python3 models3d/parts.py --cache DIR  # keep the downloads there

parts/sources.json pins the commit of the library and the SHA-256 of every file. parts/index.json is for the viewer: the
pads of KiCad's own footprint for each part, [number, x, y, width, height] in mm, x to the right and y down.
"""
import argparse
import hashlib
import json
import os
import pathlib
import re
import sys
import tempfile
import time
import urllib.parse
import urllib.request

import numpy as np

import glb
from build import CACHE, FINISH, KICAD_COLOURS

HERE = pathlib.Path(__file__).resolve().parent / "parts"
TOL_MM, TOL_RAD = 0.03, 0.55

# colours that only a few parts have, linear RGB as in build.py
COLOURS = KICAD_COLOURS | {
    (0.45, 0.01, 0.00): "red", (0.06, 0.06, 0.06): "black", (0.05, 0.06, 0.06): "black", (0.11, 0.11, 0.11): "shield",
    (0.75, 0.46, 0.21): "res", (0.22, 0.22, 0.22): "black", (0.00, 0.00, 1.00): "blue", (0.19, 0.19, 0.19): "steel",
    (0.76, 0.76, 0.76): "white", (0.82, 0.82, 0.78): "tin", (0.15, 0.14, 0.14): "ic", (0.69, 0.66, 0.60): "mark",
    (0.45, 0.06, 0.01): "brass", (0.47, 0.15, 0.03): "brass", (0.64, 0.64, 0.57): "tin", (0.78, 0.77, 0.62): "white",
    (0.00, 0.00, 0.00): "black", (0.00, 0.36, 0.52): "blue", (0.00, 0.41, 1.00): "blue", (0.01, 0.01, 0.07): "pcb", (0.07, 0.07, 0.07): "black",
    (0.13, 0.06, 0.00): "ceramic", (0.13, 0.45, 0.02): "green", (0.17, 0.17, 0.17): "steel", (0.27, 0.27, 0.27): "black", (0.40, 0.40, 0.40): "steel",
    (0.51, 0.51, 0.51): "steel", (0.60, 0.60, 0.60): "steel", (0.67, 0.32, 0.01): "gold", (0.86, 0.74, 0.50): "gold",
}
METAL = {name for name, (metallic, _) in FINISH.items() if metallic}


def download(url: str, path: pathlib.Path) -> bytes:
    if path.exists():
        return path.read_bytes()
    time.sleep(0.4)  # one file at a time, and not in a hurry
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "parts.py"}), timeout=120) as reply:
        data = reply.read()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return data


def raw(source: dict, path: str) -> str:
    return f"{source['repo']}/-/raw/{source['commit']}/{urllib.parse.quote(path)}"


def triangles(doc: dict, blob: bytes) -> dict:
    """-> { colour: (points, normals) }, three rows for each triangle, in mm with z up as in the CAD file"""
    kinds = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}

    def read(index):
        accessor = doc["accessors"][index]
        view = doc["bufferViews"][accessor["bufferView"]]
        width = {"SCALAR": 1, "VEC3": 3}[accessor["type"]]
        at = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        kind = np.dtype(kinds[accessor["componentType"]])
        assert view.get("byteStride", kind.itemsize * width) == kind.itemsize * width
        return np.frombuffer(blob, kind, accessor["count"] * width, at).reshape(-1, width)

    found = {}

    def visit(index, parent):
        node = doc["nodes"][index]
        world = parent @ np.array(glb._matrix(node))
        if "mesh" in node:
            for prim in doc["meshes"][node["mesh"]]["primitives"]:
                order = read(prim["indices"]).ravel()
                points = read(prim["attributes"]["POSITION"])[order] @ world[:3, :3].T + world[:3, 3]
                normals = read(prim["attributes"]["NORMAL"])[order] @ np.linalg.inv(world[:3, :3])
                colour = tuple(doc["materials"][prim["material"]]["pbrMetallicRoughness"].get("baseColorFactor", (1, 1, 1))[:3])
                found.setdefault(colour, []).append((points * 1000, normals / np.linalg.norm(normals, axis=1, keepdims=True)))
        for child in node.get("children", ()):
            visit(child, world)

    for root in doc["scenes"][0]["nodes"]:
        visit(root, np.eye(4))
    return {colour: tuple(np.concatenate(x) for x in zip(*lists)) for colour, lists in found.items()}


def finish_of(name: str, colour) -> str:
    near = tuple(round(c, 2) for c in colour)
    if near not in COLOURS:
        sys.exit(f"{name} has the unknown colour {near}; add it to COLOURS")
    return COLOURS[near]


def pieces(points: np.ndarray) -> np.ndarray:
    """The number of the connected piece that each triangle belongs to"""
    _, corner = np.unique(np.round(points, 4), axis=0, return_inverse=True)
    corner = corner.reshape(-1, 3)
    parent = np.arange(corner.max() + 1)

    def top(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b, c in corner:
        parent[top(b)] = top(a)
        parent[top(c)] = top(a)
    return np.array([top(a) for a in corner[:, 0]])


def repeated(points: np.ndarray, normals: np.ndarray) -> list:
    """Find pieces that are the same but for their place and quarter turns, such as the leads of a chip.
    -> [(points, normals, [(quarters, shift)])], which gives everything back. points in mm, z up"""
    turn = lambda a, quarters: a @ np.array([[[1, 0], [0, 1]], [[0, 1], [-1, 0]], [[-1, 0], [0, -1]], [[0, -1], [1, 0]]][quarters]) if a.shape[-1] == 2 else np.concatenate([turn(a[..., :2], quarters), a[..., 2:]], axis=-1)
    groups = {}
    piece = pieces(points)
    for one in np.unique(piece):
        rows = np.repeat(piece == one, 3)
        own, ways = points[rows], normals[rows]
        looks = []
        for quarters in range(4):
            p = turn(own, quarters)
            shift = (p.min(axis=0) + p.max(axis=0)) / 2
            # the corners in an order that does not depend on how the piece lies; steps wide enough for rounding
            corners = np.unique(np.round((p - shift) / 0.004).astype(np.int64), axis=0)
            looks.append((len(own), corners.tobytes(), quarters, shift))
        _, key, quarters, shift = min(looks, key=lambda x: (x[1], x[2]))
        groups.setdefault((len(own), key), []).append((turn(own, quarters) - shift, turn(ways, quarters), quarters, shift))
    found = []
    single = []
    for same in groups.values():
        p, n, *_ = same[0]
        # the first one, then how the others lie: p = turned(own, q) - shift, so own = turned back(p + shift)
        places = [((4 - q) % 4, turn(shift, (4 - q) % 4)) for _, _, q, shift in same]
        if len(same) > 1 and len(p) > 60:
            found.append((p, n, places))
        else:
            single += [(turn(a + shift, (4 - q) % 4), turn(b, (4 - q) % 4)) for a, b, q, shift in same]
    if single:
        found.append((np.concatenate([a for a, _ in single]), np.concatenate([b for _, b in single]), [(0, np.zeros(3))]))
    return found


def write(surfaces: list, credit: str) -> bytes:
    """surfaces: [(role, finish, colour, points, normals)] in mm with z up -> a .glb in metres with y up, in small numbers:
    whole steps of a thirty-thousandth of the part for places, and of a hundredth for directions (KHR_mesh_quantization).
    Pieces that repeat are stored once, with their places (EXT_mesh_gpu_instancing)"""
    lay = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], axis=1)
    step = max(np.abs(points).max() for *_, points, _ in surfaces) / 32767
    doc = {"asset": {"version": "2.0", "generator": "labwired-core models3d/parts.py", "copyright": credit}, "scene": 0,
           "extensionsUsed": ["EXT_mesh_gpu_instancing", "KHR_mesh_quantization"], "extensionsRequired": ["EXT_mesh_gpu_instancing", "KHR_mesh_quantization"], "scenes": [{"nodes": []}],
           "nodes": [], "meshes": [], "materials": [], "accessors": [], "bufferViews": [], "buffers": [{}]}
    blob = b""

    def add(data, kind, form, target=None, **more):
        nonlocal blob
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": data.nbytes, **({"target": target} if target else {}),
                                   **({"byteStride": data.shape[1] * data.itemsize} if target == 34962 else {})})
        blob += data.tobytes()
        blob += b"\0" * (-len(blob) % 4)
        doc["accessors"].append({"bufferView": len(doc["bufferViews"]) - 1, "componentType": kind, "count": len(data), "type": form, **more})
        return len(doc["accessors"]) - 1

    def mesh_of(points, normals, material):
        places = np.round(lay(points) / step).astype(np.int16)
        ways = np.round(lay(normals) * 127).astype(np.int8)
        rows, order = np.unique(np.hstack([places, ways.astype(np.int16)]), axis=0, return_inverse=True)
        order = order.reshape(-1, 3)
        order = order[(order[:, 0] != order[:, 1]) & (order[:, 1] != order[:, 2]) & (order[:, 0] != order[:, 2])]
        # in the order of first use, which is quick to draw and packs well
        used, first = np.unique(order.ravel(), return_index=True)
        used = used[np.argsort(first)]
        renumber = np.zeros(len(rows), np.int64)
        renumber[used] = np.arange(len(used))
        rows, order = rows[used], renumber[order]
        pad = lambda a, kind: np.hstack([a, np.zeros((len(a), 1), a.dtype)]).astype(kind)
        wide = len(rows) > 65535
        doc["meshes"].append({"primitives": [{
            "attributes": {
                "POSITION": add(pad(rows[:, :3], np.int16), 5122, "VEC3", 34962, min=rows[:, :3].min(axis=0).tolist(), max=rows[:, :3].max(axis=0).tolist()),
                "NORMAL": add(pad(rows[:, 3:], np.int8), 5120, "VEC3", 34962, normalized=True),
            },
            "indices": add(order.ravel().astype(np.uint32 if wide else np.uint16), 5125 if wide else 5123, "SCALAR", 34963),
            "material": material,
        }]})
        return len(doc["meshes"]) - 1

    for role, finish, colour, points, normals in surfaces:
        metallic, roughness = FINISH[finish]
        doc["materials"].append({"name": finish, "pbrMetallicRoughness": {
            "baseColorFactor": [*(round(float(c), 3) for c in colour), 1], "metallicFactor": metallic, "roughnessFactor": roughness}})
        for own, ways, places in repeated(points, normals):
            node = {"name": f"{role}, {finish}", "mesh": mesh_of(own, ways, len(doc["materials"]) - 1)}
            if len(places) == 1:
                node["scale"] = [step / 1000] * 3
            else:
                half = 0.70710678
                shifts = np.array([lay(shift[None])[0] / 1000 for _, shift in places], np.float32)
                turns = np.array([[(0, 0, 0, 1), (0, half, 0, half), (0, 1, 0, 0), (0, half, 0, -half)][q] for q, _ in places], np.float32)
                sizes = np.full((len(places), 3), step / 1000, np.float32)
                node["extensions"] = {"EXT_mesh_gpu_instancing": {"attributes": {
                    "TRANSLATION": add(shifts, 5126, "VEC3"), "ROTATION": add(turns, 5126, "VEC4"), "SCALE": add(sizes, 5126, "VEC3")}}}
            doc["nodes"].append(node)
            doc["scenes"][0]["nodes"].append(len(doc["nodes"]) - 1)
    doc["buffers"][0]["byteLength"] = len(blob)
    return glb.write(doc, blob)


def surfaces_of(name: str, doc: dict, blob: bytes) -> list:
    """What each surface of a part is for: body, lead, mark, and led or plunger, which the viewer lights or moves"""
    found = []
    for colour, (points, normals) in sorted(triangles(doc, blob).items()):
        finish = finish_of(name, colour)
        role = "lead" if finish in METAL else "mark" if finish == "mark" else "body"
        found.append((role, finish, colour, points, normals))

    def split(wanted, role, finish=None):
        """Give the triangles for which wanted(surface) says so a role of their own"""
        for surface in list(found):
            old, own, colour, points, normals = surface
            mask = wanted(surface)
            if old != "body" or not mask.any():
                continue
            rows = np.repeat(mask, 3)
            found.remove(surface)
            found.append((role, finish or own, colour, points[rows], normals[rows]))
            if not mask.all():
                found.append((old, own, colour, points[~rows], normals[~rows]))

    lowest = lambda points: points[:, 2].reshape(-1, 3).min(axis=1)
    if name.startswith("LED_"):
        colours = {finish for _, finish, *_ in found}
        if "blue" in colours:  # the bowl of an LED with a chip inside
            split(lambda s: np.full(len(s[3]) // 3, s[1] == "blue"), "led", "lens")
        elif "Metric" in name:  # the clear block on its small board, above the ends
            split(lambda s: lowest(s[3]) > 0.45 if s[1] == "ceramic" else np.zeros(len(s[3]) // 3, bool), "led", "lens")
        elif "red" in colours:  # a round one is a lens as a whole
            split(lambda s: np.full(len(s[3]) // 3, s[1] == "red"), "led", "lens")
    if name.startswith("SW_") and not re.search("DIP|SPDT|DPDT", name):
        top = max(points[:, 2].max() for role, _, _, points, _ in found if role == "body")

        def moves(surface):
            """The loose piece that reaches highest"""
            points = surface[3]
            piece = pieces(points)
            mask = np.zeros(len(piece), bool)
            for one in np.unique(piece):
                own = points[np.repeat(piece == one, 3)]
                if own[:, 2].max() > top - 0.01 and own[:, 2].min() > 0.3:
                    mask |= piece == one
            return mask

        split(moves, "plunger")
    return sorted(found, key=lambda s: s[:3])


def convert(name: str, step: bytes, credit: str) -> bytes:
    import cascadio  # only needed to build, not to check or view

    with tempfile.TemporaryDirectory() as tmp:
        src, out = os.path.join(tmp, "in.step"), os.path.join(tmp, "out.glb")
        pathlib.Path(src).write_bytes(step)
        cascadio.step_to_glb(src, out, tol_linear=TOL_MM, tol_angular=TOL_RAD)
        doc, blob = glb.read(pathlib.Path(out).read_bytes())
    return write(surfaces_of(name, doc, blob), credit)


def lists(text: str) -> list:
    """KiCad's brackets as Python lists"""
    stack = [[]]
    for quoted, word in re.findall(r'"((?:[^"\\]|\\.)*)"|([()]|[^\s()"]+)', text):
        if word == "(":
            stack.append([])
        elif word == ")":
            done = stack.pop()
            stack[-1].append(done)
        else:
            stack[-1].append(word or quoted)
    return stack[0][0]


def pads_of(footprint: list) -> list:
    """[number, x, y, width, height] in mm of each pad that a lead can stand on"""
    found = []
    for pad in (i for i in footprint if isinstance(i, list) and i[0] == "pad"):
        more = {i[0]: i[1:] for i in pad if isinstance(i, list)}
        if pad[2] == "np_thru_hole" or not any(layer.endswith("Cu") for layer in more["layers"]):
            continue
        x, y, turn = (list(map(float, more["at"])) + [0])[:3]
        w, h = map(float, more["size"])
        c, s = abs(np.cos(np.radians(turn))), abs(np.sin(np.radians(turn)))
        found.append([pad[1], *(round(float(v), 3) for v in (x, y, w * c + h * s, w * s + h * c))])
    return found


def corners_of(data: bytes, role: str) -> np.ndarray:
    """Every corner of the surfaces with this role, in mm: x to the right, height above the board, y down"""
    doc, blob = glb.read(data)

    def read(index, kind, width):
        accessor = doc["accessors"][index]
        return np.frombuffer(blob, kind, accessor["count"] * width, doc["bufferViews"][accessor["bufferView"]]["byteOffset"]).reshape(-1, width)

    found = [np.zeros((0, 3))]
    for node in doc["nodes"]:
        if role and not node["name"].startswith(role + ","):
            continue
        rows = read(doc["meshes"][node["mesh"]]["primitives"][0]["attributes"]["POSITION"], np.int16, 4)[:, :3].astype(float)
        if "scale" in node:
            found.append(rows * node["scale"][0] * 1000)
            continue
        places = node["extensions"]["EXT_mesh_gpu_instancing"]["attributes"]
        for (scale, *_), shift, (_, y, _, w) in zip(read(places["SCALE"], np.float32, 3), read(places["TRANSLATION"], np.float32, 3), read(places["ROTATION"], np.float32, 4)):
            c, s = w * w - y * y, 2 * y * w
            found.append((rows * scale @ np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]]) + shift) * 1000)
    return np.concatenate(found)


def placed(rows: np.ndarray, place) -> np.ndarray:
    """Corners in the place of KiCad's own footprint: turned about the upright axis and shifted"""
    x, y, z, *_, turn = place or [0] * 6
    c, s = np.cos(np.radians(turn)), np.sin(np.radians(turn))
    return np.stack([rows[:, 0] * c - rows[:, 2] * s + x, rows[:, 1] + z, rows[:, 0] * s + rows[:, 2] * c - y], axis=1)


def over(rows: np.ndarray, pad: list, beside: float) -> np.ndarray:
    """Which corners are over a pad, or at most this far beside it"""
    _, x, y, w, h = pad
    return (abs(rows[:, 0] - x) <= w / 2 + beside) & (abs(rows[:, 2] - y) <= h / 2 + beside)


def footprint_of(text: str, name: str) -> dict:
    """What the viewer has to know of KiCad's own footprint: { pads, and place, if the part does not sit in the middle }"""
    footprint = lists(text)
    entry = {"pads": pads_of(footprint)}
    for model in (i for i in footprint if isinstance(i, list) and i[0] == "model"):
        if pathlib.PurePosixPath(model[1]).stem != name:
            continue
        more = {i[0]: list(map(float, i[1][1:])) for i in model if isinstance(i, list) and i[0] in ("offset", "rotate", "scale")}
        place = more.get("offset", [0, 0, 0]) + more.get("rotate", [0, 0, 0])
        if any(place):
            entry["place"] = [int(v) if v == int(v) else v for v in place]
        break
    return entry


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--cache", type=pathlib.Path, default=CACHE / "parts")
    ap.add_argument("--add", nargs="+", default=[], metavar="MODEL[=FOOTPRINT]")
    args = ap.parse_args()
    record = json.loads((HERE / "sources.json").read_text())
    source, footprints, parts = record["source"], record["footprints"], record["parts"]
    credit = f"{source['credit']}. {source['license']}. Converted from {source['repo']}"
    for wanted in args.add:
        path, _, footprint = wanted.partition("=")
        name = pathlib.PurePosixPath(path).stem
        parts[name] = {"url": raw(source, path), "footprint": footprint or f"{path.split('.3dshapes/')[0]}.pretty/{name}.kicad_mod"}
    index, stale = {}, 0
    for name, part in sorted(parts.items()):
        step = download(part["url"], args.cache / "step" / f"{name}.step")
        got = hashlib.sha256(step).hexdigest()
        if part.setdefault("sha256", got) != got:
            sys.exit(f"{name}.step: SHA-256 is {got}, sources.json expects {part['sha256']}")
        text = download(raw(footprints, part["footprint"]), args.cache / "footprints" / part["footprint"]).decode()
        index[name] = footprint_of(text, name)
        data, path = convert(name, step, credit), HERE / "glb" / f"{name}.glb"
        if args.check:
            if not path.exists() or path.read_bytes() != data:
                stale += 1
                print(f"{path.name} is out of date: run models3d/parts.py")
            continue
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(data)
        part["glb_sha256"] = hashlib.sha256(data).hexdigest()
        print(f"{path.name}: {len(data) / 1000:.1f} kB")
    lines = lambda items: "{\n" + ",\n".join(f"  {json.dumps(k)}: {json.dumps(v, separators=(',', ':'))}" for k, v in sorted(items.items())) + "\n}"
    listed = lines(index) + "\n"
    if args.check:
        stale += listed != (HERE / "index.json").read_text()
        return 1 if stale else 0
    (HERE / "index.json").write_text(listed)
    (HERE / "sources.json").write_text(json.dumps({**record, "parts": dict(sorted(parts.items()))}, indent=1) + "\n")
    total = sum(p.stat().st_size for p in (HERE / "glb").glob("*.glb"))
    print(f"{len(parts)} parts, {total / 1e6:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
