"""Viewport (bounding box) filtering so the app only ever has to render what's
actually visible on screen, instead of all 7-38k rows in a dataset at once.
"""
from typing import Optional

from fastapi import Query

MAX_ROWS = 2000


class BBox:
    """FastAPI dependency: GET params min_lat/max_lat/min_lng/max_lng. All four
    omitted means "no filter" (used by /health-style callers, not the map)."""

    def __init__(
        self,
        min_lat: Optional[float] = Query(None),
        max_lat: Optional[float] = Query(None),
        min_lng: Optional[float] = Query(None),
        max_lng: Optional[float] = Query(None),
    ):
        self.active = None not in (min_lat, max_lat, min_lng, max_lng)
        self.min_lat, self.max_lat, self.min_lng, self.max_lng = min_lat, max_lat, min_lng, max_lng

    def contains_point(self, lng: float, lat: float) -> bool:
        if not self.active:
            return True
        return self.min_lat <= lat <= self.max_lat and self.min_lng <= lng <= self.max_lng

    def contains_geometry(self, geometry: Optional[dict]) -> bool:
        """True if any vertex of a GeoJSON LineString/MultiLineString/Point falls
        inside the box. A short street block is very unlikely to cross the box
        without any vertex inside it, so this is a good enough approximation."""
        if not self.active:
            return True
        if not geometry:
            return False
        kind = geometry.get("type")
        coords = geometry.get("coordinates", [])
        if kind == "Point":
            lng, lat = coords
            return self.contains_point(lng, lat)
        if kind == "LineString":
            return any(self.contains_point(lng, lat) for lng, lat in coords)
        if kind == "MultiLineString":
            return any(self.contains_point(lng, lat) for line in coords for lng, lat in line)
        return False


def filter_and_cap(rows: list[dict], bbox: BBox, geometry_key: str) -> list[dict]:
    matched = [row for row in rows if bbox.contains_geometry(row.get(geometry_key))]
    return matched[:MAX_ROWS]
