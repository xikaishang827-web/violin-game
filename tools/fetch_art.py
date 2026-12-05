#!/usr/bin/env python3
"""从 Wikimedia Commons 抓候选图片，交给人工挑。

为什么要走 CI：本机（平板）到 upload.wikimedia.org 的 TLS 握手会超时，
只能在 runner 上抓。抓下来的图和授权信息一起提交回仓库，再挑选、写进页面。

用法：
  python tools/fetch_art.py --query "violin" --count 8
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://commons.wikimedia.org/w/api.php"
UA = "violin-game-art-fetcher/1.0 (https://github.com/xikaishang827-web/violin-game)"

# 优先公共领域 / CC0；CC BY 系列可用但必须在页面或 README 里署名
PREFERRED = ("cc0", "public domain", "pd")


def api(params: dict) -> dict:
    params = {**params, "format": "json"}
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


def slug(title: str) -> str:
    name = re.sub(r"^File:", "", title)
    name = re.sub(r"\.[A-Za-z0-9]+$", "", name)
    name = re.sub(r"[^0-9A-Za-z\u4e00-\u9fff]+", "-", name).strip("-").lower()
    return name[:60] or "image"


def license_rank(text: str) -> int:
    t = (text or "").lower()
    if "cc0" in t or "public domain" in t or t.strip() in ("pd", "pd-us"):
        return 0
    if "cc by-sa" in t:
        return 2
    if "cc by" in t:
        return 1
    return 3


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--query", default="violin")
    ap.add_argument("--count", type=int, default=8)
    ap.add_argument("--out", default="assets/art")
    args = ap.parse_args()

    data = api({
        "action": "query",
        "generator": "search",
        "gsrsearch": f"filetype:bitmap {args.query}",
        "gsrnamespace": "6",
        "gsrlimit": str(args.count * 3),
        "prop": "imageinfo",
        "iiprop": "url|extmetadata|size|mime",
        "iiurlwidth": "1800",
    })

    pages = list((data.get("query") or {}).get("pages", {}).values())
    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)

    picked = []
    for page in pages:
        info = (page.get("imageinfo") or [{}])[0]
        meta = info.get("extmetadata") or {}
        mime = info.get("mime", "")
        if not mime.startswith("image/") or mime == "image/svg+xml":
            continue
        lic = (meta.get("LicenseShortName") or {}).get("value", "unknown")
        artist = re.sub(r"<[^>]+>", "", (meta.get("Artist") or {}).get("value", "")).strip()
        credit = re.sub(r"<[^>]+>", "", (meta.get("Credit") or {}).get("value", "")).strip()
        src = info.get("thumburl") or info.get("url")
        if not src:
            continue
        picked.append({
            "title": page.get("title", ""),
            "license": lic,
            "artist": artist[:200],
            "credit": credit[:200],
            "page": info.get("descriptionurl", ""),
            "source": src,
            "width": info.get("thumbwidth") or info.get("width"),
            "height": info.get("thumbheight") or info.get("height"),
            "_rank": license_rank(lic),
        })

    picked.sort(key=lambda x: x["_rank"])
    manifest = []
    for idx, item in enumerate(picked[: args.count], 1):
        name = f"{idx:02d}-{slug(item['title'])}.jpg"
        dest = outdir / name
        try:
            req = urllib.request.Request(item["source"], headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                dest.write_bytes(r.read())
        except Exception as exc:  # noqa: BLE001
            print(f"跳过 {item['title']}：{exc}")
            continue
        print(f"下载 {name}  {dest.stat().st_size / 1024:.0f} KB  {item['license']}  {item['title']}")
        manifest.append({k: v for k, v in item.items() if k != "_rank"} | {"file": name})

    (outdir / "manifest.json").write_text(
        json.dumps({"query": args.query, "images": manifest}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"候选 {len(manifest)} 张，写入 {outdir}/manifest.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
