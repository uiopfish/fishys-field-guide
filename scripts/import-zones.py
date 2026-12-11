#!/usr/bin/env python3
"""Build data/zones.json: zones, their maps, mob spawn areas, NPCs, shops, and quests.

Sources (all cached under data/official-api/, which git ignores):
- the official data API: /zones?ids=... and /npcs?zoneIds=... (one batched
  request each; NPC records carry no zone id),
- the player database: its /zones index, each zone's /map page (which names the
  zone's map image and marker SVG), and that SVG. The SVG holds the mob spawn
  areas (rectangles linked to /mobs/<slug>) and the NPC markers (linked to
  /npcs/<slug>-<id>), which is how NPCs are placed in zones.

Coordinates: the map image and SVG are zone-sized (e.g. 4096x3072) with y
growing downwards; the API's NPC positions grow upwards, so y is flipped here.
Every stored coordinate is in map-image pixels.

Politeness (the only rule given is "don't hammer it", and the owner asked to be
gentle): at most one request every REQUEST_INTERVAL_SECONDS, a few retries
before giving up, and every response is cached and reused. A rerun makes no
requests at all unless --refresh is passed.

Usage: scripts/import-zones.py [--refresh]
"""

import html
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://data.fantasyonline2.com/api"
DB = "https://db.fantasyonline2.com"
REQUEST_INTERVAL_SECONDS = 3.0
MAX_ZONE_ID = 80
USER_AGENT = "fo2-dps-data-import (batched, cached)"
ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "official-api"
OUTPUT = ROOT / "data" / "zones.json"

_last_request = 0.0
requests_made = 0


def get(url, parse_json=True):
    global _last_request, requests_made
    for attempt in range(3):
        wait = REQUEST_INTERVAL_SECONDS - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()
        requests_made += 1
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = response.read()
                return json.loads(body) if parse_json else body.decode("utf-8", "replace")
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
        except urllib.error.URLError:
            if attempt == 2:
                raise
        time.sleep(15 * (attempt + 1))
    raise RuntimeError("unreachable")


def cached(path, fetch, refresh):
    """Return the cached response at path, fetching and saving it only when missing.

    A missing page (404) is cached as an empty file so it is not asked for again.
    """
    if path.exists() and not refresh:
        return path.read_text()
    path.parent.mkdir(parents=True, exist_ok=True)
    value = fetch()
    if value is None:
        value = ""
    path.write_text(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False))
    return path.read_text()


def english(record, key):
    return ((record or {}).get("t") or {}).get("en", {}).get(key)


def id_suffix_index(kind):
    records = json.loads((ROOT / "data" / f"{kind}.json").read_text())
    if isinstance(records, dict):
        records = records[kind]
    index = {}
    for record in records:
        match = re.search(r"-(\d+)$", record["slug"])
        if match:
            index[int(match.group(1))] = record
    return index


def zone_page_slugs(index_html):
    """Zone id -> database page slug, e.g. 1 -> noob-island-1."""
    return {int(zone_id): f"{slug}-{zone_id}" for slug, zone_id in re.findall(r'href="/zones/([a-z0-9-]+?)-(\d+)"', index_html)}


def parse_svg(svg):
    """Mob spawn areas and NPC ids from a zone's marker SVG."""
    mobs = {}
    for slug, attributes, body in re.findall(r'<a class="mob mob-region" href="/mobs/([a-z0-9-]+)"([^>]*)>(.*?)</a>', svg, re.S):
        rect = re.search(r'x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"', body)
        if rect:
            x, y, w, h = (round(float(v)) for v in rect.groups())
            entry = mobs.setdefault(slug, {"image_url": None, "areas": []})
            entry["areas"].append({"x": x, "y": y, "width": w, "height": h})
            image = re.search(r'data-marker-image="([^"]+)"', attributes)
            if image:
                entry["image_url"] = html.unescape(image.group(1))
    npc_ids = {int(i) for i in re.findall(r'<a class="npc" href="/npcs/[a-z0-9-]+-(\d+)"', svg)}
    return mobs, npc_ids


def shop_entry(row, items):
    item = items.get(row["id"])
    return {
        "item_id": row["id"],
        "item_slug": item["slug"] if item else None,
        "name": (item or {}).get("name") or english(row, "n") or row.get("sfn"),
        # vsp is what the shop charges, vbp what it pays; vsc/vbc flag a non-gold currency.
        "buy_price": row.get("vsp"),
        "buy_currency": "special" if row.get("vsc") else "gold",
        "sell_price": None if row.get("vbc") else row.get("vbp"),
    }


def quest_entry(quest, items, mobs):
    objective = quest.get("v") or []
    target = None
    if len(objective) == 3:
        kind, target_id, count = objective
        record = (mobs if kind == 1 else items).get(target_id)
        target = {
            "kind": "kill" if kind == 1 else "collect",
            "slug": record["slug"] if record else None,
            "name": record["name"] if record else None,
            "count": count,
        }
    return {
        "id": quest["id"],
        "title": english(quest, "t"),
        "summary": english(quest, "s"),
        "level": quest.get("l"),
        "repeatable": bool(quest.get("dri")),
        "xp": quest.get("x"),
        "gold": quest.get("c"),
        "objective": target,
        "reward_items": [
            {"slug": items[i]["slug"], "name": items[i]["name"]} if i in items else {"slug": None, "name": None}
            for i in quest.get("i") or []
        ],
    }


def npc_entry(npc, height, items, mobs):
    shop = npc.get("sd")
    return {
        "id": npc["id"],
        "name": english(npc, "n") or npc.get("sfn"),
        "sprite": npc.get("sfn"),
        "x": None if npc.get("px") is None else round(npc["px"]),
        "y": None if npc.get("py") is None else round(height - npc["py"]),
        "shop": {
            "name": english(shop, "n"),
            "items": [shop_entry(row, items) for row in shop.get("ids") or []],
        } if shop else None,
        "quests": [quest_entry(quest, items, mobs) for quest in npc.get("qds") or []],
    }


def main():
    refresh = "--refresh" in sys.argv[1:]
    items = id_suffix_index("items")
    mobs = id_suffix_index("mobs")
    mob_slugs = {record["slug"] for record in mobs.values()}
    zone_ids = ",".join(map(str, range(1, MAX_ZONE_ID + 1)))

    zones = json.loads(cached(CACHE / "zones.json", lambda: get(f"{API}/zones?ids={zone_ids}"), refresh))
    present = ",".join(str(zone["id"]) for zone in zones)
    npcs = {npc["id"]: npc for npc in json.loads(cached(CACHE / "npcs.json", lambda: get(f"{API}/npcs?zoneIds={present}"), refresh))}
    page_slugs = zone_page_slugs(cached(CACHE / "db" / "zones-index.html", lambda: get(f"{DB}/zones", parse_json=False), refresh))

    output, placed = [], set()
    for zone in sorted(zones, key=lambda z: z["id"]):
        name = english(zone, "n") or f"Zone {zone['id']}"
        height = zone.get("hip") or 3072
        page_slug = page_slugs.get(zone["id"])
        map_url, spawns, npc_ids = None, {}, set()
        if page_slug:
            page = cached(CACHE / "db" / f"zone-{zone['id']}-map.html", lambda: get(f"{DB}/zones/{page_slug}/map", parse_json=False), refresh)
            # The map page shows only this zone's map image (zone pages also preview neighbours).
            images = sorted(set(re.findall(r"/game/maps/content/[a-z0-9-]+\.webp", page)))
            map_url = f"{DB}{html.unescape(images[0])}" if len(images) == 1 else None
            svg_path = re.search(r"/game/maps/zones/content/\d+-[0-9a-f]+\.svg", page)
            if svg_path:
                svg = cached(CACHE / "db" / f"zone-{zone['id']}.svg", lambda: get(f"{DB}{svg_path.group(0)}", parse_json=False), refresh)
                spawns, npc_ids = parse_svg(svg)
        zone_npcs = [npc_entry(npcs[i], height, items, mobs) for i in sorted(npc_ids) if i in npcs]
        placed.update(npc["id"] for npc in zone_npcs)
        output.append({
            "id": zone["id"],
            "slug": page_slug or f"zone-{zone['id']}",
            "name": name,
            "level_requirement": zone.get("lr") or 0,
            "instanced": bool(zone.get("ins")),
            "width": zone.get("wip"),
            "height": height,
            "spawn": {
                "x": None if zone.get("sx") is None else round(zone["sx"]),
                "y": None if zone.get("sy") is None else round(height - zone["sy"]),
            },
            "map_url": map_url,
            "mob_spawns": [
                {"mob_slug": slug, "image_url": spawn["image_url"], "areas": spawn["areas"]}
                for slug, spawn in sorted(spawns.items()) if slug in mob_slugs
            ],
            "npcs": zone_npcs,
        })
        print(f"  {zone['id']:>2} {name}: {len(zone_npcs)} NPCs, {len(output[-1]['mob_spawns'])} mobs with spawn areas, map {'yes' if map_url else 'no'}", flush=True)

    unplaced = len(npcs) - len(placed)
    OUTPUT.write_text(json.dumps({
        "source": f"{API} (zones, NPCs) and {DB}/zones (maps, spawn areas)",
        "coordinates": "map-image pixels, origin top-left",
        "zones": output,
    }, ensure_ascii=False, indent=1) + "\n")
    print(f"wrote {OUTPUT.relative_to(ROOT)}: {len(output)} zones, {len(placed)} NPCs placed "
          f"({unplaced} API NPCs not shown on any zone map); {requests_made} requests made", flush=True)


if __name__ == "__main__":
    main()
