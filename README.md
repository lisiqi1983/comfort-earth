# Comfort Earth

**A customizable 3D WebGL globe of outdoor weather comfort across 12,140 urban centres and the 0.25° global land grid, computed live in-browser from 20 years (2006–2025) of hourly UTCI climate data in 11 languages.**

[![Live Globe](https://img.shields.io/badge/Live_Globe-comfortearth.org-11614f)](https://comfortearth.org/?src=github)
[![Release](https://img.shields.io/badge/Release-v1.7.0-1f5c7a)](https://github.com/lisiqi1983/comfort-earth/releases/tag/v1.7.0)
[![Code License: MIT](https://img.shields.io/badge/Code-MIT-3b6e8c)](LICENSE)
[![Data License: CC BY 4.0](https://img.shields.io/badge/Data-CC_BY_4.0-557a5b)](SOURCES.md)
[![Languages: 11](https://img.shields.io/badge/Languages-11-6c5a8a)](https://comfortearth.org/?src=github)

[Explore the live globe](https://comfortearth.org/?src=github) · [English city guides](https://comfortearth.org/en/) · [中文城市指南](https://comfortearth.org/zh/) · [Download v1.7.0 data](https://github.com/lisiqi1983/comfort-earth/releases/tag/v1.7.0) · [Sources & terms](SOURCES.md)

[![Comfort Earth interactive 3D global outdoor climate comfort map](docs/images/comfort-earth-globe.jpg)](https://comfortearth.org/?src=github)

## Why customizable rankings matter

There is no single "best weather on Earth." Adjust the UTCI comfort range, season window, rainfall penalty, air-quality weight, or altitude factor in the browser and the **0.25° global land grid** repaints while all **12,140 urban centres** re-rank locally.

[![Same Earth under two UTCI comfort ranges: 9–26 °C vs 20–30 °C](docs/images/comfort-ranges-compare.jpg)](https://comfortearth.org/?src=github)

### Comfort-band sensitivity (`9–26 °C` vs `20–30 °C`)

Changing only the preferred UTCI comfort band from `9–26 °C` (`48–79 °F`) to `20–30 °C` (`68–86 °F`) replaces **89 of the top 100 cities**, leaving only **11** in both top 100s (dropping cities fall to a median rank of `#445`; newcomers rise from a median of `#432`):

| City | Country | `9–26 °C` rank | `20–30 °C` rank | Change |
| --- | --- | ---: | ---: | --- |
| **Quito** | Ecuador | `#11` | `#192` | `-181` |
| **Bogotá** | Colombia | `#41` | `#84` | Both top 100 |
| **Honolulu** | USA | `#393` | `#65` | `+328` |
| **London** | UK | `#881` | `#5,324` | `-4,443` |

### Three built-in scoring modes (`Comfort`, `Travel`, `Living`)

Only **35 of 12,140** urban centres reach the top 100 simultaneously under the default **Comfort** (`thermal`, `all100`), **Travel** (`travel`, `all100`), and **Living** (`livable`, `top30` residents) modes:

| City | Key factor | Comfort (`9–26 °C`) | Travel (`13–26 °C` + rain + F¹ alt) | Living (`13–26 °C` + rain + PM2.5 + F² alt, top 30%) |
| --- | --- | ---: | ---: | ---: |
| **Quito** | `2,789 m` elevation | `#11` (`99.60`) | `#166` | `#2,356` (`82.61`)* |
| **Lima** | `PM2.5 18.9 µg/m³` | `#56` (`98.24`) | `#5` (`97.82`) | `#26` (`95.40`) |
| **Honolulu** | `PM2.5 4.2 µg/m³` | `#393` (`94.16`) | `#112` | `#15` (`96.13`)† |

*\*Disabling the altitude penalty lifts Quito's Living rank from `#2,356 (82.61)` to `#219 (91.51)`.*  
*†Honolulu reaches `#1` globally at 40% PM2.5 weight, and shifts to `#262 (90.04)` when enabling the Low Hot Nights preset (`~61` hot nights/yr).*

**Equal score, opposite cause:** The same colour represents the same comfort score regardless of whether heat or cold caused the discomfort. Under `9–26 °C`, a Sahara grid point (`25°N, 13°E`: `-1.28` cold, `-26.44` heat) and a Siberia grid point (`55°N, 111.75°E`: `-27.47` cold, `-0.25` heat) both score **`72.28 / 100`**.

## Highlights & engineering

* **Zero-dependency client-side 3D engine:** Vanilla ES modules, custom WebGL 2 shaders (`src/render/`), a hand-compiled C → WebAssembly projection (`grid/quarter.wasm`), optional GPU climate scoring (`src/algo/gpu_climate.js`), and multi-worker decoders.
* **Viewport-streamed open data ([GridFurl](https://github.com/lisiqi1983/GridFurl)):** Serves 49 climate and environmental fields, 8,280 rhythm chart blocks, and 3,854 terrain blocks in compact chunks via HTTP byte-range (`206`) requests — no tile server or backend API. A visitor only downloads data for the selected view.
* **Progressive 18.5 m near-field water & terrain:** Zoom in to see riverbanks, islands, and lake edges mapped in ESA WorldCover 2021. Three permanent water mask levels (`1,500` / `3,000` / `6,000` samples/degree) are encoded in custom `CEW1` bitstreams, decoded in Web Workers, and shaded over terrain. Water colours are illustrative and have no effect on climate scores or rankings.
* **Reproducible filters, share links & QR posters:** Under **Rankings**, choose a population cutoff (`50,000`, `100,000`, `300,000`, `500,000` or one million), a continent or subregion, and a country, then copy the header link to share — for example [million-plus centres in Asia](https://comfortearth.org/?lang=en#v=1&board=1&scope=major&region=cont:AS). Population refers to the 2025 urban centre in the data, which can differ from a municipality's administrative population. Select a country in the country table to open its city ranking. Switch back to **Countries** to compare the whole region with the same population cutoff. A copied ranking link includes any visible ranking search in its fragment. Clear that field before copying to share the full ranking. From the globe, use **Poster** on a place or comparison to save a PNG with a QR code whose link restores the inputs and recalculates locally (a shared viewport uses the sender's extent until you navigate; links can contain the coordinates and elevation of a selected point, so review them before sharing; rendering and QR libraries load on demand).
* **11 UI languages & 250 static city guides:** Full localization (`en`, `zh-Hans`, `zh-Hant`, `es`, `fr`, `de`, `ja`, `ko`, `ar` RTL, `pt`, `ru`) plus zero-WebGL static guides ([English](https://comfortearth.org/en/) · [中文](https://comfortearth.org/zh/)) with monthly scores and 3-mode profiles for 98 places, 22 comparisons, and 4 global Top-25 major-city hubs ([best weather](https://comfortearth.org/en/best-weather-cities/), [winter sun](https://comfortearth.org/en/winter-sun-cities/), [summer escapes](https://comfortearth.org/en/summer-escape-cities/), and [most livable climates](https://comfortearth.org/en/most-livable-climate-cities/)).

## Get the data

The [v1.7.0 release](https://github.com/lisiqi1983/comfort-earth/releases/tag/v1.7.0) includes data version 23. Start with **Comfort-Earth-GridFurl.zip** for a small, ready-to-use research example. It includes the global score grid, 12,140 ranked urban centres, CSV tables, a Python reader, and an offline visual viewer. Unzip it, open `GridFurl-0.1.0.html`, and select `scores.gfz` or `cities.gfz`.

| Website data archive | Contents |
| --- | --- |
| [comfort-earth-v23-cities.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.7.0/comfort-earth-v23-cities.zip) | City inventory, population-weighted zones, cartography, place names and manifest |
| [comfort-earth-v23-climate.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.0.0/comfort-earth-v23-climate.zip) | 49 climate and environmental fields, 8,280 chart blocks and their catalogue |
| [comfort-earth-v23-terrain.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.0.0/comfort-earth-v23-terrain.zip) | 3,854 terrain files and their spatial index |
| [comfort-earth-v23-water.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.7.0/comfort-earth-v23-water.zip) | Three levels of permanent water masks for close views |

See the [place name audit](tools/README.md) for checks on city labels, and [docs/DATA.md](docs/DATA.md) for exact binary layouts (`CEW1`, GridFurl, and `centres.json.gz`).

## Run locally

Use Python 3.11 or newer and a WebGL 2 browser. Download the four website archives to the repository root. The script verifies [SHA256SUMS](SHA256SUMS) and installs the data. It does not contact any service.

```sh
python tools/install_data.py
python tests/verify.py
python tools/preview.py
```

Open http://127.0.0.1:8771/ in your browser. All assets are same-origin. The production website runs on DigitalOcean, independent of GitHub Pages.

## City guides

For a local preview, extract [comfort-earth-guides.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.3.0/comfort-earth-guides.zip) into `site/`, or build from the checked-in snapshot with these commands:

```sh
python -m pip install 'Pillow>=11' numpy
python tools/build_pages.py --input pages/featured.json --output site
```

Use an empty output directory for each release. The map generator uses the installed land mask. Supply `CE_FONT_ZH` and `CE_FONT_EN` paths to fonts with the required glyphs if system fonts are unavailable. The production site serves the contents of `site/` at its root. The search index and canonical URLs target `comfortearth.org`. To refresh the snapshot after a data change, install Playwright as below and run `python tools/featured.py` before building. It uses the globe's own ranking engine for the full year, all twelve months, and the warmer band.

## Browser regression tests

After installing the data, run the optional desktop and touch tests in a Python environment with Playwright. The test starts a temporary loopback server and an isolated headless browser. It checks city search, filtered ranks, comparison CSV downloads, shared links, unit changes, weekly playback, and Arabic slider layout.

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/verify_browser.py
python tests/verify_seasons.py
```

Set `COMFORT_CHROMIUM` to use a specific Chromium executable. If the close-up water archive is unavailable, `python tests/verify_browser.py --ui-only` runs the desktop and mobile checks without the close-up water test. With `python tools/preview.py` running, execute `python tests/verify_share.py http://127.0.0.1:8771/` to test fresh browser contexts on both sides of a share. Run `python -B deploy/test_metrics.py` to check the optional analytics using synthetic data.

## Repository layout

| Path | Description |
| --- | --- |
| `src/algo/` | UTCI/rain/PM2.5/altitude scoring engine, spec, and optional WebGL GPU climate evaluator |
| `src/render/` | WebGL 2 globe engine, shaders, camera, tile pyramid, raster caches, and 2D overlays |
| `src/data/` | Climate source loader, shard cache, terrain/carto codecs, and Web Workers (`decode_worker.js`, `CEW1` water, DEM, vector) |
| `src/styles/` | Core (`styles.css`) and explorer (`explorer.css`) stylesheets |
| `src/app/` | UI controller, i18n, city comparison, explorer panels, share links, and QR poster builder |
| `src/export/` | On-demand CSV/GridFurl archive export dialog and worker |
| `grid/` | GridFurl sparse-climate readers (`.mjs`, `.py`) and C → WebAssembly projection (`quarter.c` / `quarter.wasm`) |
| `locales/` | 11 UI translation dictionaries (`en`, `zh-Hans`, `zh-Hant`, `es`, `fr`, `de`, `ja`, `ko`, `ar`, `pt`, `ru`) |
| `pages/` | Static guide snapshot (`featured.json`), artwork generator, CSS, search helper, and `llms.txt` |
| `docs/` | Technical data layout (`DATA.md`) and README visual assets |
| `tests/` | Data/HTTP verifier (`verify.py`), Playwright browser regression (`verify_browser.py`), and share tests (`verify_share.py`) |
| `deploy/` | Production Nginx config, systemd unit, and privacy-preserving first-party metrics collector |
| `tools/` | Data installer, local preview server, static guide/river/shoreline/water builders, featured snapshot, and audits |

## Interpretation

The ranking describes modelled outdoor conditions. The same place can score differently across temperature ranges, seasons, and activity settings. A grid cell averages conditions over a large area and cannot resolve street-level shade or indoor temperatures. UTCI is an equivalent temperature index. Use the method panel in the app to review the active assumptions.

## Inside the project

* [Data layout and build notes](docs/DATA.md) describe the archive schema, grid, and scoring code.
* [Deployment](deploy/README.md) explains HTTP range requests and optional first-party statistics.
* [Tools and audits](tools/README.md) cover place-name audits and rebuilding the ESA WorldCover water masks.
* [Data credits and privacy](https://comfortearth.org/credits.html) apply to the public website. A local preview does not send analytics events to the public site.
* [LLM & citation summary (`llms.txt`)](https://comfortearth.org/llms.txt) provides a concise overview, key findings, and reuse terms.
* [Citation metadata (`CITATION.cff`)](CITATION.cff) enables GitHub's native citation widget.

## Reuse & Citation

Original software is under the [MIT License](LICENSE). Project-owned data and documentation use CC BY 4.0. Retain the [upstream credits and terms](SOURCES.md) when reusing or adapting data. GridFurl is distributed under Apache-2.0 with its [license and notices](vendor/gridfurl/0.1.0/). The QR encoder is [qrcode-generator](vendor/qrcode-generator/2.0.4/) under MIT. See [CITATION.cff](CITATION.cff) for software and dataset citation metadata.
