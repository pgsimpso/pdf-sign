"""
Converts real multi-page PDFs in fixtures/complex-docs/originals/ into realistic
multi-page "shitty smartphone camera scan" image-only PDFs in
fixtures/complex-docs/phone-scans/.

Each page is degraded with per-page handheld variation to simulate a real person
photographing every page of a printed contract on a desk or kitchen table:
- Per-page slight rotation / skew (+-1.6 to +-3.8 deg)
- Per-page perspective keystone warp (tilted handheld smartphone)
- Desk/countertop surface peeking along skewed borders
- Uneven warm/cool indoor lighting gradient + diagonal hand/phone shadow + vignette
- Subtle paper fold creases on selected pages (tri-fold / half-fold / corner bend)
- Soft handheld lens focus blur + ISO camera sensor noise + JPEG artifacts
- Pure image-only multi-page PDF (ZERO embedded text layer, ZERO AcroForm widgets)
"""

import argparse
import io
import math
import pathlib
import subprocess
import tempfile
import numpy as np
from PIL import Image, ImageFilter

ORIG_DIR = pathlib.Path("fixtures/complex-docs/originals")
OUT_DIR = pathlib.Path("fixtures/complex-docs/phone-scans")


def find_perspective_coeffs(src_pts, dst_pts):
    """Computes PIL Image.Transform.PERSPECTIVE 8-tuple coefficients mapping dst -> src."""
    matrix = []
    for (sx, sy), (dx, dy) in zip(src_pts, dst_pts):
        matrix.append([dx, dy, 1, 0, 0, 0, -sx * dx, -sx * dy])
        matrix.append([0, 0, 0, dx, dy, 1, -sy * dx, -sy * dy])
    A = np.array(matrix, dtype=np.float64)
    B = np.array([c for pt in src_pts for c in pt], dtype=np.float64)
    return tuple(np.linalg.solve(A, B).tolist())


def degrade_page_phone_scan(
    pil_img: Image.Image,
    *,
    rng: np.random.Generator,
    desk_color: tuple[int, int, int],
    warm_tint: tuple[float, float, float],
    base_exposure: float,
    base_shadow: float,
    base_blur: float,
    base_noise: float,
    jpeg_quality: int,
    allow_folds: bool = True,
) -> Image.Image:
    img = pil_img.convert("RGB")
    w, h = img.size

    # Slight off-white printed paper base (real paper isn't #FFFFFF under indoor lighting)
    arr0 = np.asarray(img, dtype=np.float32)
    arr0 = np.clip(arr0 * 0.96 + 4.0, 0, 255).astype(np.uint8)
    img = Image.fromarray(arr0, mode="RGB")

    # 1. Per-page desk margin + handheld skew rotation
    angle_sign = -1.0 if rng.random() < 0.5 else 1.0
    angle_deg = angle_sign * float(rng.uniform(1.6, 3.6))

    pad_x = int(w * rng.uniform(0.022, 0.034))
    pad_y = int(h * rng.uniform(0.018, 0.028))

    # Subtle textured desk border so it doesn't look flat solid RGB
    desk = np.full((h + pad_y * 2, w + pad_x * 2, 3), desk_color, dtype=np.float32)
    desk += rng.normal(0.0, 5.5, size=desk.shape).astype(np.float32)
    desk = np.clip(desk, 0, 255).astype(np.uint8)
    framed = Image.fromarray(desk, mode="RGB")
    framed.paste(img, (pad_x, pad_y))
    fw, fh = framed.size

    rotated = framed.rotate(
        angle_deg,
        resample=Image.Resampling.BICUBIC,
        expand=False,
        fillcolor=desk_color,
    )

    # 2. Perspective keystone warp (camera held slightly angled above the page)
    p_str = float(rng.uniform(0.014, 0.026))
    dx = fw * p_str
    dy = fh * (p_str * 0.65)
    tilt_left = rng.random() < 0.5
    src = [(0, 0), (fw, 0), (fw, fh), (0, fh)]
    if tilt_left:
        dst = [(dx, dy * 0.5), (fw - dx * 0.55, 0), (fw, fh - dy), (dx * 0.15, fh)]
    else:
        dst = [(dx * 0.55, 0), (fw - dx, dy * 0.5), (fw - dx * 0.15, fh), (0, fh - dy)]
    coeffs = find_perspective_coeffs(src, dst)
    warped = rotated.transform(
        (fw, fh),
        Image.Transform.PERSPECTIVE,
        coeffs,
        resample=Image.Resampling.BICUBIC,
        fillcolor=desk_color,
    )

    # Crop slightly back inside so paper fills ~95-97% of frame like a phone scan
    crop_x = int(pad_x * 0.72)
    crop_y = int(pad_y * 0.72)
    cropped = warped.crop((crop_x, crop_y, fw - crop_x, fh - crop_y)).resize(
        (w, h), Image.Resampling.BICUBIC
    )

    # 3. Mild handheld lens soft focus
    blur_r = float(np.clip(base_blur + rng.uniform(-0.12, 0.15), 0.4, 1.15))
    cropped = cropped.filter(ImageFilter.GaussianBlur(radius=blur_r))

    arr = np.asarray(cropped, dtype=np.float32)

    # 4. Uneven indoor lighting + diagonal phone/hand shadow + corner vignette + paper curl
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = xx / max(1, w)
    ny = yy / max(1, h)

    lamp_gx = float(rng.uniform(-0.18, 0.18))
    lamp_gy = float(rng.uniform(-0.14, 0.14))
    lamp = 1.03 - lamp_gx * (nx - 0.5) - lamp_gy * (ny - 0.5)

    # Diagonal phone/hand shadow band
    shadow_angle = float(rng.uniform(0.35, 1.15))
    shadow_offset = float(rng.uniform(0.72, 0.95))
    shadow_str = float(np.clip(base_shadow + rng.uniform(-0.07, 0.08), 0.14, 0.42))
    proj = nx * math.cos(shadow_angle) + ny * math.sin(shadow_angle)
    shadow_edge = 1.0 / (1.0 + np.exp(-(proj - shadow_offset) * 8.5))
    shadow = 1.0 - shadow_str * shadow_edge

    # Radial lens vignette
    dist2 = (nx - 0.5) ** 2 + (ny - 0.5) ** 2
    vignette = 1.0 - 0.24 * dist2

    # Subtle paper fold / page-flip curl shadow on some pages
    fold = np.ones((h, w), dtype=np.float32)
    if allow_folds and rng.random() < 0.45:
        fold_y = float(rng.choice([0.33, 0.50, 0.67]) + rng.uniform(-0.02, 0.02))
        band = np.exp(-((ny - fold_y) / 0.017) ** 2)
        fold -= float(rng.uniform(0.08, 0.15)) * band

    exposure = float(np.clip(base_exposure + rng.uniform(-0.04, 0.04), 0.76, 0.94))
    illum = np.clip(lamp * shadow * vignette * fold * exposure, 0.40, 1.06)

    for c in range(3):
        arr[:, :, c] = arr[:, :, c] * illum * warm_tint[c]

    # 5. ISO camera sensor noise
    noise_sigma = float(np.clip(base_noise + rng.uniform(-1.0, 1.5), 4.0, 11.0))
    arr += rng.normal(0.0, noise_sigma, size=arr.shape).astype(np.float32)
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    degraded = Image.fromarray(arr, mode="RGB")

    # 6. JPEG compression ringing (messaging / phone scanner app compression)
    q = int(np.clip(jpeg_quality + rng.integers(-3, 4), 34, 52))
    buf = io.BytesIO()
    degraded.save(buf, format="JPEG", quality=q, optimize=True)
    buf.seek(0)
    return Image.open(buf).convert("RGB")


PROFILES = [
    (
        "oklahoma-residential-sale-contract-8pg.pdf",
        "oklahoma-residential-sale-contract-8pg-phone-scan.pdf",
        dict(
            seed=1001,
            desk_color=(76, 56, 40),          # warm oak dining table
            warm_tint=(1.04, 0.99, 0.89),
            base_exposure=0.87,
            base_shadow=0.30,
            base_blur=0.72,
            base_noise=6.8,
            jpeg_quality=42,
        ),
    ),
    (
        "texas-trec-purchase-contract-12pg.pdf",
        "texas-trec-purchase-contract-12pg-phone-scan.pdf",
        dict(
            seed=2002,
            desk_color=(52, 48, 46),          # dark granite kitchen counter
            warm_tint=(1.01, 0.99, 0.93),
            base_exposure=0.85,
            base_shadow=0.28,
            base_blur=0.68,
            base_noise=7.0,
            jpeg_quality=42,
        ),
    ),
    (
        "delaware-property-disclosure-11pg.pdf",
        "delaware-property-disclosure-11pg-phone-scan.pdf",
        dict(
            seed=3003,
            desk_color=(64, 49, 38),          # walnut desk
            warm_tint=(1.03, 0.98, 0.90),
            base_exposure=0.86,
            base_shadow=0.32,
            base_blur=0.70,
            base_noise=7.2,
            jpeg_quality=40,
        ),
    ),
    (
        "tacoma-housing-lease-8pg.pdf",
        "tacoma-housing-lease-8pg-phone-scan.pdf",
        dict(
            seed=4004,
            desk_color=(88, 76, 62),          # light wood desk
            warm_tint=(1.04, 1.00, 0.88),
            base_exposure=0.84,
            base_shadow=0.34,
            base_blur=0.78,
            base_noise=7.8,
            jpeg_quality=40,
        ),
    ),
    (
        "laser-vision-surgical-consent-6pg.pdf",
        "laser-vision-surgical-consent-6pg-phone-scan.pdf",
        dict(
            seed=5005,
            desk_color=(70, 74, 78),          # clinic reception counter (cool fluorescent)
            warm_tint=(0.98, 1.00, 1.02),
            base_exposure=0.88,
            base_shadow=0.26,
            base_blur=0.68,
            base_noise=6.5,
            jpeg_quality=44,
        ),
    ),
    (
        "uab-hospital-procedure-consent-3pg.pdf",
        "uab-hospital-procedure-consent-3pg-phone-scan.pdf",
        dict(
            seed=6006,
            desk_color=(58, 52, 46),          # clipboard / table
            warm_tint=(1.02, 0.99, 0.92),
            base_exposure=0.83,
            base_shadow=0.35,
            base_blur=0.80,
            base_noise=8.0,
            jpeg_quality=38,
        ),
    ),
    (
        "epa-lead-paint-disclosure-2pg.pdf",
        "epa-lead-paint-disclosure-2pg-phone-scan.pdf",
        dict(
            seed=7007,
            desk_color=(72, 54, 42),          # kitchen table
            warm_tint=(1.05, 0.98, 0.87),
            base_exposure=0.84,
            base_shadow=0.36,
            base_blur=0.82,
            base_noise=8.2,
            jpeg_quality=38,
        ),
    ),
]


def render_pdf_pages_with_pdftoppm(pdf_path: pathlib.Path, tmp_dir: pathlib.Path, dpi: int = 150) -> list[pathlib.Path]:
    prefix = tmp_dir / "page"
    subprocess.run(
        ["pdftoppm", "-png", "-r", str(dpi), str(pdf_path), str(prefix)],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    return sorted(tmp_dir.glob("page-*.png"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--rendered-dir", type=pathlib.Path, default=None)
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    for src_name, dst_name, cfg in PROFILES:
        src_path = ORIG_DIR / src_name
        if not src_path.exists():
            print(f"SKIP missing {src_path}")
            continue

        rng = np.random.default_rng(cfg["seed"])
        degraded_pages: list[Image.Image] = []

        if args.rendered_dir is not None:
            doc_dir = args.rendered_dir / src_path.stem
            page_pngs = sorted(doc_dir.glob("page-*.png"))
            for png_path in page_pngs:
                with Image.open(png_path) as raw_img:
                    degraded = degrade_page_phone_scan(
                        raw_img,
                        rng=rng,
                        desk_color=cfg["desk_color"],
                        warm_tint=cfg["warm_tint"],
                        base_exposure=cfg["base_exposure"],
                        base_shadow=cfg["base_shadow"],
                        base_blur=cfg["base_blur"],
                        base_noise=cfg["base_noise"],
                        jpeg_quality=cfg["jpeg_quality"],
                    )
                    degraded_pages.append(degraded)
        else:
            with tempfile.TemporaryDirectory() as tmp:
                page_pngs = render_pdf_pages_with_pdftoppm(src_path, pathlib.Path(tmp), dpi=150)
                for png_path in page_pngs:
                    with Image.open(png_path) as raw_img:
                        degraded = degrade_page_phone_scan(
                            raw_img,
                            rng=rng,
                            desk_color=cfg["desk_color"],
                            warm_tint=cfg["warm_tint"],
                            base_exposure=cfg["base_exposure"],
                            base_shadow=cfg["base_shadow"],
                            base_blur=cfg["base_blur"],
                            base_noise=cfg["base_noise"],
                            jpeg_quality=cfg["jpeg_quality"],
                        )
                        degraded_pages.append(degraded)

        if not degraded_pages:
            print(f"WARN no pages rendered for {src_name}")
            continue

        out_pdf = OUT_DIR / dst_name
        degraded_pages[0].save(
            str(out_pdf),
            "PDF",
            save_all=True,
            append_images=degraded_pages[1:],
            resolution=150.0,
            quality=cfg["jpeg_quality"],
        )
        size_kb = out_pdf.stat().st_size / 1024
        print(f"Created {len(degraded_pages)}-page phone scan: {out_pdf} ({size_kb:.0f} KB)")


if __name__ == "__main__":
    main()
