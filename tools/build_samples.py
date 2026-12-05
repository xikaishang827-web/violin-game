#!/usr/bin/env python3
"""把 VSCO 2 CE 的独奏小提琴真实采样编译成 js/samples.js。

为什么放在 CI 里跑：这份脚本要下载约 100 MB 原始 wav，本机（平板）到
raw.githubusercontent.com 的连接会被重置，所以由 GitHub Actions 的 runner
执行，生成物再提交回仓库。

产物：
  js/samples.js       约 5 MB，base64 内嵌 32 kHz 单声道采样
  tools/manifest.json 每份采样的来源 URL、SHA-256、授权

用法：
  pip install numpy
  python tools/build_samples.py            # 生成
  python tools/build_samples.py --dry-run  # 只下载和统计，不写文件

音源：VSCO 2 Community Edition · Solo Violin
  https://github.com/sgossner/VSCO-2-CE
  作者 Sam Gossner & Simon Dalzell，采样制作 Elan Hickler / Soundemote
  授权 CC0 1.0 Universal（公共领域）
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import sys
import time
import urllib.parse
import urllib.request
import wave
from pathlib import Path

import numpy as np

RAW = "https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/Strings/Solo%20Violin"
TARGET_RATE = 32000
BOW_DIR = "Arco Vib"
PIZZ_DIR = "Pizz"

# 只取覆盖 G3(55) – C#6(85) 这 30 个半音所需的根音；音高差由播放速率补偿（不超过 ±3 半音）
BOW_ROOTS = ["G3", "A3", "C4", "E4", "G4", "A4", "C5", "E5", "G5", "A5", "C6"]
PIZZ_ROOTS = ["G3", "A3", "C4", "E4", "G4", "A4", "C5", "E5", "G5", "A5"]
LAYERS = ["f", "p"]

BOW_DUR = 1.50      # 循环片段长度（秒）
BOW_CROSSFADE = 0.06
BOW_SKIP = 0.55     # 跳过起弓的非稳态段，循环更干净
PIZZ_DUR = 1.30


def log(msg: str) -> None:
    print(msg, flush=True)


def download(url: str, tries: int = 4) -> bytes:
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "violin-game-sample-builder"})
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except Exception as exc:  # noqa: BLE001 - 网络问题统一重试
            last = exc
            log(f"  下载失败（第 {i + 1} 次）：{exc}")
            time.sleep(2 + i * 3)
    raise SystemExit(f"下载失败：{url}\n{last}")


def read_wav(data: bytes) -> tuple[np.ndarray, int]:
    with wave.open(io.BytesIO(data), "rb") as w:
        channels = w.getnchannels()
        width = w.getsampwidth()
        rate = w.getframerate()
        frames = w.readframes(w.getnframes())

    if width == 1:
        x = np.frombuffer(frames, dtype=np.uint8).astype(np.float32) / 128.0 - 1.0
    elif width == 2:
        x = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 3:
        b = np.frombuffer(frames, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        v = np.where(v >= (1 << 23), v - (1 << 24), v)
        x = v.astype(np.float32) / float(1 << 23)
    elif width == 4:
        x = np.frombuffer(frames, dtype="<i4").astype(np.float32) / float(1 << 31)
    else:
        raise SystemExit(f"不支持的采样位宽：{width}")

    if channels > 1:
        x = x.reshape(-1, channels).mean(axis=1)
    return x, rate


def resample(x: np.ndarray, rate: int, target: int = TARGET_RATE) -> np.ndarray:
    if rate == target or len(x) == 0:
        return x.astype(np.float32)
    n = int(round(len(x) * target / rate))
    src = np.arange(len(x), dtype=np.float64)
    dst = np.linspace(0, len(x) - 1, n)
    return np.interp(dst, src, x).astype(np.float32)


def normalize(x: np.ndarray, peak: float = 0.9) -> np.ndarray:
    m = float(np.max(np.abs(x))) if len(x) else 0.0
    if m <= 1e-6:
        return x
    return (x * (peak / m)).astype(np.float32)


def make_loop(x: np.ndarray, skip: float, dur: float, crossfade: float) -> np.ndarray:
    """取稳态段做首尾交叉淡化的循环片段。"""
    start = int(skip * TARGET_RATE)
    total = int((dur + crossfade) * TARGET_RATE)
    if start + total > len(x):
        start = max(0, len(x) - total)
    seg = x[start:start + total]
    if len(seg) < total:
        seg = np.pad(seg, (0, total - len(seg)), mode="constant")
    out = seg[: int(dur * TARGET_RATE)].copy()
    xf = int(crossfade * TARGET_RATE)
    tail = seg[int(dur * TARGET_RATE): int(dur * TARGET_RATE) + xf]
    if len(tail) == xf and xf > 0:
        w = np.linspace(0.0, 1.0, xf, dtype=np.float32)
        out[:xf] = out[:xf] * w + tail * (1.0 - w)
    return out


def make_oneshot(x: np.ndarray, dur: float) -> np.ndarray:
    n = int(dur * TARGET_RATE)
    seg = x[:n]
    if len(seg) < n:
        seg = np.pad(seg, (0, n - len(seg)), mode="constant")
    seg = seg.copy()
    fade = int(0.28 * TARGET_RATE)
    seg[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)
    return seg


def to_wav_b64(x: np.ndarray) -> str:
    pcm = (np.clip(x, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(TARGET_RATE)
        w.writeframes(pcm)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="只下载统计，不写产物")
    ap.add_argument("--out", default="js/samples.js")
    ap.add_argument("--manifest", default="tools/manifest.json")
    args = ap.parse_args()

    pack: dict[str, dict[str, dict[str, str]]] = {"bow": {}, "pizz": {}}
    manifest = {"license": "CC0 1.0 Universal", "rate": TARGET_RATE, "samples": []}
    total_b64 = 0

    jobs: list[tuple[str, str, str, str, str]] = []  # kind, layer, root, dir, filename
    for layer in LAYERS:
        for root in BOW_ROOTS:
            jobs.append(("bow", layer, root, BOW_DIR, f"LLVln_ArcoVib_{root}_{layer}.wav"))
        for root in PIZZ_ROOTS:
            jobs.append(("pizz", layer, root, PIZZ_DIR, f"LLVln_Pizz_{root}_{layer}_RR1.wav"))

    log(f"共 {len(jobs)} 份采样待处理")

    for idx, (kind, layer, root, subdir, filename) in enumerate(jobs, 1):
        url = f"{RAW}/{urllib.parse.quote(subdir)}/{urllib.parse.quote(filename)}"
        log(f"[{idx}/{len(jobs)}] {kind}/{layer}/{root} <- {filename}")
        raw = download(url)
        digest = hashlib.sha256(raw).hexdigest()
        x, rate = read_wav(raw)
        x = resample(x, rate)

        if kind == "bow":
            seg = make_loop(normalize(x), BOW_SKIP, BOW_DUR, BOW_CROSSFADE)
        else:
            seg = make_oneshot(normalize(x), PIZZ_DUR)
        seg = normalize(seg)

        b64 = to_wav_b64(seg)
        total_b64 += len(b64)
        pack[kind].setdefault(layer, {})[root] = b64
        manifest["samples"].append({
            "kind": kind, "layer": layer, "root": root,
            "source": url, "sha256_source": digest,
            "rate": TARGET_RATE, "duration": round(len(seg) / TARGET_RATE, 3),
            "bytes_wav": len(seg) * 2,
        })

    log(f"采样 base64 合计约 {total_b64 / 1e6:.2f} MB")

    if args.dry_run:
        log("dry-run：不写文件")
        return 0

    header = (
        "/* 由 tools/build_samples.py 生成，请勿手改。\n"
        " * 音源：VSCO 2 Community Edition · Solo Violin（CC0 1.0 公共领域）\n"
        " * 作者 Sam Gossner & Simon Dalzell；采样制作 Elan Hickler / Soundemote。\n"
        " * 经裁剪、循环化与 32 kHz 单声道重采样处理，非原始采样。\n"
        " */\n"
    )
    js = header + "window.VIOLIN_SAMPLES = {\n"
    js += '  format: 1,\n'
    js += f'  rate: {TARGET_RATE},\n'
    js += '  license: "CC0 1.0 Universal (VSCO 2 CE)",\n'
    js += '  roots: {\n'
    for kind in ("bow", "pizz"):
        js += f'    {kind}: {{\n'
        for layer in ("f", "p"):
            entries = pack[kind].get(layer, {})
            js += f'      {layer}: {{\n'
            for root, b64 in entries.items():
                js += f'        {root}: "{b64}",\n'
            js += '      },\n'
        js += '    },\n'
    js += '  }\n};\n'

    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(js, encoding="utf-8")
    Path(args.manifest).parent.mkdir(parents=True, exist_ok=True)
    Path(args.manifest).write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    log(f"已写入 {args.out}（{Path(args.out).stat().st_size / 1e6:.2f} MB）")
    log(f"已写入 {args.manifest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
