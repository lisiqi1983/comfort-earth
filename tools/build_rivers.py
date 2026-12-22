"""Rebuild just the rivers of the HYD1 layer from Natural Earth 10m linework.

Run python tools/build_rivers.py source.zip data/hydro_shores.bin.gz output.bin.gz.
The input layer supplies the unchanged lake and glacier sections.
"""

import argparse
import gzip
import itertools
import math
import struct
from collections import Counter, defaultdict
from pathlib import Path

import pyogrio
from build_shorelines import DELTA, HEADER, POLY, RING, Q, project
from shapely import LineString, Point, Polygon, STRtree, line_merge
from shapely.geometry import MultiLineString
from shapely.ops import substring

RECORD = struct.Struct("<4f3IHBB")


def segments(line):
    points = []
    for lon, lat, *_ in line.coords:
        p = project(lon, max(-85.05112878, min(85.05112878, lat)))
        if points and abs(p[0] - points[-1][0]) > Q // 2:
            if len(points) > 1:
                yield points
            points = []
        if not points or p != points[-1]:
            points.append(p)
    if len(points) > 1:
        yield points


def shore_index(raw, tail, header):
    """Use the same quantized exteriors as the renderer, including reservoirs."""
    _, _, _, _, count, rings, *_ = header
    table = tail + count * POLY.size
    data = table + rings * RING.size
    shores = []
    for i in range(count):
        _, _, _, _, first, _, level, _ = POLY.unpack_from(raw, tail + i * POLY.size)
        if level > 5:
            continue
        offset, length, x, y = RING.unpack_from(raw, table + first * RING.size)
        if length < 3:
            continue
        ring = []
        for j in range(offset, offset + length):
            ring.append((x, y))
            dx, dy = DELTA.unpack_from(raw, data + j * DELTA.size)
            x, y = x + dx, y + dy
        lake = Polygon(ring)
        if lake.is_valid and lake.area > 400:
            shores.append(lake)
    return STRtree(shores)


def trim_lines(lines, lakes):
    # A small tributary may overshoot the receiving channel. Trim only
    # unconnected endpoints that cross a larger river in the final 1.5 km.
    shapes = [line for _, _, line in lines]
    tree = STRtree(shapes)
    ends = Counter(p for shape in shapes for p in (shape.coords[0], shape.coords[-1]))
    for z, width, line in lines:
        start, stop = 0, line.length
        if width < 3 and stop > 20:
            for at_start, xy in [(True, line.coords[0]), (False, line.coords[-1])]:
                if ends[xy] != 1:
                    continue
                end = Point(xy)
                for j in tree.query(end.buffer(10)):
                    if lines[j][1] <= width:
                        continue
                    meet = line.intersection(shapes[j])
                    if meet.geom_type == "Point" and not meet.is_empty:
                        t = line.project(meet)
                        if at_start and 0 < t < 10:
                            start = max(start, t)
                        if not at_start and 0 < line.length - t < 10:
                            stop = min(stop, t)
        # The source centreline sometimes wanders repeatedly across the
        # same narrow reservoir. Suppress only short excursions beside it.
        cuts = []
        for j in lakes.query(line):
            lake = lakes.geometries[j]
            inside = line.intersection(lake)
            if inside.geom_type != "MultiLineString":
                continue
            spans = sorted(
                sorted((line.project(Point(g.coords[0])), line.project(Point(g.coords[-1]))))
                for g in inside.geoms
            )
            for (_, u), (v, _) in itertools.pairwise(spans):
                if 0 < v - u < 85 and all(
                    lake.distance(line.interpolate(u + (v - u) * p)) < 11 for p in (0.25, 0.5, 0.75)
                ):
                    cuts.append((u - 1, v + 1))
        if not cuts and start == 0 and stop == line.length:
            yield z, width, line
            continue
        for lo, hi in sorted(cuts) + [(stop, stop)]:
            if min(stop, lo) > start + 0.5:
                part = substring(line, start, min(stop, lo))
                if part.geom_type == "LineString":
                    yield z, width, part
            start = max(start, hi)


def reconcile_ends(group):
    """Join small overlapping tips on adjacent sections of one named river."""
    points = [Point(p) for part in group for p in (part[0], part[-1])]
    index = STRtree(points)
    for i, point in enumerate(points):
        hits = index.query(point, predicate="dwithin", distance=10)
        if len(hits) != 2:
            continue
        j = next(n for n in hits if n != i)
        if j <= i or j // 2 == i // 2 or point.equals(points[j]):
            continue
        if len(index.query(points[j], predicate="dwithin", distance=10)) != 2:
            continue
        a, b = group[i // 2], group[j // 2]
        if min(len(a), len(b)) < 3:
            continue
        ia, ib = -(i % 2), -(j % 2)
        p, q = a[ia], b[ib]
        u, v = a[1 if ia == 0 else -2], b[1 if ib == 0 else -2]
        # Both endpoints must project into the other segment. Nearby but
        # separate tributaries, channels and genuine gaps remain untouched.
        if LineString([u, p]).distance(Point(q)) > 2 or LineString([v, q]).distance(Point(p)) > 2:
            continue
        joint = tuple(round((x + y) / 2) for x, y in zip(p, q))
        if joint not in (u, v):
            a[ia] = b[ib] = joint


def rebuild(source, raw):
    header = list(HEADER.unpack_from(raw))
    if header[:2] != [b"HYD1", 2]:
        raise ValueError("Expected HYD1 v2")
    tail = HEADER.size + header[2] * RECORD.size + header[3] * DELTA.size
    rivers = []
    groups = defaultdict(list)
    features = pyogrio.read_dataframe(source, columns=["scalerank", "strokeweig", "featurecla", "name"])
    for r in features.itertuples():
        rank = int(r.scalerank) if math.isfinite(r.scalerank) else 9
        if rank > 10 or "Lake Centerline" in str(r.featurecla) or not r.geometry:
            continue
        z = 2 if rank <= 2 else 3 if rank <= 5 else 5 if rank <= 7 else 6
        w = r.strokeweig
        width = (
            3 if w >= 1.2 or rank <= 1 else 2 if w >= 0.7 or rank <= 3 else 1 if w >= 0.35 or rank <= 6 else 0
        )
        # Keep bends down to the coordinate grid. Overlapping endpoints keep
        # joins between independently culled pieces intact.
        shape = r.geometry.simplify(0.0016, preserve_topology=False)
        for line in shape.geoms if isinstance(shape, MultiLineString) else [shape]:
            for points in segments(line):
                groups[z, width, r.name or ""].append(points)
    merged = []
    for (z, width, name), group in groups.items():
        if name and len(group) > 1:
            reconcile_ends(group)
        lines = line_merge(MultiLineString(group))
        for part in lines.geoms if isinstance(lines, MultiLineString) else [lines]:
            merged.append((z, width, part))
    for z, width, line in trim_lines(merged, shore_index(raw, tail, header)):
        points = [(round(x), round(y)) for x, y in line.coords]
        points = [p for i, p in enumerate(points) if not i or p != points[i - 1]]
        for start in range(0, len(points) - 1, 192):
            part = points[start : start + 193]
            xs, ys = zip(*part)
            box = (min(xs) / Q, min(ys) / Q, max(xs) / Q, max(ys) / Q)
            rivers.append((z, width, box, part))

    records, deltas = bytearray(), bytearray()
    for z, width, box, points in sorted(rivers, key=lambda t: t[0]):
        records.extend(RECORD.pack(*box, *points[0], len(deltas) // DELTA.size, len(points) - 1, z, width))
        for (x, y), (u, v) in itertools.pairwise(points):
            deltas.extend(DELTA.pack(u - x, v - y))
    count = len(deltas) // DELTA.size
    if count < 66000 or not rivers:
        raise ValueError("Incomplete river layer")
    header[2:4] = len(rivers), count
    return HEADER.pack(*header) + records + deltas + raw[tail:]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "base", "output"):
        cli.add_argument(name, type=Path)
    args = cli.parse_args()
    result = rebuild(args.source, gzip.decompress(args.base.read_bytes()))
    encoded = gzip.compress(result, mtime=0)
    print("River records, deltas, compressed bytes", *HEADER.unpack_from(result)[2:4], len(encoded))
    if args.output.resolve() == args.base.resolve():
        raise ValueError("Choose a separate output path")
    args.output.write_bytes(encoded)
