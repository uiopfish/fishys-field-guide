#!/usr/bin/env python3
"""Download the official FO2 data API records matching our snapshot ids.

Politeness rules (the only restriction given is "don't hammer it"):
- ids are requested in batches,
- at most one request every REQUEST_INTERVAL_SECONDS,
- every response is cached under data/official-api/ and reused on reruns,
- repeated failures stop the run instead of retrying in a loop.

Usage: scripts/fetch-official-api.py [mobs|skills|items ...]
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
USER_AGENT = "fo2-dps-data-check (batched, cached)"
ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "official-api"
KINDS = ("mobs", "skills", "items")

_last_request = 0.0


def snapshot_ids(kind):
    records = json.loads((ROOT / "data" / f"{kind}.json").read_text())
    if isinstance(records, dict):
        records = records[kind]
    ids = []
    for record in records:
        match = re.search(r"-(\d+)$", record["slug"])
        if match:
            ids.append(int(match.group(1)))
    return sorted(set(ids))


def get(url):
    global _last_request
    wait = REQUEST_INTERVAL_SECONDS - (time.monotonic() - _last_request)
    if wait > 0:
        time.sleep(wait)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(3):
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
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{kind}.json"
    cached = {record["id"]: record for record in json.loads(path.read_text())} if path.exists() else {}
    wanted = [i for i in snapshot_ids(kind) if i not in cached]
    batches = [wanted[i:i + BATCH_SIZE] for i in range(0, len(wanted), BATCH_SIZE)]
    print(f"{kind}: {len(cached)} cached, {len(wanted)} to fetch in {len(batches)} requests", flush=True)
    for number, batch in enumerate(batches, 1):
        records = get(f"{API}/{kind}?ids={','.join(map(str, batch))}")
        for record in records:
            cached[record["id"]] = record
        # Save after every batch so an interrupted run resumes without refetching.
        path.write_text(json.dumps(sorted(cached.values(), key=lambda r: r["id"]), ensure_ascii=False))
        print(f"  {kind} batch {number}/{len(batches)}: {len(records)} records", flush=True)
    return len(cached)


def main():
    kinds = sys.argv[1:] or KINDS
    for kind in kinds:
        if kind not in KINDS:
            sys.exit(f"unknown kind {kind!r}; choose from {', '.join(KINDS)}")
        fetch(kind)


if __name__ == "__main__":
    main()
