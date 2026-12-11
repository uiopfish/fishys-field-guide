#!/usr/bin/env python3
"""Build data/achievements.json from the official data API's /achievements.

One request (it returns every achievement), cached under data/official-api/
(git-ignored); a rerun makes no requests unless --refresh is passed. Boss and
mob-tab achievements are linked to our mob data by the mob id in their slug.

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
        achievements.append({key: value for key, value in entry.items() if value is not None})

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
        print(f"{len(unlinked)} mob achievements without a matching mob: {', '.join(unlinked)}")


if __name__ == "__main__":
    main()
