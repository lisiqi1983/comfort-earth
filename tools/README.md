# Checking city names

Run the audit from the repository root after installing the data. Use Python 3.11 or newer with numpy, pycountry, pyogrio, geopandas, pyproj and Shapely 2.1. The checker reads local snapshots. It never writes to the catalogue.

```sh
python tools/audit_names.py --source /path/to/snapshots --china /path/to/administrative-checks --out /path/to/report
```

Supply the following unmodified archives in the source directory. See [SOURCES.md](../SOURCES.md) for attribution.

- `GHS_WUP_MTUC_GLOBE_R2025A_V1_1_vector.zip` with the 2025 urban footprints.
- [GeoNames cities500.zip](https://download.geonames.org/export/dump/cities500.zip).
- [Natural Earth populated places](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) and [admin 1](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/), named `ne_10m_populated_places.zip` and `ne_10m_admin_1_states_provinces.zip`.

The optional `--china` directory holds DataV administrative GeoJSON checks. Save provincial collections as `430000.json` and subordinate collections as `counties/431200.json`, using their six-digit administrative codes. Omitting this directory skips those checks. Coastal matches, border proximity and different boundary vintages need care.

## Reading the report

`names.csv` has one row per ID, including unranked gazetteer labels. `inputs.sha256` identifies snapshots and `summary.json` counts outcomes. Positive IDs are ranked urban centres. Negative IDs belong to the supplementary gazetteer. Some refer to the same place.

1. Join every ranked ID to its 2025 footprint. Retrieve same-country populated places in that footprint and within 20 km of the centre. The gazetteer uses a 10 km radius. Use normalized English or Chinese names to shortlist candidates. The distance score gives preference to primary names, corroborating Chinese names and points inside the footprint. It is a ranking heuristic, not a probability.
2. Check the selected GeoNames ID against Natural Earth and check the actual rendered spellings in all 11 languages. A translated spelling can be listed as an alias in several languages. An alias match alone does not establish which language it belongs to. A shared spelling with English may be normal. The sources can share upstream data.
3. Treat `primary_inside_no_flags` as a strong location match. It requires a primary spelling, a candidate inside the footprint, no close alternative, at most 10 km distance and no flags. It does not certify every translation. Inspect `review` and `no_match` separately. A missing settlement, a centroid outside a non-convex footprint or a district name can all be legitimate. The largest populated place in a footprint is only a diagnostic.
4. Keep fixes keyed by ID. Verify the underlying district, city or settlement before changing a spelling. Preserve original source names, population weights and grid cells. Never bulk-replace labels with the nearest candidate. Re-run the audit, `tests/verify.py` and `tests/verify_browser.py` after rebuilding the data pack.
