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
from server.geo import nearest_matches, nearest_matches_to_geometry
from server.streets import normalize_street_name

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
def nearby(lat: float, lng: float, street: str | None = None):
    """`street` is an optional hint -- the client's own reverse-geocoded street name,
    which is usually more reliable than raw point-distance at a corner (a wide
    arterial's centerline can sit geometrically closer to a point than the actual
    cross street the user is standing on). When it's provided and matches, every
    category below is anchored to that confirmed street instead of independently
    re-guessing "which street" per dataset."""
    sweep_hits = nearest_matches(sweeping_rows, "line", lat, lng, SWEEPING_MAX_M)

    nearest = None
    if street:
        hint = normalize_street_name(street)
        name_matches = [pair for pair in sweep_hits if normalize_street_name(pair[1]["corridor"]) == hint]
        if name_matches:
            nearest = name_matches[0][1]
        # A hint that doesn't match anything nearby means "no sweeping data for this
        # confirmed street", not "fall back to whichever different street is nearest
        # by raw distance" -- that would silently attach the wrong street's schedule
        # under the right street's name, which is worse than just showing no data.
    elif sweep_hits:
        nearest = sweep_hits[0][1]

    corridor = None
    cnn = None
    sweeping_result: list[dict] = []
    anchor_geometry = None
    if nearest:
        cnn, blockside = nearest["cnn"], nearest["blockside"]
        corridor = nearest["corridor"]
        # Pull every weekday's row for this exact block side, not just the nearest
        # one -- a block usually has several separate rows, one per cleaning day.
        sweeping_result = [r for r in sweeping_rows if r["cnn"] == cnn and r["blockside"] == blockside]
        anchor_geometry = nearest["line"]

    # Regulations have no street-name field to bias on, so once we know the confirmed
    # street's geometry, anchor to that line instead of the raw point -- otherwise a
    # regulation on a different, nearer-by-raw-distance street could still win here.
    if anchor_geometry:
        regulation_result = [
            row for _, row in nearest_matches_to_geometry(regulation_rows, "shape", anchor_geometry, REGULATION_MAX_M, limit=5)
        ]
    else:
        regulation_result = [row for _, row in nearest_matches(regulation_rows, "shape", lat, lng, REGULATION_MAX_M, limit=5)]

    meter_hits = nearest_matches(meters, "shape", lat, lng, METER_MAX_M)
    if street:
        hint = normalize_street_name(street)
        meter_result = [
            row for _, row in meter_hits if normalize_street_name(row["street_name"]) == hint
        ]
    else:
        meter_result = [row for _, row in meter_hits]

    # Distinct nearby corridors, nearest first -- lets the client offer "not the
    # right street? pick the correct one" when the auto-match (or the geocoder hint
    # it's anchored to) is wrong, without a second round trip to compute candidates.
    candidates: list[str] = []
    for _, row in sweep_hits:
        if row["corridor"] not in candidates:
            candidates.append(row["corridor"])
        if len(candidates) >= 5:
            break

    return {
        "corridor": corridor,
        "cnn": cnn,
        "sweeping": sweeping_result,
        "regulations": regulation_result,
        "meters": meter_result,
        "candidates": candidates,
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
