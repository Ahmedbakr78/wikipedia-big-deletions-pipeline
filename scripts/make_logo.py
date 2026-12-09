#!/usr/bin/env python3
"""Generate the app's rounded logo icons from the source image.

``website/icons/logo-source.jpg`` is centre-cropped to a square, rounded and
written as:

* ``website/icons/favicon.svg``          -- the 128 px rounded PNG embedded in
  an SVG (kept at the same path so every page keeps working),
* ``website/icons/favicon-32.png``       -- the small tab icon fallback,
* ``website/icons/icon-192.png`` and
  ``website/icons/icon-512.png``         -- the manifest icons,
* ``website/icons/icon-maskable-512.png``-- the maskable variant: the rounded
  logo at 80 % on the app background, inside Android's safe zone.

    python3 scripts/make_logo.py
"""

from __future__ import annotations

import base64
import io
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "website" / "icons"
SOURCE = ICONS / "logo-source.jpg"
RADIUS_RATIO = 0.24          # rounded-square app-icon look
MASKABLE_BG = "#0b0e13"      # the app's background colour


def rounded(size: int) -> Image.Image:
    """Centre-crop the source, resize to a square and round the corners."""
    image = Image.open(SOURCE).convert("RGB")
    image = ImageOps.fit(image, (size, size), Image.LANCZOS)
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * RADIUS_RATIO), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(image, (0, 0), mask)
    return out


def maskable(size: int) -> Image.Image:
    """The rounded logo at 80 % centred on the app background (safe zone)."""
    canvas = Image.new("RGBA", (size, size), MASKABLE_BG)
    inner = int(size * 0.8)
    logo = rounded(inner)
    offset = (size - inner) // 2
    canvas.paste(logo, (offset, offset), logo)
    return canvas


def png_bytes(image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, "PNG", optimize=True)
    return buffer.getvalue()


def main() -> int:
    if not SOURCE.exists():
        raise SystemExit(f"missing source image: {SOURCE}")
    for size, name in ((192, "icon-192.png"), (512, "icon-512.png")):
        (ICONS / name).write_bytes(png_bytes(rounded(size)))
        print(f"wrote website/icons/{name}")
    (ICONS / "favicon-32.png").write_bytes(png_bytes(rounded(32)))
    print("wrote website/icons/favicon-32.png")
    (ICONS / "icon-maskable-512.png").write_bytes(png_bytes(maskable(512)))
    print("wrote website/icons/icon-maskable-512.png")
    embedded = base64.b64encode(png_bytes(rounded(128))).decode()
    svg = (
        "<!-- احمد ابوبكر حنفى عبدالخالق -->\n"
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img" '
        'aria-label="Wiki Deletions Control Room">\n'
        f'  <image width="128" height="128" href="data:image/png;base64,{embedded}"/>\n'
        "</svg>\n"
    )
    (ICONS / "favicon.svg").write_text(svg)
    print("wrote website/icons/favicon.svg")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
