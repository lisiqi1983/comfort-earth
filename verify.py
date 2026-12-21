"""Check the installed data and exercise the local preview over HTTP."""
import gzip
import hashlib
import json
from pathlib import Path
from threading import Thread
from urllib.request import Request, urlopen

from preview import Preview, Server

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"


def check(value, message):
    if not value:
        raise ValueError(message)


def load(path):
    raw = path.read_bytes()
    return json.loads(gzip.decompress(raw) if path.suffix == ".gz" else raw)


def verify():
    manifest = load(DATA / "manifest.json")
    check(manifest["data_version"] == 23, "Unexpected release")
    grid = ROOT / manifest["files"]["grid_root"]
    fields = load(grid / "delivery.json")["fields"]
    check(len(fields) == 49, "Field count")
    for name, entry in fields.items():
        check((grid / (name + ".gfz")).stat().st_size == entry["bytes"], name)
    check(sum(1 for _ in (grid / "rhythm").rglob("*.gfz")) == 8280, "Chart blocks")
    check(sum(1 for _ in (grid / "terrain").rglob("*.gfz")) == 3854, "Terrain blocks")
    cities = load(DATA / "centres.json.gz")["centres"]
    ids = set()
    for uid, lat, lon, pop, iso, name, zh, alias, capital, zones in cities:
        check(uid not in ids and pop >= 50 and zones, str(uid))
        check(abs(sum(cell[2] for cell in zones) - 100) < 1e-6, name)
        ids.add(uid)
    check(len(ids) == 12140 and 152 in ids, "City count")
    check(sum(len(c[-1]) for c in cities) == 19633, "Population zones")
    check(ids == {int(k) for f in (DATA / "zones").glob("*.gz") for k in load(f)}, "Zone keys")
    viewer = ROOT / "vendor/gridfurl/0.1.0/GridFurl-0.1.0.html"
    check(hashlib.sha256(viewer.read_bytes()).hexdigest() ==
          "5865982f856f1182484e9d544cc01d93a48be745d93bf25ac88aa2b7a7a0e243", "Viewer")
    with Server(("127.0.0.1", 0), Preview) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{server.server_port}/"
            path = grid / "global_annual_cdf.gfz"
            req = Request(base + path.relative_to(ROOT).as_posix(), headers={"Range": "bytes=128-255"})
            with urlopen(req, timeout=10) as response:
                check(response.status == 206 and response.read() == path.read_bytes()[128:256], "Byte range")
            with urlopen(base + "data/centres.json.gz", timeout=10) as response:
                check(response.read(2) == b"\x1f\x8b" and not response.headers.get("Content-Encoding"), "Raw gzip")
            with urlopen(base + "grid/quarter.wasm", timeout=10) as response:
                check(response.headers.get_content_type() == "application/wasm", "WASM MIME")
        finally:
            server.shutdown()
            thread.join()
    print("Verified v23 data, 12,140 cities, offline viewer and HTTP delivery.")


if __name__ == "__main__":
    verify()
