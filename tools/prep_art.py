#!/usr/bin/env python3
"""把白底的商品照/文物照处理成可以放在深色界面上的素材。

流程：白底抠图（alpha 由"非白度"推导）→ 去白边（unmultiply）→ 旋转 →
裁掉透明边 → 缩放 → 输出 WebP（带 alpha）。

用法：
  python tools/prep_art.py --input assets/art/01-xxx.jpg --output assets/art/violin-hero.webp --rotate 90
"""

from __future__ import annotations

import argparse
import sys

import numpy as np
from PIL import Image, ImageFilter


def smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def build_alpha(rgb: np.ndarray) -> np.ndarray:
    """白底 → 透明。用最小通道判断"离白有多远"，这样浅木色高光不会被抠掉。"""
    nonwhite = 1.0 - rgb.min(axis=2)
    return smoothstep(0.045, 0.16, nonwhite)


def unmultiply(rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """像素本来是 color*alpha + white*(1-alpha)，去掉白底混入，避免浅色描边发白。"""
    a = np.clip(alpha, 1e-3, 1.0)[..., None]
    return np.clip((rgb - (1.0 - a)) / a, 0.0, 1.0)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--rotate", type=int, default=0, help="顺时针旋转角度：0 / 90 / 180 / 270")
    ap.add_argument("--max-width", type=int, default=1800)
    ap.add_argument("--quality", type=int, default=82)
    ap.add_argument("--pad", type=int, default=8, help="裁切后保留的透明边距")
    args = ap.parse_args()

    img = Image.open(args.input).convert("RGB")
    rgb = np.asarray(img).astype(np.float32) / 255.0

    alpha = build_alpha(rgb)
    print(f"原图 {img.size}，不透明像素占比 {(alpha > 0.5).mean() * 100:.1f}%")

    if args.rotate:
        angle = args.rotate % 360
        rgb_img = Image.fromarray((unmultiply(rgb, alpha) * 255).astype(np.uint8), "RGB")
        alpha_img = Image.fromarray((alpha * 255).astype(np.uint8), "L")
        rgb_img = rgb_img.rotate(-angle, expand=True)
        alpha_img = alpha_img.rotate(-angle, expand=True)
        rgb = np.asarray(rgb_img).astype(np.float32) / 255.0
        alpha = np.asarray(alpha_img).astype(np.float32) / 255.0
        print(f"旋转 {angle}° → {rgb_img.size}")

    # 边缘羽化，避免锯齿
    alpha_img = Image.fromarray((alpha * 255).astype(np.uint8), "L").filter(
        ImageFilter.GaussianBlur(0.8)
    )
    alpha = np.asarray(alpha_img).astype(np.float32) / 255.0

    # 裁掉透明边
    ys, xs = np.where(alpha > 0.06)
    if len(xs) == 0:
        raise SystemExit("没有检测到主体，抠图失败")
    x0, x1 = xs.min(), xs.max()
    y0, y1 = ys.min(), ys.max()
    pad = args.pad
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(alpha.shape[1], x1 + pad), min(alpha.shape[0], y1 + pad)
    rgb = rgb[y0:y1, x0:x1]
    alpha = alpha[y0:y1, x0:x1]
    print(f"裁切 → {rgb.shape[1]}x{rgb.shape[0]}")

    rgba = np.dstack([rgb, alpha])
    out = Image.fromarray((rgba * 255).astype(np.uint8), "RGBA")

    if out.width > args.max_width:
        ratio = args.max_width / out.width
        out = out.resize((args.max_width, int(out.height * ratio)), Image.LANCZOS)

    out.save(args.output, format="WEBP", quality=args.quality, method=6)
    print(f"已写入 {args.output}：{out.size[0]}x{out.size[1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
