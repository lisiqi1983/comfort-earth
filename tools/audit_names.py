"""Audit the actual web catalogue against local GeoNames and Natural Earth snapshots.

Run with Python 3.11+, pycountry, numpy, pyogrio, geopandas and shapely 2.
No network access, model inference or edits to the site are made here.
"""

import argparse
import csv
import gzip
import hashlib
import json
import math
import re
import unicodedata
import zipfile
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

import numpy as np
import pycountry
import pyogrio
import shapely

LANGS = ("en", "zh-Hans", "zh-Hant", "ar", "de", "es", "fr", "ja", "ko", "pt", "ru")
NE_LANG = {"zh-Hans": "zh", "zh-Hant": "zht"}
LOCAL_SCRIPT = {
    "zh-Hans": r"[\u3400-\u9fff]",
    "zh-Hant": r"[\u3400-\u9fff]",
    "ja": r"[\u3040-\u30ff\u3400-\u9fff]",
    "ko": r"[\uac00-\ud7af]",
    "ru": r"[\u0400-\u052f]",
    "ar": r"[\u0600-\u06ff]",
}
COORDS = re.compile(r"°|[+-]?\d{1,3}\.\d+\s*[,，]\s*[+-]?\d{1,3}\.\d+")
ISO = {"TW": "CHN", "MO": "CHN", "HK": "CHN", "XK": "XKX"}


@lru_cache(None)
def iso(code):
    return ISO.get(code) or getattr(pycountry.countries.get(alpha_2=code), "alpha_3", "")


def key(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s.casefold()) if c.isalnum())


def clean(name, lang):
    name = re.sub(r"\s+#\d+$", "", name.strip())
    if lang.startswith("zh"):
        return re.sub("都会区$" if lang == "zh-Hans" else "都會區$", "", name).strip()
    return re.sub(r"\s+(?:(?:Autonomous\s+)?Prefecture|Municipality)$", "", name, flags=re.IGNORECASE).strip()


def labels(doc, gaz, patches):
    points = {p[0]: p for p in gaz["places"]}
    linked = {p[7] for p in doc["centres"]}
    for row in doc["centres"] + gaz["places"]:
        i, y, x = row[:3]
        alias = row[7] if i > 0 else None
        p = points.get(alias) if i > 0 else row
        en = doc["latin_names"].get(str(i), row[5]) if i > 0 else p[7]
        zh = row[6] or (p[6] if p else "")
        es = p[8] if p else ""
        names = {}
        for lang in LANGS:
            local = patches.get(lang, {}).get("cities", {})
            name = local.get(str(i)) or (local.get(str(alias)) if alias else "")
            name = name or (zh if lang.startswith("zh") else es if lang == "es" else "")
            names[lang] = clean(name or en or zh, lang)
        yield (
            i,
            {
                "y": y,
                "x": x,
                "iso": row[4] if i > 0 else row[9],
                "names": names,
                "source": row[5] if i > 0 else row[7],
                "alias": alias,
                "linked": i in linked,
            },
        )


def km(a, b):
    y, x = a
    v, u = b
    h = (
        math.sin(math.radians(y - v) / 2) ** 2
        + math.cos(math.radians(y)) * math.cos(math.radians(v)) * math.sin(math.radians(x - u) / 2) ** 2
    )
    return 12742 * math.asin(math.sqrt(min(1, h)))


def references(rows, source):
    # Spatial join first. No translated string is used to retrieve candidates.
    points = shapely.points([(q["x"], q["y"]) for q in rows.values()])
    ids = list(rows)
    codes = np.array([q["iso"] for q in rows.values()])
    adm = pyogrio.read_dataframe(source / "ne_10m_admin_1_states_provinces.zip")
    tree = shapely.STRtree(adm.geometry)

    def canon(s):
        return s.replace({"TWN": "CHN", "HKG": "CHN", "MAC": "CHN"}).to_numpy()

    ai = canon(adm.adm0_a3)
    pp, aa = tree.query(points, predicate="intersects")
    for p, a in zip(pp, aa):
        if codes[p] == ai[a]:
            rows[ids[p]]["region"] = int(a)
    miss = np.array([p for p, i in enumerate(ids) if "region" not in rows[i]], dtype=int)
    # Coastal centroids may fall just outside a generalized shoreline.
    if len(miss):
        (pp, aa), _dist = tree.query_nearest(points[miss], max_distance=0.055, return_distance=True)
        for p, a in zip(miss[pp], aa):
            if codes[p] == ai[a]:
                rows[ids[p]]["coastal"] = True
                rows[ids[p]]["region"] = int(a)
    regions = adm[["iso_3166_2", "name"] + ["name_" + NE_LANG.get(l, l) for l in LANGS]].to_dict("records")
    ne = pyogrio.read_dataframe(source / "ne_10m_populated_places.zip")
    ne = {int(z.GEONAMESID): z for z in ne.itertuples() if z.GEONAMESID > 0}
    # Join by the original urban-centre ID, never by a string or row ordinal.
    vector = source / "GHS_WUP_MTUC_GLOBE_R2025A_V1_1_vector.zip"
    footprints = pyogrio.read_dataframe(
        vector, layer="GHS_WUP_MTUC_MT_GLOBE_R2025A_v1_1", where="Year = 2025"
    ).set_index("ID_UC_G0")
    if not footprints.index.is_unique or set(footprints.index) != {i for i in rows if i > 0}:
        raise ValueError("WUP polygon IDs do not agree with the city data")
    # Work in the dataset's projected CRS to handle the date line and polar areas.
    from pyproj import Transformer

    project = Transformer.from_crs(4326, footprints.crs, always_xy=True).transform
    shapes = footprints.geometry.to_dict()
    shapely.prepare(list(shapes.values()))
    for i, poly in shapes.items():
        q = rows[i]
        q["centroid_inside"] = bool(shapely.intersects_xy(poly, *project(q["x"], q["y"])))
    globe = footprints.to_crs(4326)
    # Include both a proximity buffer and the complete footprint.
    cells = defaultdict(list)
    for i, q in rows.items():
        dx = 0.22 / max(0.01, math.cos(math.radians(q["y"])))
        west, south, east, north = q["x"] - dx, q["y"] - 0.21, q["x"] + dx, q["y"] + 0.21
        if i > 0:
            x0, y0, x1, y1 = globe.geometry.at[i].bounds
            west, south, east, north = min(west, x0), min(south, y0), max(east, x1), max(north, y1)
        for yy in range(math.floor(south), math.floor(north) + 1):
            for xx in range(math.floor(west), math.floor(east) + 1):
                cells[q["iso"], yy, xx % 360].append(i)
        q["near"] = []
        q["inside"] = set()
    with zipfile.ZipFile(source / "cities500.zip") as z, z.open("cities500.txt") as f:
        for line in f:
            t = line.split(b"\t")
            country = iso(t[8].decode())
            y, x = float(t[4]), float(t[5])
            candidates = cells.get((country, math.floor(y), math.floor(x) % 360), ())
            record = None
            for i in candidates:
                q = rows[i]
                distance = km((y, x), (q["y"], q["x"]))
                inside = i > 0 and shapely.intersects_xy(shapes[i], *project(x, y))
                if inside:
                    q["inside"].add(int(t[0]))
                elif distance > (20 if i > 0 else 10):
                    continue
                if record is None:
                    gid = int(t[0])
                    names = [v.decode() for v in t[1:3]] + t[3].decode().split(",")
                    n = ne.get(gid)
                    if n and (km((y, x), (n.LATITUDE, n.LONGITUDE)) > 20 or iso(n.ISO_A2) != country):
                        n = None
                    natural_earth = (
                        {l: getattr(n, "NAME_" + NE_LANG.get(l, l).upper()) or "" for l in LANGS} if n else {}
                    )
                    record = {
                        "id": gid,
                        "name": names[0],
                        "feature": t[7].decode(),
                        "admin": t[11].decode(),
                        "natural_earth": natural_earth,
                        "keys": set(map(key, names)) - {""},
                        "aliases": names[2:],
                        "population": int(t[14] or 0),
                        "primary": set(map(key, names[:2])) - {""},
                    }
                q["near"].append((round(distance, 3), record))
    return regions


def select(i, q):
    en, zh = (key(q["names"][l]) for l in LANGS[:2])
    options = []
    for distance, rec in q["near"]:
        # Do not let a shared historic exonym trump a current primary spelling.
        in_zh = zh != en and (zh in rec["keys"] or zh + "市" in rec["keys"])
        in_en = en in rec["keys"]
        if not (in_zh or in_en):
            continue
        primary = en in rec["primary"]
        cost = distance - 4 * primary - 3 * in_zh - 2 * in_en - 4 * (rec["id"] in q["inside"])
        options.append((cost, rec["id"], distance, rec, primary, in_zh))
    if not options:
        return None, None, "no_match"
    options.sort()
    _, _, d, r, primary, chinese = options[0]
    if len(options) > 1 and options[1][0] - options[0][0] < 2:
        status = "ambiguous"
    elif d > (10 if i > 0 else 5):
        status = "distant"
    elif primary and chinese:
        status = "primary+zh"
    elif primary:
        status = "primary"
    else:
        status = "alias_only"
    return r, d, status


def china_admin(rows, china):
    """Secondary check only. Do not reproject or move a WUP centroid to a seat."""
    features = []
    for path in sorted(china.glob("[1-6][0-9]0000.json")):
        features.extend(json.loads(path.read_bytes())["features"])
    if not features:
        raise ValueError("Missing province files")
    shapes = [shapely.geometry.shape(f["geometry"]).buffer(0) for f in features]
    tree = shapely.STRtree(shapes)
    for q in rows.values():
        if q["iso"] != "CHN":
            continue
        pt = shapely.Point(q["x"], q["y"])
        hits = tree.query(pt, predicate="intersects")
        if len(hits) != 1:
            continue
        j = hits[0]
        p = features[j]["properties"]
        # Boundary generalization and coordinate datum can affect near-border points.
        q["border"] = shapes[j].boundary.distance(pt) < 0.015
        q["adm_code"] = str(p["adcode"])
        q["adm_name"] = p["name"]
        if p.get("center"):
            q["seat_km"] = round(km((q["y"], q["x"]), p["center"][::-1]), 2)

    by_code = defaultdict(list)
    for q in rows.values():
        if q.get("adm_code"):
            by_code[q["adm_code"]].append(q)
    for path in sorted((china / "counties").glob("*.json")):
        features = json.loads(path.read_bytes())["features"]
        shapes = [shapely.geometry.shape(f["geometry"]).buffer(0) for f in features]
        tree = shapely.STRtree(shapes)
        for q in by_code.get(path.stem, ()):
            pt = shapely.Point(q["x"], q["y"])
            hits = tree.query(pt, predicate="intersects")
            if len(hits) == 1:
                j = hits[0]
                q["county"] = features[j]["properties"]["name"]
                q["county_code"] = str(features[j]["properties"]["adcode"])
                q["county_edge"] = shapes[j].boundary.distance(pt) < 0.015


def audit(rows, regions, folder):
    folder.mkdir(exist_ok=True, parents=True)
    conflicts = defaultdict(list)
    for i, q in rows.items():
        if i > 0:
            for lang, name in q["names"].items():
                conflicts[q["iso"], lang, name].append(i)
    stats = defaultdict(Counter)
    fields = [
        "id",
        "iso",
        "source",
        "latitude",
        "longitude",
        "admin1",
        "admin2",
        "admin2_code",
        "admin3",
        "admin3_code",
        "seat_km",
        "geonames_id",
        "geonames_name",
        "km",
        "match",
        "flags",
        "centroid_inside",
        "inside_count",
        "match_inside",
        "largest_inside_id",
        "largest_inside_name",
        "evidence",
        "admin_name_match",
    ]
    for l in LANGS:
        fields.extend((l, l + "_evidence"))
    with (folder / "names.csv").open("w", encoding="utf-8-sig", newline="") as out:
        wr = csv.writer(out)
        wr.writerow(fields)
        for i, q in rows.items():
            lookup = "ranked" if i > 0 else "gazetteer"
            r, dist, status = select(i, q)
            stats[lookup][status] += 1
            r = r or {"id": "", "name": "", "natural_earth": {}, "keys": set(), "primary": set(), "admin": ""}
            flags = []
            region = regions[q["region"]]["name_en"] if "region" in q else ""
            if not region:
                flags.append("region_missing")
            if q.get("border") or q.get("county_edge") or q.get("coastal"):
                flags.append("boundary")
            if (
                q.get("adm_code")
                and r["admin"]
                and len(r["admin"]) == 4
                and (q["adm_code"][:4] != r["admin"] and q["adm_code"][:2] not in ("11", "12", "31", "50"))
            ):
                flags.append("different_admin")
            if (
                q.get("adm_name")
                and q.get("seat_km", 999) <= 5
                and q["adm_name"].endswith("市")
                and q["adm_name"][:-1] not in q["names"]["zh-Hans"]
            ):
                flags.append("seat_name_differs")
            ne = r["natural_earth"]
            if (
                ne
                and key(ne.get("en", "")) not in r["primary"]
                and key(ne.get("en", "")) != key(q["names"]["en"])
            ):
                flags.append("NE_name_differs")
            if q.get("alias"):
                a = rows[q["alias"]]
                if a["iso"] != q["iso"] or km((a["y"], a["x"]), (q["y"], q["x"])) > 12:
                    flags.append("alias_location")
            inside = [m for _, m in q["near"] if m["id"] in q["inside"]]
            largest = max(inside, key=lambda m: m["population"], default={})
            match_inside = r["id"] in q["inside"] if i > 0 and r["id"] else None
            if i > 0:
                stats["footprint"]["has_candidate" if inside else "no_candidate"] += 1
                if match_inside is not None:
                    stats["footprint"]["match_inside" if match_inside else "match_outside"] += 1
                if not q["centroid_inside"]:
                    flags.append("centroid_outside")
            admin_match = ""
            if q.get("adm_name"):
                zh = q["names"]["zh-Hans"]
                for field in ("county", "adm_name"):
                    unit = q.get(field)
                    if unit and (unit == zh or (len(zh) > 1 and unit in (zh + "市", zh + "区", zh + "县"))):
                        admin_match = unit
                        stats[lookup + "_admin"]["label_in_polygon"] += 1
                        break
            if match_inside is False:
                flags.append("outside_footprint")
            if (
                match_inside
                and largest["id"] != r["id"]
                and largest["population"] >= 100_000
                and largest["population"] > 4 * r["population"]
            ):
                flags.append("larger_place_in_footprint")
            if (
                ne
                and q.get("adm_name")
                and ne.get("zh-Hans")
                and admin_match
                and key(ne["zh-Hans"]).rstrip("市区县") != key(admin_match).rstrip("市区县")
            ):
                flags.append("NE_zh_differs")
            output = []
            for lang, name in q["names"].items():
                if not name or COORDS.search(name):
                    raise ValueError((i, lang, name))
                if (
                    lang in LOCAL_SCRIPT
                    and not re.search(LOCAL_SCRIPT[lang], name)
                    and name != q["names"]["en"]
                ):
                    raise ValueError(f"{i} {lang} should use the English fallback, got {name!r}")
                token = key(name)
                if lang != "en" and name == q["names"]["en"]:
                    source = "same_as_en"
                elif token in r["primary"]:
                    source = "primary"
                elif token in r["keys"]:
                    source = "alias"
                else:
                    source = "unconfirmed"
                if token and token == key(r["natural_earth"].get(lang, "")):
                    source = "NE+" + source if source in ("primary", "alias") else "NE"
                if (
                    i > 0
                    and lang != "en"
                    and any(
                        key(rows[j]["names"]["en"]) != key(q["names"]["en"])
                        for j in conflicts[q["iso"], lang, name]
                    )
                ):
                    flags.append(lang + "_collision")
                stats[lookup + "_labels"][source] += 1
                output.extend([name, source])
            if i > 0:
                if status == "no_match":
                    category = "no_match"
                elif status in ("primary", "primary+zh") and match_inside and not flags:
                    category = "primary_inside_no_flags"
                else:
                    category = "review"
                stats["evidence"][category] += 1
            else:
                category = ""
            for flag in set(flags):
                stats[lookup + "_flags"][flag] += 1
            wr.writerow(
                [
                    i,
                    q["iso"],
                    q["source"],
                    q["y"],
                    q["x"],
                    region,
                    q.get("adm_name"),
                    q.get("adm_code"),
                    q.get("county"),
                    q.get("county_code"),
                    q.get("seat_km"),
                    r["id"],
                    r["name"],
                    dist,
                    status,
                    "|".join(flags),
                    q.get("centroid_inside"),
                    len(inside) if i > 0 else None,
                    match_inside,
                    largest.get("id"),
                    largest.get("name"),
                    category,
                    admin_match,
                    *output,
                ]
            )
    (folder / "summary.json").write_text(json.dumps(stats, indent=2, sort_keys=True), encoding="utf8")
    return stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parents[1] / "data")
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--china", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    def read(name):
        return json.loads(gzip.decompress((args.data / (name + ".json.gz")).read_bytes()))

    doc = read("centres")
    gaz = read("gazetteer_v1")
    patches = {l: read("locales_places/" + l) for l in LANGS[2:]}
    rows = dict(labels(doc, gaz, patches))
    if len(rows) != len(doc["centres"]) + len(gaz["places"]):
        raise ValueError("Duplicate identifiers")
    regions = references(rows, args.source)
    if args.china:
        china_admin(rows, args.china)
    stats = audit(rows, regions, args.out)
    print(json.dumps(stats, ensure_ascii=False))
    files = [
        args.source / k
        for k in (
            "cities500.zip",
            "ne_10m_populated_places.zip",
            "ne_10m_admin_1_states_provinces.zip",
            "GHS_WUP_MTUC_GLOBE_R2025A_V1_1_vector.zip",
        )
    ]
    files.extend([args.data / p for p in ("centres.json.gz", "gazetteer_v1.json.gz")])
    files.extend(sorted((args.data / "locales_places").glob("*.json.gz")))
    if args.china:
        files.extend(sorted(args.china.glob("[1-6][0-9]0000.json")))
        files.extend(sorted((args.china / "counties").glob("*.json")))
    with (args.out / "inputs.sha256").open("w", encoding="utf8") as f:
        for file in files:
            f.write(hashlib.sha256(file.read_bytes()).hexdigest() + "  " + file.as_posix() + "\n")


if __name__ == "__main__":
    main()
