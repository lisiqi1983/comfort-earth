"""Static orthographic globes and Open Graph cards. No network or browser."""

import os
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont


@lru_cache(maxsize=1)
def geometry():
    yy, xx = np.mgrid[0:600, 0:600].astype(np.float32)
    x, y = (xx - 300) / 281, (300 - yy) / 281
    radius = np.hypot(x, y)
    z = np.sqrt(np.maximum(0, 1 - radius**2))
    return x, y, z, radius


def globe(land, city=None):
    """Project the same land mask as the main site. Centre on the city marker."""
    x, y, z, radius = geometry()
    lat0, lon0 = (city["lat"], city["lon"]) if city else (17, 29)
    sin, cos = np.sin(np.radians(lat0)), np.cos(np.radians(lat0))
    lat = np.degrees(np.arcsin(np.clip(y * cos + z * sin, -1, 1)))
    lon = (lon0 + np.degrees(np.arctan2(x, z * cos - y * sin)) + 180) % 360
    rows, cols = land.shape
    coast = land[np.minimum(((90 - lat) * rows / 180).astype(int), rows - 1),
                 (lon * cols / 360).astype(int) % cols] / np.float32(255)
    # Flat inks, fine coastal outline and 20-degree graticule.
    distance = np.minimum(abs((lat + 10) % 20 - 10),
                          abs((lon + 10) % 20 - 10) * np.cos(np.radians(lat)))
    grid = .31 * np.clip(1 - distance / .28, 0, 1)
    shore = np.maximum.reduce([abs(np.roll(coast, 1, axis) - coast) for axis in (0, 1)])
    color = np.array([248, 246, 239], dtype=np.float32)
    pine = np.array([23, 89, 68], dtype=np.float32)
    sea = np.array([248, 241, 220], dtype=np.float32)
    land_color = np.array([89, 134, 111], dtype=np.float32)
    rgb = sea + coast[..., None] * (land_color - sea)
    rgb += np.maximum(grid, shore * .72)[..., None] * (pine - rgb)
    rgb[radius > 1] = color
    alpha = np.where(radius < 1.038, 255, 0)
    img = Image.fromarray(np.dstack((rgb, alpha)).astype("uint8"))
    draw = ImageDraw.Draw(img)
    draw.circle((300, 300), 282, outline="#175944", width=2)
    draw.circle((300, 300), 292, outline="#175944", width=2)
    for angle in range(0, 360, 5):
        theta = np.radians(angle)
        start = 283 if angle % 15 == 0 else 287
        draw.line([(300 + r * np.cos(theta), 300 + r * np.sin(theta))
                   for r in (start, 291)], fill="#175944", width=2 if start == 283 else 1)
    if city:
        draw.circle((300, 300), 21, fill="#fffef9", outline="#a34a29", width=3)
        draw.circle((300, 300), 13, fill="#a34a29")
    return img


@lru_cache(maxsize=128)
def font(size, zh):
    # Set CE_FONT_ZH / CE_FONT_EN for a different installed font.
    names = (["simsun.ttc", "NotoSerifCJK-Bold.ttc", "msyhbd.ttc", "NotoSansCJK-Bold.ttc", "PingFang.ttc"] if zh else
             ["georgiab.ttf", "DejaVuSerif-Bold.ttf", "Times New Roman Bold.ttf"])
    for name in [os.getenv("CE_FONT_ZH" if zh else "CE_FONT_EN"), *names]:
        if name:
            try:
                return ImageFont.truetype(name, size)
            except OSError:
                continue
    return None


def card(destination, zh, heading, caption, figures, globes):
    """Render a preview in the site's palette, with an English fallback if needed."""
    image = Image.new("RGB", (1200, 630), "#f8f6ef")
    size = 345 if len(globes) == 2 else 515
    positions = [(668, 42), (826, 245)] if len(globes) == 2 else [(655, 55)]
    for path, pos in zip(globes, positions):
        with Image.open(path) as source:
            source = source.resize((size, size), Image.Resampling.LANCZOS)
            image.paste(source, pos, source)
    draw = ImageDraw.Draw(image)
    draw.line((64, 134, 610, 134), "#175944", 2)
    if not font(42, zh):
        zh = False
        heading, caption, figures = "Outdoor comfort", "2006–2025", "UTCI • 9–26 °C"
    for y, text, size, color in (
        (77, "Comfort Earth", 38, "#175944"),
        (214, caption, 29, "#52615a"),
        (310, heading, 75, "#212d29"),
        (418, figures, 47, "#a34a29"),
        (554, "comfortearth.org    /    2006–2025", 26, "#52615a"),
    ):
        cjk = zh and not text.isascii() and y in (214, 310, 418)
        face = font(size, cjk) or ImageFont.load_default(size=size)
        if (length := draw.textlength(text, font=face)) > 565:
            scaled = max(1, int(size * 565 / length))
            face = font(scaled, cjk) or ImageFont.load_default(size=scaled)
        draw.text((64, y), text, font=face, fill=color, anchor="lm",
                  stroke_width=1 if cjk and size > 35 else 0)
    image.save(destination, quality=83, optimize=True)


def load_land(root: Path):
    path = root / "data" / "land_mask_4096.png"
    if not path.is_file():
        print("Globe illustrations use a plain grid. Install the v23 city data for coastlines.")
        return np.zeros((1, 1), dtype="uint8")
    with Image.open(path) as source:
        return np.array(source.convert("L"))
