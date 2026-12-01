"""Pulls SF's three linked metered-parking datasets and caches each locally as JSON:

  - meters_locations.json   (8vzz-qzz9) one row per physical meter/space, with lat/lng
                             and street_seg_ctrln_id (the centerline segment it's on)
  - meters_schedules.json   (6cqg-dxku) operating hours/time limits, keyed by post_id
  - meters_rates.json       (fwjv-32uk) rate schedules, keyed by post_id

post_id is the join key between locations, schedules, and rates.

Run with: python scripts/fetch_meters.py (from the project root, venv active)
"""
import json
from pathlib import Path

from socrata import fetch_dataset

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

DATASETS = {
    "meters_locations.json": "8vzz-qzz9",
    "meters_schedules.json": "6cqg-dxku",
    "meters_rates.json": "fwjv-32uk",
}


def main():
    DATA_DIR.mkdir(exist_ok=True)
    for filename, dataset_id in DATASETS.items():
        print(f"Fetching {dataset_id} -> {filename}")
        rows = fetch_dataset(dataset_id)
        (DATA_DIR / filename).write_text(json.dumps(rows), encoding="utf-8")
        print(f"Saved {len(rows)} rows to {DATA_DIR / filename}")


if __name__ == "__main__":
    main()
