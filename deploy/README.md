# Hosting and optional analytics

Deploy only the static files listed below into the document root.
Keep the Python tools, private database, service definitions, Git directory
and certificates outside it.

* index.html, credits.html, styles.css, explorer.css, icon.svg and decode_worker.js
* src/, locales/, vendor/, installed data/, plus the .mjs and .wasm files in grid/
* zh/, en/, pages/, robots.txt and sitemap.xml from the **generated site/**
  directory for the city guides. Use the [build instructions](../README.md#city-guides).
  Keep the source pages/ directory outside the document root.

The [Nginx example](nginx.conf) uses an existing TLS certificate and a canonical
host. Substitute your paths and names. Use application/javascript for .mjs,
application/wasm for .wasm, and application/octet-stream for .gfz and .gz.
Serve the compressed files byte-for-byte without Content-Encoding. A single
byte range on a .gfz must return 206 and the matching Content-Range. Revalidate
the HTML, code and manifest when deploying a new dataset. The offline viewer's
hash is checked before embedding it in the export.

## First-party counters

The client posts only on the official origin. Each empty POST uses a fixed
event path and an allowlisted `X-CE-Source` header. It omits credentials and
the referrer. DNT and GPC suppress these optional events. On
another host remove the event location and syslog configuration if not using
analytics. Both the app and data downloads work without a collector.

The example systemd unit starts a local Unix datagram listener. It assumes the
web worker uses the www-data group. Nginx sends a request category, status,
size, timing, sanitized referring host, truncated user agent and channel. Only homepage
requests carry the client address to the local listener. The collector replaces
the address and browser signature with a daily keyed digest for deduplication.
It saves no raw IP, user agent, request URL, coordinate, city or search term.
The daily deduplication keys expire on the next reporting day. Aggregates use
UTC+8 and are retained for 365 days. Recent activity is limited to seven days
and 10,000 records. The report shows the most recent 50.

### Comparing outreach channels

Tag an inbound link with one `src` or `utm_source` parameter, e.g.
`https://comfortearth.org/zh/?src=wechat`. Use exactly one lowercase value
from this list.

    wechat xhs zhihu reddit hn v2ex youtube douyin bilibili github
    search media weibo x newsletter direct

Missing, unknown, repeated or mixed tags count as `direct`. Avoid identifiers,
campaign codes and personal links. Static pages carry only the validated
channel to other static pages and the globe. No attribution is persisted in
cookies or storage. Channel tags are self-reported and independent of referring
domains. Untagged search traffic, for example, is included in `direct`.

Each document counts each of these actions at most once. Static pages count
`landing` and `explore` (a click to open the globe). The globe counts `ready`
with its UI language, `city`, `compare`, `adjust`, `copy`, `poster` and `share`.
A city opened or a comparison restored by a URL is excluded from manual
interaction counts. `poster` counts the save button and `share` counts a
resolved system share request. Neither confirms delivery to another person.
Downloads (`grid`, `xlsx`, `research`, `viewer`) still count every invocation.
The new interactions and all channel breakdowns are daily aggregates only.
No URL path, selected place or parameter value is used to join events.
The entry click rate uses static page visits as the denominator. Globe
loads include direct traffic and cannot be attributed to individual clicks.

Update and restart the collector before reloading the nginx maps, log format
and event location together. The collector accepts both the old seven-field
packets and the new eight-field ones. Existing databases require no migration.
Older clients without a channel header still count toward totals. Run
`python3 -B deploy/test_metrics.py` from the repository to test synthetic
packets and the allowlists. Use a user agent containing `ComfortEarthQA/`
for deployment checks so that test traffic stays out of the report.

### Private report

Run `python3 /opt/comfortearth/metrics.py report` privately on the host to
produce an HTML snapshot. Do not publish the report or expose the database.
Counts are approximate. Browser privacy settings, caching, bots and datagram
loss can affect totals. An export counts when the browser starts a download.
The server does not receive the exported data.

## WorldCover data

The site remains static. The Nginx configuration uses the HTTP slice module
and a bounded disk cache for byte ranges of two fixed public ESA WorldCover
buckets. Enable the slice module and make sure the parent of the cache
directory exists. Validate with `nginx -t`. No image server, raster library,
Python package or AWS key is needed. Incoming cookies and request headers
are not forwarded. Nginx fetches source data over HTTPS, stores 512 KiB
slices and returns the requested bytes unchanged. Each browser does its own
decompression, water classification, distance calculation and shading.

For example, requesting bytes 0–32767 of `/data/earth/cover/N30E114.tif`
must return 206 and the identical range of the ESA v200 file. A request
without Range is rejected. The local static preview requires no upstream
access. In that mode the bundled extracts load, while other locations keep
the original coarse water layer unless the range paths are configured.
