#!/usr/bin/env python3
"""Write worker/src/known-ids.json: the item and skill IDs the shared builds Worker accepts.

Run after `cargo run -- build-web-bundle` whenever game data changes, then redeploy the Worker.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
bundle = json.loads((ROOT / "web/data/app-data.v1.json").read_text())


def ids(records):
    return sorted({int(re.search(r"-(\d+)$", record["slug"]).group(1)) for record in records})


output = {"web_build_id": bundle["web_build_id"], "items": ids(bundle["items"]), "skills": ids(bundle["skills"])}
target = ROOT / "worker/src/known-ids.json"
target.write_text(json.dumps(output, separators=(",", ":")) + "\n")
print(f"Wrote {len(output['items'])} items and {len(output['skills'])} skills to {target.relative_to(ROOT)}")
