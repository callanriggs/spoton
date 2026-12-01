"""Point-to-geometry distance helpers for the nearest-segment lookup.

Distance to a line is approximated as the minimum distance to any of its vertices
(not true point-to-segment distance) -- SF blocks are short enough, and sweeping/
regulation geometries dense enough in vertices, that this is a good enough
approximation for "which block is the user standing on" without needing a real
geometry library.
"""
import math

EARTH_RADIUS_M = 6371000


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a))


def min_distance_to_geometry(lat: float, lng: float, geometry: dict | None) -> float:
    if not geometry:
        return math.inf
    kind = geometry.get("type")
    coords = geometry.get("coordinates", [])
    if kind == "Point":
        glng, glat = coords
        return haversine_m(lat, lng, glat, glng)
    if kind == "LineString":
        return min((haversine_m(lat, lng, glat, glng) for glng, glat in coords), default=math.inf)
    if kind == "MultiLineString":
        return min(
            (haversine_m(lat, lng, glat, glng) for line in coords for glng, glat in line),
            default=math.inf,
        )
    return math.inf


def nearest_matches(
    rows: list[dict],
    geometry_key: str,
    lat: float,
    lng: float,
    max_m: float,
    limit: int | None = None,
) -> list[tuple[float, dict]]:
    """Every row within max_m of (lat, lng), nearest first."""
    scored = ((min_distance_to_geometry(lat, lng, row.get(geometry_key)), row) for row in rows)
    within_range = sorted((pair for pair in scored if pair[0] <= max_m), key=lambda pair: pair[0])
    return within_range[:limit] if limit else within_range
