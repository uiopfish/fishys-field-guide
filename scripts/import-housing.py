#!/usr/bin/env python3
"""Build data/housing.json: placeable housing pieces and the Mirabella Meadows plots.

Sources (all cached under data/official-api/housing/, which git ignores):
- the housing items already in data/items.json (names and slugs),
- the official API's /items?ids=... for their sprite names (one batched request),
- the art server's housing/exteriors/<name>.png, read only for its pixel size,
- the art server's housing/crops/<name>.png: four square growth stages side by
  side, the last one fully grown,
- the player database's /housing page for categories, Gardening levels and costs.

Plot rectangles were measured from the player database's Mirabella Meadows map:
each one is a whole number of 32 px tiles, offset by 16 px from the map's corner.

Politeness: one request every REQUEST_INTERVAL_SECONDS, and every response,
404s included, is cached. A rerun makes no requests unless --refresh is passed.

Usage: scripts/import-housing.py [--refresh]
"""

import html
import json
import re
import struct
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "official-api" / "housing"
OUTPUT = ROOT / "data" / "housing.json"
API = "https://data.fantasyonline2.com/api"
DB = "https://db.fantasyonline2.com"
SPRITES = "https://art.fantasyonline2.com/textures/housing/exteriors"
CROP_SPRITES = "https://art.fantasyonline2.com/textures/housing/crops"
MAP_URL = f"{DB}/game/maps/content/mirabella-meadows-7f30886b7307c3c5.webp"
REQUEST_INTERVAL_SECONDS = 3.0
USER_AGENT = "fo2-dps-data-import (batched, cached)"
TILE = 32
DEED_ID = 3297
# x, y (map pixels), columns, rows
PLOTS = [
    (528, 336, 11, 11), (1040, 336, 11, 11), (1424, 336, 11, 11), (2640, 272, 11, 11), (3024, 272, 11, 11),
    (2128, 560, 14, 9), (3312, 688, 13, 11), (528, 720, 11, 10), (1520, 816, 14, 9), (2128, 880, 14, 9),
    (2736, 880, 17, 8), (1232, 912, 8, 15), (720, 1072, 11, 10), (2736, 1168, 20, 7), (464, 1552, 12, 14),
    (880, 1552, 11, 14), (2864, 1552, 8, 16), (3280, 1552, 12, 11), (1360, 1712, 9, 15), (1680, 1712, 9, 15),
    (2384, 1712, 14, 11), (3280, 1936, 12, 11), (528, 2032, 12, 10), (2128, 2192, 11, 15), (2512, 2192, 10, 15),
    (1040, 2320, 14, 11), (1520, 2320, 14, 11), (2992, 2352, 14, 11), (528, 2384, 12, 10),
]
# crop item id, seed item id, sprite
CROPS = [
    (22044, 22043, "crop-eyeball-berry"), (22048, 22047, "crop-boneana"), (22046, 22045, "crop-crabapple"),
    (22061, 22060, "crop-toetato"), (22087, 22083, "crop-eggy-plant"), (22088, 22084, "crop-cowbage"),
    (22089, 22085, "crop-ogrion"), (22090, 22086, "crop-mental-melon"),
]
# Horizontal centre of each house's door in its sprite, read off the art.
DOORS = {
    "house-medium-garage": 48, "house-medium-roof-blue": 80, "house-small": 48, "house-medium-forge": 144,
    "house-medium-long": 80, "house-small-stone": 48, "house-small-stone-roof-red": 48,
    "house-small-white-roof-red": 26, "house-stone-roof-green": 31, "house-stone-roof-red": 31,
    "holiday-gingerbread-house": 48, "holiday-small-snow-house": 48,
}
_last_request = 0.0


def fetch(url, name, refresh):
    """The response body, or None for a 404."""
    global _last_request
    path = CACHE / name
    missing = CACHE / f"{name}.404"
    if not refresh:
        if path.exists():
            return path.read_bytes()
        if missing.exists():
            return None
    time.sleep(max(0.0, REQUEST_INTERVAL_SECONDS - (time.monotonic() - _last_request)))
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise
        missing.touch()
        return None
    finally:
        _last_request = time.monotonic()
    path.write_bytes(body)
    missing.unlink(missing_ok=True)
    return body


def catalog(page):
    """Gardening level and coin cost by item id, read from the page's visible text."""
    facts = {}
    links = list(re.finditer(r'href="/items/[a-z0-9-]+-(\d+)"', page))
    for index, link in enumerate(links):
        end = links[index + 1].start() if index + 1 < len(links) else link.end() + 3000
        text = html.unescape(re.sub(r"<[^>]*>", " ", page[link.end() - 1:end]))
        text = re.sub(r"\s+", " ", text)
        match = re.search(r"Gardening (\d+) · ([\d,]+) coins", text)
        if match:
            facts.setdefault(int(link.group(1)), (int(match.group(1)), int(match.group(2).replace(",", ""))))
    return facts


def category(sprite, name):
    if sprite.startswith("holiday-"):
        return "Holiday"
    if re.match(r"house-", sprite) or name == "Cottage":
        return "Houses"
    if sprite.startswith("fence-"):
        return "Fences"
    return "Decorations"


def main():
    refresh = "--refresh" in sys.argv[1:]
    CACHE.mkdir(parents=True, exist_ok=True)
    items = json.loads((ROOT / "data" / "items.json").read_text())
    items = items if isinstance(items, list) else items["items"]
    housing = {int(item["slug"].rsplit("-", 1)[1]): item for item in items if item["item_type"] == "Housing"}
    housing.pop(DEED_ID, None)
    ids = ",".join(map(str, sorted(housing)))
    records = json.loads(fetch(f"{API}/items?ids={ids}", "items.json", refresh))
    sprites = {record["id"]: re.sub(r"^housing-", "", record["sfn"]) for record in records}
    facts = catalog(fetch(f"{DB}/housing", "catalog.html", refresh).decode())

    pieces, missing = [], []
    for item_id, item in sorted(housing.items()):
        sprite = sprites[item_id]
        body = fetch(f"{SPRITES}/{sprite}.png", f"{sprite}.png", refresh)
        if body is None or body[:8] != b"\x89PNG\r\n\x1a\n":
            missing.append(f"{item['name']} ({sprite})")
            continue
        width, height = struct.unpack(">II", body[16:24])
        level, cost = facts.get(item_id, (None, None))
        pieces.append({
            "id": item_id, "slug": item["slug"], "name": item["name"], "category": category(sprite, item["name"]),
            "sprite": sprite, "width": width, "height": height,
            "door_x": DOORS.get(sprite), "gardening_level": level, "coins": cost,
        })
    by_id = {int(item["slug"].rsplit("-", 1)[1]): item for item in items if item["slug"].rsplit("-", 1)[-1].isdigit()}
    crops = []
    for crop_id, seed_id, sprite in CROPS:
        body = fetch(f"{CROP_SPRITES}/{sprite}.png", f"{sprite}.png", refresh)
        width, height = struct.unpack(">II", body[16:24])
        if width != height * 4:
            raise SystemExit(f"{sprite} is {width}x{height}, not four square growth stages")
        level, cost = facts[seed_id]
        crops.append({"id": crop_id, "name": by_id[crop_id]["name"], "sprite": sprite, "size": height,
                      "gardening_level": level, "seed_coins": cost})
    plots = [{"id": index, "x": x, "y": y, "columns": columns, "rows": rows}
             for index, (x, y, columns, rows) in enumerate(PLOTS, 1)]
    OUTPUT.write_text(json.dumps({
        "source": f"{DB}/housing", "sprite_base": SPRITES, "crop_sprite_base": CROP_SPRITES, "map_url": MAP_URL, "tile": TILE,
        "max_beds": 18, "plots": plots, "pieces": pieces, "crops": crops,
    }, indent=1, ensure_ascii=False) + "\n")
    print(f"{len(pieces)} pieces, {len(plots)} plots -> {OUTPUT.relative_to(ROOT)}")
    if missing:
        print("No sprite:", ", ".join(missing))


if __name__ == "__main__":
    main()
