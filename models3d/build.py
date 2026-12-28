#!/usr/bin/env python3
"""Make the .glb files in models3d/glb from the STEP files listed in models.json.

    pip install -r models3d/requirements.txt
    python3 models3d/build.py              # every model
    python3 models3d/build.py --check      # rebuild, and fail if the committed files differ
    python3 models3d/build.py --source DIR # use STEP files from DIR/<file name> instead of downloading

Each STEP file is pinned to a commit and checked by SHA-256 before it is used.
"""
import argparse
import hashlib
import json
import os
import pathlib
import sys
import tempfile
import urllib.request

import glb

HERE = pathlib.Path(__file__).resolve().parent
CACHE = pathlib.Path(os.environ.get("MODELS3D_CACHE", HERE / ".cache"))
TOL_MM, TOL_RAD = 0.03, 0.5

# STEP carries colour but not what a surface is made of. The CAD source ends every
# part name in ", <finish>", which picks (metallic, roughness) here. The colour itself
# always comes from the CAD file.
FINISH = {
    "pcb": (0.0, 0.45), "gold": (1.0, 0.28), "pin": (1.0, 0.28), "brass": (1.0, 0.35), "steel": (1.0, 0.33),
    "tin": (1.0, 0.38), "solder": (1.0, 0.42), "xtop": (1.0, 0.36), "silk": (0.0, 0.65), "mark": (0.0, 0.6),
    "ic": (0.0, 0.55), "black": (0.0, 0.5), "plunger": (0.0, 0.5), "white": (0.0, 0.45), "red": (0.0, 0.45),
    "blue": (0.0, 0.45), "cap": (0.0, 0.5), "res": (0.0, 0.4), "ceramic": (0.0, 0.5),
    "ledr": (0.0, 0.2), "ledg": (0.0, 0.2), "ledb": (0.0, 0.2), "lens": (0.0, 0.2),
}


def fetch(source: dict, local) -> bytes:
    name = pathlib.PurePosixPath(source["path"]).name
    if local:
        data = (pathlib.Path(local) / name).read_bytes()
    else:
        cached = CACHE / f"{source['sha256'][:16]}-{name}"
        if cached.exists():
            data = cached.read_bytes()
        else:
            repo = source["repo"].removeprefix("https://github.com/")
            url = f"https://raw.githubusercontent.com/{repo}/{source['commit']}/{urllib.request.quote(source['path'])}"
            with urllib.request.urlopen(url, timeout=300) as reply:
                data = reply.read()
            CACHE.mkdir(parents=True, exist_ok=True)
            cached.write_bytes(data)
    got = hashlib.sha256(data).hexdigest()
    if got != source["sha256"]:
        sys.exit(f"{name}: SHA-256 is {got}, models.json expects {source['sha256']}")
    return data


def finish_of(name: str) -> str:
    return name.rsplit(", ", 1)[1] if ", " in name else ""


def dress(doc: dict, model: dict) -> dict:
    """Name every mesh, lay the board flat, and give each surface its finish."""
    nodes = doc["nodes"]
    for node in nodes:
        # The bare board and the plating come out as "<assembly>" -> "1" and a plain name.
        for child in node.get("children", ()):
            if "mesh" in nodes[child] and nodes[child].get("name", "").isdigit():
                nodes[child]["name"] = f"{node['name']}, pcb"
    for node in nodes:
        if "mesh" in node and node["name"] == "Hole plating":
            node["name"] += ", gold"

    used = {}
    for node in nodes:
        if "mesh" not in node:
            continue
        finish = finish_of(node["name"])
        if finish not in FINISH:
            sys.exit(f"{model['id']}: part {node['name']!r} has no known finish; add it to FINISH")
        for prim in doc["meshes"][node["mesh"]]["primitives"]:
            if used.setdefault(prim["material"], finish) != finish:
                # two finishes shared one CAD colour: give this one its own material
                same = next((m for m, f in used.items() if f == finish
                             and doc["materials"][m]["pbrMetallicRoughness"]["baseColorFactor"]
                             == doc["materials"][prim["material"]]["pbrMetallicRoughness"]["baseColorFactor"]), None)
                if same is None:
                    doc["materials"].append(json.loads(json.dumps(doc["materials"][prim["material"]])))
                    same = len(doc["materials"]) - 1
                    used[same] = finish
                prim["material"] = same
    for index, finish in used.items():
        material = doc["materials"][index]
        material["name"] = finish
        pbr = material["pbrMetallicRoughness"]
        pbr["metallicFactor"], pbr["roughnessFactor"] = FINISH[finish]

    # The viewer lights an LED through its material, so no other part may share it.
    for key, part in model["parts"].items():
        if not key.startswith("led_"):
            continue
        lens = [n["mesh"] for n in nodes if "mesh" in n and n["name"].startswith(part["name"] + ", led")]
        rest = {p["material"] for n in nodes if "mesh" in n and n["mesh"] not in lens
                for p in doc["meshes"][n["mesh"]]["primitives"]}
        for prim in (p for mesh in lens for p in doc["meshes"][mesh]["primitives"]):
            if prim["material"] in rest:
                doc["materials"].append(json.loads(json.dumps(doc["materials"][prim["material"]])))
                prim["material"] = len(doc["materials"]) - 1

    # CAD is z up, glTF is y up: turn the whole board by -90 degrees about x.
    # Result: x right, y up from the board, -z towards the USB connector.
    half = 0.7071067811865476
    nodes.append({"name": model["id"], "rotation": [-half, 0.0, 0.0, half], "children": doc["scenes"][0]["nodes"]})
    doc["scenes"][0]["nodes"] = [len(nodes) - 1]
    source = model["source"]
    doc["asset"]["copyright"] = f"{source['credit']}. {source['license']}. {source['repo']}"
    doc["asset"]["generator"] = "labwired-core models3d/build.py"
    return doc


def build(model: dict, local=None) -> bytes:
    import cascadio  # only needed to build, not to check or view

    step = fetch(model["source"], local)
    with tempfile.TemporaryDirectory() as tmp:
        src, out = os.path.join(tmp, "in.step"), os.path.join(tmp, "out.glb")
        pathlib.Path(src).write_bytes(step)
        cascadio.step_to_glb(src, out, tol_linear=TOL_MM, tol_angular=TOL_RAD)
        doc, blob = glb.read(pathlib.Path(out).read_bytes())
    return glb.write(dress(doc, model), blob)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--source")
    args = ap.parse_args()
    stale = 0
    for model in json.loads((HERE / "models.json").read_text())["models"]:
        data, path = build(model, args.source), HERE / "glb" / f"{model['id']}.glb"
        if not args.check:
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(data)
            print(f"{path.name}: {len(data) // 1000} kB")
        elif not path.exists() or path.read_bytes() != data:
            stale += 1
            print(f"{path.name} is out of date: run models3d/build.py")
        else:
            print(f"{path.name} is up to date")
    return 1 if stale else 0


if __name__ == "__main__":
    sys.exit(main())
