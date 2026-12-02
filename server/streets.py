"""Normalizes a street name so "Chestnut Street" (from a client's reverse geocode)
and "Chestnut St" (DataSF's corridor/street_name fields) compare equal."""
import re

SUFFIX_MAP = {
    "street": "st",
    "avenue": "ave",
    "boulevard": "blvd",
    "drive": "dr",
    "lane": "ln",
    "road": "rd",
    "place": "pl",
    "court": "ct",
    "terrace": "ter",
    "circle": "cir",
    "parkway": "pkwy",
    "highway": "hwy",
}


def normalize_street_name(name: str | None) -> str:
    if not name:
        return ""
    cleaned = re.sub(r"[.,]", "", name.strip().lower())
    words = cleaned.split()
    if words:
        words[-1] = SUFFIX_MAP.get(words[-1], words[-1])
    return " ".join(words)
