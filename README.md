# Comfort Earth

[Explore the globe](https://comfortearth.org/) · [Download data](https://github.com/lisiqi1983/comfort-earth/releases/tag/v1.7.0) · [Sources and terms](SOURCES.md)

Explore outdoor comfort on a **0.25° global land grid** in 11 languages.
Pick a point on land to see its local climate, even outside a city. The city
rankings aggregate grid cells for **12,140 urban centres**. The same colour
represents the same comfort score regardless of whether heat or cold caused
the discomfort.
Change the UTCI comfort range, choose a season and compare places. The browser
computes rankings locally from the 2006–2025 climatology and population weights.
[GridFurl](https://github.com/lisiqi1983/GridFurl) serves the climate fields and
terrain in blocks. A visitor only needs the data for the selected view.

Start with the [English city guides](https://comfortearth.org/en/) or
[中文城市指南](https://comfortearth.org/zh/). The static pages show monthly
scores and 3-mode profiles for 98 places, 22 pairs, and 4 global Top-25 ranking
hubs ([best weather](https://comfortearth.org/en/best-weather-cities/),
[winter sun](https://comfortearth.org/en/winter-sun-cities/),
[summer escapes](https://comfortearth.org/en/summer-escape-cities/), and
[most livable climates](https://comfortearth.org/en/most-livable-climate-cities/))
without loading a globe. Open a month or change the comfort band to explore the
underlying data.

Under **Rankings** choose a population cutoff (50,000, 100,000, 300,000,
500,000 or one million), a continent or subregion and a country. The ranking
updates within that selection. Copy the link in the ranking header to share
the selection, for example [million-plus centres in Asia](https://comfortearth.org/?lang=en#v=1&board=1&scope=major&region=cont:AS).
The guide directory keeps global positions and links to the full filtered list.
Population refers to the 2025 urban centre in the data, which can differ from
a municipality's administrative population.

From the globe, use **Poster** on a place or comparison to save a PNG with a
QR code. Opening its link restores the inputs and recalculates the result from
the installed dataset. A shared viewport uses the sender's map extent until
you navigate. Links can contain the coordinates and elevation of a selected
point. Review them before sharing. The rendering and QR libraries load on demand.

## Get the data

The [v1.7.0 release](https://github.com/lisiqi1983/comfort-earth/releases/tag/v1.7.0)
includes data version 23. Start with **Comfort-Earth-GridFurl.zip** for a small,
ready-to-use research example. It includes the global score grid, 12,140 ranked
urban centres, CSV tables, a Python reader and an offline visual viewer. Unzip it,
open GridFurl-0.1.0.html and select scores.gfz or cities.gfz.

| Website data archive | Contents |
| --- | --- |
| [comfort-earth-v23-cities.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.7.0/comfort-earth-v23-cities.zip) | City inventory, population-weighted zones, cartography, place names and manifest |
| [comfort-earth-v23-climate.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.0.0/comfort-earth-v23-climate.zip) | 49 climate and environmental fields, 8,280 chart blocks and their catalogue |
| [comfort-earth-v23-terrain.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.0.0/comfort-earth-v23-terrain.zip) | 3,854 terrain files and their spatial index |
| [comfort-earth-v23-water.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.7.0/comfort-earth-v23-water.zip) | Three levels of permanent water masks for close views |

Zoom in to see the riverbanks, islands and lake edges mapped in ESA WorldCover
2021. The browser draws a wider water mask first. As you zoom in, it keeps
the rivers visible while [finer blocks](DATA.md#near-field-water) arrive,
then shades the banks over GridFurl terrain. Water colours
are illustrative. These map details have no effect on climate scores or rankings.
See the [place name audit](tools/README.md) for checks on city labels.

## Run locally

Use Python 3.11 or newer and a WebGL 2 browser. Download the four website
archives to the repository root. The script verifies [SHA256SUMS](SHA256SUMS)
and installs the data. It does not contact any service.

```sh
python install_data.py
python verify.py
python preview.py
```

Open http://127.0.0.1:8771/ in your browser. All assets are same-origin.
The production website runs on DigitalOcean, independent of GitHub Pages.

## City guides

For a local preview, extract [comfort-earth-guides.zip](https://github.com/lisiqi1983/comfort-earth/releases/download/v1.3.0/comfort-earth-guides.zip)
into `site/`, or build from the checked-in snapshot with these commands.

```sh
python -m pip install 'Pillow>=11' numpy
python build_pages.py --input pages/featured.json --output site
```

Use an empty output directory for each release. The map generator uses the installed
land mask. Supply `CE_FONT_ZH` and `CE_FONT_EN` paths to fonts with the required
glyphs if system fonts are unavailable. The production site serves the contents
of `site/` at its root. The search index and canonical URLs target comfortearth.org.
To refresh the snapshot after a data change, install Playwright as below and run
`python featured.py` before building. It uses the globe's own ranking engine
for the full year, all twelve months and the warmer band.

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
If the close-up water archive is unavailable, `python verify_browser.py --ui-only`
runs the desktop and mobile checks without the close-up water test.
With `python preview.py` running, execute `python verify_share.py http://127.0.0.1:8771/`
to test fresh browser contexts on both sides of a share. Run
`python -B deploy/test_metrics.py` to check the optional analytics using synthetic data.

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
* [LLM & citation summary (`llms.txt`)](https://comfortearth.org/llms.txt) provides a concise overview, key findings, and reuse terms.

## Reuse

Original software is under the [MIT License](LICENSE). Project-owned data and
documentation use CC BY 4.0. Retain the [upstream credits and terms](SOURCES.md)
when reusing or adapting data. GridFurl is distributed under Apache-2.0 with
its [license and notices](vendor/gridfurl/0.1.0/).
The QR encoder is [qrcode-generator](vendor/qrcode-generator/2.0.4/) under MIT.
