"""Draws the Donor Tool app icon and writes it in the three forms the build needs.

    python make_icon.py            (needs Pillow: pip install pillow)

Writes, next to this file:
    icon-1024.png    the picture itself
    DonorTool.icns   for the Mac app (made with macOS's own iconutil, so this step runs on a Mac)
    DonorTool.ico    for the Windows app

To use a different picture, replace icon-1024.png with any square 1024 x 1024 PNG and run
    python make_icon.py --from-png
which skips the drawing and only rebuilds the .icns and .ico from it.

The icon is our own drawing: a donor card with its rank badge, and a heart. It does not use the food bank's logo.
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
SIZE = 1024
S = 4  # drawn four times larger, then shrunk, so every edge is smooth

BLUE_TOP = (104, 134, 240)
BLUE_BOTTOM = (58, 84, 204)
INK = (40, 58, 150)
WHITE = (255, 255, 255)
SOFT = (214, 223, 250)
HEART = (240, 86, 110)


def _rounded(size: tuple[int, int], radius: int, fill) -> Image.Image:
    image = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(image).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=fill)
    return image


def _gradient(size: tuple[int, int], top, bottom) -> Image.Image:
    column = Image.new("RGB", (1, size[1]))
    for y in range(size[1]):
        t = y / max(1, size[1] - 1)
        column.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return column.resize(size).convert("RGBA")


def _heart(width: int, fill) -> Image.Image:
    """A heart from two circles and a triangle."""
    w = width
    h = round(w * 0.92)
    image = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(image)
    r = w * 0.27
    # The two circles overlap a little in the middle, so no gap shows between them.
    d.ellipse((w * 0.5 - 1.86 * r, 0, w * 0.5 + 0.14 * r, 2 * r), fill=fill)
    d.ellipse((w * 0.5 - 0.14 * r, 0, w * 0.5 + 1.86 * r, 2 * r), fill=fill)
    d.polygon([(w * 0.5 - 1.72 * r, r * 1.5), (w * 0.5, r * 0.8), (w * 0.5 + 1.72 * r, r * 1.5), (w * 0.5, h - 1)], fill=fill)
    return image


def _outlined(shape: Image.Image, width: int, colour) -> Image.Image:
    """The shape with an even band of `colour` all the way round it."""
    pad = width * 2
    big = Image.new("RGBA", (shape.width + 2 * pad, shape.height + 2 * pad), (0, 0, 0, 0))
    big.alpha_composite(shape, (pad, pad))
    # Work small for the widening (it is slow at full size), then scale back up.
    small = big.getchannel("A").resize((big.width // 4, big.height // 4), Image.LANCZOS)
    grown = small.filter(ImageFilter.MaxFilter(2 * (width // 4) + 1))
    # Rounding off the widened edge: blur it, cut it back to a clean edge, and soften that edge by a hair.
    grown = grown.filter(ImageFilter.GaussianBlur(7)).point(lambda v: 255 if v > 128 else 0).filter(ImageFilter.GaussianBlur(1.5))
    grown = grown.resize(big.size, Image.LANCZOS)
    band = Image.new("RGBA", big.size, colour + (255,))
    band.putalpha(grown)
    band.alpha_composite(big)
    return band


def draw() -> Image.Image:
    full = SIZE * S
    canvas = Image.new("RGBA", (full, full), (0, 0, 0, 0))

    # The rounded square, with the margin macOS icons keep around them.
    side, corner = 824 * S, 186 * S
    left = (full - side) // 2
    shadow = Image.new("RGBA", (full, full), (0, 0, 0, 0))
    shadow.alpha_composite(_rounded((side, side), corner, (20, 30, 90, 110)), (left, left + 14 * S))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18 * S)))
    tile = _gradient((side, side), BLUE_TOP, BLUE_BOTTOM)
    mask = _rounded((side, side), corner, (255, 255, 255, 255)).getchannel("A")
    tile.putalpha(mask)
    canvas.alpha_composite(tile, (left, left))

    d = ImageDraw.Draw(canvas)

    def card(x: int, y: int, w: int, h: int, fill, badge: bool) -> None:
        box = (x * S, y * S, (x + w) * S, (y + h) * S)
        d.rounded_rectangle(box, radius=44 * S, fill=fill)
        if not badge:
            return
        cx, cy, r = (x + 92) * S, (y + h // 2) * S, 46 * S
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=BLUE_BOTTOM)
        # the figure 1 in the badge: a stem and a small flag
        d.rounded_rectangle((cx - 7 * S, cy - 24 * S, cx + 9 * S, cy + 24 * S), radius=6 * S, fill=WHITE)
        d.polygon([(cx - 7 * S, cy - 24 * S), (cx - 7 * S, cy - 6 * S), (cx - 24 * S, cy - 6 * S)], fill=WHITE)
        d.rounded_rectangle(((x + 168) * S, (y + h // 2 - 34) * S, (x + w - 120) * S, (y + h // 2 - 8) * S), radius=13 * S, fill=INK)
        d.rounded_rectangle(((x + 168) * S, (y + h // 2 + 12) * S, (x + w - 230) * S, (y + h // 2 + 34) * S), radius=11 * S, fill=SOFT)

    # Two cards waiting behind, and the first card on top with its rank badge.
    card(262, 588, 500, 140, (118, 142, 236), False)
    card(228, 478, 568, 160, (164, 182, 246), False)
    shade = Image.new("RGBA", (full, full), (0, 0, 0, 0))
    ImageDraw.Draw(shade).rounded_rectangle((196 * S, 322 * S, 828 * S, 512 * S), radius=44 * S, fill=(20, 30, 90, 110))
    canvas.alpha_composite(shade.filter(ImageFilter.GaussianBlur(16 * S)))
    d = ImageDraw.Draw(canvas)
    card(196, 300, 632, 190, WHITE, True)

    # The heart: a gift, at the corner of the first card.
    heart = _outlined(_heart(168 * S, HEART), 16 * S, WHITE)
    canvas.alpha_composite(heart, (668 * S - 32 * S, 214 * S - 32 * S))

    return canvas.resize((SIZE, SIZE), Image.LANCZOS)


def write_icns(picture: Image.Image) -> None:
    if sys.platform != "darwin":
        print("Skipped DonorTool.icns: it is made with macOS's iconutil, so run this on a Mac.")
        return
    with tempfile.TemporaryDirectory() as folder:
        iconset = Path(folder) / "DonorTool.iconset"
        iconset.mkdir()
        for points in (16, 32, 128, 256, 512):
            picture.resize((points, points), Image.LANCZOS).save(iconset / f"icon_{points}x{points}.png")
            picture.resize((points * 2, points * 2), Image.LANCZOS).save(iconset / f"icon_{points}x{points}@2x.png")
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(HERE / "DonorTool.icns")], check=True)


def main() -> None:
    png = HERE / "icon-1024.png"
    if "--from-png" in sys.argv:
        picture = Image.open(png).convert("RGBA").resize((SIZE, SIZE), Image.LANCZOS)
    else:
        picture = draw()
        picture.save(png)
    write_icns(picture)
    picture.save(HERE / "DonorTool.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("Wrote icon-1024.png, DonorTool.icns and DonorTool.ico")


if __name__ == "__main__":
    main()
