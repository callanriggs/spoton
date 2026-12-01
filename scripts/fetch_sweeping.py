"""Pulls SF's Street Sweeping Schedule dataset (Socrata id yhqp-riqs) and caches it
locally as JSON, keyed by CNN (street centerline segment ID) -- the join key every
other CNN-keyed regulation dataset in this project uses too.

Run with: python scripts/fetch_sweeping.py (from the project root, venv active)
"""
import json
from pathlib import Path

from socrata import fetch_dataset

DATASET_ID = "yhqp-riqs"
OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "street_sweeping.json"


def main():
    rows = fetch_dataset(DATASET_ID)
    OUT_PATH.parent.mkdir(exist_ok=True)
    OUT_PATH.write_text(json.dumps(rows), encoding="utf-8")
    print(f"Saved {len(rows)} street sweeping rows to {OUT_PATH}")


if __name__ == "__main__":
    main()
