#!/usr/bin/env python3
"""Compare the scraped snapshot in data/*.json with cached official API records.

Run scripts/fetch-official-api.py first; this script makes no network requests.
Writes data/official-api/comparison.json and prints a summary.
"""

import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "official-api"
ATTRIBUTE_KEYS = {"sta": "stamina", "str": "strength", "agi": "agility", "int": "intellect"}


def load(kind):
    records = json.loads((ROOT / "data" / f"{kind}.json").read_text())
    return records[kind] if isinstance(records, dict) else records


def api(kind):
    path = CACHE / f"{kind}.json"
    return {r["id"]: r for r in json.loads(path.read_text())} if path.exists() else None


def slug_id(slug):
    return int(re.search(r"-(\d+)$", slug).group(1))


def href_id(value):
    links = value.get("links") or []
    match = re.search(r"-(\d+)$", links[0]["href"]) if links else None
    return int(match.group(1)) if match else None


class Report:
    def __init__(self):
        self.mismatches = defaultdict(list)
        self.checked = Counter()
        self.missing = defaultdict(list)

    def check(self, kind, field, slug, ours, theirs):
        self.checked[(kind, field)] += 1
        if ours != theirs:
            self.mismatches[(kind, field)].append({"slug": slug, "ours": ours, "api": theirs})


def seconds(value):
    if isinstance(value, dict) and "Seconds" in value:
        return round(float(value["Seconds"]), 3)
    return 0.0


def compare_mobs(report):
    official = api("mobs")
    if official is None:
        return
    for mob in load("mobs"):
        record = official.get(slug_id(mob["slug"]))
        if record is None:
            report.missing["mobs"].append(mob["slug"])
            continue
        slug = mob["slug"]
        report.check("mobs", "level", slug, mob["level"], record["l"])
        report.check("mobs", "health", slug, mob["health"], record["h"])
        damage = mob.get("damage") or {}
        report.check("mobs", "damage", slug, [damage.get("min"), damage.get("max")], [record["mnd"], record["mxd"]])
        report.check("mobs", "attack_speed_ms", slug, mob["attack_speed_ms"], record["as"])
        report.check("mobs", "faction_xp", slug, mob["faction_xp"], record["fx"])
        report.check("mobs", "aggressive", slug, mob["aggressive"], bool(record["aa"]))
        # The API maximum appears to be exclusive (1..3 here vs the published 1..2).
        coins = sorted({(p["solo_coins"]["min"], p["solo_coins"]["max"]) for p in mob["drop_profiles"] if p.get("solo_coins")})
        report.check("mobs", "coins (api max exclusive)", slug, coins, [(record["mic"], record["mac"] - 1)])
        # API drops are (item id, chance %) pairs for the mob itself, one pair per
        # independent roll. Compare with each profile's "Spawn" rolls (repeats
        # kept); the record matches if any profile matches.
        api_drops = sorted(zip(record["d"][0::2], [float(c) for c in record["d"][1::2]]))
        profiles = [
            sorted(
                (href_id(drop["item"]), float(roll["chance_percent"]))
                for drop in profile["drops"]
                for roll in drop["rolls"]
                if roll.get("source") == "Spawn" and roll.get("chance_percent") is not None
            )
            for profile in mob["drop_profiles"]
        ] or [[]]
        ours = next((rolls for rolls in profiles if rolls == api_drops), profiles[0])
        report.check("mobs", "spawn drops (item, chance)", slug, ours, api_drops)


def direct_damage(skill):
    low = high = 0
    found = False
    for effect in skill["effects"]:
        for component in effect["components"]:
            if isinstance(component, dict) and "DirectDamage" in component:
                amount = component["DirectDamage"]["amount"]
                if "Fixed" in amount:
                    low += amount["Fixed"]
                    high += amount["Fixed"]
                else:
                    low += amount["Range"]["min"]
                    high += amount["Range"]["max"]
                found = True
    return [low, high] if found else None


def compare_skills(report):
    official = api("skills")
    if official is None:
        return
    for skill in load("skills"):
        record = official.get(slug_id(skill["slug"]))
        if record is None:
            report.missing["skills"].append(skill["slug"])
            continue
        slug = skill["slug"]
        report.check("skills", "rank", slug, skill["rank"], record["r"])
        report.check("skills", "level_requirement", slug, skill["level_requirement"] or 0, record["lr"])
        report.check("skills", "cast_time_s", slug, round(skill["cast_time"] or 0.0, 3), round(record["ct"] / 1000, 3))
        report.check("skills", "cooldown_s", slug, seconds(skill["cooldown"]), round(record["cdl"] / 1000, 3))
        report.check("skills", "duration_s", slug, seconds(skill["duration"]), round(record["d"] / 1000, 3))
        report.check("skills", "energy_cost", slug, skill["energy_cost"] or 0, record["ec"])
        requirements = json.loads(record["sr"] or "{}")
        theirs = {ATTRIBUTE_KEYS[k]: v for k, v in requirements.items() if k in ATTRIBUTE_KEYS}
        ours = {r["attribute"].lower(): r["amount"] for r in skill["attribute_requirements"] if r.get("amount") is not None}
        report.check("skills", "attribute_requirements", slug, ours, theirs)
        api_damage = [
            [effect["at"]["mn"], effect["at"]["mx"]]
            for effect in record.get("ses") or []
            if effect.get("ty") == 4 and "mn" in effect.get("at", {})
        ]
        if api_damage or direct_damage(skill):
            total = [sum(d[0] for d in api_damage), sum(d[1] for d in api_damage)] if api_damage else None
            report.check("skills", "direct_damage", slug, direct_damage(skill), total)


def compare_items(report):
    official = api("items")
    if official is None:
        return
    for item in load("items"):
        record = official.get(slug_id(item["slug"]))
        if record is None:
            report.missing["items"].append(item["slug"])
            continue
        slug = item["slug"]
        report.check("items", "level_requirement", slug, (item.get("requirements") or {}).get("level") or 0, record.get("lr") or 0)
        if item.get("sellable_to_shops"):
            # vbp = vendor buy price: what a shop pays the player (vsp is what it charges).
            report.check("items", "shop_price vs api vbp", slug, item.get("shop_price"), record.get("vbp"))


def main():
    report = Report()
    compare_mobs(report)
    compare_skills(report)
    compare_items(report)
    summary = []
    for key in sorted(report.checked):
        kind, field = key
        bad = report.mismatches.get(key, [])
        summary.append({"kind": kind, "field": field, "checked": report.checked[key], "mismatched": len(bad), "examples": bad[:5]})
    output = {
        "summary": summary,
        "missing_from_api": {k: v for k, v in report.missing.items()},
        "mismatches": {f"{k}.{f}": v for (k, f), v in report.mismatches.items()},
    }
    (CACHE / "comparison.json").write_text(json.dumps(output, indent=1, ensure_ascii=False))
    for kind, slugs in report.missing.items():
        print(f"{kind}: {len(slugs)} snapshot records missing from the API")
    for row in summary:
        print(f"{row['kind']:<7} {row['field']:<30} {row['mismatched']:>5} / {row['checked']:<5} mismatched")
        for example in row["examples"][:2]:
            print(f"          e.g. {example['slug']}: ours={json.dumps(example['ours'])[:90]} api={json.dumps(example['api'])[:90]}")


if __name__ == "__main__":
    main()
