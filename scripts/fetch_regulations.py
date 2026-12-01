"""Pulls SF's "Parking regulations (except non-metered color curb)" dataset
(Socrata id hi6h-neyh) and caches it locally as JSON.

Covers time limits, RPP (residential permit) areas, government-permit parking, and
other non-metered, non-color-curb regulations, each row with its own line geometry.
Unlike street sweeping, these rows don't carry a CNN field -- they're matched to a
street segment by geometry, not by a shared ID, so treat this as its own map layer
for now rather than joining it to the sweeping data by key.

Run with: python scripts/fetch_regulations.py (from the project root, venv active)
"""
import json
from pathlib import Path

from socrata import fetch_dataset

DATASET_ID = "hi6h-neyh"
OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "regulations.json"


def main():
    rows = fetch_dataset(DATASET_ID)
    OUT_PATH.parent.mkdir(exist_ok=True)
    OUT_PATH.write_text(json.dumps(rows), encoding="utf-8")
    print(f"Saved {len(rows)} regulation rows to {OUT_PATH}")


if __name__ == "__main__":
    main()
