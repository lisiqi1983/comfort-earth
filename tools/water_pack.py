"""Check every generated block and write a deterministic, installable archive."""
import hashlib
import json
from pathlib import Path
import re
import struct
import sys
import zipfile
import zlib


def verify(raw, ppd):
    magic, w, h, side, level, length, crc = struct.unpack_from("<4s4H2I", raw)
    if (magic, w, h, side, level) != (b"CEW1", ppd, ppd, 750, ppd):
        raise ValueError("Water header")
    count = (ppd // side)**2
    head = 24 + count * 4
    table = struct.unpack_from(f"<{count+1}I", raw, 20)
    mask = (1 << 30) - 1
    if (len(raw) != head + length or zlib.adler32(raw[20:head]) != crc
            or length > mask or table[0] & mask or table[-1] != length):
        raise ValueError("Water offsets")
    classes = [0]*4
    for first, last in zip(table, table[1:]):
        tag = first >> 30
        classes[tag] += 1
        a, b = head + (first & mask), head + (last & mask)
        if tag:
            if a != b:
                raise ValueError("Unexpected payload")
        elif (not 9 <= b-a <= side**2+64 or b > len(raw)
              or raw[a] not in (5, 6, 7)
              or zlib.adler32(raw[a:b-4]) != struct.unpack_from("<I", raw, b-4)[0]):
            raise ValueError("Water block")
    return classes


def build(catalog, output, sources, archive):
    keys = set(json.loads(catalog.read_bytes()))
    if len(keys) != 2651:
        raise ValueError("Unexpected inventory")
    sizes = {1500: 0, 3000: 0, 6000: 0}
    counts = [0] * 4
    read = files = 0
    entries = {}
    for file in sorted((output / "done").glob("*.json")):
        record = json.loads(file.read_bytes())
        keys.remove(record["key"])
        if len(record["items"]) != 27 or record["tiles"] != 756:
            raise ValueError(file)
        read += record["bytes"]
        for path, n, sha in record["items"]:
            if path in entries or not re.fullmatch(r"(1500|3000|6000)/[NS]\d{2}[EW]\d{3}\.cew", path):
                raise ValueError(path)
            entries[path] = n, sha
    if keys:
        raise ValueError(f"Missing {len(keys)} sources")
    part = archive.with_suffix(".part")
    sums = []
    with zipfile.ZipFile(part, "w", allowZip64=True) as z:
        for path, (n, sha) in sorted(entries.items()):
            ppd = int(path[:4])
            raw = (output / path).read_bytes()
            if len(raw) != n or hashlib.sha256(raw).hexdigest() != sha:
                raise ValueError(path)
            counts = [a+b for a, b in zip(counts, verify(raw, ppd))]
            key = "data/water_v1/" + path
            z.writestr(zipfile.ZipInfo(key), raw)
            sums.append(f"{sha}  {key}\n")
            sizes[ppd] += n
            files += 1
        z.writestr(zipfile.ZipInfo("water-SHA256SUMS"), "".join(sums).encode(), compress_type=zipfile.ZIP_DEFLATED)
        z.writestr(zipfile.ZipInfo("SOURCES.md"), sources.read_bytes())
    with part.open("rb") as stream:
        sha = hashlib.file_digest(stream, "sha256").hexdigest()
    part.replace(archive)
    print(json.dumps(dict(files=files, payload=sum(sizes.values()), levels=sizes,
                          blocks=counts, source_bytes=read, zip_bytes=archive.stat().st_size, sha256=sha)))


if __name__ == "__main__":
    build(*map(Path, sys.argv[1:]))
