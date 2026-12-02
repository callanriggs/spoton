"""Hand-built geometry for lookup tests: a small, axis-aligned street grid near SF,
with offsets in meters so expected answers are obvious by inspection.

    Elm St runs west -> east along y=0 from x=0 to x=200 (one long two-vertex block,
    like 76% of real SF blocks). Its left side (L) is North, right side (R) is South.
    Oak Ave runs south -> north along x=0, crossing Elm at the origin.
"""
import math

LAT0, LNG0 = 37.78, -122.44
_M_PER_DEG = math.pi * 6371000 / 180


def ll(x_m: float, y_m: float) -> tuple[float, float]:
    """(lat, lng) of a point x meters east and y meters north of the origin."""
    return LAT0 + y_m / _M_PER_DEG, LNG0 + x_m / (_M_PER_DEG * math.cos(math.radians(LAT0)))


def line(*points_m: tuple[float, float]) -> dict:
    coords = []
    for x, y in points_m:
        lat, lng = ll(x, y)
        coords.append([lng, lat])
    return {"type": "LineString", "coordinates": coords}


def multiline(*points_m: tuple[float, float]) -> dict:
    return {"type": "MultiLineString", "coordinates": [line(*points_m)["coordinates"]]}


def sweep_row(cnn, corridor, side, blockside, weekday, geometry, **extra):
    row = {
        "cnn": cnn,
        "corridor": corridor,
        "cnnrightleft": side,
        "weekday": weekday,
        "fullname": weekday,
        "fromhour": "8",
        "tohour": "10",
        "week1": "1",
        "week2": "1",
        "week3": "1",
        "week4": "1",
        "week5": "1",
        "holidays": "0",
        "line": geometry,
        **extra,
    }
    if blockside is not None:
        row["blockside"] = blockside
    return row


ELM = line((0, 0), (200, 0))
OAK = line((0, -200), (0, 200))
NUMBERED = line((0, 400), (200, 400))  # "03rd Ave", far from everything else


def sweeping_rows():
    return [
        sweep_row("100", "Elm St", "L", "North", "Mon", ELM),
        sweep_row("100", "Elm St", "R", "South", "Tues", ELM),
        sweep_row("200", "Oak Ave", "L", "West", "Wed", OAK),
        sweep_row("200", "Oak Ave", "R", "East", "Thu", OAK),
        sweep_row("300", "03rd Ave", "L", "North", "Fri", NUMBERED),
    ]


def regulation_rows():
    return [
        # Curbside lines along Elm, 7m either side of the centerline.
        {"objectid": "elm-north", "regulation": "Time limited", "rpparea1": "N", "hrlimit": "2", "shape": multiline((5, 7), (195, 7))},
        {"objectid": "elm-south", "regulation": "Time limited", "rpparea1": "A", "hrlimit": "2", "shape": multiline((5, -7), (195, -7))},
        # Oak's east curb, running north from the corner -- right next to a user who's
        # on Elm near the corner, but on the cross street.
        {"objectid": "oak-east", "regulation": "Time limited", "rpparea1": "Z", "hrlimit": "4", "shape": multiline((7, 5), (7, 195))},
    ]
