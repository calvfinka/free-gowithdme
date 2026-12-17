#!/usr/bin/env python3
"""Salin events.json, posts.json, dan blog-index.json dari situs GoWithDME ke data/ (cadangan jika situs induk tidak terjangkau).
Memakai User-Agent seperti browser (Cloudflare menolak "Python-urllib" dengan 403), mencoba ulang, dan tidak menimpa
cadangan lama dengan data kosong atau rusak. Satu sumber gagal tidak menghentikan yang lain."""
import urllib.request, urllib.error, json, pathlib, sys, time

SOURCES = {
    "events.json": "https://gowithdme.com/data/events.json",
    "posts.json": "https://gowithdme.com/data/posts.json",
    "blog-index.json": "https://blog.gowithdme.com/index.json",
}
UA = "Mozilla/5.0 (compatible; gwm-search-bot/1.0; +https://search.gowithdme.com)"
out = pathlib.Path(__file__).resolve().parent.parent / "data"


def fetch(url, tries=3):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json", "Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, ValueError) as e:
            last = e
            time.sleep(2 * (i + 1))
    raise last


def count(data):
    return len(data["posts"]) if isinstance(data, dict) and "posts" in data else len(data)


ok = 0
for name, url in SOURCES.items():
    try:
        data = fetch(url)
        if not isinstance(data, (list, dict)) or count(data) == 0:
            raise ValueError("data kosong")
        (out / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        print(f"OK   {name}: {count(data)}")
        ok += 1
    except Exception as e:
        print(f"GAGAL {name} ({url}): {e}", file=sys.stderr)
sys.exit(0 if ok else 1)
