"""Loopback preview for static GridFurl fields, terrain and city charts."""
import argparse
import gzip
import http.server
import mimetypes
import sys
import urllib.parse
from pathlib import Path
from functools import lru_cache

APP = Path(__file__).resolve().parent.parent
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from grid.http_grid import serve_grid

PORT = 8771
TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
         ".html": "text/html;charset=utf-8", ".css": "text/css", ".gz": "application/octet-stream",
         ".json": "application/json"}
ROOT_FILES = {"index.html", "credits.html", "icon.svg"}


@lru_cache(maxsize=32)
def compressed(p, stamp):
    return gzip.compress(p.read_bytes(), compresslevel=4, mtime=0)


class Preview(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path).lstrip("/") or "index.html"
        if ".." in path or "\\" in path or ":" in path or "\x00" in path:
            return self.send_error(404)
        data = path.startswith("data/")
        generated = path.startswith(("zh/","en/","pages/")) or path in {"robots.txt","sitemap.xml"}
        if generated and path.endswith("/"):
            path += "index.html"
        file = ((APP / "site" if generated else APP) / path).resolve()
        if not file.is_relative_to(APP):
            return self.send_error(404)
        if ((path.startswith("data/gridfurl/") and file.suffix == ".gfz") or
                (path.startswith("data/water_v1/") and file.suffix == ".cew")):
            return serve_grid(self,file)
        use_gzip = "gzip" in self.headers.get("Accept-Encoding", "") and file.suffix in {
            ".html",".json",".css",".js",".mjs",".wasm",".svg"}
        vendor = path.startswith(("vendor/gridfurl/0.1.0/","vendor/qrcode-generator/2.0.4/"))
        if file.is_file() and (
            (generated and file.suffix in {".html",".js",".css",".svg",".png",".webp",".jpg",".xml",".txt",".json"}) or
            (data and (file.suffix in {".png",".webp",".json",".jpg"} or path.endswith((".bin.gz",".json.gz")))) or
            (not data and (path in ROOT_FILES or path.startswith(("src/","grid/","locales/")) or vendor)
             and (file.suffix in {".css",".js",".mjs",".wasm",".svg",".html",".json"} or
                  (vendor and file.name in {"NOTICE","LICENSE"})))):
            if use_gzip:
                body=compressed(file,file.stat().st_mtime_ns)
            else:
                body=file.read_bytes()
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type",TYPES.get(file.suffix,mimetypes.guess_type(path)[0] or "text/plain"))
        if use_gzip:
            self.send_header("Content-Encoding","gzip")
        self.send_header("Vary","Accept-Encoding")
        cache="public, max-age=3600" if data and path!="data/manifest.json" else "no-store"
        if vendor:
            cache="public, max-age=31536000, immutable"
        self.send_header("Cache-Control",cache)
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        if self.command!="HEAD":
            try:
                self.wfile.write(body)
            except (ConnectionError,TimeoutError):
                pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size=100


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--port",type=int,default=PORT)
    options=cli.parse_args()
    with Server(("127.0.0.1",options.port),Preview) as server:
        server.serve_forever()
