"""The curb the user is parked at: SFMTA Digital Curb zones (data/curbs.json, built by
scripts/fetch_curbs.py) along the user's side of the block.

A *face* is one side of one block (the API's per-face ref_id); its zones tile it
end to end -- driveways, red curb, bus stops, loading zones and ordinary parking
between them. The server picks the face and says what each zone is; whether a zone's
rules are in force *right now* is worked out by the app against the phone's clock
(app/src/lib/curb.ts), like street cleaning.

Two quirks of the data handled here:
  * zones carry no side of street (`side` is always null), so the face is chosen by
    geometry: of the user's street's faces beside them, the one farthest toward the
    side the rest of the lookup settled on ("North", "West", ...);
  * a generic "no parking, 24/7" policy with no purpose is attached to nearly every
    zone, including ordinary 2-hour spaces (Chestnut St, Van Ness-Polk) where parking
    is plainly allowed. It only means "no parking" where the zone has no parking rule
    of its own (corner and driveway gaps).
"""
import math
import re
import time
from collections import defaultdict
from dataclasses import dataclass, field

from server.geo import LocalProjection, _M_PER_DEG_LAT, _nearest_on_lines, _project_lines
from server.streets import normalize_street_name

# How far a face can be from the user and still be theirs: same margin as the other
# rules (indoor GPS drifts 30m+), and wider than any SF street's curb-to-curb.
FACE_SEARCH_M = 75
# How far past a face's ends the user can be (GPS error, standing at the corner).
FACE_END_SLACK_M = 10
# Faces of one street run parallel to it; a cross street's are ~90 degrees off.
FACE_MIN_PARALLEL = math.cos(math.radians(30))
GRID_DEG = 0.001  # ~110m x 90m cells

ALL_DAY = ("00:00", "23:59")


@dataclass
class CurbIndex:
    zones: list[dict]
    policies: dict[str, dict]
    faces: dict[str, list[dict]] = field(default_factory=dict)
    grid: dict[tuple[int, int], list[int]] = field(default_factory=dict)

    def __post_init__(self):
        faces: dict[str, list[dict]] = defaultdict(list)
        grid: dict[tuple[int, int], list[int]] = defaultdict(list)
        for i, zone in enumerate(self.zones):
            if zone.get("face"):
                faces[zone["face"]].append(zone)
            coords = zone["line"]["coordinates"]
            lngs, lats = [c[0] for c in coords], [c[1] for c in coords]
            for gx in range(_cell(min(lngs)), _cell(max(lngs)) + 1):
                for gy in range(_cell(min(lats)), _cell(max(lats)) + 1):
                    grid[(gx, gy)].append(i)
        for face_zones in faces.values():
            face_zones.sort(key=lambda z: (z.get("start_m") or 0.0))
        self.faces, self.grid = dict(faces), dict(grid)

    def near(self, lat: float, lng: float, radius_m: float) -> list[dict]:
        reach_lat = radius_m / _M_PER_DEG_LAT
        reach_lng = radius_m / (_M_PER_DEG_LAT * math.cos(math.radians(lat)))
        seen: set[int] = set()
        for gx in range(_cell(lng - reach_lng), _cell(lng + reach_lng) + 1):
            for gy in range(_cell(lat - reach_lat), _cell(lat + reach_lat) + 1):
                seen.update(self.grid.get((gx, gy), ()))
        return [self.zones[i] for i in sorted(seen)]


def _cell(degrees: float) -> int:
    return math.floor(degrees / GRID_DEG)


# --- What a zone is ---------------------------------------------------------------

def _is_generic_no_parking(rule: dict) -> bool:
    """The catch-all "no parking, every day, all day" with no purpose or user class."""
    return (
        rule["activity"] == "no parking"
        and not rule["purposes"]
        and not rule["users"]
        and (rule["start"], rule["end"]) == ALL_DAY
        and len(rule["days"]) in (0, 7)
    )


# Spans dated beyond this (epoch ms, ~2100) are open-ended; the API's "no end" is
# 253402214400000 and policies use 7289568000000.
OPEN_ENDED_MS = 4_000_000_000_000


_TIME = re.compile(r"(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?", re.IGNORECASE)


def _hhmm(value: str | None, default: str) -> str:
    """"8:00:00" -> "08:00", "12/30/1899 4:00:00 PM" -> "16:00" (a spreadsheet-style
    date some rows carry); the data mixes formats. Anything unreadable falls back to
    `default` rather than failing the whole lookup."""
    match = _TIME.search(value or "")
    if not match:
        return default
    hours, minutes, period = int(match[1]), int(match[2]), (match[3] or "").upper()
    if period == "PM" and hours < 12:
        hours += 12
    elif period == "AM" and hours == 12:
        hours = 0
    return f"{hours:02d}:{minutes:02d}" if hours < 24 and minutes < 60 else default


def _activity(value: str | None) -> str | None:
    activity = (value or "").strip().lower() or None
    return "no parking" if activity == "no stopping" else activity


def _classes(values: list[str] | None) -> list[str]:
    """Lowercased, "six_wheeled_truck" -> "six wheeled truck"."""
    return [v.strip().lower().replace("_", " ") for v in values or []]


def zone_rules(zone: dict, policies: dict[str, dict], now_ms: float | None = None) -> list[dict]:
    """The zone's rules flattened for the app, one per (rule, time span): activity,
    who/what for, max stay, days, hours and priority (lower wins), normalized.

    Spans that ended before `now_ms` are dropped: the data keeps every past temporary
    street closure (1,600+, a few dozen in force at a time). A dated span still to
    come carries `from_ms`/`to_ms` so the app applies it only within its dates."""
    now_ms = time.time() * 1000 if now_ms is None else now_ms
    rules = []
    for pid in zone.get("policies", []):
        policy = policies.get(pid)
        if not policy:
            continue
        for rule in policy.get("rules", []):
            activity = _activity(rule.get("activity"))
            if not activity:
                continue
            for span in policy.get("time_spans") or [{}]:
                end_ms = span.get("end_date")
                if end_ms is not None and end_ms <= now_ms:
                    continue
                entry = {
                    "activity": activity,
                    "purposes": _classes(rule.get("purposes")),
                    "users": _classes(rule.get("user_classes")),
                    "except": _classes(rule.get("user_classes_except")),
                    "max_stay_h": _max_stay_hours(rule),
                    "paid": bool(rule.get("paid")),
                    "days": [d.lower()[:3] for d in span.get("days_of_week", [])],
                    "start": _hhmm(span.get("time_of_day_start"), ALL_DAY[0]),
                    "end": _hhmm(span.get("time_of_day_end"), ALL_DAY[1]),
                    "priority": policy.get("priority"),
                }
                if end_ms is not None and end_ms < OPEN_ENDED_MS:
                    entry["from_ms"] = span.get("start_date")
                    entry["to_ms"] = end_ms
                entry["generic"] = _is_generic_no_parking(entry)
                rules.append(entry)
    has_parking = any(r["activity"] == "parking" for r in rules)
    # The generic all-day "no parking" contradicts a zone's own parking rules (it's on
    # ordinary 2-hour spaces); it only stands where nothing else says parking is OK:
    # a red curb (confirmed at Chestnut & Polk), or no parking at all (Van Ness west,
    # which also has posted cleaning hours, so those don't count as parking).
    rules = [r for r in rules if not (r["generic"] and has_parking)]
    for r in rules:
        del r["generic"]
    return rules


def _max_stay_hours(rule: dict) -> float | None:
    stay = rule.get("max_stay")
    if not stay:
        return None  # 0 on closures: "no stay", not a limit
    unit = (rule.get("max_stay_unit") or "hour").lower()
    return {"minute": stay / 60, "min": stay / 60, "hour": stay, "day": stay * 24}.get(unit, stay)


# User classes / purposes -> zone kind, checked in this order (first match wins).
# Unlisted classes fall through to "parking" (with the class shown as a restriction)
# or "no_parking".
_KIND_BY_PURPOSE = [
    ("driveway", "driveway"),
    ("crosswalk", "crosswalk"),
    ("curb ramp", "no_parking"),
    ("parklet", "no_parking"),
    ("accessible loading", "passenger"),
]
_KIND_BY_USER = [
    ("transit vehicle", "bus"),
    ("tour bus", "bus"),
    ("accessible permit", "disabled"),
    ("commercial", "loading"),
    ("six wheeled truck", "loading"),
    ("passenger", "passenger"),
    ("commuter shuttle", "shuttle"),
    ("school bus", "shuttle"),
    ("taxi", "taxi"),
    ("carshare", "carshare"),
    ("car share", "carshare"),
    ("bikeshare", "bikeshare"),
    ("motorcycle", "motorcycle"),
    # Spaces held for particular vehicles; an ordinary car can't use them.
    ("government", "reserved"),
    ("authorized", "reserved"),
    ("fire department", "reserved"),
    ("valet", "reserved"),
    ("university permit", "reserved"),
    ("patrons", "reserved"),
    ("farmers market", "reserved"),
    ("electric", "reserved"),
]
# Rules that only apply now and then don't define what a stretch of curb *is*.
_OCCASIONAL_PURPOSES = {"street cleaning", "temp street closure", "tow away", "peak hour tow away"}


def zone_kind(rules: list[dict], unserved: bool = False) -> str:
    """One word for what the curb is, for its colour on the strip and the card's
    headline: driveway, crosswalk, bus, disabled, loading, passenger, shuttle, taxi,
    carshare, bikeshare, motorcycle, reserved, no_parking, parking -- or unknown, for a zone
    whose rules the API doesn't serve (~10k of 366k), which must not read as
    ordinary parking."""
    if unserved and not rules:
        return "unknown"
    standing = [r for r in rules if not _OCCASIONAL_PURPOSES & set(r["purposes"])]
    for purpose, kind in _KIND_BY_PURPOSE:
        if any(purpose in r["purposes"] for r in standing):
            return kind
    for user, kind in _KIND_BY_USER:
        if any(any(user in u for u in r["users"]) for r in standing if r["activity"] != "no parking"):
            return kind
    if any(r["activity"] == "parking" and not r["users"] for r in standing):
        return "parking"
    if any(r["activity"] == "parking" for r in standing):
        return "parking"  # permit-only parking is still parking; the app explains who
    if any(r["activity"] == "no parking" and (r["start"], r["end"]) == ALL_DAY for r in standing):
        return "no_parking"
    # Nothing but street cleaning (or nothing at all): ordinary unrestricted parking.
    return "parking"


# --- Which face, and where on it ------------------------------------------------

def _face_hit(proj: LocalProjection, face_zones: list[dict]):
    """Nearest point of a face to the user (origin): (hit, zone it's on)."""
    best = None
    for zone in face_zones:
        hit = _nearest_on_lines((0.0, 0.0), _project_lines(proj, zone["line"]))
        if hit and (best is None or hit.distance_m < best[0].distance_m):
            best = (hit, zone)
    return best


def _face_direction(proj: LocalProjection, face_zones: list[dict]) -> tuple[float, float]:
    first = _project_lines(proj, face_zones[0]["line"])[0][0]
    last = _project_lines(proj, face_zones[-1]["line"])[0][-1]
    length = math.hypot(last[0] - first[0], last[1] - first[1]) or 1.0
    return ((last[0] - first[0]) / length, (last[1] - first[1]) / length)


def _beyond_face(proj: LocalProjection, face_zones: list[dict]) -> float:
    """How far the user is past either end of the face, along it (0 when beside it)."""
    first = _project_lines(proj, face_zones[0]["line"])[0][0]
    last = _project_lines(proj, face_zones[-1]["line"])[0][-1]
    ux, uy = last[0] - first[0], last[1] - first[1]
    length = math.hypot(ux, uy)
    if not length:
        return 0.0
    t = (-first[0] * ux - first[1] * uy) / length**2  # user at the origin
    return max(0.0, -t * length, (t - 1) * length)


def _cardinal(dx: float, dy: float) -> str:
    """"N", "E", "S" or "W": the nearest of the four to a direction (east, north)."""
    if abs(dx) >= abs(dy):
        return "E" if dx >= 0 else "W"
    return "N" if dy >= 0 else "S"


def _along_zone(proj: LocalProjection, zone: dict) -> float:
    """Meters along the zone's own line to its point nearest the user, scaled to the
    zone's reference length (start_m..end_m)."""
    points = _project_lines(proj, zone["line"])[0]
    walked, best, along = 0.0, None, 0.0
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        length = math.hypot(bx - ax, by - ay)
        if length:
            t = max(0.0, min(1.0, (-ax * (bx - ax) - ay * (by - ay)) / length**2))
            d = math.hypot(ax + t * (bx - ax), ay + t * (by - ay))
            if best is None or d < best:
                best, along = d, walked + t * length
        walked += length
    ref_length = (zone.get("end_m") or 0.0) - (zone.get("start_m") or 0.0)
    return along * (ref_length / walked) if walked and ref_length > 0 else along


def curb_at(
    index: CurbIndex | None,
    lat: float,
    lng: float,
    street: str | None,
    toward: tuple[float, float] | None,
) -> dict | None:
    """The user's block face and its zones, or None when there's no curb data here.

    `street` is the normalized street the rest of the answer is about; `toward` the
    unit (east, north) direction of the user's side of it ("North" -> (0, 1)), or None
    to take the face nearest the user."""
    if not index or not street:
        return None
    proj = LocalProjection(lat, lng)
    face_ids = {
        zone["face"]
        for zone in index.near(lat, lng, FACE_SEARCH_M)
        if zone.get("face") and normalize_street_name(zone.get("street")) == street
    }
    candidates = []
    for face_id in face_ids:
        face_zones = index.faces[face_id]
        found = _face_hit(proj, face_zones)
        if not found or found[0].distance_m > FACE_SEARCH_M:
            continue
        beyond = _beyond_face(proj, face_zones)
        if beyond > FACE_END_SLACK_M:
            continue
        candidates.append((face_id, face_zones, found, beyond))
    if not candidates:
        return None

    if toward:
        # The street's direction, from the nearest face: faces across it are parallel.
        nearest = min(candidates, key=lambda c: c[2][0].distance_m)
        street_dir = _face_direction(proj, nearest[1])
        parallel = [
            c
            for c in candidates
            if abs(sum(a * b for a, b in zip(_face_direction(proj, c[1]), street_dir))) >= FACE_MIN_PARALLEL
        ]

        # Beside the user beats past an end (that's the next block's face); then the
        # face farthest toward the user's side -- on a divided street, the outer curb
        # rather than the median's.
        def key(c):
            foot = c[2][0].foot
            return (c[3] == 0, foot[0] * toward[0] + foot[1] * toward[1])

        face_id, face_zones, (hit, zone), _ = max(parallel or candidates, key=key)
    else:
        face_id, face_zones, (hit, zone), _ = min(candidates, key=lambda c: (c[3] > 0, c[2][0].distance_m))

    at_m = (zone.get("start_m") or 0.0) + _along_zone(proj, zone)
    zones_out = []
    for z in face_zones:
        rules = zone_rules(z, index.policies)
        zones_out.append(
            {
                "start_m": z.get("start_m"),
                "end_m": z.get("end_m"),
                "kind": zone_kind(rules, bool(z.get("unserved_policies"))),
                "spaces": z.get("spaces"),
                "rules": rules,
            }
        )
    first = face_zones[0]
    # Which way each end of the face lies (zones run from_st -> to_st), so the app can
    # label and orient the strip like a map: "W" ... "E".
    toward_end = _face_direction(proj, face_zones)
    return {
        "street": first.get("street"),
        "from_st": first.get("from_st"),
        "to_st": first.get("to_st"),
        "from_dir": _cardinal(-toward_end[0], -toward_end[1]),
        "to_dir": _cardinal(*toward_end),
        "length_m": max((z.get("end_m") or 0.0) for z in face_zones),
        "at_m": round(at_m, 1),
        # How far the user's fix is from this curb: big means GPS is too rough to
        # trust a zone-level answer (zones are often shorter than GPS error).
        "distance_m": round(hit.distance_m, 1),
        "zones": zones_out,
    }
