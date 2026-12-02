"""Local FastAPI backend for SpotOn.

Run with: python -m uvicorn server.main:app --host 0.0.0.0 --port 8001
(from the project root, with the venv active)

Endpoints:
  GET /health       - liveness check
  GET /nearby        - the primary lookup: given lat/lng, every rule that applies right
                        there, merged into one object -- this is what the app's main
                        "Here" screen calls
  GET /sweeping      - street sweeping schedule rows, each with a CNN segment + line geometry
  GET /regulations   - time limits / RPP / government-permit rows, each with its own line geometry
  GET /meters         - metered parking spaces, each with its schedule(s) and rate(s) joined in

Data is loaded once at startup from the JSON files scripts/fetch_*.py caches into
data/ -- restart this process after re-running a fetch script to pick up fresh data.
"""
import json
from collections import defaultdict
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from server.bbox import BBox, filter_and_cap
from server.geo import nearest_matches

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# How far (meters) a rule's geometry can be from the user's point and still count as
# "applies here". Sweeping/regulation lines run down the middle of a block, so these
# need to comfortably cover "parked at the curb" -- and GPS indoors commonly drifts
# 20-50m+, so these need real margin, not just enough for a perfect outdoor fix.
SWEEPING_MAX_M = 75
REGULATION_MAX_M = 75
METER_MAX_M = 30

app = FastAPI(title="SpotOn API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def load(filename: str) -> list[dict]:
    with open(DATA_DIR / filename, encoding="utf-8") as f:
        return json.load(f)


sweeping_rows = load("street_sweeping.json")
regulation_rows = load("regulations.json")
meter_locations = load("meters_locations.json")
meter_schedules = load("meters_schedules.json")
meter_rates = load("meters_rates.json")

# Join meter schedules and rates onto each meter location by post_id, so the client
# gets one self-contained object per meter instead of three datasets to cross-reference.
schedules_by_post_id: dict[str, list[dict]] = defaultdict(list)
for row in meter_schedules:
    schedules_by_post_id[row["post_id"]].append(row)

rates_by_post_id: dict[str, list[dict]] = defaultdict(list)
for row in meter_rates:
    rates_by_post_id[row["post_id"]].append(row)

meters = [
    {
        **location,
        "schedules": schedules_by_post_id.get(location["post_id"], []),
        "rates": rates_by_post_id.get(location["post_id"], []),
    }
    for location in meter_locations
]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "sweeping_rows": len(sweeping_rows),
        "regulation_rows": len(regulation_rows),
        "meters": len(meters),
    }


@app.get("/nearby")
def nearby(lat: float, lng: float):
    sweep_hits = nearest_matches(sweeping_rows, "line", lat, lng, SWEEPING_MAX_M)
    corridor = None
    cnn = None
    sweeping_result: list[dict] = []
    if sweep_hits:
        _, nearest = sweep_hits[0]
        cnn, blockside = nearest["cnn"], nearest["blockside"]
        corridor = nearest["corridor"]
        # Pull every weekday's row for this exact block side, not just the nearest
        # one -- a block usually has several separate rows, one per cleaning day.
        sweeping_result = [r for r in sweeping_rows if r["cnn"] == cnn and r["blockside"] == blockside]

    regulation_result = [row for _, row in nearest_matches(regulation_rows, "shape", lat, lng, REGULATION_MAX_M, limit=5)]
    meter_result = [row for _, row in nearest_matches(meters, "shape", lat, lng, METER_MAX_M)]

    return {
        "corridor": corridor,
        "cnn": cnn,
        "sweeping": sweeping_result,
        "regulations": regulation_result,
        "meters": meter_result,
    }


@app.get("/sweeping")
def sweeping(bbox: Annotated[BBox, Depends()]):
    return filter_and_cap(sweeping_rows, bbox, "line")


@app.get("/regulations")
def regulations(bbox: Annotated[BBox, Depends()]):
    return filter_and_cap(regulation_rows, bbox, "shape")


@app.get("/meters")
def get_meters(bbox: Annotated[BBox, Depends()]):
    return filter_and_cap(meters, bbox, "shape")
