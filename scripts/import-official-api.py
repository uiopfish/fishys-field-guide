#!/usr/bin/env python3
"""Import items, skills, and mobs from the official FO2 data API.

The API (https://data.fantasyonline2.com/api) only answers id-batch queries, so
records are discovered by asking for id ranges in batches. Politeness rules
(the only restriction given is "don't hammer it"):
- ids are requested BATCH_SIZE at a time, one request every REQUEST_INTERVAL_SECONDS,
- a range is probed until EMPTY_BATCHES_TO_STOP consecutive batches come back empty,
- raw responses are cached under data/official-api/ (gitignored); --offline reuses them.

The records are converted into the same normalized JSON the app already reads
(data/items.json, data/skills.json, data/mobs.json). Slugs follow the player
database rule (lowercase English name, punctuation dropped, spaces to dashes,
then -<id>), so existing build links and saved builds keep working.

Usage: scripts/import-official-api.py [--offline] [--write] [kinds...]
  kinds: items skills mobs (default: all)
  --offline  convert the cached responses without any network request
  --write    replace data/<kind>.json (otherwise only report what would change)
"""

import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://data.fantasyonline2.com/api"
BATCH_SIZE = 100
REQUEST_INTERVAL_SECONDS = 1.5
EMPTY_BATCHES_TO_STOP = 5
USER_AGENT = "fo2-dps-data-import (batched, cached)"
ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "official-api"
KINDS = ("items", "skills", "mobs")
# Item ids come in separate blocks (1-3330, 21478+, 22000+ when this was written);
# each block is probed from its start until it runs dry.
ID_BLOCKS = {"items": (1, 21400, 22000), "skills": (1,), "mobs": (1,)}

# Internal records the game keeps but players never see: developer test gear
# (the level-0 "Quest Tester" weapon would dominate every build), unused
# resources, and the bare auto-attack skill.
EXCLUDED_IDS = {
    "items": {38, 39, 703, 1412},  # Skull (UNUSED), Bone Fragments (UNUSED), The Quest Tester, Dev Skill
    "skills": {1},                 # Attack
    "mobs": set(),
}

_last_request = 0.0


# ---------------------------------------------------------------- fetching

def get(url):
    global _last_request
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(3):
        wait = REQUEST_INTERVAL_SECONDS - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
        except urllib.error.URLError:
            if attempt == 2:
                raise
        time.sleep(10 * (attempt + 1))
    raise RuntimeError("unreachable")


def fetch(kind):
    records = {}
    starts = ID_BLOCKS[kind]
    for index, start in enumerate(starts):
        limit = starts[index + 1] if index + 1 < len(starts) else None
        first, empty = start, 0
        while empty < EMPTY_BATCHES_TO_STOP and (limit is None or first < limit):
            ids = range(first, first + BATCH_SIZE if limit is None else min(first + BATCH_SIZE, limit))
            batch = get(f"{API}/{kind}?ids={','.join(map(str, ids))}")
            if not isinstance(batch, list):
                raise RuntimeError(f"{kind} ids {ids.start}-{ids.stop - 1}: unexpected response {str(batch)[:200]}")
            for record in batch:
                records[record["id"]] = record
            empty = 0 if batch else empty + 1
            first = ids.stop
        print(f"{kind}: block from {start} probed up to id {first - 1}", flush=True)
    if not records:
        raise RuntimeError(f"{kind}: the API returned no records")
    CACHE.mkdir(parents=True, exist_ok=True)
    ordered = sorted(records.values(), key=lambda record: record["id"])
    (CACHE / f"{kind}.json").write_text(json.dumps(ordered, ensure_ascii=False))
    return ordered


def cached(kind):
    path = CACHE / f"{kind}.json"
    if not path.exists():
        sys.exit(f"{path} is missing; run without --offline first")
    return json.loads(path.read_text())


# ---------------------------------------------------------------- helpers

def english(record):
    return (record.get("t") or {}).get("en") or {}


def name_of(record):
    return (english(record).get("n") or "").strip()


def slugify(name, record_id):
    slug = re.sub(r"[^a-z0-9 \-]", "", name.strip().lower())
    return f"{re.sub(r'\s', '-', slug)}-{record_id}"


def flatten(text):
    """The player database showed descriptions with line breaks collapsed."""
    return re.sub(r"\s+", " ", text or "").strip()


def number(value):
    return f"{value:,}"


def amount(low, high):
    return {"Fixed": low} if low == high else {"Range": {"min": low, "max": high}}


def amount_text(low, high):
    return number(low) if low == high else f"{number(low)}–{number(high)}"


def seconds_text(milliseconds):
    if milliseconds < 1000:
        return f"{milliseconds} ms"
    seconds = milliseconds / 1000
    for unit, size in (("minute", 60), ("second", 1)):
        if seconds >= size and (unit == "second" or seconds % size == 0):
            value = seconds / size
            value = int(value) if value == int(value) else value
            return f"{value} {unit}{'' if value == 1 else 's'}"
    raise ValueError(milliseconds)


def requirement_amount(value):
    return value if isinstance(value, int) and value > 0 else None


# ---------------------------------------------------------------- items

ITEM_TYPES = {
    (0, 0): "Junk", (1, 0): "Bag",
    (2, 1): "One-Hand Sword", (2, 2): "Bow", (2, 3): "Wand", (2, 4): "Axe", (2, 5): "Two-Hand Hammer",
    (2, 6): "Two-Hand Staff", (2, 7): "Mining Tool", (2, 8): "Unlocking Tool", (2, 9): "Two-Hand Sword",
    (2, 10): "Two-Hand Axe", (2, 11): "Wood Cutting Tool", (2, 12): "Spear", (2, 13): "Mace",
    (2, 14): "One-Hand Hammer",
    (3, 0): "Head", (3, 1): "Trinket", (3, 2): "Face", (3, 4): "Back", (3, 5): "Relic", (3, 6): "Shoulders",
    (3, 7): "Mount", (3, 8): "Chest", (3, 10): "Legs", (3, 12): "Ring", (3, 13): "Faction", (3, 15): "Guild",
    (3, 17): "Off-Hand",
    (5, 0): "Resource",
    (6, 0): "Outfit Head", (6, 1): "Outfit Chest", (6, 2): "Outfit Face", (6, 3): "Outfit Legs",
    (6, 4): "Outfit Back", (6, 6): "Outfit Shoulders", (6, 8): "Outfit Fight Line", (6, 9): "Outfit Mount",
    (6, 16): "Outfit Main Hand", (6, 17): "Outfit Off-Hand",
}
ITEM_CATEGORIES = {4: "Consumable", 7: "Implant", 8: "Fishing Gear", 9: "Housing"}
IMPLANT_SLOTS = {1: "brain", 2: "heart", 3: "left-arm", 4: "right-arm", 5: "left-leg", 6: "right-leg"}
ITEM_STATS = {
    "armor": "arm", "stamina": "sta", "strength": "str", "agility": "agi", "intellect": "int",
    "attack_power": "atkp", "crit": "crit", "damage": "edmg", "cast_time_reduction": "ctr",
    "max_health": "mh", "max_energy": "me", "health_regen": "hr", "energy_regen": "er",
}
REQUIREMENT_STATS = {"stamina": "sta", "strength": "str", "agility": "agi", "intellect": "int"}
# Rod region bit flags, listed in tooltip order.
FISHING_REGION_BITS = (
    ("Freshwater", 1), ("Ocean", 2), ("Deep Sea", 4), ("Lava", 8), ("Infested", 16), ("Frozen", 32),
    ("Harvest", 64), ("Fishmas", 128),
)
BAIT_TAG = re.compile(r"\[([A-Z ]+) BAIT\]")
ART = "https://art.fantasyonline2.com/textures/icons/items/{}-icon.png"


def item_type(record):
    key = (record["ty"], record["st"])
    if key in ITEM_TYPES:
        return ITEM_TYPES[key]
    if record["ty"] in ITEM_CATEGORIES:
        return ITEM_CATEGORIES[record["ty"]]
    raise ValueError(f"item {record['id']}: unknown type code {key}")


def convert_item(record):
    stats = record.get("sta") or {}
    requirements = record.get("sr") or {}
    if not isinstance(requirements, dict):
        requirements = {}
    kind = item_type(record)
    description = english(record).get("d") or ""
    fishing = None
    if kind == "Fishing Gear":
        fishing = {}
        for key, source in (("power", "fp"), ("line_strength", "ls")):
            if stats.get(source):
                fishing[key] = stats[source]
        if requirements.get("fl"):
            fishing["level"] = requirements["fl"]
        regions = [name for name, bit in FISHING_REGION_BITS if (stats.get("fr") or 0) & bit]
        if regions:
            fishing["regions"] = regions
        tag = BAIT_TAG.search(description)
        if tag:
            fishing["bait_region"] = tag.group(1).title()
    progression = requirements.get("rb") or 0
    shop_price = record.get("vbp") or 0
    attack_speed = stats.get("atks")
    item = {
        "name": name_of(record),
        "slug": slugify(name_of(record), record["id"]),
        "item_type": kind,
        "description": flatten(description) or None,
        "image_url": ART.format(re.sub(r"^housing-", "", record["sfn"])) if record.get("sfn") else None,
        "implant_slot": IMPLANT_SLOTS[record["st"]] if kind == "Implant" else None,
        "damage_min": stats.get("mnd") if attack_speed else None,
        "damage_max": stats.get("mxd") if attack_speed else None,
        "attack_speed": attack_speed / 1000 if attack_speed else None,
        "stats": {key: stats.get(source) or None for key, source in ITEM_STATS.items()},
        "requirements": {
            "level": record.get("lr") or None,
            **{key: requirement_amount(requirements.get(source)) for key, source in REQUIREMENT_STATS.items()},
            "faction_notoriety": requirement_amount(requirements.get("fxp")),
            "guild_level": requirement_amount(requirements.get("gl")),
        },
        "market_price": record.get("mmp") or None,
        "recently_sold_price": record.get("mrsf") or None,
        "shop_price": shop_price if shop_price and not record.get("vbc") else None,
        "sellable_to_shops": bool(shop_price) and not record.get("vbc"),
        "rebirth": progression == 1,
        "ascension": progression == 2,
    }
    if fishing:
        item["fishing"] = fishing
    item["unparsed_tooltip_lines"] = []
    return item


# ---------------------------------------------------------------- skills

SKILL_STATS = {
    "arm": "Armor", "atkp": "Attack power", "atks": "Attack speed", "crit": "Crit", "agi": "Agility",
    "str": "Strength", "int": "Intellect", "sta": "Stamina", "spd": "Move speed", "mh": "Max health",
    "da": "Damage absorption",
}
# Timed-effect keys that carry no player-facing stat: periodic fields, pet/morph
# models, the pet "follow" flag, and the morph model scale.
SKILL_IGNORED_KEYS = {"t", "ty", "v", "v0", "v1", "pet", "morph", "pfa", "sx", "sy"}
ATTRIBUTE_NAMES = {"agi": "Agility", "int": "Intellect", "sta": "Stamina", "str": "Strength"}
PROGRESSION = {1: "Rebirth", 2: "Ascension"}


def is_beneficial(component):
    if "Periodic" in component:
        return component["Periodic"]["direction"] == "Gain"
    modifier = component["TimedStatModifier"]
    # Attack speed is the time between attacks, so lower is better.
    return modifier["value"] < 0 if modifier["stat"] == "Attack speed" else modifier["value"] > 0


def timed_effect_type(components):
    """Pet and morph effects first; then Buff if anything helps, else Debuff (Burn, Root)."""
    if "Pet" in components:
        return "Pet"
    if "Morph" in components:
        return "Morph"
    return "Buff" if any(is_beneficial(component) for component in components) else "Debuff"


def merge_drawbacks(effects):
    """A buff's drawback (Trade Off's armor loss) is part of the buff, not a debuff."""
    if any(effect["effect_type"] == "Buff" for effect in effects):
        for effect in effects:
            if effect["effect_type"] == "Debuff":
                effect["effect_type"] = "Buff"
    return effects


def timed_effect(attributes, record_id):
    unknown = set(attributes) - set(SKILL_STATS) - SKILL_IGNORED_KEYS
    if unknown:
        raise ValueError(f"skill {record_id}: unknown timed-effect keys {sorted(unknown)}")
    parts, components = [], []
    for key, stat in sorted(((k, SKILL_STATS[k]) for k in attributes if k in SKILL_STATS), key=lambda p: p[1]):
        value = attributes[key]
        sign = "+" if value > 0 else ""
        parts.append(f"{stat} {sign}{number(value)}")
        components.append({"TimedStatModifier": {"stat": stat, "value": value}})
    if "t" in attributes:
        interval = attributes["t"] // 1000
        if attributes.get("ty") == 0:
            first = second = attributes["v"]
            resource, gained, lost = "Energy", "energy gained", "energy lost"
        elif attributes.get("ty") == 1:
            first, second = attributes["v0"], attributes["v1"]
            resource, gained, lost = "Health", "health restored", "health lost"
        else:
            raise ValueError(f"skill {record_id}: unknown periodic resource {attributes.get('ty')}")
        if (first < 0) != (second < 0):
            raise ValueError(f"skill {record_id}: periodic range crosses zero")
        direction = "Loss" if first < 0 else "Gain"
        low, high = sorted((abs(first), abs(second)))
        verb = lost if direction == "Loss" else gained
        parts.append(f"{amount_text(low, high)} {verb} every {interval} seconds")
        components.append({"Periodic": {"resource": resource, "direction": direction,
                                        "amount": amount(low, high), "interval_seconds": interval}})
    # Rage and Ruse have no morph model but resize the caster (sx/sy); the
    # player database listed them as morphs, and saved builds use that role.
    if "morph" in attributes or "sx" in attributes or "sy" in attributes:
        parts.append("Morph effect")
        components.append("Morph")
    if "pet" in attributes:
        parts.append("Pet effect")
        components.append("Pet")
    return {"effect_type": timed_effect_type(components), "details": " · ".join(parts), "components": components}


def skill_effect(effect, record_id):
    attributes = effect.get("at") or {}
    kind = effect["ty"]
    if kind == 2:
        return timed_effect(attributes, record_id)
    if kind == 4:
        low, high = attributes["mn"], attributes["mx"]
        return {"effect_type": "Instant damage", "details": f"{amount_text(low, high)} damage",
                "components": [{"DirectDamage": {"amount": amount(low, high)}}]}
    if kind == 0 and attributes["mn"] < 0:
        low, high = sorted((-attributes["mn"], -attributes["mx"]))
        return {"effect_type": "Health loss", "details": f"{amount_text(low, high)} health",
                "components": [{"HealthLoss": {"amount": amount(low, high)}}]}
    if kind == 0:
        low, high = attributes["mn"], attributes["mx"]
        return {"effect_type": "Healing", "details": f"{amount_text(low, high)} health",
                "components": [{"DirectHeal": {"amount": amount(low, high)}}]}
    if kind == 5:
        return {"effect_type": "Teleport", "details": "Teleports the caster.", "components": ["Teleport"]}
    if kind == 6:
        multiplier = attributes["hdmg"]
        return {"effect_type": "Threat",
                "details": f"Generates {multiplier}× threat from the current damage roll.",
                "components": [{"ThreatMultiplier": {"multiplier": multiplier}}]}
    if kind == 7:
        text = f"Transfers {number(attributes['et'])} energy."
        return {"effect_type": "Energy transfer", "details": text, "components": [{"Unknown": {"text": text}}]}
    raise ValueError(f"skill {record_id}: unknown effect type {kind}")


def convert_skill(record):
    requirements = json.loads(record.get("sr") or "{}")
    attribute_requirements = []
    for key, value in requirements.items():
        if key in ATTRIBUTE_NAMES:
            attribute_requirements.append({"attribute": ATTRIBUTE_NAMES[key], "amount": value, "value": number(value)})
        elif key == "rb":
            attribute_requirements.append({"attribute": "Progression", "amount": None, "value": PROGRESSION[value]})
        else:
            raise ValueError(f"skill {record['id']}: unknown requirement {key}")
    attribute_requirements.sort(key=lambda requirement: requirement["attribute"])
    cast_ms, duration_ms, cooldown_ms = record["ct"], record["d"], record["cdl"]
    level = record.get("lr") or None
    quick_facts = [
        {"label": "Rank", "value": str(record["r"])},
        {"label": "Level requirement", "value": str(level)},
        {"label": "Base cast time", "value": seconds_text(cast_ms) if cast_ms else "Instant"},
        {"label": "Duration", "value": seconds_text(duration_ms) if duration_ms else "No timed duration"},
        {"label": "Cooldown", "value": seconds_text(cooldown_ms) if cooldown_ms else "None"},
        {"label": "Energy cost", "value": number(record["ec"]) if record["ec"] else "None"},
    ]
    effects = [skill_effect(effect, record["id"]) for effect in sorted(record.get("ses") or [], key=lambda e: e["id"])]
    merge_drawbacks(effects)
    return {
        "name": name_of(record),
        "slug": slugify(name_of(record), record["id"]),
        "rank": record["r"],
        "quick_facts": quick_facts,
        "level_requirement": level,
        "attribute_requirements": attribute_requirements,
        "cast_time": cast_ms / 1000,
        "duration": {"Seconds": duration_ms / 1000} if duration_ms else "NoTimedDuration",
        "cooldown": {"Seconds": cooldown_ms / 1000} if cooldown_ms else "None",
        "energy_cost": record["ec"] or None,
        "effects": effects,
    }


# ---------------------------------------------------------------- item sets

SET_STATS = {"arm": "Armor", "atkp": "Attack power", "crit": "Crit", "agi": "Agility", "int": "Intellect",
             "sta": "Stamina", "str": "Strength"}


def convert_item_sets(item_records):
    sets = {}
    for record in sorted(item_records, key=lambda r: r["id"]):
        info = record.get("s")
        if not info:
            continue
        set_id = info["sid"]
        name = (english(record).get("sn") or "").strip()
        entry = sets.setdefault(set_id, {"name": name, "bonuses": info["sb"], "pieces": []})
        if entry["bonuses"] != info["sb"]:
            raise ValueError(f"set {set_id}: pieces disagree about the set bonuses")
        item = convert_item(record)
        entry["pieces"].append({"name": item["name"], "slug": item["slug"],
                                # The set pages print piece types in sentence case ("Two-hand staff").
                                "item_type": item["item_type"][:1] + item["item_type"][1:].lower(),
                                "level_requirement": item["requirements"]["level"]})
    output = []
    for set_id, entry in sets.items():
        bonuses = []
        for pieces, stats in sorted(entry["bonuses"].items(), key=lambda pair: int(pair[0])):
            unknown = set(stats) - set(SET_STATS)
            if unknown:
                raise ValueError(f"set {set_id}: unknown bonus stats {sorted(unknown)}")
            effects = [{"stat": SET_STATS[key], "value": f"{'+' if value >= 0 else ''}{number(value)}"}
                       for key, value in stats.items()]
            bonuses.append({"required_pieces": int(pieces), "effects": sorted(effects, key=lambda e: e["stat"])})
        output.append({"name": entry["name"], "slug": slugify(entry["name"], set_id),
                       "bonus_rule": "Highest eligible tier only", "resource_tool_rule": "Set bonuses skipped",
                       "pieces": entry["pieces"], "bonuses": bonuses})
    return output


# ---------------------------------------------------------------- mobs

def seasonal_zone_hrefs():
    seasonal = json.loads((ROOT / "data" / "seasonal-mobs.json").read_text())
    return {zone["href"] for zone in seasonal["seasonal_zones"]}


def merge_mobs(mob_records, current):
    """Refresh combat stats of the mobs we already have; keep everything else.

    The API has no map spawn counts, zone or global drops, debuffs, or second
    locations, which Grinding needs, so those stay from the player database
    snapshot (re-collect them with `fo2-dps mobs`). Mobs in seasonal zones are
    left alone: their API stats are inflated whenever the season is rotated
    out, and scripts/refresh-seasonal-mobs.py vets them separately. Mobs that
    exist only in the API are reported, not added, because they have no
    location data.
    """
    api = {record["id"]: record for record in mob_records}
    seasonal = seasonal_zone_hrefs()
    known, changed = set(), []
    merged = []
    for mob in current:
        record_id = int(re.search(r"-(\d+)$", mob["slug"]).group(1))
        known.add(record_id)
        record = api.get(record_id)
        in_season_zone = any(location["zone"]["href"] in seasonal for location in mob.get("locations") or [])
        if record is None or in_season_zone:
            merged.append(mob)
            continue
        updated = dict(mob)
        updated["name"] = name_of(record)
        updated["level"] = record["l"]
        updated["health"] = record["h"]
        updated["faction_xp"] = record["fx"]
        attacks = record["as"] > 0 and record["mxd"] > 0
        if attacks:
            updated["attacks"] = True
            updated["attack_speed_ms"] = record["as"]
            updated["damage"] = {"min": record["mnd"], "max": record["mxd"]}
        if updated != mob:
            changed.append(mob["slug"])
        merged.append(updated)
    api_only = sorted((record_id, name_of(record)) for record_id, record in api.items() if record_id not in known)
    return merged, changed, api_only


# ---------------------------------------------------------------- main

def load_current(kind):
    data = json.loads((ROOT / "data" / f"{kind}.json").read_text())
    return data[kind] if isinstance(data, dict) else data


def summarize(kind, old, new):
    old_by_slug = {record["slug"]: record for record in old}
    new_by_slug = {record["slug"]: record for record in new}
    added = sorted(set(new_by_slug) - set(old_by_slug))
    removed = sorted(set(old_by_slug) - set(new_by_slug))
    changed = sorted(slug for slug in set(old_by_slug) & set(new_by_slug) if old_by_slug[slug] != new_by_slug[slug])
    print(f"{kind}: {len(new)} records, {len(added)} added, {len(removed)} removed, {len(changed)} changed")
    for label, slugs in (("added", added), ("removed", removed)):
        if slugs:
            print(f"  {label}: {', '.join(slugs[:25])}{' ...' if len(slugs) > 25 else ''}")


def write_json(path, records):
    # Same layout as the collector writes: sorted by slug, 2-space indent.
    records = sorted(records, key=lambda record: record["slug"])
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(records, indent=2, ensure_ascii=False))
    temporary.replace(path)


def main():
    arguments = sys.argv[1:]
    offline = "--offline" in arguments
    write = "--write" in arguments
    kinds = [argument for argument in arguments if not argument.startswith("--")] or list(KINDS)
    for kind in kinds:
        if kind not in KINDS:
            sys.exit(f"unknown kind {kind!r}; choose from {', '.join(KINDS)}")
    for kind in kinds:
        records = cached(kind) if offline else fetch(kind)
        records = [record for record in records if record["id"] not in EXCLUDED_IDS[kind]]
        current = load_current(kind)
        if kind == "items":
            converted = [convert_item(record) for record in records]
            summarize("items", current, converted)
            item_sets = convert_item_sets(records)
            summarize("item-sets", load_current("item-sets"), item_sets)
            outputs = {"items": converted, "item-sets": item_sets}
        elif kind == "skills":
            converted = [convert_skill(record) for record in records]
            summarize("skills", current, converted)
            outputs = {"skills": converted}
        else:
            converted, changed, api_only = merge_mobs(records, current)
            print(f"mobs: {len(converted)} records, {len(changed)} with refreshed combat stats")
            if api_only:
                print(f"  {len(api_only)} API-only mobs not added (no location data): "
                      + ", ".join(f"{name} ({record_id})" for record_id, name in api_only[:20])
                      + (" ..." if len(api_only) > 20 else ""))
            outputs = {"mobs": converted}
        if write:
            for name, data in outputs.items():
                write_json(ROOT / "data" / f"{name}.json", data)


if __name__ == "__main__":
    main()
