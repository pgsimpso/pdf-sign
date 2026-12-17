"""
Simulates realistic shitty smartphone camera scans of real signature-requiring PDFs:
- Rotation / skew (+-2.5 to +-4.5 deg)
- Perspective keystone distortion (angled phone camera)
- Uneven warm indoor lighting + harsh diagonal hand/phone shadow + corner vignette
- Optional horizontal paper fold crease shadow
- Subtle camera lens out-of-focus blur + ISO sensor noise
- Low-quality JPEG compression ringing (quality 35..46)
- Embedded back into an IMAGE-ONLY PDF (zero embedded text layer, zero AcroForm widgets!)
"""

import io
import math
import os
import pathlib
import numpy as np
from PIL import Image, ImageFilter
import pypdfium2 as pdfium

REAL_DIR = pathlib.Path("fixtures/real-docs")
OUT_DIR = pathlib.Path("fixtures/shitty-scans")
PREVIEW_DIR = OUT_DIR / "previews"


def find_perspective_coeffs(src_pts, dst_pts):
    """Computes PIL Image.PERSPECTIVE 8-tuple coefficients mapping dst -> src."""
    matrix = []
    for (sx, sy), (dx, dy) in zip(src_pts, dst_pts):
        matrix.append([dx, dy, 1, 0, 0, 0, -sx * dx, -sx * dy])
        matrix.append([0, 0, 0, dx, dy, 1, -sy * dx, -sy * dy])
    A = np.array(matrix, dtype=np.float64)
    B = np.array([c for pt in src_pts for c in pt], dtype=np.float64)
    res = np.linalg.solve(A, B)
    return tuple(res.tolist())


def degrade_phone_scan(
    pil_img: Image.Image,
    *,
    seed: int,
    angle_deg: float = -3.0,
    perspective_strength: float = 0.025,
    shadow_strength: float = 0.32,
    shadow_angle: float = 0.65,
    warm_tint: tuple = (1.03, 0.99, 0.90),
    exposure: float = 0.88,
    blur_radius: float = 0.85,
    noise_sigma: float = 7.5,
    fold_y: float | None = None,
    jpeg_quality: int = 42,
) -> Image.Image:
    rng = np.random.default_rng(seed)
    img = pil_img.convert("RGB")
    w, h = img.size

    # 1. Slight desk margin + rotation (skewed phone angle)
    desk_color = (62, 50, 40)
    pad_x = int(w * 0.025)
    pad_y = int(h * 0.02)
    framed = Image.new("RGB", (w + pad_x * 2, h + pad_y * 2), desk_color)
    framed.paste(img, (pad_x, pad_y))
    fw, fh = framed.size

    rotated = framed.rotate(
        angle_deg,
        resample=Image.Resampling.BICUBIC,
        expand=False,
        fillcolor=desk_color,
    )

    # 2. Perspective keystone warp (camera tilted slightly forward/sideways)
    if perspective_strength > 0:
        dx = fw * perspective_strength
        dy = fh * (perspective_strength * 0.6)
        src = [(0, 0), (fw, 0), (fw, fh), (0, fh)]
        dst = [(dx, dy * 0.5), (fw - dx * 0.6, 0), (fw, fh - dy), (dx * 0.2, fh)]
        coeffs = find_perspective_coeffs(src, dst)
        warped = rotated.transform(
            (fw, fh),
            Image.Transform.PERSPECTIVE,
            coeffs,
            resample=Image.Resampling.BICUBIC,
            fillcolor=desk_color,
        )
    else:
        warped = rotated

    # Crop slightly back inside so paper fills ~97% of frame like a typical phone scan
    crop_x = int(pad_x * 0.85)
    crop_y = int(pad_y * 0.85)
    cropped = warped.crop((crop_x, crop_y, fw - crop_x, fh - crop_y)).resize(
        (w, h), Image.Resampling.BICUBIC
    )

    # 3. Slight camera lens blur (handheld soft focus)
    if blur_radius > 0:
        cropped = cropped.filter(ImageFilter.GaussianBlur(radius=blur_radius))

    arr = np.asarray(cropped, dtype=np.float32)

    # 4. Uneven indoor lighting + diagonal phone shadow + corner vignette
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = xx / max(1, w)
    ny = yy / max(1, h)

    # Warm lamp gradient from top-left to bottom-right
    lamp = 1.04 - 0.16 * nx - 0.12 * ny

    # Diagonal hand/phone shadow band
    proj = nx * math.cos(shadow_angle) + ny * math.sin(shadow_angle)
    shadow_edge = 1.0 / (1.0 + np.exp(-(proj - 0.82) * 9.0))
    shadow = 1.0 - shadow_strength * shadow_edge

    # Radial lens vignette
    dist2 = (nx - 0.5) ** 2 + (ny - 0.5) ** 2
    vignette = 1.0 - 0.28 * dist2

    # Optional horizontal paper fold crease shadow
    fold = np.ones((h, w), dtype=np.float32)
    if fold_y is not None:
        band = np.exp(-((ny - fold_y) / 0.018) ** 2)
        fold -= 0.14 * band

    illum = np.clip(lamp * shadow * vignette * fold * exposure, 0.38, 1.08)

    for c in range(3):
        arr[:, :, c] = arr[:, :, c] * illum * warm_tint[c]

    # 5. ISO camera sensor noise
    if noise_sigma > 0:
        arr += rng.normal(0.0, noise_sigma, size=arr.shape).astype(np.float32)

    arr = np.clip(arr, 0, 255).astype(np.uint8)
    degraded = Image.fromarray(arr, mode="RGB")

    # 6. Heavy JPEG compression artifacts (classic messaging/scanner compression)
    buf = io.BytesIO()
    degraded.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
    buf.seek(0)
    return Image.open(buf).convert("RGB")


PROFILES = [
    (
        "irs-w9.pdf",
        "irs-w9-phone-shadow-skew.pdf",
        dict(seed=101, angle_deg=-2.6, perspective_strength=0.018, shadow_strength=0.34, shadow_angle=0.55, exposure=0.88, blur_radius=0.75, noise_sigma=6.5, jpeg_quality=44),
    ),
    (
        "irs-w4.pdf",
        "irs-w4-phone-dim-blur.pdf",
        dict(seed=202, angle_deg=2.4, perspective_strength=0.020, shadow_strength=0.28, shadow_angle=0.85, exposure=0.80, blur_radius=0.85, noise_sigma=8.0, jpeg_quality=40),
    ),
    (
        "irs-4506t.pdf",
        "irs-4506t-phone-fold-noise.pdf",
        dict(seed=303, angle_deg=2.9, perspective_strength=0.015, shadow_strength=0.25, shadow_angle=0.4, exposure=0.86, blur_radius=0.7, noise_sigma=8.5, fold_y=0.52, jpeg_quality=45),
    ),
    (
        "residential-lease.pdf",
        "residential-lease-phone-tilted.pdf",
        dict(seed=404, angle_deg=-3.6, perspective_strength=0.024, shadow_strength=0.32, shadow_angle=0.65, exposure=0.87, blur_radius=0.8, noise_sigma=7.0, jpeg_quality=42),
    ),
    (
        "hipaa-medical-release.pdf",
        "hipaa-release-phone-crumpled.pdf",
        dict(seed=505, angle_deg=3.1, perspective_strength=0.018, shadow_strength=0.30, shadow_angle=0.75, exposure=0.84, blur_radius=0.85, noise_sigma=8.0, fold_y=0.48, jpeg_quality=40),
    ),
    (
        "school-permission-slip.pdf",
        "permission-slip-phone-awful.pdf",
        dict(seed=606, angle_deg=-3.4, perspective_strength=0.022, shadow_strength=0.40, shadow_angle=0.6, exposure=0.82, blur_radius=0.9, noise_sigma=9.0, jpeg_quality=36),
    ),
    (
        "mutual-nda.pdf",
        "mutual-nda-phone-shadow.pdf",
        dict(seed=707, angle_deg=2.8, perspective_strength=0.020, shadow_strength=0.35, shadow_angle=0.5, exposure=0.85, blur_radius=0.8, noise_sigma=7.5, jpeg_quality=40),
    ),
]


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)

    for src_name, dst_name, kwargs in PROFILES:
        src_path = REAL_DIR / src_name
        if not src_path.exists():
            print(f"SKIP missing {src_path}")
            continue

        pdf = pdfium.PdfDocument(str(src_path))
        page = pdf[0]
        # Render at ~180 DPI (approx 1530x1980 for Letter) like a real smartphone scan
        pil_page = page.render(scale=2.5).to_pil()
        pdf.close()

        shitty = degrade_phone_scan(pil_page, **kwargs)

        # Save pure image-only PDF (ZERO text layer!)
        out_pdf = OUT_DIR / dst_name
        shitty.save(str(out_pdf), "PDF", resolution=180.0, quality=kwargs["jpeg_quality"])

        # Save 1400px-wide preview PNG matching renderPageForAnalysis() resolution
        preview = shitty.copy()
        preview.thumbnail((1400, 1900), Image.Resampling.LANCZOS)
        preview.save(str(PREVIEW_DIR / dst_name.replace(".pdf", ".png")))
        print(f"Created shitty scan: {out_pdf} ({out_pdf.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
