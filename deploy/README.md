# Hosting and optional analytics

Deploy only the static files listed below into the document root.
Keep the Python tools, private database, service definitions, Git directory
and certificates outside it.

* index.html, credits.html, styles.css, explorer.css, icon.svg and decode_worker.js
* src/, locales/, vendor/, installed data/, plus the .mjs and .wasm files in grid/

The [Nginx example](nginx.conf) uses an existing TLS certificate and a canonical
host. Substitute your paths and names. Use application/javascript for .mjs,
application/wasm for .wasm, and application/octet-stream for .gfz and .gz.
Serve the compressed files byte-for-byte without Content-Encoding. A single
byte range on a .gfz must return 206 and the matching Content-Range. Revalidate
the HTML, code and manifest when deploying a new dataset. The offline viewer's
hash is checked before embedding it in the export.

## First-party counters

The client only posts allowlisted event names on the official origin. On
another host remove the event location and syslog configuration if not using
analytics. Both the app and data downloads work without a collector.

The example systemd unit starts a local Unix datagram listener. It assumes the
web worker uses the www-data group. Nginx sends a request category, status,
size, timing, sanitized referring host and truncated user agent. Only homepage
requests carry the client address to the local listener. The collector replaces
the address and browser signature with a daily keyed digest for deduplication.
It saves no raw IP, user agent, request URL, coordinate, city or search term.
The daily deduplication keys expire on the next reporting day. Aggregates use
UTC+8 and are retained for 365 days. Recent activity is limited to seven days
and 10,000 records. The report shows the most recent 50.

Run `python3 /opt/comfortearth/metrics.py report` privately on the host to
produce an HTML snapshot. Do not publish the report or expose the database.
Counts are approximate. Browser privacy settings, caching, bots and datagram
loss can affect totals. An export counts when the browser starts a download.
The server does not receive the exported data.
