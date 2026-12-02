"""Regression tests against the real cached DataSF data, at the spots where bugs were
actually reported or found. Skipped when data/ hasn't been fetched (it's gitignored;
run scripts/fetch_*.py). If a dataset refresh changes these blocks' schedules, update
the expected weekdays -- the *shape* of each check is what matters.
"""
import json
import math
from pathlib import Path

import pytest

from server.lookup import Datasets, lookup

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

pytestmark = pytest.mark.skipif(
    not (DATA_DIR / "street_sweeping.json").exists() or not (DATA_DIR / "regulations.json").exists(),
    reason="real data not fetched (run scripts/fetch_sweeping.py and fetch_regulations.py)",
)

# Shared centerline vertices, straight from the sweeping dataset.
CHESTNUT_VAN_NESS = (37.802280983614, -122.424731259338)
LOMBARD_VAN_NESS = (37.801303719996, -122.424538324811)
THIRD_AVE_ANZA = (37.779234679917, -122.460931269136)


def offset(origin, east_m, north_m):
    lat, lng = origin
    return lat + north_m / 111195, lng + east_m / (111195 * math.cos(math.radians(lat)))


@pytest.fixture(scope="module")
def data():
    def load(name):
        return json.loads((DATA_DIR / name).read_text(encoding="utf-8"))

    return Datasets(sweeping=load("street_sweeping.json"), regulations=load("regulations.json"), meters=[])


def sweep_names(result):
    return sorted({row["fullname"] for row in result["sweeping"]})


def test_chestnut_near_van_ness_north_side(data):
    # The originally reported spot: ~16m down Chestnut from Van Ness.
    result = lookup(data, *offset(CHESTNUT_VAN_NESS, -16, 6), street="Chestnut Street")
    assert (result["corridor"], result["blockside"]) == ("Chestnut St", "North")
    assert sweep_names(result) == ["Tue 1st & 3rd"]
    assert {row["rpparea1"] for row in result["regulations"]} == {"A"}


def test_chestnut_near_van_ness_south_side(data):
    result = lookup(data, *offset(CHESTNUT_VAN_NESS, -16, -6), street="Chestnut Street")
    assert (result["corridor"], result["blockside"]) == ("Chestnut St", "South")
    assert sweep_names(result) == ["Fri 1st & 3rd"]


def test_picking_van_ness_at_the_corner_switches_block(data):
    # Manual "not this street?" pick: must anchor to Van Ness's own block and line.
    point = offset(CHESTNUT_VAN_NESS, -16, 6)
    chestnut = lookup(data, *point, street="Chestnut Street")
    van_ness = lookup(data, *point, street="Van Ness Ave")
    assert van_ness["corridor"] == "Van Ness Ave"
    assert van_ness["cnn"] != chestnut["cnn"]
    assert van_ness["line"] != chestnut["line"]


@pytest.mark.parametrize("east_m", [25, 30, 50, 70, 90, 120])
def test_chestnut_van_ness_to_polk_is_not_on_the_schedule(data, east_m):
    # Reported on site: this block isn't swept, and the schedule has no line for it.
    # Its first ~85m used to borrow the Van Ness-Franklin block's schedule (the
    # nearest Chestnut line, measured to its endpoint).
    result = lookup(data, *offset(CHESTNUT_VAN_NESS, east_m, 4), street="Chestnut Street")
    assert result["sweeping"] == []
    assert result["sweeping_coverage"] == "block_not_listed"


def test_chestnut_hint_on_van_ness_returns_no_sweeping(data):
    # Commit a1cc84b: a hint with no nearby match must not borrow another street's data.
    result = lookup(data, *offset(LOMBARD_VAN_NESS, 3, 30), street="Chestnut Street")
    assert result["corridor"] is None
    assert result["sweeping"] == []


@pytest.mark.parametrize("east_m, blockside, schedule", [(5, "East", "Tue 1st & 3rd"), (-5, "West", "Thu 1st & 3rd")])
def test_numbered_avenue_matches_geocoder_name(data, east_m, blockside, schedule):
    # "3rd Avenue" (device) vs "03rd Ave" (DataSF) used to match nothing at all.
    result = lookup(data, *offset(THIRD_AVE_ANZA, east_m, -40), street="3rd Avenue")
    assert (result["corridor"], result["blockside"]) == ("03rd Ave", blockside)
    assert sweep_names(result) == [schedule]
