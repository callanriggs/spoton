"""Curb zones: picking the user's block face, classifying zones, the generic
"no parking" policy."""
import json
import math
from pathlib import Path

import pytest

from server.curbs import CurbIndex, curb_at, zone_kind, zone_rules

LAT0, LNG0 = 37.80, -122.42
M_LAT = 1 / 111195
M_LNG = 1 / (111195 * math.cos(math.radians(LAT0)))
WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def at(east_m, north_m):
    return LAT0 + north_m * M_LAT, LNG0 + east_m * M_LNG


def line(x0, x1, north_m):
    (la, lo), (lb, lb_) = at(x0, north_m), at(x1, north_m)
    return {"type": "LineString", "coordinates": [[lo, la], [lb_, lb]]}


def policy(activity, priority=20, days=WEEK, start="00:00", end="23:59", **rule):
    return {
        "priority": priority,
        "rules": [{"activity": activity, **rule}],
        "time_spans": [{"days_of_week": days, "time_of_day_start": start, "time_of_day_end": end}],
    }


POLICIES = {
    "generic": policy("no parking", priority=11),
    "two_hour": policy("parking", days=WEEK[:5], start="08:00", end="18:00", max_stay=2, max_stay_unit="hour"),
    "driveway": policy("no parking", priority=11, purposes=["driveway"]),
    "bus": policy("loading", user_classes=["transit vehicle"]),
    "cleaning": policy("no parking", priority=11, days=["mon"], start="06:00", end="08:00", purposes=["street cleaning"]),
    "shuttle": policy("loading", priority=21, days=WEEK[:5], start="07:00", end="16:30", user_classes=["commuter shuttle"]),
}


def zone(face, x0, x1, north_m, policies, street="CHESTNUT ST"):
    return {
        "id": f"{face}-{x0}",
        "street": street,
        "from_st": "POLK ST",
        "to_st": "VAN NESS AVE",
        "face": face,
        "start_m": float(x0),
        "end_m": float(x1),
        "spaces": 1,
        "line": line(x0, x1, north_m),
        "policies": policies,
    }


def street(north_m=8.0, south_m=-8.0, name="CHESTNUT ST"):
    """A 100m east-west block: north face is driveway/2-hour/bus, south face is a
    corner red zone then 2-hour spaces."""
    return [
        zone("N", 0, 30, north_m, ["driveway", "generic"], name),
        zone("N", 30, 60, north_m, ["two_hour", "generic", "cleaning"], name),
        zone("N", 60, 100, north_m, ["bus", "generic"], name),
        zone("S", 0, 10, south_m, ["generic"], name),
        zone("S", 10, 100, south_m, ["two_hour", "generic"], name),
    ]


def index(zones):
    return CurbIndex(zones=zones, policies=POLICIES)


class TestZoneKind:
    def kind(self, *pids):
        return zone_kind(zone_rules({"policies": list(pids)}, POLICIES))

    def test_generic_no_parking_is_dropped_where_parking_is_allowed(self):
        rules = zone_rules({"policies": ["two_hour", "generic"]}, POLICIES)
        assert [r["activity"] for r in rules] == ["parking"]
        assert self.kind("two_hour", "generic") == "parking"

    def test_generic_no_parking_alone_is_no_parking(self):
        assert self.kind("generic") == "no_parking"

    def test_kinds(self):
        assert self.kind("driveway", "generic") == "driveway"
        assert self.kind("bus", "generic") == "bus"
        assert self.kind("shuttle", "cleaning") == "shuttle"

    def test_only_street_cleaning_is_ordinary_parking(self):
        # Francisco St by the school: long free stretches with just Monday cleaning.
        assert self.kind("cleaning") == "parking"

    def test_zone_with_unserved_rules_is_unknown_not_parking(self):
        assert zone_kind([], unserved=True) == "unknown"
        assert zone_kind(zone_rules({"policies": ["two_hour"]}, POLICIES), unserved=True) == "parking"

    def test_expired_temporary_closures_are_dropped(self):
        day = 86_400_000
        closure = {
            "priority": 11,
            "rules": [{"activity": "no parking", "purposes": ["TEMP STREET CLOSURE"], "max_stay": 0}],
            "time_spans": [{"days_of_week": ["wed"], "time_of_day_start": "11:00", "time_of_day_end": "23:00",
                            "start_date": 10 * day, "end_date": 11 * day}],
        }
        policies = {**POLICIES, "closure": closure}
        zone_ = {"policies": ["two_hour", "closure"]}
        assert len(zone_rules(zone_, policies, now_ms=12 * day)) == 1  # ended
        (_, upcoming) = zone_rules(zone_, policies, now_ms=5 * day)
        assert upcoming["purposes"] == ["temp street closure"]
        assert (upcoming["from_ms"], upcoming["to_ms"]) == (10 * day, 11 * day)
        assert upcoming["max_stay_h"] is None  # 0 means "no stay", not a limit
        assert zone_kind(zone_rules(zone_, policies, now_ms=5 * day)) == "parking"

    def test_messy_values_are_normalized(self):
        policies = {
            "odd": {
                "priority": 20,
                "rules": [{"activity": "Parking", "max_stay": 30, "max_stay_unit": "min", "user_classes": ["six_wheeled_truck"]}],
                "time_spans": [{"days_of_week": ["mon"], "time_of_day_start": "8:00:00", "time_of_day_end": "18:00:00"}],
            },
            "no_stopping": {"priority": 11, "rules": [{"activity": "no stopping"}], "time_spans": [{}]},
        }
        (rule,) = zone_rules({"policies": ["odd"]}, policies)
        assert (rule["activity"], rule["start"], rule["end"], rule["max_stay_h"]) == ("parking", "08:00", "18:00", 0.5)
        assert zone_kind([rule]) == "loading"
        assert zone_kind(zone_rules({"policies": ["no_stopping"]}, policies)) == "no_parking"

    def test_spreadsheet_style_times(self):
        from server.curbs import _hhmm

        assert _hhmm("12/30/1899 4:00:00 PM", "00:00") == "16:00"
        assert _hhmm("12/30/1899 9:30:00 AM", "00:00") == "09:30"
        assert _hhmm("12/30/1899 12:20:00 PM", "00:00") == "12:20"
        assert _hhmm("8:00:00", "00:00") == "08:00"
        assert _hhmm("garbage", "23:59") == "23:59"

    def test_every_rule_in_the_city_parses(self):
        # Guards the whole /nearby lookup: one unreadable value used to raise.
        path = Path(__file__).resolve().parent.parent / "data" / "curbs.json"
        if not path.exists():
            pytest.skip("run scripts/fetch_curbs.py")
        data = json.loads(path.read_text(encoding="utf-8"))
        for zone_ in data["zones"]:
            zone_kind(zone_rules(zone_, data["policies"]), bool(zone_.get("unserved_policies")))

    def test_reserved_spaces(self):
        policies = {"gov": policy("parking", user_classes=["government"])}
        assert zone_kind(zone_rules({"policies": ["gov"]}, policies)) == "reserved"

    def test_rule_fields(self):
        (rule,) = zone_rules({"policies": ["two_hour"]}, POLICIES)
        assert rule["max_stay_h"] == 2
        assert rule["days"] == WEEK[:5]
        assert (rule["start"], rule["end"]) == ("08:00", "18:00")


class TestCurbAt:
    def test_picks_the_face_toward_the_users_side(self):
        lat, lng = at(45, 2)  # nearer the north curb...
        curb = curb_at(index(street()), lat, lng, "chestnut st", (0.0, -1.0))  # ...but on the south side
        assert [z["kind"] for z in curb["zones"]] == ["no_parking", "parking"]

    def test_nearest_face_without_a_side(self):
        lat, lng = at(45, 6)
        curb = curb_at(index(street()), lat, lng, "chestnut st", None)
        assert [z["kind"] for z in curb["zones"]] == ["driveway", "parking", "bus"]

    def test_position_along_the_face(self):
        lat, lng = at(45, 6)
        curb = curb_at(index(street()), lat, lng, "chestnut st", (0.0, 1.0))
        assert abs(curb["at_m"] - 45) < 0.5
        assert curb["length_m"] == 100
        assert curb["distance_m"] < 3

    def test_compass_direction_of_each_end(self):
        lat, lng = at(45, 6)
        curb = curb_at(index(street()), lat, lng, "chestnut st", None)
        assert (curb["from_dir"], curb["to_dir"]) == ("W", "E")  # zones drawn west to east

    def test_other_streets_are_ignored(self):
        lat, lng = at(45, 6)
        assert curb_at(index(street(name="LOMBARD ST")), lat, lng, "chestnut st", None) is None

    def test_next_block_is_not_this_one(self):
        lat, lng = at(130, 8)  # 30m past the face's end
        assert curb_at(index(street()), lat, lng, "chestnut st", (0.0, 1.0)) is None

    def test_divided_street_takes_the_outer_curb(self):
        # Van Ness-style: each roadway has two faces, the inner ones on the median.
        zones = [
            zone("W-outer", 0, 100, 20, ["bus"], "VAN NESS AVE"),
            zone("W-median", 0, 100, 4, ["generic"], "VAN NESS AVE"),
            zone("E-median", 0, 100, -4, ["generic"], "VAN NESS AVE"),
            zone("E-outer", 0, 100, -20, ["two_hour"], "VAN NESS AVE"),
        ]
        lat, lng = at(50, 6)
        north = curb_at(index(zones), lat, lng, "van ness ave", (0.0, 1.0))
        south = curb_at(index(zones), lat, lng, "van ness ave", (0.0, -1.0))
        assert north["zones"][0]["kind"] == "bus"
        assert south["zones"][0]["kind"] == "parking"

    def test_no_data(self):
        lat, lng = at(45, 6)
        assert curb_at(None, lat, lng, "chestnut st", None) is None
        assert curb_at(index(street()), lat, lng, None, None) is None
