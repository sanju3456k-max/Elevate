#!/usr/bin/env python3
"""
sync_tenants.py
Reads every tenant folder under elevate-android/tenants/<slug>/ (skipping _template)
and generates:
  - app/src/<flavor>/google-services.json
  - app/src/<flavor>/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png & ic_launcher_round.png
  - app/src/<flavor>/res/drawable/ic_elevate_logo_png.png
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw
except ImportError:
    Image = None  # type: ignore

ROOT = Path(__file__).resolve().parent.parent
TENANTS_DIR = ROOT / "tenants"
APP_SRC_DIR = ROOT / "app" / "src"

MIPMAP_SIZES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def make_round_icon(img: "Image.Image", size: int) -> "Image.Image":
    resized = img.resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, size, size), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(resized, (0, 0), mask)
    return out


def sync_tenant(tenant_dir: Path) -> None:
    cfg_path = tenant_dir / "tenant.json"
    if not cfg_path.exists():
        return

    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    flavor = cfg["flavorName"]
    flavor_dir = APP_SRC_DIR / flavor
    res_dir = flavor_dir / "res"
    flavor_dir.mkdir(parents=True, exist_ok=True)

    # 1. Copy google-services.json if provided in tenant folder
    gs_src = tenant_dir / "google-services.json"
    if gs_src.exists():
        shutil.copy2(gs_src, flavor_dir / "google-services.json")
        print(f"[{flavor}] Copied google-services.json")

    # 2. Generate launcher mipmaps + brand drawable from logo_1024.png if present
    logo_src = tenant_dir / "logo_1024.png"
    if logo_src.exists():
        if Image is None:
            print(f"[{flavor}] WARNING: Pillow not installed; skipping icon resize. Install via: pip install pillow")
            return
        with Image.open(logo_src) as img:
            rgba = img.convert("RGBA")
            for folder, size in MIPMAP_SIZES.items():
                out_dir = res_dir / folder
                out_dir.mkdir(parents=True, exist_ok=True)
                square = rgba.resize((size, size), Image.Resampling.LANCZOS)
                square.save(out_dir / "ic_launcher.png", format="PNG")
                make_round_icon(rgba, size).save(out_dir / "ic_launcher_round.png", format="PNG")

            drawable_dir = res_dir / "drawable"
            drawable_dir.mkdir(parents=True, exist_ok=True)
            rgba.resize((256, 256), Image.Resampling.LANCZOS).save(
                drawable_dir / "ic_elevate_logo_png.png", format="PNG"
            )
            legacy_bitmap_xml = drawable_dir / "ic_elevate_logo.xml"
            if legacy_bitmap_xml.exists():
                legacy_bitmap_xml.unlink()
            # Override Android 8+ adaptive launcher icons so home screen uses this institute's logo
            anydpi_dir = res_dir / "mipmap-anydpi-v26"
            anydpi_dir.mkdir(parents=True, exist_ok=True)
            adaptive_xml = (
                '<?xml version="1.0" encoding="utf-8"?>\n'
                '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                '    <background android:drawable="@android:color/white" />\n'
                '    <foreground android:drawable="@drawable/ic_elevate_logo_png" />\n'
                '</adaptive-icon>\n'
            )
            (anydpi_dir / "ic_launcher.xml").write_text(adaptive_xml, encoding="utf-8")
            (anydpi_dir / "ic_launcher_round.xml").write_text(adaptive_xml, encoding="utf-8")
        print(f"[{flavor}] Generated launcher icons, adaptive icons & brand drawable from logo_1024.png")


def main() -> int:
    if not TENANTS_DIR.exists():
        print(f"Tenants directory not found: {TENANTS_DIR}", file=sys.stderr)
        return 1

    for entry in sorted(TENANTS_DIR.iterdir()):
        if entry.is_dir() and not entry.name.startswith("_"):
            sync_tenant(entry)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
