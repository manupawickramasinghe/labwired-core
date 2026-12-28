"""Read, change and measure .glb files with the standard library only."""
import json
import struct

JSON_CHUNK, BIN_CHUNK = 0x4E4F534A, 0x004E4942


def read(data: bytes):
    """-> (document, binary chunk)"""
    magic, version, total = struct.unpack_from("<4sII", data)
    if magic != b"glTF" or version != 2 or total != len(data):
        raise ValueError("not a complete glTF 2 binary")
    doc, blob, at = None, b"", 12
    while at < total:
        size, kind = struct.unpack_from("<II", data, at)
        body = data[at + 8:at + 8 + size]
        if kind == JSON_CHUNK:
            doc = json.loads(body)
        elif kind == BIN_CHUNK:
            blob = body
        at += 8 + size
    return doc, blob


def write(doc: dict, blob: bytes) -> bytes:
    text = json.dumps(doc, separators=(",", ":"), sort_keys=True, ensure_ascii=False).encode()
    text += b" " * (-len(text) % 4)
    blob += b"\0" * (-len(blob) % 4)
    head = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(text) + 8 + len(blob))
    return head + struct.pack("<II", len(text), JSON_CHUNK) + text + struct.pack("<II", len(blob), BIN_CHUNK) + blob


def _matrix(node):
    if "matrix" in node:
        m = node["matrix"]
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    s, t = node.get("scale", (1, 1, 1)), node.get("translation", (0, 0, 0))
    r = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
         [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
         [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    return [[r[i][j] * s[j] for j in range(3)] + [t[i]] for i in range(3)] + [[0, 0, 0, 1]]


def _mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def bounds(doc: dict, keep=lambda name: True):
    """World-space (low, high) corners in metres of the meshes whose node name passes `keep`."""
    lo, hi = [float("inf")] * 3, [float("-inf")] * 3

    def visit(index, parent):
        node = doc["nodes"][index]
        world = _mul(parent, _matrix(node))
        if "mesh" in node and keep(node.get("name", "")):
            for prim in doc["meshes"][node["mesh"]]["primitives"]:
                box = doc["accessors"][prim["attributes"]["POSITION"]]
                for corner in range(8):
                    p = [box["max" if corner >> k & 1 else "min"][k] for k in range(3)] + [1]
                    for k in range(3):
                        v = sum(world[k][c] * p[c] for c in range(4))
                        lo[k], hi[k] = min(lo[k], v), max(hi[k], v)
        for child in node.get("children", ()):
            visit(child, world)

    identity = [[float(i == j) for j in range(4)] for i in range(4)]
    for root in doc["scenes"][doc.get("scene", 0)]["nodes"]:
        visit(root, identity)
    return lo, hi


def triangles(doc: dict) -> int:
    return sum(doc["accessors"][p["indices"]]["count"] // 3 for n in doc["nodes"] if "mesh" in n
               for p in doc["meshes"][n["mesh"]]["primitives"])
