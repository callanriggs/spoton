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


def geometry_vertices(geometry: dict | None) -> list[tuple[float, float]]:
    """Every (lat, lng) vertex in a GeoJSON Point/LineString/MultiLineString."""
    if not geometry:
        return []
    kind = geometry.get("type")
    coords = geometry.get("coordinates", [])
    if kind == "Point":
        lng, lat = coords
        return [(lat, lng)]
    if kind == "LineString":
        return [(lat, lng) for lng, lat in coords]
    if kind == "MultiLineString":
        return [(lat, lng) for line in coords for lng, lat in line]
    return []


def min_distance_to_geometry(lat: float, lng: float, geometry: dict | None) -> float:
    return min((haversine_m(lat, lng, vlat, vlng) for vlat, vlng in geometry_vertices(geometry)), default=math.inf)


def min_distance_between_geometries(geometry_a: dict | None, geometry_b: dict | None) -> float:
    """Vertex-to-vertex approximation of the distance between two geometries --
    same approximation philosophy as min_distance_to_geometry, just anchored to a
    line instead of a single point."""
    vertices_a = geometry_vertices(geometry_a)
    vertices_b = geometry_vertices(geometry_b)
    if not vertices_a or not vertices_b:
        return math.inf
    return min(haversine_m(alat, alng, blat, blng) for alat, alng in vertices_a for blat, blng in vertices_b)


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


def nearest_matches_to_geometry(
    rows: list[dict],
    geometry_key: str,
    reference_geometry: dict,
    max_m: float,
    limit: int | None = None,
) -> list[tuple[float, dict]]:
    """Like nearest_matches, but anchored to a reference geometry (e.g. the street
    segment we've already identified) instead of a raw point -- keeps results
    consistent with a specific street rather than re-litigating "which street" per
    dataset, which is what let a nearby wider street win by raw point-distance."""
    scored = ((min_distance_between_geometries(reference_geometry, row.get(geometry_key)), row) for row in rows)
    within_range = sorted((pair for pair in scored if pair[0] <= max_m), key=lambda pair: pair[0])
    return within_range[:limit] if limit else within_range
