#!/usr/bin/env python3
"""Wall 02·03·D A1 포스터 목록 — everyday-practice.com 최신 작업에서 포스터만 골라 a1-posters.json을 만든다.

사이트 WordPress REST API에서 최신 글부터 읽어, 대표 이미지가 A 계열 세로 비율(0.69~0.73)인 작업 중
웹사이트·도록·모션·굿즈·리포트처럼 포스터가 아닌 것을 빼고 최신순으로 N개를 고른다.
대표 이미지는 가로 640px로 줄여 posters/recent/<글id>.jpg에 저장한다.

사용법:  python3 tools/build_recent_a1.py [개수=48]   (저장소 루트에서)
필요:    pip install Pillow
"""
import sys, json, io, os, html, urllib.request
from urllib.parse import quote, unquote, urlsplit, urlunsplit
from PIL import Image, ImageSequence, ImageStat

N = int(sys.argv[1]) if len(sys.argv) > 1 else 48
API = ("https://everyday-practice.com/wp-json/wp/v2/posts?per_page=100&page={}&orderby=date&order=desc"
       "&_embed=wp:featuredmedia&_fields=id,date,link,title,featured_media,_links,_embedded")
UA = {"User-Agent": "Mozilla/5.0 (poster-wall-simulator build script)"}
RATIO = (0.69, 0.73)
SKIP = ["웹사이트", "website", "도록", "catalog", "모션", "motion", "굿즈", "goods", "보고서", "report",
        "인터뷰집", "표지", "카탈로그", "전시 디자인", "스토어"]
OUT_DIR = "posters/recent"
# 대표 이미지가 포스터로 읽히지 않는 글(움직이는 이미지의 한 장면이 추상 도형·검은 화면 등)
EXCLUDE = {"150189", "147724"}


def get(url):
    p = urlsplit(url)
    url = urlunsplit((p.scheme, p.netloc, quote(unquote(p.path)), p.query, ""))
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def flat(im):
    # 투명한 부분은 흰 바탕에 얹는다
    im = im.convert("RGBA")
    bg = Image.new("RGBA", im.size, "white")
    return Image.alpha_composite(bg, im).convert("RGB")


def pick_frame(im):
    # 움직이는 GIF는 첫 장면이 비어 있는 경우가 많아, 가장 내용이 많은(밝기 편차가 큰) 장면을 고른다.
    frames = [f.copy() for f in ImageSequence.Iterator(im)]
    if len(frames) <= 1:
        return flat(im)
    step = max(1, len(frames) // 40)
    cands = [flat(f) for f in frames[::step]]
    return max(cands, key=lambda f: sum(ImageStat.Stat(f.convert("L").resize((160, 226))).stddev))


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    picked, page = [], 1
    while len(picked) < N and page <= 5:
        arr = json.loads(get(API.format(page)))
        if not arr:
            break
        for p in arr:
            title = html.unescape(p["title"]["rendered"]).strip()
            if str(p["id"]) in EXCLUDE:
                continue
            if any(s.lower() in title.lower() for s in SKIP):
                continue
            fm = ((p.get("_embedded") or {}).get("wp:featuredmedia") or [None])[0] or {}
            md = fm.get("media_details") or {}
            w, h = md.get("width"), md.get("height")
            if not (w and h and RATIO[0] <= w / h <= RATIO[1]):
                continue
            src = fm.get("source_url")
            if not src:
                continue
            picked.append({"id": str(p["id"]), "date": p["date"][:10], "title": title, "url": p["link"], "src": src})
            if len(picked) >= N:
                break
        page += 1

    out = []
    for it in picked:
        path = f"{OUT_DIR}/{it['id']}.jpg"
        if not os.path.exists(path):
            img = pick_frame(Image.open(io.BytesIO(get(it["src"]))))
            img = img.resize((640, round(640 * img.height / img.width)), Image.LANCZOS)
            img.save(path, quality=86)
        out.append({"id": it["id"], "date": it["date"], "title": it["title"], "url": it["url"], "file": f"recent/{it['id']}.jpg"})
        print(it["date"], it["title"])
    with open("a1-posters.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(len(out), "posters → a1-posters.json")


if __name__ == "__main__":
    main()
