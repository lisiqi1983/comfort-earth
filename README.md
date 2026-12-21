# Comfort Earth

[Explore the globe](https://comfortearth.org/) · [Download data](https://github.com/lisiqi1983/comfort-earth/releases/tag/v1.1.0) · [Sources and terms](SOURCES.md)

Explore outdoor thermal comfort across **12,140 urban centres** in 11 languages.
Change the UTCI comfort range, choose a season and compare places. The browser
computes rankings locally from the 2006–2025 climatology and population weights.
[GridFurl](https://github.com/lisiqi1983/GridFurl) serves the climate fields and
terrain in blocks. A visitor only needs the data for the selected view.

## Get the data

The [v1.1.0 release](https://github.com/lisiqi1983/comfort-earth/releases/tag/v1.1.0)
includes data version 23. Start with **Comfort-Earth-GridFurl.zip** for a small,
ready-to-use research example. It includes the global score grid, 12,140 ranked
urban centres, CSV tables, a Python reader and an offline visual viewer. Unzip it,
open GridFurl-0.1.0.html and select scores.gfz or cities.gfz.

| Website data archive | Contents |
| --- | --- |
| [comfort-earth-v23-cities.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.1.0/comfort-earth-v23-cities.zip) | City inventory, population-weighted zones, cartography, place names and manifest |
| [comfort-earth-v23-climate.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.0.0/comfort-earth-v23-climate.zip) | 49 climate and environmental fields, 8,280 chart blocks and their catalogue |
| [comfort-earth-v23-terrain.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.0.0/comfort-earth-v23-terrain.zip) | 3,854 terrain files and their spatial index |

Version 1.1 updates the city archive and example export. The climate and terrain
archives are unchanged from 1.0. Use the three links above for a clean install.
For an installed copy, replace just the city archive's data files and update the
application code. Climate data and scores are unchanged.

## Run locally

Use Python 3.11 or newer and a WebGL 2 browser. Download the three website
archives to the repository root. The script verifies [SHA256SUMS](SHA256SUMS)
and installs the data. It does not contact any service.

```sh
python install_data.py
python verify.py
python preview.py
```

Open http://127.0.0.1:8771/ in your browser. All assets are same-origin.
The production website runs on DigitalOcean, independent of GitHub Pages.

## Browser regression tests

After installing the data, run the optional desktop and touch tests in a Python
environment with Playwright. The test starts a temporary loopback server and an
isolated headless browser. It checks city search, filtered ranks, comparison CSV
downloads, shared links, unit changes, weekly playback and Arabic slider layout.

```sh
python -m pip install playwright
python -m playwright install chromium
python verify_browser.py
```

Set `COMFORT_CHROMIUM` to use a specific Chromium executable.

## Interpretation

The ranking describes modelled outdoor conditions. The same place can score
differently across temperature ranges, seasons and activity settings. A grid
cell averages conditions over a large area and cannot resolve street-level shade
or indoor temperatures. UTCI is an equivalent temperature index. Use the
method panel in the app to review the active assumptions.

## Inside the project

* [Data layout and build notes](DATA.md) describe the archive schema, grid and scoring code.
* [Deployment](deploy/README.md) explains HTTP range requests and optional first-party statistics.
* [Data credits and privacy](https://comfortearth.org/credits.html) apply to the public website.
  A local preview does not send analytics events to the public site.

## Reuse

Original software is under the [MIT License](LICENSE). Project-owned data and
documentation use CC BY 4.0. Retain the [upstream credits and terms](SOURCES.md)
when reusing or adapting data. GridFurl is distributed under Apache-2.0 with
its [license and notices](vendor/gridfurl/0.1.0/).
