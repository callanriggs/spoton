"""Normalizes a street name so the client's reverse geocode and DataSF's corridor /
street_name fields compare equal, e.g.:

    "Chestnut Street"      == "Chestnut St"
    "3rd Avenue"           == "03rd Ave"        (DataSF zero-pads 1st-9th)
    "St. Francis Blvd"     == "Saint Francis Blvd"
    "Embarcadero"          == "The Embarcadero"
    "O’Farrell Street"     == "O'FARRELL ST"
"""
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
    "alley": "aly",
    "expressway": "expy",
    "tunnel": "tunl",
    "plaza": "plz",
    "square": "sq",
}

# Only as a name's first word, where these abbreviations are unambiguous ("St Francis"
# is Saint, but a trailing "St" is Street).
PREFIX_MAP = {
    "st": "saint",
    "mt": "mount",
    "doctor": "dr",
}

_ORDINAL_LEADING_ZEROS = re.compile(r"^0+(?=\d)")


def normalize_street_name(name: str | None) -> str:
    if not name:
        return ""
    cleaned = name.strip().lower().replace("’", "'")
    cleaned = re.sub(r"[.,']", "", cleaned)
    cleaned = cleaned.replace("-", " ")
    words = cleaned.split()
    if words and words[0] == "the" and len(words) > 1:
        words = words[1:]
    words = [_ORDINAL_LEADING_ZEROS.sub("", word) for word in words]
    if len(words) > 1:
        words[0] = PREFIX_MAP.get(words[0], words[0])
    # Suffixes can sit mid-name too, before a directional: "Buena Vista Avenue East".
    words = [SUFFIX_MAP.get(word, word) for word in words]
    return " ".join(words)
