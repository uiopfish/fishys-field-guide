#!/usr/bin/env python3
"""Build data/achievements.json from the official data API's /achievements.

One request (it returns every achievement), cached under data/official-api/
(git-ignored); a rerun makes no requests unless --refresh is passed. Boss and
mob-tab achievements are linked to our mob data by the mob id in their slug.

Mobs missing from data/mobs.json (the player database calls some "historical" and
no longer publishes their pages' details, e.g. the Ascension's Forge mobs, which
are live in game) get a `mob_fallback` from the API's /mobs record: name, slug,
level, Health, damage, attack speed, coins, zone id, sprite, and spawn drops
(`d` is [item id, chance percent] pairs). That is one more batched request,
also cached.

Usage: python3 -I scripts/import-achievements.py [--refresh]
"""

import json
import re
import sys
import time
import urllib.request
from pathlib import Path

API = "https://data.fantasyonline2.com/api"
ICON_URL = "https://art.fantasyonline2.com/textures/achievements/{}.png"
USER_AGENT = "fo2-dps-data-import (batched, cached)"
ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "official-api" / "achievements.json"
OUTPUT = ROOT / "data" / "achievements.json"
MOB_CACHE = ROOT / "data" / "official-api" / "achievement-mobs.json"
ENEMY_SPRITE_URL = "https://art.fantasyonline2.com/textures/enemies/{}.png"

# Achievement type (`ty`) -> category key. Order is the display order.
CATEGORIES = {
    0: "level",
    1: "collector",
    2: "coins",
    5: "pets",
    3: "factions",
    4: "bosses",
    6: "mob_tabs",
    7: "fishing",
    8: "fishing_unique",
}
FISH_WATERS = {1: "Freshwater", 2: "Ocean", 4: "Deep Sea", 8: "Lava", 16: "Infested", 32: "Frozen"}


def load_api(refresh):
    if CACHE.exists() and not refresh:
        return json.loads(CACHE.read_text())
    time.sleep(1)
    request = urllib.request.Request(f"{API}/achievements", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        body = response.read()
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_bytes(body)
    print("fetched /achievements (1 request)")
    return json.loads(body)


def load_api_mobs(ids, refresh):
    """API /mobs records for the given ids, from the cache when it covers them all."""
    if not ids:
        return {}
    if MOB_CACHE.exists() and not refresh:
        cached = {record["id"]: record for record in json.loads(MOB_CACHE.read_text())}
        if set(ids) <= set(cached):
            return cached
    time.sleep(1)
    url = f"{API}/mobs?ids={','.join(str(i) for i in sorted(ids))}"
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        body = response.read()
    MOB_CACHE.write_bytes(body)
    print(f"fetched /mobs for {len(ids)} mobs missing from data/mobs.json (1 request)")
    return {record["id"]: record for record in json.loads(body)}


def item_index():
    records = json.loads((ROOT / "data" / "items.json").read_text())
    if isinstance(records, dict):
        records = records["items"]
    index = {}
    for record in records:
        match = re.search(r"-(\d+)$", record["slug"])
        if match:
            index[int(match.group(1))] = record
    return index


def mob_index():
    records = json.loads((ROOT / "data" / "mobs.json").read_text())
    if isinstance(records, dict):
        records = records["mobs"]
    index = {}
    for record in records:
        match = re.search(r"-(\d+)$", record["slug"])
        if match:
            index[int(match.group(1))] = record["slug"]
    return index


def faction_name(description):
    match = re.search(r"faction points with (?:the )?(.+?)\.?\s*$", description)
    return match.group(1) if match else None


def main():
    refresh = "--refresh" in sys.argv[1:]
    records = load_api(refresh)
    mobs = mob_index()
    unknown_types, unlinked = set(), []
    achievements = []
    for record in records:
        category = CATEGORIES.get(record.get("ty"))
        if category is None:
            unknown_types.add(record.get("ty"))
            continue
        text = (record.get("t") or {}).get("en") or {}
        detail = record.get("d") or {}
        entry = {
            "id": record["id"],
            "category": category,
            "name": text.get("n") or f"Achievement {record['id']}",
            "description": text.get("d") or "",
            "points": record.get("p") or 0,
            "icon_url": ICON_URL.format(record["ic"]) if record.get("ic") else None,
            # Numeric goal: level, item/pet/fish count, coins, or faction points.
            "target": detail.get("l") or detail.get("lc") or detail.get("fp") or detail.get("c"),
        }
        if category == "factions":
            entry["faction"] = faction_name(entry["description"])
            # Faction ids follow the order players meet the factions in.
            entry["faction_id"] = detail.get("id")
        if category == "fishing_unique":
            entry["water"] = FISH_WATERS.get(detail.get("r"))
            entry["water_id"] = detail.get("r")
        if "mid" in detail:
            entry["mob_slug"] = mobs.get(detail["mid"])
            if entry["mob_slug"] is None:
                unlinked.append(entry["name"])
                entry["_mid"] = detail["mid"]
        achievements.append({key: value for key, value in entry.items() if value is not None})

    api_mobs = load_api_mobs({a["_mid"] for a in achievements if "_mid" in a}, refresh)
    items = item_index()
    for achievement in achievements:
        mid = achievement.pop("_mid", None)
        record = api_mobs.get(mid)
        if record:
            name = ((record.get("t") or {}).get("en") or {}).get("n") or f"Mob {mid}"
            pairs = record.get("d") or []
            drops = []
            for item_id, chance in zip(pairs[0::2], pairs[1::2]):
                item = items.get(item_id)
                drops.append({key: value for key, value in {
                    "item": item["name"] if item else f"Item {item_id}",
                    "item_slug": item["slug"] if item else None,
                    "chance_percent": chance,
                }.items() if value is not None})
            fallback = {
                "name": name,
                # The player database's slug pattern, so links match its pages.
                "slug": f"{re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')}-{mid}",
                "level": record.get("l"),
                "health": record.get("h"),
                "damage": {"min": record["mnd"], "max": record["mxd"]} if record.get("mnd") is not None and record.get("mxd") is not None else None,
                "attack_speed_ms": record.get("as"),
                "coins": {"min": record["mic"], "max": record["mac"]} if record.get("mic") is not None and record.get("mac") is not None else None,
                "zone_id": record.get("z"),
                "image_url": ENEMY_SPRITE_URL.format(record["sfn"]) if record.get("sfn") else None,
                "drops": drops,
            }
            achievement["mob_fallback"] = {key: value for key, value in fallback.items() if value is not None}

    order = list(CATEGORIES.values())
    achievements.sort(key=lambda a: (order.index(a["category"]), a.get("faction_id") or 0, a.get("water_id") or 0, a.get("target") or 0, a["id"]))
    OUTPUT.write_text(json.dumps({
        "source": "Fantasy Online 2 official data API (/achievements)",
        "achievements": achievements,
    }, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"wrote {OUTPUT.relative_to(ROOT)}: {len(achievements)} achievements, {sum(a['points'] for a in achievements)} points")
    if unknown_types:
        print(f"skipped unknown achievement types: {sorted(unknown_types)}")
    if unlinked:
        print(f"{len(unlinked)} mob achievements without a matching mob (using the API mob record): {', '.join(unlinked)}")


if __name__ == "__main__":
    main()
