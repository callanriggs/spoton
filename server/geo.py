"""Point-to-geometry distance helpers for the nearest-segment lookup.

Distances are true point-to-segment distances in a local flat projection (meters
east/north of a reference point). At city scale over a few hundred meters, the error
against a proper geodesic is well under a centimeter.

This used to measure only to a line's *vertices*. That breaks badly here: 76% of SF
centerline blocks have just two vertices (one per intersection), and the median
block is ~100m long, so someone standing mid-block was ~50m from their own street
while a cross street's corner vertex could be closer. That is what kept making the
wrong street win.
"""
import math
from dataclasses import dataclass

EARTH_RADIUS_M = 6371000
_M_PER_DEG_LAT = math.pi * EARTH_RADIUS_M / 180

Point = tuple[float, float]  # (x, y) meters in a local projection


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a))


class LocalProjection:
    """Equirectangular projection centered on a reference point: x meters east, y
    meters north."""

    def __init__(self, lat0: float, lng0: float):
        self.lat0, self.lng0 = lat0, lng0
        self.m_per_deg_lng = _M_PER_DEG_LAT * math.cos(math.radians(lat0))

    def project(self, lat: float, lng: float) -> Point:
        return ((lng - self.lng0) * self.m_per_deg_lng, (lat - self.lat0) * _M_PER_DEG_LAT)

    def unproject(self, x: float, y: float) -> tuple[float, float]:
        """(lat, lng) of a projected point."""
        return (self.lat0 + y / _M_PER_DEG_LAT, self.lng0 + x / self.m_per_deg_lng)


def geometry_lines(geometry: dict | None) -> list[list[tuple[float, float]]]:
    """Every polyline in a GeoJSON Point/LineString/MultiLineString, as lists of
    (lat, lng). A Point is a one-vertex "line"."""
    if not geometry:
        return []
    kind = geometry.get("type")
    coords = geometry.get("coordinates") or []
    if kind == "Point":
        lng, lat = coords
        return [[(lat, lng)]]
    if kind == "LineString":
        return [[(lat, lng) for lng, lat in coords]]
    if kind == "MultiLineString":
        return [[(lat, lng) for lng, lat in line] for line in coords]
    return []


@dataclass
class SegmentHit:
    distance_m: float
    # +1 if the point is left of the line's digitized direction, -1 if right, 0 if on it.
    side: int
    # Unit direction (x east, y north) of the segment the point is nearest to.
    direction: Point
    # The nearest point on the geometry itself, in the projection's coordinates.
    foot: Point
    # How far the point lies beyond either end of the line, measured along the line's
    # direction (0 when it's alongside the line). Something 40m past the end of a
    # block's centerline is on the *next* block, however close the endpoint is.
    beyond_end_m: float = 0.0


def _nearest_on_lines(p: Point, lines: list[list[Point]]) -> SegmentHit | None:
    best: SegmentHit | None = None
    for line in lines:
        if len(line) == 1:
            (x, y) = line[0]
            d = math.hypot(p[0] - x, p[1] - y)
            if best is None or d < best.distance_m:
                best = SegmentHit(d, 0, (0.0, 0.0), (x, y))
            continue
        last = len(line) - 2
        for i, ((ax, ay), (bx, by)) in enumerate(zip(line, line[1:])):
            dx, dy = bx - ax, by - ay
            length_sq = dx * dx + dy * dy
            raw_t = 0.0 if length_sq == 0 else ((p[0] - ax) * dx + (p[1] - ay) * dy) / length_sq
            t = max(0.0, min(1.0, raw_t))
            fx, fy = ax + t * dx, ay + t * dy
            d = math.hypot(p[0] - fx, p[1] - fy)
            if best is None or d < best.distance_m:
                cross = dx * (p[1] - ay) - dy * (p[0] - ax)
                length = math.sqrt(length_sq) or 1.0
                # Only the line's two real ends count; clamping at an interior vertex
                # is just the inside of a bend.
                beyond = 0.0
                if i == 0 and raw_t < 0:
                    beyond = -raw_t * length
                if i == last and raw_t > 1:
                    beyond = (raw_t - 1) * length
                best = SegmentHit(d, (cross > 0) - (cross < 0), (dx / length, dy / length), (fx, fy), beyond)
    return best


def _project_lines(proj: LocalProjection, geometry: dict | None) -> list[list[Point]]:
    return [[proj.project(lat, lng) for lat, lng in line] for line in geometry_lines(geometry)]


def nearest_on_geometry(lat: float, lng: float, geometry: dict | None) -> SegmentHit | None:
    """Distance from a point to a geometry, which side of it the point is on, and the
    direction of the nearest segment. None for an empty geometry."""
    proj = LocalProjection(lat, lng)
    return _nearest_on_lines((0.0, 0.0), _project_lines(proj, geometry))


def distance_to_geometry(lat: float, lng: float, geometry: dict | None) -> float:
    hit = nearest_on_geometry(lat, lng, geometry)
    return hit.distance_m if hit else math.inf


def side_of_line(lat: float, lng: float, geometry: dict | None) -> str | None:
    """'L' or 'R': which side of the line's digitized direction the point is on --
    the same convention as the sweeping dataset's `cnnrightleft` (checked against the
    data: 13,710 of 13,712 east-west blocks agree with their North/South label). None
    if the point sits exactly on the line or the geometry is empty."""
    hit = nearest_on_geometry(lat, lng, geometry)
    if not hit or hit.side == 0:
        return None
    return "L" if hit.side > 0 else "R"


def nearest_matches(
    rows: list[dict],
    geometry_key: str,
    lat: float,
    lng: float,
    max_m: float,
    limit: int | None = None,
) -> list[tuple[float, dict]]:
    """Every row within max_m of (lat, lng), nearest first."""
    return [(hit.distance_m, row) for hit, row in nearest_hits(rows, geometry_key, lat, lng, max_m, limit)]


def nearest_hits(
    rows: list[dict],
    geometry_key: str,
    lat: float,
    lng: float,
    max_m: float,
    limit: int | None = None,
) -> list[tuple[SegmentHit, dict]]:
    """Like nearest_matches, with the full SegmentHit for each row."""
    proj = LocalProjection(lat, lng)
    # Cheap prefilter: skip rows whose bounding box doesn't come within max_m of the
    # point. Exact for "can this row possibly be within max_m" (a segment lies inside
    # its own bounding box), so it never drops a real match -- even a long two-vertex
    # line whose endpoints are both far away.
    max_dlat = max_m / _M_PER_DEG_LAT
    max_dlng = max_m / proj.m_per_deg_lng
    scored = []
    for row in rows:
        lines = geometry_lines(row.get(geometry_key))
        lats = [vlat for line in lines for vlat, _ in line]
        lngs = [vlng for line in lines for _, vlng in line]
        if not lats:
            continue
        if min(lats) - max_dlat > lat or max(lats) + max_dlat < lat:
            continue
        if min(lngs) - max_dlng > lng or max(lngs) + max_dlng < lng:
            continue
        hit = _nearest_on_lines((0.0, 0.0), [[proj.project(vlat, vlng) for vlat, vlng in line] for line in lines])
        if hit and hit.distance_m <= max_m:
            scored.append((hit, row))
    scored.sort(key=lambda pair: pair[0].distance_m)
    return scored[:limit] if limit else scored
