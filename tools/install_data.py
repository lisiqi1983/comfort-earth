"""Verify and install the matching Comfort Earth website data using Python 3.11+."""
from pathlib import Path
import hashlib
import zipfile
import shutil
import tempfile

ROOT = Path(__file__).resolve().parent.parent


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def install():
    if (ROOT / "data").exists():
        raise SystemExit("data/ already exists. Move it aside before installing a fresh copy.")
    checksums = dict(line.split()[::-1] for line in (ROOT / "SHA256SUMS").read_text().splitlines())
    with tempfile.TemporaryDirectory(dir=ROOT) as folder:
        tmp = Path(folder)
        for group in ("cities", "climate", "terrain", "water"):
            archive = ROOT / f"comfort-earth-v23-{group}.zip"
            if digest(archive) != checksums[archive.name]:
                raise ValueError(f"Invalid SHA-256 for {archive.name}")
            with zipfile.ZipFile(archive) as z:
                entries = z.read(group + "-SHA256SUMS").decode().splitlines()
                for line in entries:
                    expected, key = line.split("  ", 1)
                    dest = (tmp / key).resolve()
                    if not dest.is_relative_to(tmp / "data"):
                        raise ValueError(f"Invalid path in {archive.name}")
                    dest.parent.mkdir(exist_ok=True, parents=True)
                    with z.open(key) as source, dest.open("xb") as out:
                        shutil.copyfileobj(source, out)
                    if digest(dest) != expected:
                        raise ValueError(f"Invalid file digest for {key}")
                print(f"{group}: {len(entries):,} files verified", flush=True)
        (tmp / "data").rename(ROOT / "data")


if __name__ == "__main__":
    install()
