"""Street grade from a block's elevation profile (server/grade.py)."""
import pytest

from server.grade import _street_label, grade_at
from server.lookup import Datasets, lookup
from tests.fixtures import ELM, line, ll, sweeping_rows


def profile(elevations, geometry=ELM, spacing=10.0, f_st="OAK AVE", t_st="PINE ST", cnn="100", street="ELM ST"):
    return {"cnn": cnn, "street": street, "f_st": f_st, "t_st": t_st, "line": geometry,
            "spacing_m": spacing, "elevations": elevations}


# Elm runs 200m west -> east (Oak at x=0, Pine at x=200), 21 samples 10m apart.
def steady(percent):
    return [round(i * 10 * percent / 100, 3) for i in range(21)]


class TestGradeAt:
    def test_steady_slope(self):
        result = grade_at(profile(steady(8)), *ll(100, 5))
        assert result == {"percent": 8.0, "downhill_toward": "Oak Ave"}

    def test_downhill_toward_the_line_end(self):
        falling = list(reversed(steady(5)))
        assert grade_at(profile(falling), *ll(100, 5))["downhill_toward"] == "Pine St"

    def test_flat(self):
        assert grade_at(profile([10.0] * 21), *ll(100, 5)) == {"percent": 0.0, "downhill_toward": None}

    def test_grade_where_the_user_is_not_the_block_average(self):
        # Flat for the first 100m, then a 30% climb: like Filbert's terraced block.
        elevations = [0.0] * 11 + [i * 3.0 for i in range(1, 11)]
        assert grade_at(profile(elevations), *ll(40, 5))["percent"] == 0.0
        assert grade_at(profile(elevations), *ll(160, 5))["percent"] == 30.0

    def test_window_stays_out_of_the_intersection(self):
        # A 10% block whose last 10m (the intersection) is flat. Measured right up to
        # the end it would read 5%; kept 8m clear of the end, nearly all 10%.
        elevations = steady(10)[:20] + [steady(10)[19]]
        assert grade_at(profile(elevations), *ll(199, 5))["percent"] == 9.0

    def test_short_block(self):
        short = line((0, 0), (20, 0))
        assert grade_at(profile([0.0, 0.5, 1.0], geometry=short), *ll(10, 3))["percent"] == 5.0

    def test_dead_end_is_not_named(self):
        block = profile(list(reversed(steady(6))), t_st="END: CUL-DE-SAC")
        assert grade_at(block, *ll(100, 5))["downhill_toward"] is None

    def test_no_profile(self):
        assert grade_at(profile([]), *ll(100, 5)) is None


@pytest.mark.parametrize("raw, label", [("VAN NESS AVE", "Van Ness Ave"), ("03RD ST", "3rd St"),
                                        ("22ND ST", "22nd St"), ("01ST AVE", "1st Ave"), (None, None)])
def test_street_label(raw, label):
    assert _street_label(raw) == label


class TestLookupGrade:
    def test_matched_block(self):
        data = Datasets(sweeping=sweeping_rows(), regulations=[], meters=[], grades=[profile(steady(4))])
        assert lookup(data, *ll(100, 5), street="Elm Street")["grade"] == {"percent": 4.0, "downhill_toward": "Oak Ave"}

    def test_unswept_block_found_by_street(self):
        # Birch St has no sweeping line, only a grade profile.
        birch = profile(steady(12), geometry=line((0, 500), (200, 500)), cnn="555", street="BIRCH ST")
        data = Datasets(sweeping=sweeping_rows(), regulations=[], meters=[], grades=[birch])
        assert lookup(data, *ll(100, 505), street="Birch Street")["grade"]["percent"] == 12.0
        assert lookup(data, *ll(100, 505), street="Cedar Street")["grade"] is None

    def test_no_grade_data(self, data=None):
        data = Datasets(sweeping=sweeping_rows(), regulations=[], meters=[])
        assert lookup(data, *ll(100, 5), street="Elm Street")["grade"] is None
