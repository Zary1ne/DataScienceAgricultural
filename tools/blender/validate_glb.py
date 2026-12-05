import json
import os
import struct
import sys

ROOT = r"D:\AgriculturalTest\AgriculturalTesting\agri-twin-demo\frontend\public\models\rice"


def read_glb(path):
    with open(path, "rb") as fh:
        data = fh.read()
    magic, version, length = struct.unpack("<III", data[:12])
    offset = 12
    chunk_len, chunk_type = struct.unpack("<II", data[offset:offset + 8])
    gltf = json.loads(data[offset + 8:offset + 8 + chunk_len].decode("utf-8"))
    return gltf


def main():
    rows = []
    for dirpath, _, files in os.walk(ROOT):
        for name in sorted(files):
            if not name.endswith(".glb"):
                continue
            path = os.path.join(dirpath, name)
            gltf = read_glb(path)
            attrs = []
            tris = 0
            bbox = None
            for mesh in gltf.get("meshes", []):
                for prim in mesh.get("primitives", []):
                    attrs.extend(k for k in prim.get("attributes", {}) if k not in attrs)
                    if "indices" in prim:
                        acc = gltf["accessors"][prim["indices"]]
                        tris += acc["count"] // 3
                    pos = gltf["accessors"][prim["attributes"]["POSITION"]]
                    if bbox is None:
                        bbox = [list(pos["min"]), list(pos["max"])]
                    else:
                        bbox = [[min(bbox[0][i], pos["min"][i]) for i in range(3)],
                                [max(bbox[1][i], pos["max"][i]) for i in range(3)]]
            rows.append({
                "file": os.path.relpath(path, ROOT),
                "kb": round(os.path.getsize(path) / 1024, 1),
                "attrs": attrs,
                "tris": tris,
                "bbox": bbox,
            })
    for row in rows:
        print(json.dumps(row, ensure_ascii=False))
    print("TOTAL", len(rows))
    bad = [r for r in rows if "COLOR_0" not in r["attrs"]]
    print("MISSING_COLOR", bad)


main()
