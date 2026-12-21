"""Serve a GridFurl archive without HTTP content transforms, including one range."""
import os
import re
from pathlib import Path


def serve_grid(handler, path: Path):
    if not path.is_file():
        return handler.send_error(404)
    with path.open("rb") as stream:
        stat = os.fstat(stream.fileno())
        size = stat.st_size
        tag = f'"{stat.st_mtime_ns:x}-{size:x}"'
        requested = handler.headers.get("Range")
        if handler.headers.get("If-Range", tag) != tag:
            requested = None
        start, end, code = 0, size, 200
        if handler.headers.get("If-None-Match") == tag:
            code = 304
        elif requested:
            span = re.fullmatch(r"bytes=(\d{0,19})-(\d{0,19})", requested.strip())
            code = 416
            if span and any(span.groups()):
                a, b = span.groups()
                if a:
                    start = int(a)
                    end = min(size, int(b)+1) if b else size
                else:
                    start = max(0, size-int(b))
                if 0 <= start < end <= size:
                    code = 206
        handler.send_response(code)
        handler.send_header("Content-Type", "application/octet-stream")
        handler.send_header("Access-Control-Allow-Origin", "*")
        handler.send_header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, ETag")
        handler.send_header("Accept-Ranges", "bytes")
        handler.send_header("ETag", tag)
        handler.send_header("Cache-Control", "public, max-age=3600, no-transform" if code != 416 else "no-store")
        if code == 206:
            handler.send_header("Content-Range", f"bytes {start}-{end-1}/{size}")
        if code == 416:
            handler.send_header("Content-Range", f"bytes */{size}")
        if code != 304:
            handler.send_header("Content-Length", str(end-start if code != 416 else 0))
        handler.end_headers()
        if code in (416,304) or handler.command == "HEAD":
            return
        stream.seek(start)
        try:
            while start < end:
                block = stream.read(min(128*1024, end-start))
                if not block:
                    return
                handler.wfile.write(block)
                start += len(block)
        except (ConnectionError, TimeoutError):
            return
