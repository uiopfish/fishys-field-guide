#!/usr/bin/env python3
"""Import a fo2-tracker fishing export into data/fishing.json.

The tracker records what the game server sends: every fish's water type,
minimum Fishing Power, baits, XP, and donation value, and every fishing spot's
exact position and bait options. Each bait option identifies exactly one fish,
so a spot's catch table is complete rather than observed. Spots of the same
spot type always hold the same 7 fish.

Usage (from the repository root):

    python3 -I scripts/import-fishing-tracker.py data/community/fo2-fishing-2026-12-05.json          # dry run
    python3 -I scripts/import-fishing-tracker.py data/community/fo2-fishing-2026-12-05.json --write  # write

Field notes for format fo2-tracker-fishing/1:
- `rarityTier` is mislabelled: its values (1, 2, 5, 10, 20) are the donation
  value, matching the community sheet for every fish.
- `mapX`/`mapY` are pixels from the top-left of the zone, the same frame as the
  public-database zone maps (4096x3072).

Fish the item catalog (data/items.json) does not know yet are skipped and
listed: rerun after the next database rescan to pick them up. Zone maps come
from data/fishing-spot-positions.json. The export is treated as untrusted
data: every fish and bait must resolve to an existing Fishing Gear item.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

FORMAT = "fo2-tracker-fishing/1"
REGION_ORDER = ["Freshwater", "Ocean", "Lava", "Frozen", "Deep Sea", "Infested", "Harvest"]
REGION_NAMES = {"Deep sea": "Deep Sea"}
SEASONS = {"Harvest": "Harvest", "Fishmas": "Christmas"}
ZONE_CODES = {
    "Driftwood": "DW",
    "Crab Coast": "CC",
    "Mirabella Cove": "MC",
    "Cave of Despair": "CoD",
    "Frozen North": "FN",
    "Crablantis": "CL",
    "Infested Undercity": "IU",
    "Holiday Isle": "HI",
}
ZONE_ORDER = list(ZONE_CODES)


def slug_base(name: str) -> str:
    return "-".join("".join(c if c.isalnum() else " " for c in name.lower()).split())


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__)
        return 2
    root = Path.cwd()
    export_path = Path(argv[1])
    write = "--write" in argv[2:]
    export = json.loads(export_path.read_text())
    if export.get("format") != FORMAT:
        raise SystemExit(f"unsupported export format {export.get('format')!r}; expected {FORMAT}")

    items = json.loads((root / "data/items.json").read_text())
    by_id = {}
    for item in items:
        tail = item["slug"].rsplit("-", 1)[-1]
        if tail.isdigit():
            by_id[int(tail)] = item
    maps = json.loads((root / "data/fishing-spot-positions.json").read_text())["maps"]

    def region_of(name: str) -> str:
        return REGION_NAMES.get(name, name)

    skipped: dict[str, list[str]] = {}
    fish_by_id = {}
    for raw in export["fish"]:
        region = region_of(raw["regionName"])
        item = by_id.get(raw["id"])
        if item is None or item["item_type"] != "Fishing Gear":
            skipped.setdefault("not in item catalog", []).append(f"{raw['name']} ({raw['id']})")
            continue
        if region not in REGION_ORDER:
            skipped.setdefault(f"unsupported region {region}", []).append(raw["name"])
            continue
        baits = []
        for bait in raw["baits"]:
            bait_item = by_id.get(bait["id"])
            if bait_item is None:
                raise SystemExit(f"bait {bait['name']} ({bait['id']}) for {raw['name']} is not in the item catalog")
            baits.append(bait_item["slug"])
        if not baits:
            raise SystemExit(f"{raw['name']} lists no bait")
        if raw["rarityTier"] not in (1, 2, 5, 10, 20):
            raise SystemExit(f"{raw['name']} has unexpected rarityTier {raw['rarityTier']}")
        fish_by_id[raw["id"]] = {
            "item_slug": item["slug"],
            "name": item["name"],
            "region": region,
            "min_power": raw["power"],
            "bait_slugs": baits,
            # Mislabelled in the export: rarityTier carries the donation value.
            "donation_value": raw["rarityTier"],
            "fishing_xp": raw["xp"],
        }

    def fish_key(fish_id: int):
        f = fish_by_id[fish_id]
        return (f["min_power"], f["name"])

    areas = []
    skipped_spots = Counter()
    zones = sorted(export["zones"], key=lambda z: (ZONE_ORDER.index(z["name"]) if z["name"] in ZONE_ORDER else 99, z["name"]))
    for zone in zones:
        zone_slug = f"{slug_base(zone['name'])}-{zone['id']}"
        zone_map = maps.get(slug_base(zone["name"]))
        by_region: dict[str, list[dict]] = {}
        for spot in sorted(zone["spots"], key=lambda s: s["number"]):
            region_name = export["notes"]["regions"].get(str(spot["region"]), "")
            region = region_of(region_name)
            if zone_map is None:
                skipped_spots[f"{zone['name']} (no database map)"] += 1
                continue
            if region not in REGION_ORDER:
                skipped_spots[f"{zone['name']} {region}"] += 1
                continue
            missing = [fid for fid in spot["possibleFish"] if fid not in fish_by_id]
            if missing:
                raise SystemExit(f"{zone['name']} spot {spot['number']} lists skipped fish {missing}")
            if len(spot["possibleFish"]) != len(spot["baitOptions"]):
                raise SystemExit(f"{zone['name']} spot {spot['number']}: fish and bait options disagree")
            x, y = spot["mapX"], spot["mapY"]
            if not (0 <= x < zone_map["width"] and 0 <= y < zone_map["height"]):
                raise SystemExit(f"{zone['name']} spot {spot['number']} is outside the zone map")
            by_region.setdefault(region, []).append({
                "fish_slugs": [fish_by_id[fid]["item_slug"] for fid in sorted(spot["possibleFish"], key=fish_key)],
                "position": {"x": x, "y": y},
                "recorded": True,
            })
        for region in REGION_ORDER:
            spots = by_region.get(region)
            if not spots:
                continue
            area = {
                "id": f"{slug_base(zone['name'])}-{slug_base(region)}",
                "zone_code": ZONE_CODES.get(zone["name"], zone["name"][:3]),
                "zone_name": zone["name"],
                "zone_slug": zone_slug,
                "region": region,
            }
            if region in SEASONS:
                area["season"] = SEASONS[region]
            area["map"] = zone_map
            area["spots"] = [{"number": n, **spot} for n, spot in enumerate(spots, 1)]
            areas.append(area)

    fish = sorted(fish_by_id.values(), key=lambda f: (REGION_ORDER.index(f["region"]), f["min_power"], f["name"]))
    data = {
        "schema_version": 1,
        "source": {
            "title": "fo2-tracker fishing export",
            "url": "",
            "retrieved": export["exportedAt"][:10],
            "notes": "Fish, minimum Fishing Power, baits, XP, donation values, spot positions, and complete spot catch tables, as sent by the game server and captured by the fo2-tracker export "
            f"({export_path.name}). Each spot's bait options identify exactly one fish each.",
        },
        "regions": REGION_ORDER,
        "fish": fish,
        "areas": areas,
    }

    print(f"fish: {len(fish)}  areas: {len(areas)}  spots: {sum(len(a['spots']) for a in areas)}")
    for area in areas:
        print(f"  {area['id']:32} {len(area['spots']):2} spots{'  [' + area['season'] + ' event]' if 'season' in area else ''}")
    for reason, names in skipped.items():
        print(f"skipped fish, {reason}: {', '.join(names)}")
    for reason, count in skipped_spots.items():
        print(f"skipped {count} spot(s): {reason}")
    if write:
        (root / "data/fishing.json").write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        print("wrote data/fishing.json")
    else:
        print("dry run; pass --write to update data/fishing.json")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
