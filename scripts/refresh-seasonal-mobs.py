#!/usr/bin/env python3
"""Keep only in-season combat stats for seasonal event mobs.

When a seasonal zone is rotated out, the game cannot remove players from it, so
it makes the zone's mobs effectively unkillable instead: Halloween mobs get
x100 health and x10 damage, Carnival mobs x100 health, Christmas mobs x100 to
x1000 damage. Neither the scraped database nor the official API says which
season is active, so this script vets every candidate before storing it in
data/seasonal-mobs.json, which the app applies over data/mobs.json.

Candidates per mob: the stored in-season record, the live official API record
(fetched fresh: one batched request, throttled), and the scraped snapshot.

Rules:
1. Inflation only ever raises stats. A candidate that is >= another on both
   health and max damage, and >= INFLATION_FACTOR x on either, is the
   out-of-season version and is discarded.
2. Of the remaining candidates, prefer the live API, then the stored record,
   then the snapshot.
3. The choice must pass an absolute guard against regular (non-seasonal,
   non-boss, non-resource) mobs within LEVEL_WINDOW levels: health at most
   MAX_HEALTH_RATIO x and max damage at most MAX_DAMAGE_RATIO x the median.
   Calibrated on 2026-12-04: in-season event mobs reach 75x health and 2.6x
   damage; out-of-season values start at 86x health or 8x damage.
4. If nothing passes, the stored record (if any) is kept unchanged and the mob
   is reported. Nothing unvetted is ever written.

Usage: scripts/refresh-seasonal-mobs.py [--offline]
  --offline  use data/official-api/mobs.json instead of fetching.
"""

import datetime
import json
import re
import statistics
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "data" / "seasonal-mobs.json"
API = "https://data.fantasyonline2.com/api"
USER_AGENT = "fo2-dps-data-check (batched, cached)"
REQUEST_INTERVAL_SECONDS = 1.5
BATCH_SIZE = 100
INFLATION_FACTOR = 5
MAX_HEALTH_RATIO = 80
MAX_DAMAGE_RATIO = 5
LEVEL_WINDOW = 8
TOOLS = {"Mining tool", "Unlocking tool", "Wood-cutting tool"}
DEFAULT_ZONES = [
    {"href": "/zones/haunted-forest-9", "name": "Haunted Forest", "season": "Halloween"},
    {"href": "/zones/ghoulish-graveyard-25", "name": "Ghoulish Graveyard", "season": "Halloween"},
    {"href": "/zones/holiday-isle-13", "name": "Holiday Isle", "season": "Christmas"},
    {"href": "/zones/isle-of-coal-28", "name": "Isle of Coal", "season": "Christmas"},
    {"href": "/zones/bonkos-carnival-40", "name": "Bonko's Carnival", "season": "Carnival"},
]


def mob_id(slug):
    return int(re.search(r"-(\d+)$", slug).group(1))


def fetch_api(ids):
    records = {}
    for start in range(0, len(ids), BATCH_SIZE):
        if start:
            time.sleep(REQUEST_INTERVAL_SECONDS)
        batch = ids[start:start + BATCH_SIZE]
        request = urllib.request.Request(f"{API}/mobs?ids={','.join(map(str, batch))}", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=30) as response:
            for record in json.load(response):
                records[record["id"]] = record
    return records


def stats(level, health, low, high, speed, source):
    return {"level": level, "health": health, "damage": {"min": low, "max": high}, "attack_speed_ms": speed, "source": source}


def inflated(a, b):
    ah, bh = a["health"], b["health"]
    ad, bd = a["damage"]["max"], b["damage"]["max"]
    return ah >= bh and ad >= bd and (ah >= INFLATION_FACTOR * max(bh, 1) or ad >= INFLATION_FACTOR * max(bd, 1))


def same(a, b):
    keys = ("level", "health", "damage", "attack_speed_ms")
    return all(a[k] == b[k] for k in keys)


def main():
    offline = "--offline" in sys.argv[1:]
    mobs = json.loads((ROOT / "data" / "mobs.json").read_text())
    existing = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {"schema_version": 1, "seasonal_zones": DEFAULT_ZONES, "mobs": {}}
    zones = {zone["href"]: zone for zone in existing["seasonal_zones"]}

    def is_seasonal(mob):
        hrefs = {location["zone"]["href"] for location in mob["locations"]}
        return bool(hrefs) and hrefs <= zones.keys()

    def is_resource(mob):
        return (mob.get("required_weapon") or {}).get("text") in TOOLS

    seasonal = [m for m in mobs if is_seasonal(m) and not is_resource(m)]
    regular = [m for m in mobs if not is_seasonal(m) and not is_resource(m) and not m["boss_candidate"] and m.get("health") and m.get("damage")]

    def guard(candidate):
        pool = [m for m in regular if abs(m["level"] - candidate["level"]) <= LEVEL_WINDOW]
        if not pool:
            return False, "no regular mobs at this level to compare with"
        health_ratio = candidate["health"] / statistics.median(m["health"] for m in pool)
        damage_ratio = candidate["damage"]["max"] / statistics.median(m["damage"]["max"] for m in pool)
        ok = health_ratio <= MAX_HEALTH_RATIO and damage_ratio <= MAX_DAMAGE_RATIO
        return ok, f"health x{health_ratio:.1f}, damage x{damage_ratio:.1f} of regular level-{candidate['level']} mobs"

    if offline:
        api = {r["id"]: r for r in json.loads((ROOT / "data" / "official-api" / "mobs.json").read_text())}
    else:
        api = fetch_api(sorted(mob_id(m["slug"]) for m in seasonal))

    today = datetime.date.today().isoformat()
    stored = existing["mobs"]
    result = {}
    report = {"updated": [], "unchanged": [], "kept_previous": [], "rejected": []}
    for mob in sorted(seasonal, key=lambda m: m["slug"]):
        slug = mob["slug"]
        candidates = []
        record = api.get(mob_id(slug))
        if record:
            candidates.append(stats(record["l"], record["h"], record["mnd"], record["mxd"], record["as"], "official-api"))
        previous = stored.get(slug)
        if previous:
            candidates.append({k: previous[k] for k in ("level", "health", "damage", "attack_speed_ms", "source")})
        if mob.get("health") and mob.get("damage") and mob.get("attack_speed_ms"):
            candidates.append(stats(mob["level"], mob["health"], mob["damage"]["min"], mob["damage"]["max"], mob["attack_speed_ms"], "db-snapshot"))

        survivors = [c for c in candidates if not any(inflated(c, other) for other in candidates if other is not c)]
        choice, reason = None, "no candidates"
        for candidate in survivors:
            ok, reason = guard(candidate)
            if ok:
                choice = candidate
                break

        if choice is None:
            if previous:
                result[slug] = previous
                report["kept_previous"].append(f"{slug}: {reason}")
            else:
                report["rejected"].append(f"{slug}: {reason}")
            continue
        if previous and same(choice, previous):
            result[slug] = previous
            if choice["source"] == "official-api":
                result[slug] = {**previous, "verified_on": today}
            report["unchanged"].append(slug)
            continue
        result[slug] = {**choice, "verified_on": today}
        rejected = [c["source"] for c in candidates if c not in survivors]
        report["updated"].append(f"{slug}: {choice['source']} ({reason})" + (f"; discarded inflated {', '.join(rejected)}" if rejected else ""))

    OUTPUT.write_text(json.dumps({"schema_version": 1, "seasonal_zones": existing["seasonal_zones"], "mobs": result}, indent=1, ensure_ascii=False) + "\n")
    print(f"{len(seasonal)} seasonal mobs: {len(report['updated'])} updated, {len(report['unchanged'])} unchanged, "
          f"{len(report['kept_previous'])} kept previous, {len(report['rejected'])} without vetted stats")
    for key in ("updated", "kept_previous", "rejected"):
        for line in report[key]:
            print(f"  {key}: {line}")


if __name__ == "__main__":
    main()
