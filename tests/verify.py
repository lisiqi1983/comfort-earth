"""Check the installed data and exercise the local preview over HTTP."""
import gzip
import hashlib
import json
import re
import sys
from pathlib import Path
from threading import Thread
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tools.preview import Preview, Server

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
    water = ROOT / manifest["files"]["hydro"]
    check(water == DATA / "hydro_shores.bin.gz", "Expected the detailed hydro layer")
    for ppd in (6000, 3000, 1500):
        folder = DATA / "water_v1" / str(ppd)
        check(sum(1 for _ in folder.glob("*.cew")) == 23859, "Incomplete water level")
        with (folder / "N30E114.cew").open("rb") as f:
            check(f.read(4) == b"CEW1" and int.from_bytes(f.read(2), "little") == ppd, "Water header")
    hydro = gzip.decompress(water.read_bytes())
    check(hydro.startswith(b"HYD1\x02\0\0\0"), "Water layer")
    check(int.from_bytes(hydro[12:16], "little") >= 190_000, "Missing detailed rivers")
    grid = ROOT / manifest["files"]["grid_root"]
    fields = load(grid / "delivery.json")["fields"]
    check(len(fields) == 49, "Field count")
    for name, entry in fields.items():
        check((grid / (name + ".gfz")).stat().st_size == entry["bytes"], name)
    check(sum(1 for _ in (grid / "rhythm").rglob("*.gfz")) == 8280, "Chart blocks")
    check(sum(1 for _ in (grid / "terrain").rglob("*.gfz")) == 3854, "Terrain blocks")
    inventory = load(DATA / "centres.json.gz")
    cities = inventory["centres"]
    labels = {row[0]: row[6] for row in cities}
    gaz = load(DATA / "gazetteer_v1.json.gz")["places"]
    zh = [c[6] for c in cities if c[4] == "CHN" or c[6]]
    # An empty translation must fall back to this city's English display name.
    for city in cities:
        en = inventory["latin_names"].get(str(city[0]), city[5])
        check(en and not re.search(r"[\u0400-\u0fff\u3000-\u9fff\uac00-\ud7af]", en),
              f"Invalid English fallback for {city[0]}")
    check(all(g[7] and g[6] != g[7] and g[8] != g[7] for g in gaz), "Duplicated fallback name")
    zh.extend(g[6] for g in gaz if g[9] == "CHN")
    check(all(re.search(r"[\u3400-\u9fff]", name) and not re.search("[a-zA-Z]", name)
              for name in zh), "Incomplete Chinese labels")
    for key, value in {8296: "昆明", 8479: "嵩明", 8553: "寻甸", 8839: "弥勒", 8437: "晋宁"}.items():
        check(labels[key] == value, f"Unexpected label for {key}")
    by_id = {c[0]: c for c in cities}
    lookup = {g[0]: g for g in gaz}
    for uid, iso in {3145:"IND", 1448:"COL", 7900:"SOM", 7908:"SOM", 11995:"BGD"}.items():
        check(by_id[uid][4] == iso, f"Incorrect country for {uid}")
    for uid, name in {11050:"海口",12105:"海口镇（福建福清）",7967:"景洪（西双版纳）",7974:"嘎洒（景洪）"}.items():
        check(labels[uid] == name, f"Incorrect label for {uid}")
    check(all(not c[7] or lookup[c[7]][9] == c[4] for c in cities), "Cross-country alias")
    linked = [c[7] for c in cities if c[7] is not None]
    check(len(set(linked)) == len(linked), "Two ranked cities share a gazetteer identity")
    for uid, english, han in [(9940, "Huaihua", "怀化"), (10170, "Yingkou", "营口"),
                              (9006, "Changping", "昌平"), (9846, "Huludao", "葫芦岛"),
                              (11569, "Cuttack", "克塔克"), (10050, "Yizhou", "宜州"),
                              (7825, "Qianxian", "乾县"), (9428, "Qian'an", "乾安")]:
        city = by_id[uid]
        check(inventory["latin_names"].get(str(uid), city[5]) == english and city[6] == han,
              f"Unexpected city name for {uid}")
    for uid, area in [(9300, "Guizhou"), (10944, "Hunan"), (7988, "Sichuan"), (10768, "Jiangsu")]:
        check(inventory["regions"][str(uid)] == area, f"Unexpected region for {uid}")
    chinese = [c[6] for c in cities if c[4] == "CHN"]
    check(len(set(chinese)) == len(chinese), "Ambiguous Chinese centre names")
    check(len(inventory["han_search"]) % 2 == 0, "Invalid script mapping")
    for lang in "zh-Hant ar de es fr ja ko pt ru".split():
        patch = load(DATA / "locales_places" / (lang + ".json.gz"))
        check(bool(patch["cities"]), lang)
        if lang == "zh-Hant":
            check(patch["cities"]["8553"] == "尋甸", "Traditional Chinese")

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
            req = Request(base + "data/water_v1/6000/N30E114.cew", headers={"Range": "bytes=0-279"})
            with urlopen(req, timeout=10) as response:
                body = response.read()
                check(response.status == 206 and body[:4] == b"CEW1" and len(body) == 280, "Water range")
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
