#!/usr/bin/env python3
"""Build data/zones.json: zones, their maps, mob spawn areas, NPCs, shops, and quests.

Sources (all cached under data/official-api/, which git ignores):
- the official data API: /zones?ids=... and /npcs?zoneIds=... (one batched
  request each; NPC records carry no zone id),
- the player database: its /zones index, each zone's /map page (which names the
  zone's map image and marker SVG), and that SVG. The SVG holds the mob spawn
  areas (rectangles linked to /mobs/<slug>) and the NPC markers (linked to
  /npcs/<slug>-<id>), which is how NPCs are placed in zones,
- the player database's recipe browser index (one JSON file listing all 735
  reachable recipes with their crafting stations), which gives crafter NPCs
  (those with a crafting table, `ct`) their recipes,
- the official API's /items?ids=... for the recipe ingredients (one batched
  request), for their stack sizes: a stackable ingredient is consumed in full stacks.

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


def faction_ranks():
    """Faction id -> (name, [(points, rank name), ...]) from the faction achievements."""
    data = json.loads((ROOT / "data" / "achievements.json").read_text())
    ranks = {}
    for achievement in data["achievements"]:
        if achievement.get("category") != "factions" or achievement.get("faction_id") is None:
            continue
        name = achievement["faction"]
        rank = achievement["name"][len(name):].strip() if achievement["name"].startswith(name) else achievement["name"]
        entry = ranks.setdefault(achievement["faction_id"], (name, []))
        entry[1].append((achievement["target"], rank))
    for _, steps in ranks.values():
        steps.sort()
    return ranks


FACTION_RANKS = None


def faction_requirement(row):
    """{"faction", "rank", "points"} for shop items gated on faction standing."""
    global FACTION_RANKS
    requirement = row.get("sr")
    if not isinstance(requirement, dict) or requirement.get("fid") is None:
        return None
    if FACTION_RANKS is None:
        FACTION_RANKS = faction_ranks()
    name, steps = FACTION_RANKS.get(requirement["fid"], (None, []))
    points = requirement.get("fxp") or 0
    rank = next((title for target, title in steps if target == points), None)
    return {"faction": name, "rank": rank, "points": points}


# vsc: 0 coins, 1 gems (lockpicks, battle passes), 2 the Guild Shop's currency.
SHOP_CURRENCIES = {0: "gold", 1: "gems", 2: "guild"}


def shop_entry(row, items):
    item = items.get(row["id"])
    return {
        "item_id": row["id"],
        "item_slug": item["slug"] if item else None,
        "name": (item or {}).get("name") or english(row, "n") or row.get("sfn"),
        # vsp is what the shop charges, vbp what it pays; vsc/vbc name a non-gold currency.
        "buy_price": row.get("vsp"),
        "buy_currency": SHOP_CURRENCIES.get(row.get("vsc") or 0, "special"),
        "sell_price": None if row.get("vbc") else row.get("vbp"),
        "faction_requirement": faction_requirement(row),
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


def words(text):
    """Lower-case words, punctuation dropped, for matching recipe search text."""
    return re.sub(r"[^a-z0-9]+", " ", (text or "").lower().replace("’", "").replace("'", "")).split()


def name_index(items):
    """Item word-tuple -> slug, or None when several items share the name."""
    index = {}
    for record in items.values():
        key = tuple(words(record["name"]))
        index[key] = None if key in index and index[key] != record["slug"] else record["slug"]
    return index


# (recipe href, ingredient words) -> item slug, for names several items share.
RESOLVED = {}


def parse_ingredients(row, names):
    """Ingredients, and how many item instances of each, from a recipe's search text.

    The text is "<result> <crafting type> <stations> <zones> <ingredients> <types...>",
    where each ingredient is named once per item instance the recipe consumes
    (Dragon Book: "blank page blank page sapphire" is 2 Blank Page + 1 Sapphire).
    Names are matched greedily against item names. Returns None when the
    expected number of ingredient types cannot be matched.
    """
    tokens = words(row["search"])
    facets = row["facets"]
    prefix = words(" ".join([row["title"], facets["craft"], *facets["station"], *facets["stationZone"]]))
    if tokens[:len(prefix)] != prefix:
        return None
    rest = tokens[len(prefix):]
    wanted = int(re.match(r"\d+", facets["ingredientKinds"]).group(0))
    longest = max(len(key) for key in names)
    found = {}
    while rest:
        key = next((tuple(rest[:size]) for size in range(min(longest, len(rest)), 0, -1) if tuple(rest[:size]) in names), None)
        if key is None or (key not in found and len(found) == wanted):
            break
        entry = found.setdefault(key, {"item_slug": names[key] or RESOLVED.get((row["href"], key)), "words": key, "instances": 0})
        entry["instances"] += 1
        rest = rest[len(key):]
    return list(found.values()) if len(found) == wanted else None


def ingredient_entry(ingredient, items_by_slug, candidates, stacks):
    """Name, link, and amount: one item per instance, or a full stack of a stackable item."""
    slugs = [ingredient["item_slug"]] if ingredient["item_slug"] else candidates.get(ingredient["words"], [])
    sizes = {stacks.get(int(slug.rsplit("-", 1)[1])) for slug in slugs}
    stack = sizes.pop() if len(sizes) == 1 else None
    instances = ingredient["instances"]
    return {
        "name": items_by_slug[slugs[0]]["name"] if slugs else " ".join(ingredient["words"]).title(),
        "item_slug": ingredient["item_slug"],
        "instances": instances,
        "stack_size": stack if stack and stack > 1 else None,
        "quantity": instances * stack if stack and stack > 1 else (instances if stack is not None else None),
    }


def recipe_entry(row, names, items_by_slug, candidates, stacks):
    ingredients = parse_ingredients(row, names)
    # Conversion recipes are titled "<item> and <item> Outfit" and yield both.
    parts = [row["title"]] if tuple(words(row["title"])) in names else row["title"].split(" and ")
    if not all(tuple(words(part)) in names for part in parts):
        parts = [row["title"]]
    sort = row["sort"]
    return {
        "name": row["title"],
        "results": [{"name": part, "item_slug": names.get(tuple(words(part)))} for part in parts],
        "icon_url": row.get("iconUrl"),
        # The index counts every created item; conversion recipes make one of each result.
        "quantity": max(1, (sort.get("outputQuantity") or 1) // len(parts)),
        "cost": sort.get("cost"),
        "minutes": sort.get("time"),
        "finish_gems": sort.get("finishCost"),
        "ingredients": None if ingredients is None else [ingredient_entry(i, items_by_slug, candidates, stacks) for i in ingredients],
        "url": f"{DB}{row['href']}",
    }


def crafting_entry(npc, zone_name, recipes):
    """The recipes crafted at this NPC: rows naming it as a station in this zone."""
    if npc.get("ct") is None:
        return None
    name, zone = " ".join(words(english(npc, "n"))), " ".join(words(zone_name))
    rows = [recipe for recipe, stations, zones in recipes if name in stations and zone in zones]
    return {"type": rows[0]["craft_type"] if rows else None, "recipes": [{k: v for k, v in row.items() if k != "craft_type"} for row in rows]}


def npc_entry(npc, height, items, mobs, zone_name, recipes):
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
        "crafting": crafting_entry(npc, zone_name, recipes),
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
    recipe_page = cached(CACHE / "db" / "recipes-index.html", lambda: get(f"{DB}/recipes", parse_json=False), refresh)
    index_url = re.search(r'indexUrl\\?":\\?"(/directory-data/[^"\\]+)', recipe_page).group(1)
    recipe_rows = json.loads(cached(CACHE / "db" / "recipes-directory.json", lambda: get(f"{DB}{index_url}"), refresh))["rows"]
    names = name_index(items)
    items_by_slug = {record["slug"]: record for record in items.values()}
    candidates, resolved = {}, RESOLVED
    for record in items.values():
        candidates.setdefault(tuple(words(record["name"])), []).append(record["slug"])
    # Stack sizes (API `ss`, 0 when an item does not stack) for every ingredient,
    # in one batched request.
    ingredient_ids = sorted({
        int(slug.rsplit("-", 1)[1])
        for row in recipe_rows
        for ingredient in parse_ingredients(row, names) or []
        for slug in ([ingredient["item_slug"]] if ingredient["item_slug"] else candidates.get(ingredient["words"], []))
    })
    # Where an ingredient's name is shared by several items, the recipe's own page
    # links the right one; only those few pages are fetched (and cached).
    for row in recipe_rows:
        ingredients = parse_ingredients(row, names) or []
        if all(ingredient["item_slug"] for ingredient in ingredients):
            continue
        page = cached(CACHE / "db" / "recipes" / f"{row['href'].rsplit('/', 1)[1]}.html", lambda: get(f"{DB}{row['href']}", parse_json=False), refresh)
        linked = set(re.findall(r'href="/items/([a-z0-9-]+)["#?]', page))
        for ingredient in ingredients:
            if not ingredient["item_slug"]:
                matches = [slug for slug in candidates.get(ingredient["words"], []) if slug in linked]
                if len(matches) == 1:
                    resolved[(row["href"], ingredient["words"])] = matches[0]
    stack_records = json.loads(cached(CACHE / "recipe-ingredient-items.json", lambda: get(f"{API}/items?ids={','.join(map(str, ingredient_ids))}"), refresh))
    stacks = {record["id"]: record.get("ss") or 0 for record in stack_records}
    print(f"  stack sizes for {len(stacks)} of {len(ingredient_ids)} ingredient items", flush=True)
    recipes = []
    for row in recipe_rows:
        entry = recipe_entry(row, names, items_by_slug, candidates, stacks)
        entry["craft_type"] = row["facets"]["craft"]
        recipes.append((entry, {" ".join(words(x)) for x in row["facets"]["station"]}, {" ".join(words(x)) for x in row["facets"]["stationZone"]}))
    parsed = sum(entry["ingredients"] is not None for entry, _, _ in recipes)
    print(f"  {len(recipes)} recipes, ingredients parsed for {parsed}", flush=True)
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
        zone_npcs = [npc_entry(npcs[i], height, items, mobs, name, recipes) for i in sorted(npc_ids) if i in npcs]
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
        "source": f"{API} (zones, NPCs) and {DB} (maps, spawn areas, recipes)",
        "coordinates": "map-image pixels, origin top-left",
        "zones": output,
    }, ensure_ascii=False, indent=1) + "\n")
    print(f"wrote {OUTPUT.relative_to(ROOT)}: {len(output)} zones, {len(placed)} NPCs placed "
          f"({unplaced} API NPCs not shown on any zone map); {requests_made} requests made", flush=True)


if __name__ == "__main__":
    main()
