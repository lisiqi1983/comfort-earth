"""Refine HYD1 lake exteriors from HydroLAKES v1.0 (CC BY 4.0, see SOURCES.md).

Input: the same gzip JSONL extract used for the base layer. Each line has
a (area in km²) and r (ESRI rings as lon,lat pairs). Only large lakes are
resampled. Keep the existing polygon order, islands, rivers and glaciers.
"""
import argparse
import gzip
import json
import math
import re
import struct
from pathlib import Path

import shapely
from shapely.geometry import Polygon

DATA = Path(__file__).resolve().parent.parent / "data"
HEADER = struct.Struct("<4s9I")
POLY = struct.Struct("<4fIHBB")
RING = struct.Struct("<4I")
DELTA = struct.Struct("<hh")
Q = 1 << 18


def project(lon, lat):
    return (round((lon + 180) * Q / 360),
            round((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * Q / 2))


def improve(source, raw):
    header = list(HEADER.unpack_from(raw))
    magic, version, rivers, vertices, lakes, rings, count = header[:7]
    if (magic, version) != (b"HYD1", 2):
        raise ValueError("Expected the quantized HYD1 layer")
    start = HEADER.size + rivers * 32 + vertices * 4
    table = start + lakes * POLY.size
    coords = table + rings * RING.size
    tail = coords + count * DELTA.size
    polys = [list(p) for p in POLY.iter_unpack(raw[start:table])]
    records = list(RING.iter_unpack(raw[table:coords]))

    def points(i):
        offset, length, x, y = records[i]
        for j in range(offset, offset + length):
            yield x, y
            dx, dy = DELTA.unpack_from(raw, coords + j * DELTA.size)
            x, y = x + dx, y + dy

    # A simplified outline retains a subset of source vertices. Match
    # multiple anchors, not names or feature order, then check the extent.
    anchors = {}
    for p in polys:
        if p[6] <= 4:
            ring = list(points(p[4]))
            for pt in ring[::max(1, len(ring) // 12)]:
                anchors[pt] = p[4]
    updated = {}
    with gzip.open(source, "rb") as rows:
        for row in rows:
            area = re.search(rb'"a"\s*:\s*([0-9.]+)', row[:256])
            if area and float(area[1]) < 180:
                continue
            feature = json.loads(row)
            if not 180 <= feature["a"] <= 250000:
                continue
            for line in feature["r"]:
                if len(line) < 4:
                    continue
                match = {}
                for pt in line:
                    i = anchors.get(project(*pt))
                    if i is not None:
                        match[i] = match.get(i, 0) + 1
                if not match:
                    continue
                i = max(match, key=match.get)
                if match[i] < 3 or i in updated:
                    continue
                old = Polygon(points(i))
                # Preserve bays visible near the native 153 m Mercator grid.
                tol = 0.00135 if feature["a"] >= 1000 else 0.0019
                simple = Polygon(line).simplify(tol, preserve_topology=True)
                shape = shapely.set_precision(Polygon(project(*pt) for pt in simple.exterior.coords).buffer(0), 1)
                if shape.is_empty:
                    continue
                # Grid rounding can pinch off tiny slivers. Never drop a
                # substantial lobe to fit the single existing exterior.
                largest = max(shapely.get_parts(shape), key=lambda g: g.area)
                if largest.area < 0.997 * shape.area:
                    continue
                shape = Polygon(largest.exterior)
                if max(abs(a - b) for a, b in zip(shape.bounds, old.bounds)) > 32:
                    continue
                if not 0.94 <= shape.area / max(old.area, 1) <= 1.06:
                    continue
                new = [(int(x), int(y)) for x, y in shape.exterior.coords[:-1]]
                if len(new) > records[i][1]:
                    updated[i] = new

    if not updated:
        raise ValueError("No matching shorelines found")
    for p in polys:
        i = p[4]
        if i in updated:
            shape = Polygon(updated[i])
            if any(not shape.contains(Polygon(points(j))) for j in range(i + 1, i + p[5])):
                del updated[i]
                continue
            p[:4] = [v / Q for v in shape.bounds]

    index, stream = bytearray(), bytearray()
    for i, (offset, length, x, y) in enumerate(records):
        if i in updated:
            pts = updated[i]
            index.extend(RING.pack(len(stream) // 4, len(pts), *pts[0]))
            for a, b in zip(pts, pts[1:] + pts[:1]):
                stream.extend(DELTA.pack(b[0] - a[0], b[1] - a[1]))
        else:
            index.extend(RING.pack(len(stream) // 4, length, x, y))
            stream.extend(raw[coords + offset * 4:coords + (offset + length) * 4])
    header[6] = len(stream) // 4
    print(f"Refined {len(updated)} lake outlines, {count:,} -> {header[6]:,} lake vertices")
    return (HEADER.pack(*header) + raw[HEADER.size:start] + b"".join(POLY.pack(*p) for p in polys)
            + index + stream + raw[tail:])


def replace(path, body):
    # Local builds may share hard links with other editions of the site.
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("xb") as f:
        f.write(body)
    tmp.replace(path)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("--data", type=Path, default=DATA)
    args = cli.parse_args()
    manifest = args.data / "manifest.json"
    meta = json.loads(manifest.read_bytes())
    base = args.data / "hydro_v1.bin.gz"
    target = args.data / "hydro_shores.bin.gz"
    if meta["files"]["hydro"] not in {"data/" + base.name, "data/" + target.name}:
        raise ValueError("Unexpected hydro layer in manifest")
    data = improve(args.source, gzip.decompress(base.read_bytes()))
    encoded = gzip.compress(data, compresslevel=9, mtime=0)
    replace(target, encoded)
    meta["files"]["hydro"] = "data/" + target.name
    replace(manifest, json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode())
    print(f"Updated {target.name}: {len(encoded):,} bytes")
