"""Draws the Donor Tool app icon and writes it in the three forms the build needs.

    python make_icon.py            (needs Pillow: pip install pillow)

Writes, next to this file:
    icon-1024.png    the picture itself
    DonorTool.icns   for the Mac app (made with macOS's own iconutil, so this step runs on a Mac)
    DonorTool.ico    for the Windows app

To use a different picture, replace icon-1024.png with any square 1024 x 1024 PNG and run
    python make_icon.py --from-png
which skips the drawing and only rebuilds the .icns and .ico from it.

The icon is our own drawing: three donor cards showing a lead moving along (called, answering, donated), and a
heart for the gift. It does not use the food bank's logo.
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
CHECK = (38, 166, 110)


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


def _phone(size: int, colour) -> Image.Image:
    """A telephone handset: a thick curve with a rounded block at each end, tilted."""
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(image)
    w = size
    # The grip: the top of a wide, shallow curve.
    d.arc((w * 0.06, w * 0.30, w * 0.94, w * 1.30), start=222, end=318, fill=colour, width=round(w * 0.17))
    # The ear and mouth pieces hang from its two ends.
    for cx in (0.19, 0.81):
        d.rounded_rectangle((w * (cx - 0.16), w * 0.40, w * (cx + 0.16), w * 0.70), radius=round(w * 0.09), fill=colour)
    return image.rotate(-135, resample=Image.BICUBIC, center=(w / 2, w * 0.52))


def _typing(size: int, colour, dots) -> Image.Image:
    """A speech bubble with three dots: someone is answering."""
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(image)
    w = size
    d.rounded_rectangle((w * 0.08, w * 0.16, w * 0.92, w * 0.72), radius=round(w * 0.2), fill=colour)
    d.polygon([(w * 0.26, w * 0.66), (w * 0.46, w * 0.66), (w * 0.24, w * 0.90)], fill=colour)
    for cx in (0.31, 0.50, 0.69):
        r = w * 0.065
        d.ellipse((w * cx - r, w * 0.44 - r, w * cx + r, w * 0.44 + r), fill=dots)
    return image


def _check(size: int, colour) -> Image.Image:
    """A tick with rounded ends."""
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(image)
    w = size
    points = [(w * 0.20, w * 0.53), (w * 0.42, w * 0.74), (w * 0.80, w * 0.30)]
    stroke = round(w * 0.15)
    d.line(points, fill=colour, width=stroke, joint="curve")
    for x, y in points:
        d.ellipse((x - stroke / 2, y - stroke / 2, x + stroke / 2, y + stroke / 2), fill=colour)
    return image


def draw() -> Image.Image:
    """Three donor cards, top to bottom, showing a lead moving along: called, answering, donated.
    The cards grow brighter and larger as they go, and the last one carries the tick and the heart."""
    full = SIZE * S
    canvas = Image.new("RGBA", (full, full), (0, 0, 0, 0))

    # The rounded square, with the margin macOS icons keep around them.
    side, corner = 824 * S, 186 * S
    left = (full - side) // 2
    shadow = Image.new("RGBA", (full, full), (0, 0, 0, 0))
    shadow.alpha_composite(_rounded((side, side), corner, (20, 30, 90, 110)), (left, left + 14 * S))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18 * S)))
    tile = _gradient((side, side), BLUE_TOP, BLUE_BOTTOM)
    tile.putalpha(_rounded((side, side), corner, (255, 255, 255, 255)).getchannel("A"))
    canvas.alpha_composite(tile, (left, left))

    def card(x: int, y: int, w: int, h: int, fill, badge_fill, icon: Image.Image, bar, bar_soft, drop: bool = False) -> None:
        if drop:
            shade = Image.new("RGBA", (full, full), (0, 0, 0, 0))
            ImageDraw.Draw(shade).rounded_rectangle((x * S, (y + 18) * S, (x + w) * S, (y + h + 18) * S), radius=44 * S, fill=(20, 30, 90, 120))
            canvas.alpha_composite(shade.filter(ImageFilter.GaussianBlur(16 * S)))
        d = ImageDraw.Draw(canvas)
        d.rounded_rectangle((x * S, y * S, (x + w) * S, (y + h) * S), radius=round(h * 0.26) * S, fill=fill)
        # The stage's sign in a round badge on the left, then two lines standing for the donor's name and note.
        r = round(h * 0.30)
        cx, cy = x + round(h * 0.52), y + h // 2
        d.ellipse(((cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S), fill=badge_fill)
        canvas.alpha_composite(icon, (cx * S - icon.width // 2, cy * S - icon.height // 2))
        d = ImageDraw.Draw(canvas)
        x0 = x + round(h * 1.0)
        thick, thin = round(h * 0.15), round(h * 0.12)
        d.rounded_rectangle((x0 * S, (cy - thick - 5) * S, (x + w - round(h * 0.55)) * S, (cy - 5) * S), radius=thick * S // 2, fill=bar)
        d.rounded_rectangle((x0 * S, (cy + 10) * S, (x + w - round(h * 1.25)) * S, (cy + 10 + thin) * S), radius=thin * S // 2, fill=bar_soft)

    # 1. Called: the faintest and smallest card, at the top.
    card(292, 250, 440, 122, (112, 136, 232), (86, 110, 214), _phone(round(122 * 0.42) * S, (226, 233, 253)), (150, 170, 242), (132, 154, 238))
    # 2. Answering: brighter and a little larger.
    card(244, 398, 536, 148, (168, 185, 247), (96, 120, 222), _typing(round(148 * 0.44) * S, WHITE, (96, 120, 222)), (96, 120, 222), (136, 157, 238))
    # 3. Donated: the white card in front, with the tick.
    card(196, 576, 632, 190, WHITE, CHECK, _check(round(190 * 0.40) * S, WHITE), INK, SOFT, drop=True)

    # The heart: the gift itself, at the corner of the last card.
    heart = _outlined(_heart(150 * S, HEART), 16 * S, WHITE)
    canvas.alpha_composite(heart, (706 * S - 32 * S, 498 * S - 32 * S))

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
