"""Generate cross-platform Yellowtab app icons (PNG, ICO, ICNS) in build/."""
from pathlib import Path
import math
import struct
from io import BytesIO
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = ROOT / "build"
BUILD_DIR.mkdir(parents=True, exist_ok=True)


def render_icon(size: int = 1024) -> Image.Image:
    # Supersample 2x for crisp anti-aliased edges
    ss = size * 2
    img = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded square navy background (#152238 with subtle top-to-bottom depth)
    pad = int(ss * 0.055)
    radius = int(ss * 0.215)
    bg_box = [pad, pad, ss - pad, ss - pad]
    draw.rounded_rectangle(bg_box, radius=radius, fill=(21, 34, 56, 255))

    # Subtle inner border highlight
    border_w = max(2, int(ss * 0.012))
    draw.rounded_rectangle(
        [pad + border_w, pad + border_w, ss - pad - border_w, ss - pad - border_w],
        radius=max(1, radius - border_w),
        outline=(43, 66, 108, 170),
        width=border_w,
    )

    # Stylized white PDF document sheet slightly tilted/offset on left-center
    doc_l = int(ss * 0.21)
    doc_t = int(ss * 0.17)
    doc_r = int(ss * 0.67)
    doc_b = int(ss * 0.81)
    fold = int(ss * 0.12)

    doc_poly = [
        (doc_l, doc_t),
        (doc_r - fold, doc_t),
        (doc_r, doc_t + fold),
        (doc_r, doc_b),
        (doc_l, doc_b),
    ]
    draw.polygon(doc_poly, fill=(248, 250, 252, 255))
    # Dog-ear fold triangle
    fold_poly = [
        (doc_r - fold, doc_t),
        (doc_r - fold, doc_t + fold),
        (doc_r, doc_t + fold),
    ]
    draw.polygon(fold_poly, fill=(203, 213, 225, 255))

    # Subtle document text lines
    line_color = (203, 213, 225, 255)
    line_h = int(ss * 0.024)
    for idx, frac_w in enumerate([0.48, 0.72, 0.66, 0.56]):
        y = int(doc_t + ss * (0.12 + idx * 0.072))
        x1 = int(doc_l + ss * 0.065)
        x2 = int(x1 + (doc_r - doc_l - ss * 0.13) * frac_w)
        draw.rounded_rectangle([x1, y, x2, y + line_h], radius=line_h // 2, fill=line_color)

    # Signature baseline near bottom of sheet
    sig_y = int(doc_b - ss * 0.115)
    sig_x1 = int(doc_l + ss * 0.065)
    sig_x2 = int(doc_r - ss * 0.065)
    draw.rounded_rectangle(
        [sig_x1, sig_y, sig_x2, sig_y + max(2, int(ss * 0.011))],
        radius=max(1, int(ss * 0.005)),
        fill=(148, 163, 184, 255),
    )

    # Flowing ink signature curve above the baseline (#1B2A4A)
    pts = []
    steps = 180
    for i in range(steps + 1):
        t = i / steps
        x = sig_x1 + (sig_x2 - sig_x1) * 0.72 * t
        wave = (
            math.sin(t * math.pi * 2.6) * ss * 0.032 * (1.0 - 0.25 * t)
            - math.sin(t * math.pi) * ss * 0.035
        )
        y = sig_y - ss * 0.034 + wave
        pts.append((x, y))
    r = max(2, int(ss * 0.011))
    for px, py in pts:
        draw.ellipse([px - r, py - r, px + r, py + r], fill=(27, 42, 74, 255))

    # Golden Yellowtab badge + pen nib on bottom-right (#F5B800)
    cx = int(ss * 0.675)
    cy = int(ss * 0.675)
    badge_r = int(ss * 0.195)
    # Navy halo ring around gold badge for crisp separation over document
    halo_r = badge_r + int(ss * 0.028)
    draw.ellipse([cx - halo_r, cy - halo_r, cx + halo_r, cy + halo_r], fill=(21, 34, 56, 255))
    draw.ellipse([cx - badge_r, cy - badge_r, cx + badge_r, cy + badge_r], fill=(245, 184, 0, 255))

    # Pen nib glyph inside gold badge (45-degree diagonal pointing down-left)
    nib_scale = badge_r * 0.56
    angle = math.radians(-45)
    cos_a, sin_a = math.cos(angle), math.sin(angle)

    def rot(u: float, v: float):
        return (cx + (u * cos_a - v * sin_a) * nib_scale, cy + (u * sin_a + v * cos_a) * nib_scale)

    # Nib body (diamond-kite pointing to (-1.05, 0))
    nib_poly = [
        rot(-1.05, 0.0),
        rot(-0.15, -0.58),
        rot(0.55, -0.34),
        rot(0.55, 0.34),
        rot(-0.15, 0.58),
    ]
    draw.polygon(nib_poly, fill=(15, 23, 42, 255))

    # Pen collar/handle stub on right
    collar = [
        rot(0.68, -0.36),
        rot(1.06, -0.36),
        rot(1.06, 0.36),
        rot(0.68, 0.36),
    ]
    draw.polygon(collar, fill=(15, 23, 42, 255))

    # Gold nib slit & breather hole
    slit_p1 = rot(-1.02, 0.0)
    slit_p2 = rot(-0.12, 0.0)
    draw.line([slit_p1, slit_p2], fill=(245, 184, 0, 255), width=max(2, int(ss * 0.014)))
    hx, hy = rot(-0.12, 0.0)
    hr = nib_scale * 0.14
    draw.ellipse([hx - hr, hy - hr, hx + hr, hy + hr], fill=(245, 184, 0, 255))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def write_icns(base_img: Image.Image, out_path: Path) -> None:
    """Write a valid Apple ICNS file with PNG-encoded icons (128, 256, 512, 1024)."""
    chunks = []
    for tag, dim in [(b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024)]:
        buf = BytesIO()
        resized = base_img if dim == base_img.width else base_img.resize((dim, dim), Image.Resampling.LANCZOS)
        resized.save(buf, format="PNG")
        data = buf.getvalue()
        chunks.append(tag + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    header = b"icns" + struct.pack(">I", len(body) + 8)
    out_path.write_bytes(header + body)


def main() -> None:
    icon_1024 = render_icon(1024)
    icon_512 = icon_1024.resize((512, 512), Image.Resampling.LANCZOS)
    icon_512.save(BUILD_DIR / "icon.png", format="PNG")
    icon_1024.save(
        BUILD_DIR / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    write_icns(icon_1024, BUILD_DIR / "icon.icns")
    print(f"Generated icons in {BUILD_DIR}: icon.png, icon.ico, icon.icns")


if __name__ == "__main__":
    main()
