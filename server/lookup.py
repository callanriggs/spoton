"""The /nearby lookup: which street block and which side of it a point is on, and
every rule that applies there. Kept free of FastAPI and of file loading so it can be
tested against small hand-built datasets as well as the real ones.
"""
import math
from collections import defaultdict
from dataclasses import dataclass, field

from server.geo import LocalProjection, _nearest_on_lines, _project_lines, nearest_matches, side_of_line
from server.streets import normalize_street_name

# How far (meters) a rule's geometry can be from the user's point and still count as
# "applies here". GPS indoors commonly drifts 20-50m+, so these keep real margin.
SWEEPING_MAX_M = 75
REGULATION_MAX_M = 75
METER_MAX_M = 30

# A regulation belongs to the matched block only if, where it passes the user, it
# runs alongside that block's centerline: close to it (curbside regulation lines sit
# 3-16m off the centerline; 30m+ is already a neighboring street or alley) and
# parallel to it (which rules out the cross street's regulations at a corner).
REGULATION_CURB_MAX_M = 25
REGULATION_MIN_PARALLEL = math.cos(math.radians(30))

REGULATION_LIMIT = 5
CANDIDATE_LIMIT = 5

OPPOSITE_BLOCKSIDE = {
    "North": "South",
    "South": "North",
    "East": "West",
    "West": "East",
    "NorthEast": "SouthWest",
    "SouthWest": "NorthEast",
    "NorthWest": "SouthEast",
    "SouthEast": "NorthWest",
}


@dataclass
class Datasets:
    sweeping: list[dict]
    regulations: list[dict]
    meters: list[dict]
    sweeping_by_cnn: dict[str, list[dict]] = field(default_factory=dict)

    def __post_init__(self):
        if not self.sweeping_by_cnn:
            by_cnn: dict[str, list[dict]] = defaultdict(list)
            for row in self.sweeping:
                by_cnn[row["cnn"]].append(row)
            self.sweeping_by_cnn = dict(by_cnn)


def _blockside_label(block_rows: list[dict], side: str) -> str | None:
    """Human label ("North", ...) for one side of a block. Some rows lack one, and a
    side with no sweeping has no rows at all, so fall back to the opposite of the
    other side's label."""
    for row in block_rows:
        if row.get("cnnrightleft") == side and row.get("blockside"):
            return row["blockside"]
    for row in block_rows:
        if row.get("cnnrightleft") != side and row.get("blockside") in OPPOSITE_BLOCKSIDE:
            return OPPOSITE_BLOCKSIDE[row["blockside"]]
    return None


def _regulations_on_block_side(
    data: Datasets, lat: float, lng: float, anchor_line: dict, side: str
) -> list[dict]:
    """Regulations that run along the matched block on the user's side of it, nearest
    to the user first."""
    proj = LocalProjection(lat, lng)
    anchor = _project_lines(proj, anchor_line)
    want_side = 1 if side == "L" else -1
    result = []
    for distance, row in nearest_matches(data.regulations, "shape", lat, lng, REGULATION_MAX_M):
        reg_hit = _nearest_on_lines((0.0, 0.0), _project_lines(proj, row.get("shape")))
        if not reg_hit:
            continue
        # Where this regulation passes closest to the user, how does it sit relative
        # to the block's centerline?
        on_anchor = _nearest_on_lines(reg_hit.foot, anchor)
        if not on_anchor or on_anchor.distance_m > REGULATION_CURB_MAX_M:
            continue
        parallel = abs(
            reg_hit.direction[0] * on_anchor.direction[0] + reg_hit.direction[1] * on_anchor.direction[1]
        )
        if parallel < REGULATION_MIN_PARALLEL:
            continue
        if on_anchor.side != want_side:
            continue
        result.append(row)
        if len(result) >= REGULATION_LIMIT:
            break
    return result


def lookup(data: Datasets, lat: float, lng: float, street: str | None = None, side: str | None = None) -> dict:
    """`street` is an optional hint: the client's own reverse-geocoded street name, or
    the user's manual pick. It's more reliable than raw distance at a corner, so when
    given, everything is anchored to that street -- and if no block of that street is
    nearby, the answer is "no data", never a different street's data under this
    street's name.

    `side` ('L'/'R') overrides which side of the block the user is on. Otherwise it's
    worked out from which side of the centerline the point falls."""
    sweep_hits = nearest_matches(data.sweeping, "line", lat, lng, SWEEPING_MAX_M)

    nearest = None
    hint = normalize_street_name(street) if street else None
    if hint:
        nearest = next((row for _, row in sweep_hits if normalize_street_name(row["corridor"]) == hint), None)
    elif sweep_hits:
        nearest = sweep_hits[0][1]

    corridor = cnn = chosen_side = blockside = line = None
    other_side = None
    sweeping_result: list[dict] = []
    if nearest:
        cnn, corridor, line = nearest["cnn"], nearest["corridor"], nearest["line"]
        block_rows = data.sweeping_by_cnn.get(cnn, [])
        if side in ("L", "R"):
            chosen_side = side
        else:
            # Exactly on the centerline is rare and GPS can't tell anyway; pick the side
            # the nearest row is on and let the user flip it.
            chosen_side = side_of_line(lat, lng, nearest["line"]) or nearest.get("cnnrightleft") or "R"
        sweeping_result = [r for r in block_rows if r.get("cnnrightleft") == chosen_side]
        blockside = _blockside_label(block_rows, chosen_side)
        flipped = "L" if chosen_side == "R" else "R"
        other_side = {"side": flipped, "blockside": _blockside_label(block_rows, flipped)}

    if nearest:
        regulation_result = _regulations_on_block_side(data, lat, lng, nearest["line"], chosen_side)
    else:
        # No sweeping centerline to anchor to (plenty of real blocks are never swept).
        # Regulations carry no street name, so the nearest by raw distance is the best
        # available; returning none would read as "no permit needed", which is worse.
        regulation_result = [
            row for _, row in nearest_matches(data.regulations, "shape", lat, lng, REGULATION_MAX_M, limit=REGULATION_LIMIT)
        ]

    meter_hits = nearest_matches(data.meters, "shape", lat, lng, METER_MAX_M)
    if hint:
        meter_result = [row for _, row in meter_hits if normalize_street_name(row.get("street_name")) == hint]
    else:
        meter_result = [row for _, row in meter_hits]

    # Distinct nearby streets, nearest first, for the "not this street?" picker.
    candidates: list[str] = []
    for _, row in sweep_hits:
        if row["corridor"] not in candidates:
            candidates.append(row["corridor"])
        if len(candidates) >= CANDIDATE_LIMIT:
            break
    # The street we're anchored to must always be offered, even if five closer ones
    # crowded it out -- otherwise there's no way back to it from the picker.
    if corridor and corridor not in candidates:
        candidates.append(corridor)

    return {
        "corridor": corridor,
        "cnn": cnn,
        # The matched block's centerline, for the map highlight -- present even when
        # the user's side has no sweeping rows to take it from.
        "line": line,
        "side": chosen_side,
        "blockside": blockside,
        "other_side": other_side,
        "sweeping": sweeping_result,
        "regulations": regulation_result,
        "meters": meter_result,
        "candidates": candidates,
    }
