# Using data version 23

The website dataset is a processed climatology. It does not contain the raw
hourly reanalysis or the upstream urban population rasters. For analysis with
pandas or a spreadsheet, start with the CSV tables in the example export.
For custom ranges and seasons use the live app or the local copy. Exports
record their settings in metadata.json. Credit the sources in SOURCES.txt.

## Inspect the city inventory

The four website archives share a data/ directory. tools/install_data.py verifies
the archive digests before extracting the listed data members and checks each
file digest. No Git LFS checkout or API key is needed.

```python
import gzip
import json

with gzip.open("data/centres.json.gz", "rt", encoding="utf-8") as f:
    doc = json.load(f)
cities = {row[0]: row for row in doc["centres"]}
male = cities[152]
print(male[5], round(male[3] * 1000), sum(zone[2] for zone in male[9]))
```

Each row contains an urban centre ID, latitude, longitude, 2025 population in
thousands, grouping code, source name, Chinese label if available, optional
gazetteer key, capital marker and list of occupied climate cells. Use the
positive centre ID for joins. Search labels can change. IDs 1483 and 3606
use the UC_STATS supplement. Names and codes are display conventions.

Each occupied cell contains a row index, column index, percentage of the city's
population, largest connected area in square kilometres, count of contributing
population cells and elevation in metres. The 19,633 associations cover 12,140
centres with at least 50,000 people. In the standard citywide view, combine
cell scores with these population percentages. The top-30% setting accumulates
the best-scoring cells up to 30% of the population and uses a fractional last
cell as needed. The best-zone setting uses the highest cell score.

## Display names and search

The application uses the same place IDs in the globe, search results, rankings,
comparisons and exports. The database supplies Simplified Chinese labels, alias
keys, optional Latin display names and a small search-only character map.
Traditional Chinese and eight other locale dictionaries are requested on demand.
The optional `search_aliases` dictionary maps positive IDs to lists of lookup
terms. The grouping code includes [reviewed geographic corrections](../SOURCES.md#reviewed-place-labels-in-13).
The original centre name is retained for research. Names missing a local version
fall back to a readable Latin or source name. Some smaller places use editorial
transliterations or a label for the surrounding area.

Search accepts Simplified and Traditional Chinese, source names, and romanized
names. For example, 寻甸, 尋甸, Xundian and Xun Dian find centre 8553. Changing
the display language does not change the ID, grid cells or population weights.

## GridFurl data

* data/manifest.json describes the map, indicators, bins and versioned paths.
  Coordinates of grid centres are latitude = 90 − 0.25 × row and longitude =
  −180 + 0.25 × column for the 721 × 1440 grid. The coarse preview is separate.
* data/gridfurl/v23/delivery.json describes 49 fields including annual and
  monthly UTCI distributions, four five-year periods, outdoor conditions,
  PM2.5, precipitation and elevation. Check each field's layout and unit.
  PM2.5 uses the 2020–2024 period. See [upstream details](../SOURCES.md).
* The site archives use the sparse-climate-v1 layout. The [catalogue](../grid/catalog.mjs),
  [reader](../grid/read.mjs) and [projection](../grid/basis.mjs) interpret the
  data and coefficients. The rhythm directory holds two sets of 4,140 local
  chart blocks. The [scoring engine](../src/algo/scoring_engine.js) implements
  the scoring choices, with optional GPU acceleration.
* The terrain directory includes 3,854 files and an index up to zoom 9.
  The 64 zone groups provide city overlays. The search gazetteer is separate
  from the ranking inventory. Display lines and labels have no legal meaning.
* GridFurl files in an **export** are directly readable matrices. The example
  scores.gfz is a global grid with NaN for missing cells. A score of zero is
  valid. The cities.gfz matrix uses the column order in metadata.json. Join
  strings from cities.csv by row and retain the ID. See the included Python
  reader or open the HTML viewer offline. The viewer and codec are distributed
  with their own license information.

## Rebuild detailed lake shores

The city archives from v1.4 onward include the refined shores. To reproduce the
layer, start with the `data/hydro_v1.bin.gz` file from the
[v1.3 city archive](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.3.0/comfort-earth-v23-cities.zip).
Place it under `data/` alongside the installed manifest. The builder requires
Shapely 2 and the [HydroLAKES v1.0](../SOURCES.md#map-layers) extract used for the water layer.

```sh
python tools/build_shorelines.py path/to/hydrolakes_v10_ge5km2.jsonl.gz
```

Each input line contains a lake area in square kilometres (`a`) and the
original polygon rings as longitude and latitude pairs (`r`). The builder
matches outlines of lakes at least 180 km² to the installed HYD1 file.
It keeps the base outline when the finer geometry fails the extent, area
or island checks. The script writes `data/hydro_shores.bin.gz` and updates
`files.hydro` in `data/manifest.json`. Include both files in the same
deployment. The browser loads only the selected water layer on zoom.
Shore shading is illustrative. Water colours encode neither measured
depth nor comfort scores.

## Near-field water

The water archive covers the 2,651 source tiles in the [ESA WorldCover
2021 v200 Map inventory](https://registry.opendata.aws/esa-worldcover/).
It uses the native 2×, 4× and 8× overviews. The highest sampling rate
is 6,000 pixels per degree, about 18.5 m north–south. The recoding preserves
the three derived classes exactly at each overview level. It discards all
land-type distinctions. It cannot recover the original 10 m pixels.

Each file spans one degree. `data/water_v1/6000/N30E114.cew` starts at
31° N, 114° E and runs south to 30° N and east to 115° E. Names refer to
the southwest corner. All rows run west to east, starting in the north.

* A CEW1 file starts with four ASCII magic bytes followed by little-endian
  width, height, block side and samples per degree (four uint16 values),
  then payload length and the Adler-32 of the offset table (two uint32 values).
* The table has one uint32 per 750 × 750 block in row-major order plus an
  end offset. The low 30 bits give a byte offset from the payload start.
  The top two bits encode a mixed block (0), all other cover (1), permanent
  water (2) or missing data (3). Uniform blocks have no payload.
* Each mixed block contains the [categorical bitstream](../src/data/workers/shore.mjs)
  and its little-endian Adler-32. The decoder returns 0 for other cover, 1
  for permanent water and 2 for unknown. Missing data never defines a bank.
  The renderer filters narrow gaps and shades an approximate distance field.
  Use the decoded mask for analysis, before those display operations.

### Progressive display

The browser starts a 1,500-sample preview while the view is still moving.
For a wider window it combines 2 × 2 samples into one preview pixel, using
the majority of known samples and assigning ties to water. Four unknowns
remain unknown. This temporary 750-sample view is computed on the client.
The server stores only the three original levels. A slower neighbouring file
can fill in later. The browser keeps the preview under the detailed field
and blends the banks as it switches resolutions. A programmatic flight
requests the destination and skips intermediate positions.

### Rebuild the water archive

Use Node.js 18+ and Python 3.11+. The full build reads tens of GB over
the network. Run on a machine near the source with adequate bandwidth.
Pass a final argument such as `N30E114` to the builder for a single
3° source. A repeated run verifies completed files before resuming.

```sh
python tools/water_catalog.py cover.json src/data/workers/coverage.mjs
node tools/water-build.mjs cover.json output 4
python tools/water_pack.py cover.json output SOURCES.md comfort-earth-v23-water.zip
node tools/test-water.mjs
```

See [attribution and reuse terms](../SOURCES.md) when redistributing extracts.

## Rebuild river geometry

The v1.5 city archive includes the updated river layer. To reproduce it, use
the layer from the previous step or v1.4, Shapely 2.1, pyogrio, geopandas
and [Natural Earth rivers at 1:10m](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-rivers-lake-centerlines/).

```sh
python tools/build_rivers.py ne_10m_rivers_lake_centerlines_scale_rank.zip data/hydro_shores.bin.gz rivers.bin.gz
```

The builder joins line segments and trims overlaps at lakes. It preserves
the lake and glacier sections. Use the resulting file as
`data/hydro_shores.bin.gz` and run `python tests/verify.py`. The lines are
generalized cartography. Stroke width is illustrative.

## Update the WebAssembly projection

The repository includes a compiled module. To rebuild it with Clang and LLD
from the repository root, preserve floating-point operation order.

```sh
clang -target wasm32 -O3 -ffp-contract=off -ffreestanding -nostdlib -c grid/quarter.c -o quarter.o
wasm-ld --no-entry --strip-all --export=project --export=order --export=a --export=b --export=c --export=d --export=weight --export=events --export=literals --export=scores --export=penalty --export=v quarter.o -o grid/quarter.wasm
```

After a change, run `python tests/verify.py` and compare the exported scores with a
known reference for the same parameters. With data v23, annual 9–26 °C thermal
comfort and default weights, Malé ranks 5,974th with a citywide score of 80.60.
