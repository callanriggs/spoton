"""Pulls SF's Street Sweeping Schedule dataset (Socrata id yhqp-riqs) and caches it
locally as JSON, keyed by CNN (street centerline segment ID) -- the join key every
other regulation dataset in this project uses too.

Run with: python scripts/fetch_sweeping.py (from the project root, venv active)
"""
import json
from pathlib import Path

import requests

DATASET_URL = "https://data.sfgov.org/resource/yhqp-riqs.json"
PAGE_SIZE = 5000
OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "street_sweeping.json"


def fetch_all() -> list[dict]:
    rows = []
    offset = 0
    while True:
        resp = requests.get(
            DATASET_URL,
            params={"$limit": PAGE_SIZE, "$offset": offset},
            timeout=30,
        )
        resp.raise_for_status()
        page = resp.json()
        if not page:
            break
        rows.extend(page)
        print(f"Fetched {len(rows)} rows so far...")
        offset += PAGE_SIZE
    return rows


def main():
    rows = fetch_all()
    OUT_PATH.parent.mkdir(exist_ok=True)
    OUT_PATH.write_text(json.dumps(rows), encoding="utf-8")
    print(f"Saved {len(rows)} street sweeping rows to {OUT_PATH}")


if __name__ == "__main__":
    main()
