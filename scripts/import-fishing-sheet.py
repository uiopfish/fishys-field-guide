#!/usr/bin/env python3
"""Import the community fishing spreadsheet into data/fishing.json.

The public database archives fishing items (fish, bait, rods, lines, hooks, and
tackle) but publishes no fishing spots, catch tables, or bait preferences. This
script converts a community-maintained Google Sheet into a normalized dataset
that references item slugs from data/items.json.

Usage (from the repository root):

    curl -sSL -o /tmp/fishing.xlsx \
      'https://docs.google.com/spreadsheets/d/1uzrGhNeOy2khCoT2j-Y0-hiya7ESe_MhE3UDr0RE9iY/export?format=xlsx'
    python3 -I scripts/import-fishing-sheet.py /tmp/fishing.xlsx            # dry run
    python3 -I scripts/import-fishing-sheet.py /tmp/fishing.xlsx --write    # write
    python3 -I scripts/import-fishing-sheet.py /tmp/fishing.xlsx --extract-maps /tmp/sheet-maps

Zone maps come from the public database. Spot positions on those maps are kept
in data/fishing-spot-positions.json (see scripts/locate-fishing-spots.py, which
uses the sheet screenshots saved by --extract-maps) and merged in here; a spot
without a position is imported without a map marker.

Only the Python standard library is used. The workbook is treated as untrusted
data: it is read as XML, never executed, and every fish/bait name must resolve
to an existing fishing item or the import fails.
"""

from __future__ import annotations

import datetime
import json
import os
import posixpath
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree

SHEET_ID = "1uzrGhNeOy2khCoT2j-Y0-hiya7ESe_MhE3UDr0RE9iY"
SOURCE_URL = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}"

NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
    "xdr": "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
}

# Sheet zone abbreviations -> public-database zones. The sheet uses short codes;
# these were matched against the archived mob zone list and the map artwork.
ZONES = {
    "DW": ("Driftwood", "driftwood-38"),
    "CC": ("Crab Coast", "crab-coast-2"),
    "MC": ("Mirabella Cove", "mirabella-cove-5"),
    "CoD": ("Cave of Despair", "cave-of-despair-6"),
    "FN": ("Frozen North", "frozen-north-14"),
    "CL": ("Crablantis", "crablantis-15"),
    "IU": ("Infested Undercity", "infested-undercity-33"),
}

# Catch-table header prefix -> fishing region used by rods and bait.
TABLE_REGIONS = {
    "freshwater": "Freshwater",
    "ocean": "Ocean",
    "ocen": "Ocean",  # typo in the source sheet
    "lava": "Lava",
    "frozen": "Frozen",
    "deep sea": "Deep Sea",
    "infested": "Infested",
}
# Known spelling differences between the sheet and the public database.
NAME_ALIASES = {
    "sluish swimmer": "Slush Swimmer",
}
REGIONS = ["Freshwater", "Ocean", "Lava", "Frozen", "Deep Sea", "Infested", "Harvest"]


def col_index(ref: str) -> tuple[int, int]:
    match = re.fullmatch(r"([A-Z]+)(\d+)", ref)
    if not match:
        raise ValueError(f"bad cell reference {ref!r}")
    letters, row = match.groups()
    col = 0
    for letter in letters:
        col = col * 26 + ord(letter) - 64
    return int(row), col


class Workbook:
    def __init__(self, path: Path):
        self.zip = zipfile.ZipFile(path)
        self.shared = self._shared_strings()
        workbook = self._xml("xl/workbook.xml")
        rels = self._rels("xl/workbook.xml")
        self.sheets = {
            sheet.get("name"): posixpath.join("xl", rels[sheet.get(f"{{{NS['r']}}}id")])
            for sheet in workbook.iterfind("m:sheets/m:sheet", NS)
        }

    def _xml(self, name: str) -> ElementTree.Element:
        return ElementTree.fromstring(self.zip.read(name))

    def _rels(self, part: str) -> dict[str, str]:
        directory, filename = posixpath.split(part)
        rels_path = posixpath.join(directory, "_rels", filename + ".rels")
        if rels_path not in self.zip.namelist():
            return {}
        return {
            rel.get("Id"): rel.get("Target")
            for rel in self._xml(rels_path).iterfind("rel:Relationship", NS)
        }

    def _shared_strings(self) -> list[str]:
        if "xl/sharedStrings.xml" not in self.zip.namelist():
            return []
        root = self._xml("xl/sharedStrings.xml")
        return [
            "".join(text.text or "" for text in item.iter(f"{{{NS['m']}}}t"))
            for item in root.iterfind("m:si", NS)
        ]

    def rows(self, sheet_name: str) -> dict[int, dict[int, object]]:
        root = self._xml(self.sheets[sheet_name])
        rows: dict[int, dict[int, object]] = {}
        for cell in root.iter(f"{{{NS['m']}}}c"):
            row, col = col_index(cell.get("r"))
            kind = cell.get("t")
            value_node = cell.find("m:v", NS)
            if kind == "inlineStr":
                value = "".join(t.text or "" for t in cell.iter(f"{{{NS['m']}}}t"))
            elif value_node is None:
                continue
            elif kind == "s":
                value = self.shared[int(value_node.text)]
            elif kind == "b":
                value = value_node.text == "1"
            elif kind in ("str", "e"):
                value = value_node.text
            else:
                number = float(value_node.text)
                value = int(number) if number.is_integer() else number
            if isinstance(value, str):
                value = value.strip()
                if not value:
                    continue
            rows.setdefault(row, {})[col] = value
        return rows

    def images(self, sheet_name: str) -> list[tuple[int, int, str]]:
        """Return (row, col, zip path) for every picture anchored on a sheet (1-based)."""
        sheet_part = self.sheets[sheet_name]
        found = []
        for target in self._rels(sheet_part).values():
            if "drawings/" not in target:
                continue
            drawing = posixpath.normpath(posixpath.join(posixpath.dirname(sheet_part), target))
            drawing_rels = self._rels(drawing)
            root = self._xml(drawing)
            for anchor in list(root):
                start = anchor.find("xdr:from", NS)
                blip = anchor.find(".//a:blip", NS)
                if start is None or blip is None:
                    continue
                rid = blip.get(f"{{{NS['r']}}}embed")
                media = posixpath.normpath(
                    posixpath.join(posixpath.dirname(drawing), drawing_rels[rid])
                )
                found.append(
                    (
                        int(start.find("xdr:row", NS).text) + 1,
                        int(start.find("xdr:col", NS).text) + 1,
                        media,
                    )
                )
        return found


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def warn(message: str) -> None:
    """Print a warning, as a workflow annotation when running in GitHub Actions."""
    if os.environ.get("GITHUB_ACTIONS") == "true":
        print(f"::warning title=Fishing sheet::{message}")
    else:
        print(f"warning: {message}")


def main(argv: list[str]) -> int:
    if len(argv) < 2 or argv[1] in ("-h", "--help"):
        print(__doc__)
        return 2
    workbook_path = Path(argv[1])
    write = "--write" in argv[2:]
    extract_dir = None
    if "--extract-maps" in argv[2:]:
        index = argv.index("--extract-maps")
        if index + 1 >= len(argv):
            raise SystemExit("--extract-maps needs a directory")
        extract_dir = Path(argv[index + 1])
    root = Path.cwd()
    items = json.loads((root / "data/items.json").read_text())
    positions = json.loads((root / "data/fishing-spot-positions.json").read_text())
    fishing_items = {
        item["name"].casefold(): item for item in items if item["item_type"] == "Fishing Gear"
    }

    def resolve(name: str, context: str) -> dict:
        key = name.strip().casefold()
        item = fishing_items.get(NAME_ALIASES.get(key, key).casefold())
        if item is None:
            raise SystemExit(f"{context}: {name!r} does not match any Fishing Gear item")
        return item

    book = Workbook(workbook_path)

    # Fish stats: section title rows ("Freshwater") followed by a header row and fish rows.
    fish = []
    fish_by_slug = {}
    region = None
    for row_number, row in sorted(book.rows("Fish Stats & Requirements").items()):
        if 1 in row and len(row) == 1:
            region = str(row[1])
            if region not in REGIONS:
                raise SystemExit(f"unknown fish region heading {region!r} on row {row_number}")
            continue
        name = row.get(3)
        if not name or name == "Name":
            continue
        item = resolve(str(name), f"fish row {row_number}")
        baits = [
            resolve(bait, f"bait for {name}")["slug"]
            for bait in str(row.get(10, "")).split(",")
            if bait.strip()
        ]
        record = {
            "item_slug": item["slug"],
            "name": item["name"],
            "region": region,
            "min_power": int(row[4]),
            "bait_slugs": baits,
            "donation_value": int(row[11]),
            "fishing_xp": int(row[12]),
        }
        if record["item_slug"] in fish_by_slug:
            raise SystemExit(f"duplicate fish {name!r}")
        fish_by_slug[record["item_slug"]] = record
        fish.append(record)

    # Zone drops: "DW - Freshwater" title, a header row of spot numbers, then fish rows.
    zone_rows = book.rows("Zone Drops")
    titles = sorted(
        (row_number, str(row[1]))
        for row_number, row in zone_rows.items()
        if 1 in row and isinstance(row[1], str)
    )
    maps = book.images("Zone Drops")
    areas = []
    for index, (title_row, title) in enumerate(titles):
        code = title.split(" - ")[0].strip()
        if code not in ZONES:
            raise SystemExit(f"unknown zone code {code!r} in {title!r}")
        zone_name, zone_slug = ZONES[code]
        end_row = titles[index + 1][0] if index + 1 < len(titles) else max(zone_rows) + 1
        header = zone_rows[title_row + 1]
        label = str(header[5])
        table_region = TABLE_REGIONS.get(label.split(" - ")[0].strip().casefold())
        if table_region is None:
            raise SystemExit(f"unknown catch-table heading {label!r}")
        spot_columns = sorted(col for col in header if col > 5)
        spots = {header[col]: [] for col in spot_columns}
        for row_number in range(title_row + 2, end_row):
            row = zone_rows.get(row_number, {})
            if 5 not in row:
                continue
            item = resolve(str(row[5]), f"{title} row {row_number}")
            if fish_by_slug.get(item["slug"], {}).get("region") != table_region:
                raise SystemExit(f"{item['name']} in {title} is not a {table_region} fish")
            for col in spot_columns:
                if row.get(col) is True:
                    spots[header[col]].append(item["slug"])
        area_id = f"{slugify(zone_name)}-{slugify(table_region)}"
        map_images = [media for (row, col, media) in maps if title_row <= row < end_row and col <= 4]
        zone_map = positions["maps"].get(zone_slug.rsplit("-", 1)[0])
        if zone_map is None:
            raise SystemExit(f"no database map for {zone_name} in data/fishing-spot-positions.json")
        spot_positions = positions["areas"].get(area_id, {})
        spot_records = []
        for number, slugs in spots.items():
            position = spot_positions.get(str(int(number)))
            if position is None:
                warn(
                    f"{area_id} spot {int(number)} has no map position; add a hint to "
                    "data/fishing-spot-hints.json and run scripts/locate-fishing-spots.py"
                )
            spot_records.append({"number": int(number), "fish_slugs": slugs, "position": position})
        areas.append(
            {
                "id": area_id,
                "zone_code": code,
                "zone_name": zone_name,
                "zone_slug": zone_slug,
                "region": table_region,
                "map": zone_map,
                "spots": spot_records,
                "_media": map_images[0] if len(map_images) == 1 else None,
            }
        )

    # An unticked spot column means the sheet has not recorded that spot yet; it
    # is kept as an explicitly unrecorded spot rather than a spot with no fish.
    for area in areas:
        for spot in area["spots"]:
            spot["recorded"] = bool(spot["fish_slugs"])
            if not spot["recorded"]:
                print(f"note: {area['id']} spot {spot['number']} has no recorded fish yet")

    dataset = {
        "schema_version": 1,
        "source": {
            "title": "Community fishing spreadsheet",
            "url": SOURCE_URL,
            "retrieved": datetime.date.today().isoformat(),
            "notes": "Spots, catch tables, minimum Fishing Power, bait preferences, donation values, and fishing XP come from a player-maintained sheet, not the public database.",
        },
        "regions": REGIONS,
        "fish": fish,
        "areas": [{k: v for k, v in area.items() if k != "_media"} for area in areas],
    }

    spot_total = sum(len(area["spots"]) for area in areas)
    print(f"{len(fish)} fish, {len(areas)} areas, {spot_total} spots")
    for area in areas:
        print(f"  {area['id']}: {len(area['spots'])} spots")
    if extract_dir is not None:
        extract_dir.mkdir(parents=True, exist_ok=True)
        for area in areas:
            if area["_media"] is None:
                warn(f"no sheet screenshot for {area['id']}")
                continue
            data = book.zip.read(area["_media"])
            if not data.startswith(b"\x89PNG\r\n\x1a\n"):
                raise SystemExit(f"sheet screenshot for {area['id']} is not a PNG")
            (extract_dir / f"{area['id']}.png").write_bytes(data)
        print(f"Saved sheet screenshots to {extract_dir}")
    if not write:
        print("Dry run; pass --write to update data/fishing.json.")
        return 0

    # Keep the previous retrieval date when nothing else changed, so a scheduled
    # import of an unchanged sheet leaves the file byte-for-byte identical.
    output = root / "data/fishing.json"
    if output.exists():
        previous = json.loads(output.read_text())
        candidate = json.loads(json.dumps(dataset))
        candidate["source"]["retrieved"] = previous.get("source", {}).get("retrieved")
        if candidate == previous:
            print("Fishing data unchanged; data/fishing.json left as is.")
            return 0
    output.write_text(json.dumps(dataset, indent=2, ensure_ascii=False) + "\n")
    print("Wrote data/fishing.json")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
