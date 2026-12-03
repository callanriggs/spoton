"""The /nearby lookup: which street block and which side of it a point is on, and
every rule that applies there. Kept free of FastAPI and of file loading so it can be
tested against small hand-built datasets as well as the real ones.
"""
import math
from collections import defaultdict
from dataclasses import dataclass, field

from server.geo import (
    LocalProjection,
    _nearest_on_lines,
    _project_lines,
    nearest_hits,
    nearest_matches,
    nearest_on_geometry,
    side_of_line,
)
from server.curbs import CurbIndex, curb_at
from server.grade import grade_at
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
# Searches for a block's curbs start from the point on its centerline beside the user,
# but at least this far inside the block: centerlines end at the intersection center,
# where the next block's curbs (same street, same side, other rules) are as close as
# this block's own.
BLOCK_INSET_M = 15
# How far past the end of a block's centerline a curb line may reach and still be that
# block's. Centerlines end at the intersection center and curbs 5m+ short of it.
REGULATION_PAST_END_M = 3

# A block's centerline runs intersection to intersection. A point more than this far
# past either end is on the next block -- which, if it has no line of its own, is a
# block missing from the sweeping data (i.e. not swept), not part of this one. The
# slack covers GPS error and standing in the intersection itself.
BLOCK_END_SLACK_M = 10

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
    # Every street (normalized) that appears anywhere on the sweeping schedule.
    swept_streets: set[str] = field(default_factory=set)
    # Every street (normalized) with a centerline in the grade data.
    graded_streets: set[str] = field(default_factory=set)
    # Elevation profiles per street block (data/street_grades.json); optional.
    grades: list[dict] = field(default_factory=list)
    grades_by_cnn: dict[str, dict] = field(default_factory=dict)
    # SFMTA Digital Curb zones (data/curbs.json); optional.
    curbs: CurbIndex | None = None

    def __post_init__(self):
        if not self.swept_streets:
            self.swept_streets = {normalize_street_name(row["corridor"]) for row in self.sweeping}
        if not self.sweeping_by_cnn:
            by_cnn: dict[str, list[dict]] = defaultdict(list)
            for row in self.sweeping:
                by_cnn[row["cnn"]].append(row)
            self.sweeping_by_cnn = dict(by_cnn)
        if self.grades and not self.grades_by_cnn:
            self.grades_by_cnn = {block["cnn"]: block for block in self.grades}
        if self.grades and not self.graded_streets:
            self.graded_streets = {normalize_street_name(block.get("street")) for block in self.grades}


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


def _beside_on_block(lat: float, lng: float, line: dict) -> tuple[float, float]:
    """(lat, lng) of the point on a block's centerline beside the user, kept at least
    BLOCK_INSET_M inside the block (its midpoint, on a block shorter than twice that).

    Curb searches start here rather than at the user, who after a street pick can be
    40m+ away on the cross street -- where the cross street's curbs pass closest and,
    on a divided street, the far roadway's nearest point is the corner vertex both
    roadways jog into."""
    proj = LocalProjection(lat, lng)
    points = [pt for part in _project_lines(proj, line) for pt in part]
    segments = list(zip(points, points[1:]))
    lengths = [math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in segments]
    total = sum(lengths)
    if total == 0:
        return proj.unproject(*points[0])
    # Distance along the line of the user's foot.
    best, along, walked = None, 0.0, 0.0
    for (a, b), length in zip(segments, lengths):
        if length:
            t = max(0.0, min(1.0, (-a[0] * (b[0] - a[0]) - a[1] * (b[1] - a[1])) / length**2))
            fx, fy = a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])
            d = math.hypot(fx, fy)
            if best is None or d < best:
                best, along = d, walked + t * length
        walked += length
    inset = min(BLOCK_INSET_M, total / 2)
    along = max(inset, min(total - inset, along))
    for (a, b), length in zip(segments, lengths):
        if along <= length and length:
            t = along / length
            return proj.unproject(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
        along -= length
    return proj.unproject(*points[-1])


def _regulations_on_block_side(
    data: Datasets, lat: float, lng: float, anchor_line: dict, side: str
) -> list[dict]:
    """Regulations that run along the matched block on the user's side of it, nearest
    to the user first.

    Searched from the block's centerline beside the user (see _beside_on_block)."""
    lat, lng = _beside_on_block(lat, lng, anchor_line)
    proj = LocalProjection(lat, lng)
    anchor = _project_lines(proj, anchor_line)
    block_dir = _overall_direction(proj, anchor_line)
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
        # Curbs stop short of the intersection; one lying past this block's end is the
        # next block's (same street and side, often different rules).
        if on_anchor.beyond_end_m > REGULATION_PAST_END_M:
            continue
        # Parallel to the block where it passes, or to the block overall: divided
        # streets' roadway lines jog diagonally into the shared corner vertex, so right
        # at a corner the local direction is 40 degrees off the curb's.
        parallel = max(
            abs(reg_hit.direction[0] * d[0] + reg_hit.direction[1] * d[1])
            for d in (on_anchor.direction, block_dir)
        )
        if parallel < REGULATION_MIN_PARALLEL:
            continue
        if on_anchor.side != want_side:
            continue
        result.append(row)
        if len(result) >= REGULATION_LIMIT:
            break
    return result


# Curb regulation lines on opposite sides of one street sit 6-40m apart (two curbs of
# a narrow residential street up to a wide arterial); anything closer is the same
# curb, anything farther is a different street.
CURB_PAIR_MIN_M = 4
CURB_PAIR_MAX_M = 40

_COMPASS = ["East", "NorthEast", "North", "NorthWest", "West", "SouthWest", "South", "SouthEast"]


def _compass_vector(label: str | None) -> tuple[float, float] | None:
    """Unit vector (east, north) for a blockside label like "West" or "NorthEast"."""
    if label not in _COMPASS:
        return None
    angle = math.radians(_COMPASS.index(label) * 45)
    return (math.cos(angle), math.sin(angle))


def _overall_direction(proj: LocalProjection, line: dict) -> tuple[float, float]:
    """Unit direction from a line's first vertex to its last. Used instead of the local
    segment direction to compare roadways: near an intersection, a divided street's
    roadway lines bend toward the shared corner vertex in opposite directions."""
    lines = _project_lines(proj, line)
    if not lines or len(lines[0]) < 2:
        return (0.0, 0.0)
    (ax, ay), (bx, by) = lines[0][0], lines[-1][-1]
    length = math.hypot(bx - ax, by - ay) or 1.0
    return ((bx - ax) / length, (by - ay) / length)


def _block_on_side(
    data: Datasets, lat: float, lng: float, block: dict, direction: tuple[float, float]
) -> tuple[dict, str, float]:
    """The block line and side ('L'/'R') for the curb of `block`'s street that lies in
    `direction` from the user, plus how far (m) that line sits from `block`'s line in
    that direction.

    On an ordinary street that's just `block`'s other side. On a divided street (Van
    Ness, Sloat, ...) each roadway has its own centerline whose inner side is the
    median, so "the west side" means the *other* roadway's outer side. Candidates are
    the same street's lines the user is alongside and parallel to `block`; the best is
    the one whose side facing `direction` is a real curb (has sweeping rows) rather
    than a median, then the one the user is squarely beside (not in the slack past an
    end, which is the next block), then the one farthest in that direction.

    Candidates are measured from `block`'s centerline beside the user (see
    _beside_on_block), not from the user."""
    lat, lng = _beside_on_block(lat, lng, block["line"])
    proj = LocalProjection(lat, lng)
    block_hit = _nearest_on_lines((0.0, 0.0), _project_lines(proj, block["line"]))
    block_dir = _overall_direction(proj, block["line"])
    street = normalize_street_name(block["corridor"])

    def facing_side(row: dict) -> str:
        ux, uy = _overall_direction(proj, row["line"])
        return "L" if (-uy * direction[0] + ux * direction[1]) > 0 else "R"

    def has_rows(row: dict, side: str) -> bool:
        return any(r.get("cnnrightleft") == side for r in data.sweeping_by_cnn.get(row["cnn"], []))

    best_key, best = None, (block, facing_side(block), 0.0)
    seen = set()
    for hit, row in nearest_hits(data.sweeping, "line", lat, lng, SWEEPING_MAX_M):
        if row["cnn"] in seen or hit.beyond_end_m > BLOCK_END_SLACK_M:
            continue
        seen.add(row["cnn"])
        if normalize_street_name(row["corridor"]) != street:
            continue
        row_dir = _overall_direction(proj, row["line"])
        if abs(row_dir[0] * block_dir[0] + row_dir[1] * block_dir[1]) < REGULATION_MIN_PARALLEL:
            continue
        offset = (hit.foot[0] - block_hit.foot[0]) * direction[0] + (hit.foot[1] - block_hit.foot[1]) * direction[1]
        if row["cnn"] != block["cnn"] and offset < -CURB_PAIR_MIN_M:
            continue  # a roadway on the *other* side of this one
        side = facing_side(row)
        key = (has_rows(row, side), hit.beyond_end_m == 0, offset)
        if best_key is None or key > best_key:
            best_key, best = key, (row, side, offset)
    return best



def _compass_label(dx: float, dy: float) -> str:
    """DataSF-style blockside label ("North", "SouthWest", ...) for a direction."""
    angle = math.degrees(math.atan2(dy, dx)) % 360
    return _COMPASS[int((angle + 22.5) // 45) % 8]


def _curb_sides(data: Datasets, lat: float, lng: float, side: str | None) -> dict | None:
    """Side of the street for a block with no sweeping centerline, reconstructed from
    its two curbs' regulation lines: the street's middle is halfway between them.

    Returns None when there aren't two parallel curbs to work from (e.g. only one
    side is regulated), leaving the caller to fall back to plain nearest-by-distance.

    'L'/'R' here are relative to the direction the nearest curb's line was drawn in.
    That's arbitrary but stable for a given position, which is all a "switch side"
    round trip needs."""
    hits = nearest_hits(data.regulations, "shape", lat, lng, REGULATION_MAX_M)
    if not hits:
        return None
    first, _ = hits[0]
    ux, uy = first.direction
    if ux == 0 and uy == 0:
        return None

    def offset_from_first(point: tuple[float, float]) -> float:
        # Signed perpendicular distance from the nearest curb's line (+ = its left).
        return ux * (point[1] - first.foot[1]) - uy * (point[0] - first.foot[0])

    def parallel(hit) -> bool:
        return abs(hit.direction[0] * ux + hit.direction[1] * uy) >= REGULATION_MIN_PARALLEL

    opposite = next(
        (
            hit
            for hit, _ in hits[1:]
            if parallel(hit) and CURB_PAIR_MIN_M <= abs(offset_from_first(hit.foot)) <= CURB_PAIR_MAX_M
        ),
        None,
    )
    if opposite is None:
        return None

    # The street's middle, as a line through the midpoint between the two curbs.
    cx, cy = (first.foot[0] + opposite.foot[0]) / 2, (first.foot[1] + opposite.foot[1]) / 2
    half_width = abs(offset_from_first(opposite.foot)) / 2

    def side_sign(point: tuple[float, float]) -> int:
        cross = ux * (point[1] - cy) - uy * (point[0] - cx)
        return (cross > 0) - (cross < 0)

    direction = _compass_vector(side)
    if side in ("L", "R"):
        want = 1 if side == "L" else -1
    elif direction:
        # The side of the street's middle that lies in the requested direction.
        want = 1 if (-uy * direction[0] + ux * direction[1]) > 0 else -1
    else:
        # The user (0, 0) is nearest the first curb; if they're exactly mid-street,
        # that curb is still the best guess.
        want = side_sign((0.0, 0.0)) or side_sign(first.foot) or 1

    regulations = [
        row
        for hit, row in hits
        if parallel(hit)
        and side_sign(hit.foot) == want
        # On this street (not a parallel one): no farther from its middle than a curb.
        and abs(ux * (hit.foot[1] - cy) - uy * (hit.foot[0] - cx)) <= half_width + REGULATION_CURB_MAX_M / 2
    ][:REGULATION_LIMIT]

    # Compass labels: the direction from the street's middle out to each side.
    left_normal = (-uy, ux)
    chosen = "L" if want > 0 else "R"
    flipped = "R" if chosen == "L" else "L"
    label = _compass_label(left_normal[0] * want, left_normal[1] * want)
    other_label = _compass_label(-left_normal[0] * want, -left_normal[1] * want)
    return {
        "side": chosen,
        "blockside": label,
        "other_side": {"side": flipped, "blockside": other_label},
        "regulations": regulations,
        # The street's middle, in the user-centered projection, for _lines_up.
        "center": (cx, cy),
        "direction": (ux, uy),
    }


# A block missing from the sweeping data is checked against the rest of its street:
# its neighboring blocks' centerlines, within this distance, extended straight across.
STREET_LINE_SEARCH_M = 400


def _street_segments(data: Datasets, lat: float, lng: float, street: str) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    """(start point, unit direction) of every segment of `street`'s block centerlines
    within STREET_LINE_SEARCH_M, in the projection centered on lat/lng: the swept
    blocks' lines, plus every block's centerline when the grade data (which has them
    all, swept or not) is loaded."""
    proj = LocalProjection(lat, lng)
    segments = []
    rows = [(row, row["corridor"]) for _, row in nearest_hits(data.sweeping, "line", lat, lng, STREET_LINE_SEARCH_M)]
    rows += [(row, row.get("street")) for _, row in nearest_hits(data.grades, "line", lat, lng, STREET_LINE_SEARCH_M)]
    for row, name in rows:
        if normalize_street_name(name) != street:
            continue
        for part in _project_lines(proj, row["line"]):
            for (ax, ay), (bx, by) in zip(part, part[1:]):
                length = math.hypot(bx - ax, by - ay)
                if length >= 5:  # shorter ones (corner jogs) give no usable direction
                    segments.append(((ax, ay), ((bx - ax) / length, (by - ay) / length)))
    return segments


def _lines_up(
    segments: list[tuple[tuple[float, float], tuple[float, float]]],
    point: tuple[float, float],
    direction: tuple[float, float],
    max_offset_m: float,
) -> bool:
    """Whether a street middle (or curb) at `point`, running along `direction`, lies on
    the straight extension of one of the street's centerline segments.

    Regulation lines carry no street name, so this is how curbs found for a block with
    no sweeping line are tied to the street the user asked for: Chestnut between Van
    Ness and Polk isn't swept, but Chestnut's other blocks line up with its curbs.
    Francisco's don't -- they're parallel, but 95m off."""
    for (ax, ay), (ux, uy) in segments:
        if abs(ux * direction[0] + uy * direction[1]) < REGULATION_MIN_PARALLEL:
            continue
        if abs(ux * (point[1] - ay) - uy * (point[0] - ax)) <= max_offset_m:
            return True
    return False


# How far the user can be from a block's centerline for its grade to apply, when the
# block wasn't matched through the sweeping data (unswept blocks). Same margin as the
# other rules: indoors, GPS easily lands 30m+ off the street.
GRADE_BLOCK_MAX_M = SWEEPING_MAX_M


def _grade(data: Datasets, lat: float, lng: float, cnn: str | None, hint: str | None) -> dict | None:
    """Grade at the user's spot: on the matched block, or for an unswept block, the
    nearest block of the street asked for (any street, without a hint)."""
    block = data.grades_by_cnn.get(cnn) if cnn else None
    if block is None:
        for hit, row in nearest_hits(data.grades, "line", lat, lng, GRADE_BLOCK_MAX_M):
            if hit.beyond_end_m > BLOCK_END_SLACK_M:
                continue
            if hint is None or normalize_street_name(row.get("street")) == hint:
                block = row
                break
    return grade_at(block, lat, lng) if block else None


def lookup(data: Datasets, lat: float, lng: float, street: str | None = None, side: str | None = None) -> dict:
    """`street` is an optional hint: the client's own reverse-geocoded street name, or
    the user's manual pick. It's more reliable than raw distance at a corner, so when
    given, everything is anchored to that street -- and if no block of that street is
    nearby, the answer is "no data", never a different street's data under this
    street's name.

    `side` overrides which side of the street the user is on: a compass label from a
    previous answer's `other_side.blockside` ("West"), or 'L'/'R' relative to the
    block's line. A compass label is what the app sends, because on a divided street
    the other side of one roadway's line is the median, not the far curb. Otherwise
    the side is worked out from which side of the centerline the point falls."""
    sweep_hits = nearest_hits(data.sweeping, "line", lat, lng, SWEEPING_MAX_M)
    # Blocks the point is actually alongside -- not just near one of their ends.
    on_block = [(hit, row) for hit, row in sweep_hits if hit.beyond_end_m <= BLOCK_END_SLACK_M]

    nearest = None
    hint = normalize_street_name(street) if street else None
    if hint:
        nearest = next((row for _, row in on_block if normalize_street_name(row["corridor"]) == hint), None)
    elif on_block:
        nearest = on_block[0][1]

    # Why there's (no) sweeping data, so the client can say something more useful than
    # "no data": a street that's on the schedule elsewhere but not here is almost
    # always a block that isn't swept; one that's not on it at all may not be swept
    # anywhere, or may be named differently.
    if nearest:
        coverage = "listed"
    elif hint and hint in data.swept_streets:
        coverage = "block_not_listed"
    elif hint:
        coverage = "street_not_listed"
    else:
        coverage = "not_found"

    corridor = cnn = chosen_side = blockside = line = None
    other_side = None
    sweeping_result: list[dict] = []
    direction = _compass_vector(side)
    if nearest and direction:
        nearest, side, _ = _block_on_side(data, lat, lng, nearest, direction)
    if nearest:
        cnn, corridor, line = nearest["cnn"], nearest["corridor"], nearest["line"]
        block_rows = data.sweeping_by_cnn.get(cnn, [])
        if side in ("L", "R"):
            chosen_side = side
        else:
            # Exactly on the centerline is rare and GPS can't tell anyway; pick the side
            # the nearest row is on and let the user flip it.
            chosen_side = side_of_line(lat, lng, nearest["line"]) or nearest.get("cnnrightleft") or "R"
        if side is None and not any(r.get("cnnrightleft") == chosen_side for r in block_rows):
            # Detected on a side with no sweeping. If that side faces another roadway of
            # the same street, it's a divided street's median (GPS drift put the point
            # there) -- nobody parks in the median, so take this roadway's curb side.
            hit = nearest_on_geometry(lat, lng, nearest["line"])
            if hit and hit.side:
                toward = (-hit.direction[1] * hit.side, hit.direction[0] * hit.side)
                across, _, offset = _block_on_side(data, lat, lng, nearest, toward)
                if across["cnn"] != cnn and offset > CURB_PAIR_MIN_M:
                    chosen_side = "L" if chosen_side == "R" else "R"
        sweeping_result = [r for r in block_rows if r.get("cnnrightleft") == chosen_side]
        blockside = _blockside_label(block_rows, chosen_side)
        flipped = "L" if chosen_side == "R" else "R"
        other_side = {"side": flipped, "blockside": _blockside_label(block_rows, flipped)}

    # False when the user asked for a street (by picking it, or via the geocoder) and
    # the rules nearby belong to some other street: the client says "too far from X to
    # tell" rather than showing them under X's name.
    street_found = True
    # Only a street with known centerlines (sweeping or grade data) can be checked;
    # otherwise the hint is trusted as before.
    verify = bool(hint) and (hint in data.swept_streets or hint in data.graded_streets)
    segments = _street_segments(data, lat, lng, hint) if verify and not nearest else []
    if nearest:
        regulation_result = _regulations_on_block_side(data, lat, lng, nearest["line"], chosen_side)
    elif (curbs := _curb_sides(data, lat, lng, side)) is not None and (
        not verify or _lines_up(segments, curbs["center"], curbs["direction"], CURB_PAIR_MAX_M / 2)
    ):
        # No sweeping centerline (plenty of real blocks are never swept), but the two
        # curbs' regulation lines show where the street is and which side the user's on.
        regulation_result = curbs["regulations"]
        chosen_side, blockside, other_side = curbs["side"], curbs["blockside"], curbs["other_side"]
    else:
        # Nothing to tell the sides apart. Regulations carry no street name, so the
        # nearest by raw distance is the best available; returning none would read as
        # "no permit needed", which is worse.
        reg_hits = nearest_hits(data.regulations, "shape", lat, lng, REGULATION_MAX_M)
        if reg_hits and verify:
            # Keep only curbs of the street asked for; none at all means it isn't here.
            reg_hits = [(h, row) for h, row in reg_hits if _lines_up(segments, h.foot, h.direction, REGULATION_CURB_MAX_M)]
            street_found = bool(reg_hits)
        regulation_result = [row for _, row in reg_hits[:REGULATION_LIMIT]]

    # Without a hint, the grade is still for the street the rest of the answer is about.
    grade_street = hint or (normalize_street_name(corridor) if corridor else None)
    grade = _grade(data, lat, lng, cnn, grade_street) if street_found else None
    # The curb zones along the user's side of the block: the face of this street that
    # lies toward the side settled on above (the nearest face if no side is known).
    curb = curb_at(data.curbs, lat, lng, grade_street, _compass_vector(blockside)) if street_found else None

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
        "sweeping_coverage": coverage,
        "street_found": street_found,
        "grade": grade,
        "regulations": regulation_result,
        "meters": meter_result,
        "candidates": candidates,
        "curb": curb,
    }
