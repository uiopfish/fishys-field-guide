#!/usr/bin/env python3
"""Place community-sheet fishing spots onto public-database zone maps.

The community fishing sheet marks spots with numbered circles on its own map
screenshots. This script aligns each screenshot onto the database zone map
(scale + offset), snaps every hint in data/fishing-spot-hints.json to the
nearest drawn circle, and rewrites the `areas` section of
data/fishing-spot-positions.json in database-map pixels. Zone map URLs in the
`maps` section are kept as they are; add one there for a new zone.

Requires numpy and opencv-python-headless (developer tooling only; the app and
the importer need neither). From the repository root:

    python3 -I scripts/import-fishing-sheet.py /tmp/fishing.xlsx --extract-maps /tmp/sheet-maps
    python3 scripts/locate-fishing-spots.py /tmp/sheet-maps /tmp/db-maps [--check]
    python3 -I scripts/import-fishing-sheet.py /tmp/fishing.xlsx --write

--check also writes <area>.check.jpg previews with the placed markers into the
database-map cache directory. To add a spot, add its approximate screenshot
pixel position to data/fishing-spot-hints.json and rerun.
"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

import cv2
import numpy as np

SNAP_RADIUS = 7.0
MIN_INLIERS = 20


def load_db_map(url: str, cache: Path) -> np.ndarray:
    path = cache / url.rsplit("/", 1)[-1]
    if not path.exists():
        request = urllib.request.Request(url, headers={"User-Agent": "fo2-dps-calculator"})
        with urllib.request.urlopen(request, timeout=60) as response:
            path.write_bytes(response.read())
    image = cv2.imread(str(path))
    if image is None:
        raise SystemExit(f"could not decode {path}")
    return image


def screenshot_mask(shape) -> np.ndarray:
    h, w = shape[:2]
    mask = np.full((h, w), 255, np.uint8)
    mask[h - 200 :, w - 45 :] = 0  # in-game zoom buttons
    return mask


def align_features(sheet: np.ndarray, db: np.ndarray):
    """SIFT + RANSAC similarity fit, on a half-size database map."""
    sift = cv2.SIFT_create(nfeatures=8000)
    small = cv2.resize(db, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    kp1, des1 = sift.detectAndCompute(cv2.cvtColor(sheet, cv2.COLOR_BGR2GRAY), screenshot_mask(sheet.shape))
    kp2, des2 = sift.detectAndCompute(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), None)
    if des1 is None or des2 is None:
        return None, 0
    pairs = cv2.BFMatcher().knnMatch(des1, des2, k=2)
    good = [m for m, n in (p for p in pairs if len(p) == 2) if m.distance < 0.75 * n.distance]
    if len(good) < 4:
        return None, 0
    src = np.float32([kp1[m.queryIdx].pt for m in good])
    dst = np.float32([kp2[m.trainIdx].pt for m in good]) * 2.0
    matrix, inliers = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=6.0, maxIters=5000)
    return matrix, int(inliers.sum()) if inliers is not None else 0


def water(image: np.ndarray) -> np.ndarray:
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, (75, 80, 40), (105, 255, 130))
    return (cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0).astype(np.float32)


def align_water(sheet: np.ndarray, db: np.ndarray):
    """Fallback for crowded screenshots: multi-scale match of dark open-water masks."""
    down = 4.0
    template = water(sheet) * (screenshot_mask(sheet.shape) > 0)
    target = water(cv2.resize(db, None, fx=1 / down, fy=1 / down, interpolation=cv2.INTER_AREA))
    best = None
    for scale in np.arange(2.0, 7.0, 0.01):
        resized = cv2.resize(template, None, fx=scale / down, fy=scale / down, interpolation=cv2.INTER_AREA)
        if resized.shape[0] >= target.shape[0] or resized.shape[1] >= target.shape[1]:
            continue
        _, score, _, loc = cv2.minMaxLoc(cv2.matchTemplate(target, resized, cv2.TM_CCORR_NORMED))
        if best is None or score > best[0]:
            best = (score, scale, loc)
    score, scale, loc = best
    return np.array([[scale, 0, loc[0] * down], [0, scale, loc[1] * down]]), score


def main(argv: list[str]) -> int:
    if len(argv) < 3 or argv[1] in ("-h", "--help"):
        print(__doc__)
        return 2
    sheets, cache = Path(argv[1]), Path(argv[2])
    check = "--check" in argv[3:]
    cache.mkdir(parents=True, exist_ok=True)
    root = Path.cwd()
    fishing = json.loads((root / "data/fishing.json").read_text())
    hints = json.loads((root / "data/fishing-spot-hints.json").read_text())["areas"]
    positions_path = root / "data/fishing-spot-positions.json"
    positions = json.loads(positions_path.read_text())

    placed = {}
    for area in fishing["areas"]:
        area_id = area["id"]
        if area_id not in hints:
            print(f"warning: no hints for {area_id}")
            continue
        zone = area["zone_slug"].rsplit("-", 1)[0]
        zone_map = positions["maps"].get(zone)
        if zone_map is None:
            raise SystemExit(f"add a database map for {zone} to {positions_path}")
        sheet = cv2.imread(str(sheets / f"{area_id}.png"))
        if sheet is None:
            raise SystemExit(f"missing sheet screenshot {sheets / (area_id + '.png')}")
        db = load_db_map(zone_map["image_url"], cache)
        matrix, inliers = align_features(sheet, db)
        method = f"features ({inliers} inliers)"
        if matrix is None or inliers < MIN_INLIERS:
            matrix, score = align_water(sheet, db)
            method = f"water mask (score {score:.2f})"
        gray = cv2.medianBlur(cv2.cvtColor(sheet, cv2.COLOR_BGR2GRAY), 3)
        circles = cv2.HoughCircles(gray, cv2.HOUGH_GRADIENT, dp=1, minDist=10, param1=110, param2=14, minRadius=7, maxRadius=17)
        circles = circles[0] if circles is not None else np.zeros((0, 3))
        spots = {}
        for number, (x, y) in sorted(hints[area_id].items(), key=lambda item: int(item[0])):
            if len(circles):
                distance = np.hypot(circles[:, 0] - x, circles[:, 1] - y)
                if distance.min() <= SNAP_RADIUS:
                    x, y = map(float, circles[distance.argmin(), :2])
                else:
                    print(f"  {area_id} spot {number}: no marker within {SNAP_RADIUS}px, using the hint")
            mx = matrix[0, 0] * x + matrix[0, 1] * y + matrix[0, 2]
            my = matrix[1, 0] * x + matrix[1, 1] * y + matrix[1, 2]
            if not (0 <= mx < zone_map["width"] and 0 <= my < zone_map["height"]):
                raise SystemExit(f"{area_id} spot {number} lands outside the database map")
            spots[number] = {"x": round(mx), "y": round(my)}
        placed[area_id] = spots
        print(f"{area_id}: {len(spots)} spots via {method}")
        if check:
            preview = db.copy()
            for number, point in spots.items():
                cv2.circle(preview, (point["x"], point["y"]), 46, (255, 255, 255), -1)
                cv2.circle(preview, (point["x"], point["y"]), 46, (0, 0, 0), 8)
                size = cv2.getTextSize(number, cv2.FONT_HERSHEY_SIMPLEX, 2.2, 6)[0]
                cv2.putText(preview, number, (point["x"] - size[0] // 2, point["y"] + size[1] // 2), cv2.FONT_HERSHEY_SIMPLEX, 2.2, (0, 0, 0), 6)
            cv2.imwrite(str(cache / f"{area_id}.check.jpg"), cv2.resize(preview, (1024, 768)), [cv2.IMWRITE_JPEG_QUALITY, 80])

    positions["areas"] = placed
    positions_path.write_text(json.dumps(positions, indent=2) + "\n")
    print(f"Wrote {positions_path}; rerun import-fishing-sheet.py --write to merge it.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
