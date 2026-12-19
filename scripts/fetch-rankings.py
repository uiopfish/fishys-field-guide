#!/usr/bin/env python3
"""Snapshot guilds and the top 500 players from the public FO2 game API.

Source: https://fantasyonline2.com/dev/api-docs (spec at /swagger.json). The three
endpoints used here need no API key:
- GET /api/public/guild/leaderboard      top 10 guilds by level (cached by the server)
- GET /api/public/character/leaderboard  top 500 characters (cached by the server)
- GET /api/public/guild/snapshot?name=   one guild's details and members (NOT cached:
                                         every call is a live game-database query)

No endpoint lists every guild, so guild names are collected over time: the top 10,
every guild named in the Guild Warfare state, every guild already in
data/rankings.json, and the hand-kept names in data/guild-seeds.json. A guild stays
known until its snapshot answers 404 (disbanded or renamed).

Politeness (the only rule given is "don't hammer it"):
- one request every REQUEST_INTERVAL_SECONDS, never in parallel,
- at most MAX_GUILDS snapshots per run,
- repeated failures stop the run, and a guild whose snapshot fails keeps its
  previous data instead of being retried in a loop.

The website never calls the API: it reads the data/rankings.json this writes.

Usage: scripts/fetch-rankings.py [--write]
  --write  replace data/rankings.json (otherwise only report what was fetched)
"""

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://fantasyonline2.com/api/public"
REQUEST_INTERVAL_SECONDS = 3.0
MAX_GUILDS = 150
MAX_CONSECUTIVE_FAILURES = 3
USER_AGENT = "fishys-field-guide-rankings (daily, throttled)"
ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "data" / "rankings.json"
SEEDS = ROOT / "data" / "guild-seeds.json"
GUILD_NAME = re.compile(r"^[A-Za-z0-9 ]{4,18}$")
# Character sprites are layer names joined by "_" with "!n" draw-order marks, e.g.
# "body-1_eyes-standard-blue_hair-clean_..."; the site passes them to the game's art server.
SPRITE = re.compile(r"^[a-z0-9!_-]{1,600}$")

_last_request = 0.0


class NotFound(Exception):
    pass


def get(path):
    global _last_request
    wait = REQUEST_INTERVAL_SECONDS - (time.monotonic() - _last_request)
    if wait > 0:
        time.sleep(wait)
    request = urllib.request.Request(f"{API}{path}", headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    _last_request = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        if error.code == 404:
            raise NotFound(path) from error
        raise


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def load_json(path, default):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return default


def guild_key(name):
    return " ".join(name.split()).lower()


def normalize_guild(snapshot, fetched_at):
    members = [
        {
            "name": member.get("Name"),
            "level": member.get("Level"),
            "rebirth": member.get("Rebirth") or 0,
            "sprite": member["Sprite"] if SPRITE.match(member.get("Sprite") or "") else None,
            "rank": member.get("GuildRank"),
            "warfare_xp": member.get("GuildWarfareXP") or 0,
            "last_updated": member.get("LastUpdated"),
        }
        for member in snapshot.get("members") or []
        if member.get("Name")
    ]
    members.sort(key=lambda m: (-(m["rank"] or 0), -(m["rebirth"] or 0), -(m["level"] or 0), m["name"].lower()))
    return {
        "name": snapshot["name"],
        "level": snapshot.get("level"),
        "total_donations": snapshot.get("totalDonations"),
        "member_count": snapshot.get("numMembers", len(members)),
        "approved": snapshot.get("approved"),
        "fetched_at": fetched_at,
        "members": members,
    }


def warfare_guild_names(warfare):
    for zone in warfare or []:
        if zone.get("ControllingGuild"):
            yield zone["ControllingGuild"]
        yield from zone.get("TopGuilds") or []


def main(arguments):
    write = "--write" in arguments
    previous = load_json(OUTPUT, {})
    previous_guilds = {guild_key(g["name"]): g for g in previous.get("guilds", [])}
    seeds = load_json(SEEDS, {}).get("guilds", [])

    top_guilds = get("/guild/leaderboard")
    players = get("/character/leaderboard")
    print(f"guild leaderboard: {len(top_guilds)} guilds; character leaderboard: {len(players)} players")

    # Discovery queue: leaderboard first, then everything already known.
    queue, seen = [], set()

    def enqueue(name, why):
        if not name or not GUILD_NAME.match(name.strip()):
            if name:
                print(f"  skipped invalid guild name {name!r} ({why})")
            return
        key = guild_key(name)
        if key not in seen:
            seen.add(key)
            queue.append(name.strip())

    for entry in top_guilds:
        enqueue(entry.get("Name"), "leaderboard")
    for name in seeds:
        enqueue(name, "seed list")
    for guild in previous_guilds.values():
        enqueue(guild["name"], "previous snapshot")

    guilds, warfare, failures, dropped = {}, None, 0, []
    index = 0
    while index < len(queue) and index < MAX_GUILDS:
        name = queue[index]
        index += 1
        try:
            snapshot = get(f"/guild/snapshot?name={urllib.parse.quote(name)}")
            failures = 0
        except NotFound:
            dropped.append(name)
            print(f"  {name}: not found, dropped")
            continue
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
            failures += 1
            print(f"  {name}: failed ({error}); keeping previous data")
            if guild_key(name) in previous_guilds:
                guilds[guild_key(name)] = previous_guilds[guild_key(name)]
            if failures >= MAX_CONSECUTIVE_FAILURES:
                print(f"{failures} failures in a row; stopping this run")
                break
            continue
        guild = normalize_guild(snapshot, now_iso())
        guilds[guild_key(guild["name"])] = guild
        if snapshot.get("warfare"):
            warfare = snapshot["warfare"]
        for other in warfare_guild_names(snapshot.get("warfare")):
            enqueue(other, f"Guild Warfare, seen via {name}")
        print(f"  {guild['name']}: level {guild['level']}, {len(guild['members'])} members")

    # Anything not reached this run (cap or early stop) keeps its previous data.
    for name in queue[index:]:
        key = guild_key(name)
        if key in previous_guilds and key not in guilds:
            guilds[key] = previous_guilds[key]

    if not guilds and previous_guilds:
        sys.exit("no guild snapshot succeeded; leaving data/rankings.json unchanged")

    top_names = [entry.get("Name") for entry in top_guilds]
    result = {
        "source": "https://fantasyonline2.com/dev/api-docs",
        "fetched_at": now_iso(),
        "top_guilds": top_names,
        "guilds": sorted(guilds.values(), key=lambda g: (-(g["level"] or 0), g["name"].lower())),
        "players": [
            {
                "rank": position,
                "name": player.get("Name"),
                "rebirth": player.get("Rebirth") or 0,
                "level": player.get("Level"),
                "achievement_points": player.get("TotalAchievementPoints"),
            }
            for position, player in enumerate(players, start=1)
        ],
        "warfare": [
            {
                "zone": zone.get("ZoneKey"),
                "active": bool(zone.get("IsActive")),
                "phase": zone.get("Phase"),
                "phase_ends_at": zone.get("PhaseEndsAt"),
                "controlling_guild": zone.get("ControllingGuild"),
                "top_guilds": zone.get("TopGuilds") or [],
            }
            for zone in warfare
        ] if warfare else previous.get("warfare", []),
    }
    member_total = sum(len(g["members"]) for g in result["guilds"])
    print(f"{len(result['guilds'])} guilds ({member_total} members), {len(result['players'])} players"
          + (f"; dropped: {', '.join(dropped)}" if dropped else ""))
    if write:
        OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"wrote {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main(sys.argv[1:])
