"""Regression tests against the real cached DataSF data, at the spots where bugs were
actually reported or found. Skipped when data/ hasn't been fetched (it's gitignored;
run scripts/fetch_*.py). If a dataset refresh changes these blocks' schedules, update
the expected weekdays -- the *shape* of each check is what matters.
"""
import json
import math
from pathlib import Path

import pytest

from server.curbs import CurbIndex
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

    grades = load("street_grades.json") if (DATA_DIR / "street_grades.json").exists() else []
    curbs = None
    if (DATA_DIR / "curbs.json").exists():
        raw = load("curbs.json")
        curbs = CurbIndex(zones=raw["zones"], policies=raw["policies"])
    return Datasets(
        sweeping=load("street_sweeping.json"), regulations=load("regulations.json"), meters=[], grades=grades, curbs=curbs
    )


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


def _curb_point(data, objectid, frac, toward_objectid):
    """A point frac of the way along one curb line, 2m in toward the other curb."""
    lines = {row["objectid"]: row["shape"]["coordinates"][0] for row in data.regulations if row.get("shape")}
    a, b = lines[objectid][0], lines[objectid][-1]
    oa, ob = lines[toward_objectid][0], lines[toward_objectid][-1]
    lng, lat = a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac
    olng, olat = oa[0] + (ob[0] - oa[0]) * frac, oa[1] + (ob[1] - oa[1]) * frac
    return lat + (olat - lat) * 0.2, lng + (olng - lng) * 0.2


# Chestnut St, Van Ness-Polk (no sweeping line): confirmed on site that the north side
# takes Area A and M permits, the south side A, K and M.
CHESTNUT_POLK_NORTH, CHESTNUT_POLK_SOUTH = "3310", "5715"


@pytest.mark.parametrize("frac", [0.1, 0.5, 0.9])
def test_chestnut_van_ness_to_polk_permit_areas_by_side(data, frac):
    north = lookup(data, *_curb_point(data, CHESTNUT_POLK_NORTH, frac, CHESTNUT_POLK_SOUTH), street="Chestnut Street")
    south = lookup(data, *_curb_point(data, CHESTNUT_POLK_SOUTH, frac, CHESTNUT_POLK_NORTH), street="Chestnut Street")
    areas = lambda row: [row.get(k) for k in ("rpparea1", "rpparea2", "rpparea3") if row.get(k)]
    assert areas(north["regulations"][0]) == ["A", "M"]
    assert north["blockside"] == "North"
    assert areas(south["regulations"][0]) == ["A", "K", "M"]
    assert south["blockside"] == "South"
    flipped = lookup(
        data, *_curb_point(data, CHESTNUT_POLK_NORTH, frac, CHESTNUT_POLK_SOUTH),
        street="Chestnut Street", side=north["other_side"]["side"],
    )
    assert areas(flipped["regulations"][0]) == ["A", "K", "M"]


# Van Ness's two roadway centerlines, Lombard to Francisco (DataSF cnns).
VAN_NESS_WEST_ROADWAYS = ("13170101", "13171101")
VAN_NESS_EAST_ROADWAYS = ("13170201", "13171201")


def _van_ness_curb(data, lat, roadways, outward_m):
    """A point at this latitude on one Van Ness roadway, pushed outward to its curb."""
    for cnn in roadways:
        coords = data.sweeping_by_cnn[cnn][0]["line"]["coordinates"]
        for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
            if min(y1, y2) <= lat <= max(y1, y2) and y1 != y2:
                lng = x1 + (x2 - x1) * (lat - y1) / (y2 - y1)
                return lat, lng + outward_m / (111195 * math.cos(math.radians(lat)))
    raise AssertionError(f"no roadway at {lat}")


# Lombard is at 37.80130, Chestnut at 37.80228: these include the spots that failed
# on device (just north of Lombard; inside the Chestnut intersection).
VAN_NESS_WALK = [(37.80135, ("A", "K")), (37.80180, ("A", "K")), (37.80225, ("A", "K")),
                 (37.80243, ("A", "M")), (37.80279, ("A", "M")), (37.80315, ("A", "M"))]


@pytest.mark.parametrize("lat, areas", VAN_NESS_WALK)
def test_van_ness_switch_to_west_crosses_the_median(data, lat, areas):
    # Reported: switching to the west side of Van Ness showed no permit and no
    # cleaning -- first the east roadway's median side, then (near Lombard) the next
    # block south. It must match standing on the west curb.
    point = _van_ness_curb(data, lat, VAN_NESS_EAST_ROADWAYS, 9)
    east = lookup(data, *point, street="Van Ness Avenue")
    assert east["blockside"] == "East"
    west = lookup(data, *point, street="Van Ness Avenue", side=east["other_side"]["blockside"])
    assert west["cnn"] in VAN_NESS_WEST_ROADWAYS
    assert west["blockside"] == "West"
    assert {row["weekday"] for row in west["sweeping"]} == {"Mon"}
    assert (west["regulations"][0]["rpparea1"], west["regulations"][0]["rpparea2"]) == areas


# Going the other way, 37.80225 is skipped: it's inside the Chestnut intersection (3.5m
# from its center), where both blocks' lines meet and no one parks. 37.80212 is the
# first curb position south of it.
VAN_NESS_WALK_PARKABLE = [(lat, areas) for lat, areas in VAN_NESS_WALK if lat != 37.80225] + [(37.80212, ("A", "K"))]


@pytest.mark.parametrize("lat, areas", VAN_NESS_WALK_PARKABLE)
def test_van_ness_switch_to_east_crosses_the_median(data, lat, areas):
    point = _van_ness_curb(data, lat, VAN_NESS_WEST_ROADWAYS, -9)
    west = lookup(data, *point, street="Van Ness Avenue")
    assert west["blockside"] == "West"
    east = lookup(data, *point, street="Van Ness Avenue", side=west["other_side"]["blockside"])
    assert east["cnn"] in VAN_NESS_EAST_ROADWAYS
    assert east["blockside"] == "East"
    assert {row["weekday"] for row in east["sweeping"]} == {"Thu"}
    assert (east["regulations"][0]["rpparea1"], east["regulations"][0]["rpparea2"]) == areas


# Reported on device: located on Chestnut just east of Van Ness, picked "Van Ness" from
# the street list (east side: correct), then "Switch to west side": no permit. From
# 25-50m away on the cross street, the far roadway and the block's curbs were measured
# from the user instead of from the block.
# East roadway -> (its west twin, the block's permit areas).
VAN_NESS_BLOCKS = {"13170201": ("13170101", ("A", "K")), "13171201": ("13171101", ("A", "M"))}


@pytest.mark.parametrize("lng", [-122.4246, -122.4244, -122.4242, -122.4240])
@pytest.mark.parametrize("lat", [37.80222, 37.80236], ids=["south", "north"])
def test_van_ness_picked_from_chestnut_then_switched_west(data, lat, lng):
    # A point this close to Chestnut can match either Van Ness block; either way the
    # west side must be that same block's west curb.
    east = lookup(data, lat, lng, street="Van Ness Avenue")
    assert east["blockside"] == "East"
    west_cnn, areas = VAN_NESS_BLOCKS[east["cnn"]]
    assert (east["regulations"][0]["rpparea1"], east["regulations"][0]["rpparea2"]) == areas
    west = lookup(data, lat, lng, street="Van Ness Avenue", side=east["other_side"]["blockside"])
    assert west["cnn"] == west_cnn
    assert west["blockside"] == "West"
    assert {row["weekday"] for row in west["sweeping"]} == {"Mon"}
    assert (west["regulations"][0]["rpparea1"], west["regulations"][0]["rpparea2"]) == areas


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


# Francisco St, Van Ness to Polk: the south curb is A + M; the north curb (a school)
# has no permit or time limit on record. Reported on device near Polk: the next
# block's curbs (Polk to Larkin, "A, M-Sa 8am-9pm") leaked onto both sides.
@pytest.mark.parametrize("lng", [-122.4246, -122.4242, -122.4238, -122.4234])
def test_francisco_van_ness_to_polk_sides(data, lng):
    south = lookup(data, 37.80310, lng, street="Francisco Street")
    assert south["blockside"] == "South"
    assert [r["objectid"] for r in south["regulations"]] == ["3159"]
    north = lookup(data, 37.80310, lng, street="Francisco Street", side=south["other_side"]["blockside"])
    assert north["blockside"] == "North"
    assert north["regulations"] == []
    assert {row["weekday"] for row in north["sweeping"]} == {"Mon"}


# Located on Chestnut between Van Ness and Polk (a block with no sweeping line), then
# picked a street that's a block away: its rules must not be Chestnut's.
@pytest.mark.parametrize("street", ["Francisco Street", "Van Ness Avenue"])
def test_picking_a_street_a_block_away_is_not_found(data, street):
    result = lookup(data, 37.80228, -122.4237, street=street)
    assert result["street_found"] is False
    assert result["regulations"] == []


def test_own_unswept_block_still_found(data):
    result = lookup(data, 37.80228, -122.4237, street="Chestnut Street")
    assert result["street_found"] is True
    assert result["regulations"][0]["objectid"] == "5715"


# Street grade from lidar (data/street_grades.json, scripts/fetch_street_grades.py).
needs_grades = pytest.mark.skipif(
    not (DATA_DIR / "street_grades.json").exists(), reason="run scripts/fetch_street_grades.py"
)


@needs_grades
def test_chestnut_van_ness_to_polk_grade(data):
    # Unswept block: the grade comes from the street's own centerline. ~7%, falling
    # from Polk (38m) to Van Ness (29m).
    grade = lookup(data, 37.80240, -122.4239, street="Chestnut Street")["grade"]
    assert 6 <= grade["percent"] <= 9
    assert grade["downhill_toward"] == "Van Ness Ave"


@needs_grades
@pytest.mark.parametrize("north_m", [-40, 40])
def test_chestnut_grade_with_indoor_gps_drift(data, north_m):
    # Indoors the fix lands well off the street; the other cards still answer for
    # Chestnut there, so the grade must too (it used to give up past 30m).
    lat, lng = offset((37.80240, -122.4239), 0, north_m)
    result = lookup(data, lat, lng, street="Chestnut Street")
    assert result["street_found"]
    assert 6 <= result["grade"]["percent"] <= 9
    assert result["grade"]["downhill_toward"] == "Van Ness Ave"


@needs_grades
def test_van_ness_is_flat(data):
    grade = lookup(data, 37.80270, -122.42490, street="Van Ness Avenue")["grade"]
    assert grade["percent"] < 2


@needs_grades
@pytest.mark.parametrize(
    "street, point, official",
    [
        # SF Public Works' published steepest blocks.
        ("22nd Street", (37.75486, -122.42829), 31.5),  # Church to Vicksburg, mid-block
        ("Jones Street", (37.80008, -122.41585), 29.0),  # Union to Filbert, mid-block
        ("Duboce Avenue", (37.76902, -122.43795), 27.9),  # Buena Vista to Alpine
        # Filbert, Hyde to Leavenworth: terraced, so only its steep stretch is 31.5%.
        ("Filbert Street", (37.80029, -122.41800), 31.5),
    ],
)
def test_steepest_blocks(data, street, point, official):
    grade = lookup(data, *point, street=street)["grade"]
    assert abs(grade["percent"] - official) <= 2


needs_curbs = pytest.mark.skipif(not (DATA_DIR / "curbs.json").exists(), reason="run scripts/fetch_curbs.py")


def zone_here(curb):
    return next(z for z in curb["zones"] if z["start_m"] <= curb["at_m"] <= z["end_m"])


@needs_curbs
def test_francisco_north_has_the_school_shuttle_zone(data):
    # Francisco St, Van Ness-Polk, north side (the school): a commuter shuttle zone
    # Tue-Fri 7:00-16:30 (Mon from 8:00) mid-block, free parking either side.
    lat, lng = offset((37.80345, -122.4238), -20, 0)
    curb = lookup(data, lat, lng, street="Francisco Street", side="North")["curb"]
    assert (curb["from_st"], curb["to_st"]) == ("POLK ST", "VAN NESS AVE")
    assert (curb["from_dir"], curb["to_dir"]) == ("E", "W")  # Polk is east of Van Ness
    zone = zone_here(curb)
    assert zone["kind"] == "shuttle"
    assert {(r["start"], r["end"]) for r in zone["rules"] if r["activity"] == "loading"} == {("07:00", "16:30"), ("08:00", "16:30")}


@needs_curbs
def test_francisco_south_has_no_shuttle_zone(data):
    curb = lookup(data, 37.80318, -122.4238, street="Francisco Street", side="South")["curb"]
    assert "shuttle" not in {z["kind"] for z in curb["zones"]}


@needs_curbs
def test_chestnut_two_hour_spaces_are_parking(data):
    # The generic all-day "no parking" policy on these zones must not turn ordinary
    # 2-hour spaces into no parking.
    curb = lookup(data, 37.80250, -122.4237, street="Chestnut Street")["curb"]
    zone = zone_here(curb)
    assert zone["kind"] == "parking"
    assert [r["max_stay_h"] for r in zone["rules"]] == [2]


@needs_curbs
def test_van_ness_west_is_bus_zones_and_driveways(data):
    # The user's observation: no parking spots on this stretch of the west side.
    curb = lookup(data, 37.80275, -122.42500, street="Van Ness Avenue", side="West")["curb"]
    kinds = [z["kind"] for z in curb["zones"]]
    assert "bus" in kinds
    assert (curb["from_dir"], curb["to_dir"]) == ("S", "N")  # Chestnut is south of Francisco
    parking_m = sum(z["end_m"] - z["start_m"] for z in curb["zones"] if z["kind"] == "parking")
    assert parking_m < 10
