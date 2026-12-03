"""Builds data/street_grades.json: an elevation profile along every SF street block,
for the "curb your wheels" (street grade) card.

No city dataset publishes street grades, so they're computed:
  * block centerlines from DataSF's "Streets - Active and Retired" (3psu-pn9h), keyed
    by CNN like the other datasets here;
  * ground elevation from USGS 3DEP 1m lidar, sampled every ~10m along each line via
    the 3DEP ImageServer's getSamples (many points per request, no key).
Checked against SF Public Works' published steepest blocks (Filbert/Hyde-Leavenworth
31.5%, 22nd/Church-Vicksburg 31.5%, Jones/Union-Filbert 29%, Duboce/Buena Vista-
Alpine 27.9%): the steepest ~15m stretch comes out within ~2 points of each.

The lidar model is bare earth, so it's wrong on bridges, ramps and in tunnels:
freeways and other non-street layers are skipped (no parking on them anyway).

Run with: python scripts/fetch_street_grades.py (from the project root, venv active).
Takes ~20 minutes; progress is printed.
"""
import json
import math
import time
from pathlib import Path

import requests

from socrata import fetch_dataset

DATASET_ID = "3psu-pn9h"
OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "street_grades.json"
SAMPLES_URL = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples"

# Layers with parkable streets. Skipped: FREEWAYS (elevated: bare-earth elevation is
# wrong), PAPER* (unbuilt), STREETS_PEDESTRI (paths/stairs), PSEUDO, UPROW.
LAYERS = {
    "STREETS",
    "STREETS_TI",
    "STREETS_YBI",
    "STREETS_HUNTERSP",
    "PARKS",
    "PARKS_NPS_PRESIDIO",
    "PARKS_NPS_FTMASON",
    "PRIVATE",
    "PRIVATE_PARKING",
}
SAMPLE_SPACING_M = 10
BATCH_POINTS = 500
EARTH_M_PER_DEG = math.pi * 6371000 / 180


def _length_m(a, b) -> float:
    lat = math.radians((a[1] + b[1]) / 2)
    return math.hypot((b[0] - a[0]) * EARTH_M_PER_DEG * math.cos(lat), (b[1] - a[1]) * EARTH_M_PER_DEG)


def sample_points(coords: list) -> tuple[list, float]:
    """Evenly spaced points along a polyline (both ends included), ~SAMPLE_SPACING_M
    apart, and the actual spacing."""
    segments = list(zip(coords, coords[1:]))
    lengths = [_length_m(a, b) for a, b in segments]
    total = sum(lengths)
    n = max(1, round(total / SAMPLE_SPACING_M))
    points = []
    for k in range(n + 1):
        s = total * k / n
        for i, ((a, b), length) in enumerate(zip(segments, lengths)):
            if s <= length or i == len(segments) - 1:
                t = min(1.0, s / length) if length else 0.0
                points.append([round(a[0] + t * (b[0] - a[0]), 7), round(a[1] + t * (b[1] - a[1]), 7)])
                break
            s -= length
    return points, total / n


def elevations(points: list) -> list:
    """Ground elevation (m) at each [lng, lat] point, in one getSamples request."""
    geometry = json.dumps({"points": points, "spatialReference": {"wkid": 4326}})
    for attempt in range(5):
        try:
            resp = requests.post(
                SAMPLES_URL,
                data={
                    "geometry": geometry,
                    "geometryType": "esriGeometryMultipoint",
                    "returnFirstValueOnly": "true",
                    "interpolation": "RSP_BilinearInterpolation",
                    "f": "json",
                },
                timeout=120,
            )
            resp.raise_for_status()
            samples = resp.json()["samples"]
            # Samples come back with a locationId: the index of the input point.
            values = [None] * len(points)
            for sample in samples:
                value = sample.get("value")
                values[sample["locationId"]] = round(float(value), 2) if value not in (None, "NoData") else None
            return values
        except (requests.RequestException, KeyError, ValueError) as error:
            wait = 2**attempt
            print(f"  elevation request failed ({error}); retrying in {wait}s")
            time.sleep(wait)
    raise RuntimeError("elevation service kept failing")


def main():
    rows = [
        row
        for row in fetch_dataset(DATASET_ID)
        if row.get("active") and row.get("layer") in LAYERS and (row.get("line") or {}).get("type") == "LineString"
    ]
    print(f"{len(rows)} street blocks to sample")

    blocks, queue = [], []
    for row in rows:
        points, spacing = sample_points(row["line"]["coordinates"])
        block = {
            "cnn": row["cnn"],
            "street": row.get("streetname") or row.get("street"),
            # Centerlines run from f_st to t_st (checked: Chestnut 3969000 starts at Polk).
            "f_st": row.get("f_st"),
            "t_st": row.get("t_st"),
            "line": row["line"],
            "spacing_m": round(spacing, 2),
            "elevations": None,
        }
        blocks.append(block)
        queue.append((block, points))

    done = 0
    batch, owners = [], []
    for i, (block, points) in enumerate(queue):
        batch.extend(points)
        owners.append((block, len(points)))
        if len(batch) >= BATCH_POINTS or i == len(queue) - 1:
            values = elevations(batch)
            start = 0
            for owner, count in owners:
                owner["elevations"] = values[start : start + count]
                start += count
            previous, done = done, done + len(owners)
            batch, owners = [], []
            if done // 1000 > previous // 1000 or done == len(queue):
                print(f"  {done}/{len(queue)} blocks sampled")

    blocks = [b for b in blocks if b["elevations"] and None not in b["elevations"]]
    OUT_PATH.parent.mkdir(exist_ok=True)
    OUT_PATH.write_text(json.dumps(blocks), encoding="utf-8")
    print(f"Saved {len(blocks)} street block elevation profiles to {OUT_PATH}")


if __name__ == "__main__":
    main()
