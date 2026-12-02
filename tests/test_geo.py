import pytest

from server.geo import distance_to_geometry, nearest_matches, nearest_on_geometry, side_of_line
from tests.fixtures import ELM, ll, line


def test_mid_block_distance_is_to_the_line_not_its_vertices():
    # 100m along a 200m two-vertex block, 5m off it: the nearest *vertex* is ~100m
    # away, which is what used to make a cross street's corner win.
    assert distance_to_geometry(*ll(100, 5), ELM) == pytest.approx(5, abs=0.05)


def test_distance_past_the_end_is_to_the_endpoint():
    assert distance_to_geometry(*ll(-30, 40), ELM) == pytest.approx(50, abs=0.1)


def test_beyond_end_is_measured_along_the_line():
    assert nearest_on_geometry(*ll(100, 5), ELM).beyond_end_m == 0
    assert nearest_on_geometry(*ll(240, 5), ELM).beyond_end_m == pytest.approx(40, abs=0.05)
    assert nearest_on_geometry(*ll(-25, -3), ELM).beyond_end_m == pytest.approx(25, abs=0.05)


def test_inside_of_a_bend_is_not_beyond_the_end():
    bent = line((0, 0), (100, 0), (100, 100))
    # Outside the corner: past the first leg's end, before the second's start, but
    # still beside the line as a whole.
    assert nearest_on_geometry(*ll(110, -10), bent).beyond_end_m == 0


def test_point_geometry():
    point = {"type": "Point", "coordinates": [ELM["coordinates"][0][0], ELM["coordinates"][0][1]]}
    assert distance_to_geometry(*ll(3, 4), point) == pytest.approx(5, abs=0.05)


def test_empty_geometry_is_infinitely_far():
    assert distance_to_geometry(*ll(0, 0), None) == float("inf")


def test_side_follows_digitized_direction():
    # ELM is digitized west -> east, so north is on its left.
    assert side_of_line(*ll(50, 6), ELM) == "L"
    assert side_of_line(*ll(50, -6), ELM) == "R"
    reversed_elm = line((200, 0), (0, 0))
    assert side_of_line(*ll(50, 6), reversed_elm) == "R"


def test_side_on_a_multi_segment_line_uses_the_nearest_segment():
    # An L-shaped street: east along y=0, then north along x=100.
    bent = line((0, 0), (100, 0), (100, 100))
    assert side_of_line(*ll(95, 50), bent) == "L"  # west of the northbound leg
    assert side_of_line(*ll(105, 50), bent) == "R"


def test_long_line_with_far_endpoints_is_still_found():
    # A 2km two-vertex line: both endpoints ~1km from the point, the line itself 10m.
    long_line = line((-1000, 0), (1000, 0))
    rows = [{"id": "long", "line": long_line}]
    hits = nearest_matches(rows, "line", *ll(0, 10), max_m=30)
    assert [row["id"] for _, row in hits] == ["long"]


def test_nearest_matches_sorts_and_limits():
    rows = [
        {"id": "far", "line": line((0, 20), (200, 20))},
        {"id": "near", "line": line((0, 2), (200, 2))},
        {"id": "out", "line": line((0, 90), (200, 90))},
    ]
    hits = nearest_matches(rows, "line", *ll(100, 0), max_m=50)
    assert [row["id"] for _, row in hits] == ["near", "far"]
    assert [row["id"] for _, row in nearest_matches(rows, "line", *ll(100, 0), max_m=50, limit=1)] == ["near"]
