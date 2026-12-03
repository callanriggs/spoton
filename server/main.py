"""Local FastAPI backend for SpotOn.

Run with: python -m uvicorn server.main:app --host 0.0.0.0 --port 8001
(from the project root, with the venv active)

Endpoints:
  GET /health       - liveness check
  GET /nearby        - the primary lookup: given lat/lng (+ optional street / side
                        hints), the block and side of it the user is on and every rule
                        that applies there -- this is what the app's "Here" screen calls
  GET /sweeping      - street sweeping schedule rows, each with a CNN segment + line geometry
  GET /regulations   - time limits / RPP / government-permit rows, each with its own line geometry
  GET /meters         - metered parking spaces, each with its schedule(s) and rate(s) joined in

Data is loaded once at startup from the JSON files scripts/fetch_*.py caches into
data/ -- restart this process after re-running a fetch script to pick up fresh data.
"""
import json
from collections import defaultdict
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from server.bbox import BBox, filter_and_cap
from server.curbs import CurbIndex
from server.lookup import Datasets, lookup

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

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
# Optional: built by scripts/fetch_street_grades.py. Without it, no grade is returned.
street_grades = load("street_grades.json") if (DATA_DIR / "street_grades.json").exists() else []
# Optional: built by scripts/fetch_curbs.py. Without it, no curb zones are returned.
curb_data = load("curbs.json") if (DATA_DIR / "curbs.json").exists() else None
curb_index = CurbIndex(zones=curb_data["zones"], policies=curb_data["policies"]) if curb_data else None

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

datasets = Datasets(sweeping=sweeping_rows, regulations=regulation_rows, meters=meters, grades=street_grades, curbs=curb_index)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "sweeping_rows": len(sweeping_rows),
        "regulation_rows": len(regulation_rows),
        "meters": len(meters),
        "street_grade_blocks": len(street_grades),
        "curb_zones": len(curb_index.zones) if curb_index else 0,
    }


SideParam = Literal["L", "R", "North", "NorthEast", "East", "SouthEast", "South", "SouthWest", "West", "NorthWest"]


@app.get("/nearby")
def nearby(lat: float, lng: float, street: str | None = None, side: SideParam | None = None):
    """Every rule that applies at this point -- see server/lookup.py. `street` is the
    client's reverse-geocoded street name (or the user's manual pick); `side` is the
    user's manual pick of which side of the block they're on."""
    return lookup(datasets, lat, lng, street=street, side=side)


@app.get("/sweeping")
def sweeping(bbox: Annotated[BBox, Depends()]):
    return filter_and_cap(sweeping_rows, bbox, "line")


@app.get("/regulations")
def regulations(bbox: Annotated[BBox, Depends()]):
    return filter_and_cap(regulation_rows, bbox, "shape")


@app.get("/meters")
def get_meters(bbox: Annotated[BBox, Depends()]):
    return filter_and_cap(meters, bbox, "shape")
