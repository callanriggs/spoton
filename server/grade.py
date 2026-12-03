"""Street grade where the user is standing, from a block's elevation profile
(data/street_grades.json, built by scripts/fetch_street_grades.py).

SF requires curbing your wheels on a grade over 3%. Grade varies a lot within a block
(Filbert between Hyde and Leavenworth averages 18% but has a 33% stretch), so it's
measured over a short window around the user, not end to end.
"""
import math
import re

from server.geo import LocalProjection, _nearest_on_lines, _project_lines

# Grade is measured over this much street around the user: long enough to smooth the
# lidar's ~0.1-0.2m noise (about +-1 point over 20m), short enough to follow the block.
GRADE_WINDOW_M = 20
# The last few meters of a centerline are inside the intersection, which is graded
# flat-ish; on a block long enough, keep the window out of them.
INTERSECTION_M = 8


def _street_label(name: str | None) -> str | None:
    """"VAN NESS AVE" -> "Van Ness Ave", "03RD ST" -> "3rd St"."""
    if not name:
        return None
    label = name.strip().title()
    label = re.sub(r"\b0+(\d)", r"\1", label)
    return re.sub(r"(\d)(St|Nd|Rd|Th)\b", lambda m: m.group(1) + m.group(2).lower(), label)


def _along(points: list[tuple[float, float]]) -> tuple[float, list[float]]:
    """Distance along a projected polyline of its point nearest the origin (the user),
    and the cumulative length at each vertex."""
    cumulative = [0.0]
    best, along = None, 0.0
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        length = math.hypot(bx - ax, by - ay)
        if length:
            t = max(0.0, min(1.0, (-ax * (bx - ax) - ay * (by - ay)) / length**2))
            distance = math.hypot(ax + t * (bx - ax), ay + t * (by - ay))
            if best is None or distance < best:
                best, along = distance, cumulative[-1] + t * length
        cumulative.append(cumulative[-1] + length)
    return along, cumulative


def _elevation_at(block: dict, distance: float) -> float:
    """Elevation profile interpolated at a distance along the block (by sample index:
    samples are evenly spaced along the line)."""
    values = block["elevations"]
    position = max(0.0, min(len(values) - 1, distance / block["spacing_m"]))
    i = min(int(position), len(values) - 2)
    t = position - i
    return values[i] + t * (values[i + 1] - values[i])


def grade_at(block: dict, lat: float, lng: float) -> dict | None:
    """{"percent": 7.3, "downhill_toward": "Van Ness Ave"} for the stretch of `block`
    beside the user; downhill_toward is the cross street at the lower end (None when
    flat). None when the block has no usable profile."""
    values = block.get("elevations") or []
    if len(values) < 2 or not block.get("spacing_m"):
        return None
    proj = LocalProjection(lat, lng)
    lines = _project_lines(proj, block["line"])
    if not lines or len(lines[0]) < 2:
        return None
    along, cumulative = _along(lines[0])
    total = (len(values) - 1) * block["spacing_m"]
    along *= total / cumulative[-1] if cumulative[-1] else 1.0

    # The window, kept inside the block and (when it fits) out of the intersections.
    margin = INTERSECTION_M if total >= GRADE_WINDOW_M + 2 * INTERSECTION_M else 0.0
    low_limit, high_limit = margin, total - margin
    window = min(GRADE_WINDOW_M, high_limit - low_limit)
    if window <= 0:
        return None
    start = max(low_limit, min(high_limit - window, along - window / 2))
    rise = _elevation_at(block, start + window) - _elevation_at(block, start)
    percent = round(abs(rise) / window * 100, 1)

    # Centerlines run from f_st to t_st, so falling elevation means downhill to t_st.
    downhill = None
    if percent >= 0.5:
        downhill = _street_label(block.get("t_st") if rise < 0 else block.get("f_st"))
        if downhill and downhill.upper().startswith("END"):
            downhill = None  # a dead end, not a street
    return {"percent": percent, "downhill_toward": downhill}
