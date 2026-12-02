import pytest

from server.lookup import Datasets, lookup
from tests.fixtures import ELM, GRAND_X, MAPLE_Y, divided_street_rows, line, ll, regulation_rows, sweep_row, sweeping_rows


@pytest.fixture
def data():
    return Datasets(sweeping=sweeping_rows(), regulations=regulation_rows(), meters=[])


def weekdays(result):
    return sorted(row["weekday"] for row in result["sweeping"])


def reg_ids(result):
    return [row["objectid"] for row in result["regulations"]]


class TestBlockSide:
    def test_north_side_gets_only_north_sides_schedule(self, data):
        result = lookup(data, *ll(100, 6), street="Elm Street")
        assert (result["corridor"], result["side"], result["blockside"]) == ("Elm St", "L", "North")
        assert weekdays(result) == ["Mon"]
        assert result["other_side"] == {"side": "R", "blockside": "South"}
        assert result["line"] == ELM

    def test_south_side_gets_only_south_sides_schedule(self, data):
        result = lookup(data, *ll(100, -6), street="Elm Street")
        assert (result["side"], result["blockside"]) == ("R", "South")
        assert weekdays(result) == ["Tues"]

    def test_manual_side_override_wins(self, data):
        result = lookup(data, *ll(100, 6), street="Elm Street", side="R")
        assert (result["side"], result["blockside"]) == ("R", "South")
        assert weekdays(result) == ["Tues"]

    def test_side_without_sweeping_is_empty_but_still_labeled(self, data):
        # 03rd Ave only has rows for its north (L) side.
        result = lookup(data, *ll(100, 394), street="3rd Avenue")
        assert result["side"] == "R"
        assert result["sweeping"] == []
        assert result["blockside"] == "South"
        assert result["line"] is not None  # map highlight still has the block

    def test_rows_missing_blockside_dont_break_anything(self):
        rows = [
            sweep_row("100", "Elm St", "L", None, "Mon", ELM),
            sweep_row("100", "Elm St", "R", "South", "Tues", ELM),
        ]
        result = lookup(Datasets(sweeping=rows, regulations=[], meters=[]), *ll(100, 6))
        assert (result["side"], result["blockside"]) == ("L", "North")
        assert weekdays(result) == ["Mon"]


class TestStreetHint:
    def test_zero_padded_numbered_street_matches(self, data):
        result = lookup(data, *ll(100, 406), street="3rd Avenue")
        assert result["corridor"] == "03rd Ave"
        assert weekdays(result) == ["Fri"]

    def test_hint_picks_the_cross_street_even_when_another_is_nearer(self, data):
        # 3m from Oak, 5m from Elm -- but the device says Elm.
        result = lookup(data, *ll(3, 5), street="Elm Street")
        assert result["corridor"] == "Elm St"
        assert set(result["candidates"]) == {"Elm St", "Oak Ave"}

    def test_anchored_street_is_always_a_candidate(self):
        # Six parallel streets 5m apart; the hinted one is the farthest of them.
        from tests.fixtures import line, sweep_row
        rows = [sweep_row(str(i), f"Street {i}", "L", "North", "Mon", line((0, 5 * i), (200, 5 * i))) for i in range(6)]
        result = lookup(Datasets(sweeping=rows, regulations=[], meters=[]), *ll(100, 0), street="Street 5")
        assert result["corridor"] == "Street 5"
        assert "Street 5" in result["candidates"]
        assert result["candidates"][:5] == [f"Street {i}" for i in range(5)]

    def test_no_hint_takes_the_nearest(self, data):
        assert lookup(data, *ll(3, 5))["corridor"] == "Oak Ave"

    def test_unmatched_hint_never_substitutes_another_streets_data(self, data):
        result = lookup(data, *ll(100, 6), street="Pine Street")
        assert result["corridor"] is None
        assert result["sweeping"] == []
        assert result["line"] is None
        # (A side can still come from the curbs' regulations -- see TestCurbSides.)
        assert "Elm St" in result["candidates"]


class TestBlockEnds:
    def test_past_the_end_of_a_block_is_not_on_it(self, data):
        # 40m past Elm's east end: still within range of its endpoint, but on the next
        # block -- one the sweeping data doesn't have.
        result = lookup(data, *ll(240, 5), street="Elm Street")
        assert result["corridor"] is None
        assert result["sweeping"] == []
        assert result["sweeping_coverage"] == "block_not_listed"

    def test_slack_at_the_end_for_gps_and_the_intersection(self, data):
        result = lookup(data, *ll(206, 5), street="Elm Street")
        assert result["corridor"] == "Elm St"
        assert result["sweeping_coverage"] == "listed"

    def test_past_the_end_without_a_hint_isnt_matched_either(self, data):
        assert lookup(data, *ll(240, 5))["corridor"] is None


class TestCoverage:
    def test_listed(self, data):
        assert lookup(data, *ll(100, 6), street="Elm Street")["sweeping_coverage"] == "listed"

    def test_street_not_on_the_schedule_anywhere(self, data):
        assert lookup(data, *ll(100, 6), street="Pine Street")["sweeping_coverage"] == "street_not_listed"

    def test_nothing_nearby_and_no_hint(self, data):
        assert lookup(data, *ll(5000, 5000))["sweeping_coverage"] == "not_found"


class TestDividedStreet:
    """Van Ness-style streets: one centerline per roadway, a median between."""

    @pytest.fixture
    def grand(self):
        return Datasets(sweeping=divided_street_rows(), regulations=[], meters=[])

    def test_each_curb_is_detected(self, grand):
        east = lookup(grand, *ll(GRAND_X + 17, 100), street="Grand Avenue")
        west = lookup(grand, *ll(GRAND_X - 17, 100), street="Grand Avenue")
        assert (east["cnn"], east["blockside"], weekdays(east)) == ("901", "East", ["Thu"])
        assert (west["cnn"], west["blockside"], weekdays(west)) == ("900", "West", ["Mon"])

    def test_switching_crosses_the_median(self, grand):
        point = ll(GRAND_X + 17, 100)  # standing on the east curb
        east = lookup(grand, *point, street="Grand Avenue")
        assert east["other_side"]["blockside"] == "West"
        west = lookup(grand, *point, street="Grand Avenue", side="West")
        assert (west["cnn"], west["blockside"], weekdays(west)) == ("900", "West", ["Mon"])
        back = lookup(grand, *point, street="Grand Avenue", side=west["other_side"]["blockside"])
        assert (back["cnn"], back["blockside"], weekdays(back)) == ("901", "East", ["Thu"])

    def test_gps_in_the_median_snaps_to_the_nearer_curb(self, grand):
        # 3m east of the middle: nearest is the east roadway, on its median side.
        result = lookup(grand, *ll(GRAND_X + 3, 100), street="Grand Avenue")
        assert (result["cnn"], result["blockside"], weekdays(result)) == ("901", "East", ["Thu"])

    def test_compass_side_on_an_ordinary_street(self, data):
        result = lookup(data, *ll(100, 6), street="Elm Street", side="South")
        assert (result["blockside"], weekdays(result)) == ("South", ["Tues"])


class TestPickedStreetNotNearby:
    """A picked street that has no block beside the user must not be shown with some
    other street's curbs under its name."""

    @pytest.fixture
    def picked(self):
        sweeping = sweeping_rows() + [
            # Birch St runs parallel to Maple, 95m north of it.
            sweep_row("700", "Birch St", "L", "North", "Wed", line((0, MAPLE_Y + 95), (200, MAPLE_Y + 95))),
            # Maple St's next block east is swept; the user's block (x 0-200) isn't.
            sweep_row("800", "Maple St", "L", "North", "Thu", line((220, MAPLE_Y), (420, MAPLE_Y))),
        ]
        return Datasets(sweeping=sweeping, regulations=regulation_rows(), meters=[])

    def test_far_street_is_not_found(self, picked):
        result = lookup(picked, *ll(100, MAPLE_Y + 3), street="Birch Street")
        assert result["street_found"] is False
        assert result["regulations"] == []
        assert result["side"] is None

    def test_unswept_block_of_a_swept_street_uses_its_curbs(self, picked):
        result = lookup(picked, *ll(100, MAPLE_Y + 3), street="Maple Street")
        assert result["street_found"] is True
        assert (result["blockside"], reg_ids(result)) == ("North", ["maple-north"])

    def test_street_not_in_sweeping_data_is_trusted(self, data):
        result = lookup(data, *ll(100, MAPLE_Y + 3), street="Maple Street")
        assert result["street_found"] is True
        assert reg_ids(result) == ["maple-north"]

    def test_no_street_given(self, picked):
        assert lookup(picked, *ll(100, MAPLE_Y + 3))["street_found"] is True


class TestCurbSides:
    """Blocks with no sweeping line: the side comes from the two curbs' regulations."""

    def test_north_curb(self, data):
        result = lookup(data, *ll(100, MAPLE_Y + 3), street="Maple Street")
        assert result["sweeping_coverage"] == "street_not_listed"
        assert reg_ids(result) == ["maple-north"]
        assert result["blockside"] == "North"
        assert result["other_side"]["blockside"] == "South"

    def test_south_curb(self, data):
        result = lookup(data, *ll(100, MAPLE_Y - 3), street="Maple Street")
        assert reg_ids(result) == ["maple-south"]
        assert result["blockside"] == "South"

    def test_switching_side_switches_curb(self, data):
        north = lookup(data, *ll(100, MAPLE_Y + 3), street="Maple Street")
        by_label = lookup(data, *ll(100, MAPLE_Y + 3), street="Maple Street", side=north["other_side"]["blockside"])
        assert reg_ids(by_label) == ["maple-south"]
        flipped = lookup(data, *ll(100, MAPLE_Y + 3), street="Maple Street", side=north["other_side"]["side"])
        assert reg_ids(flipped) == ["maple-south"]
        assert flipped["blockside"] == "South"
        # ...and back again.
        back = lookup(data, *ll(100, MAPLE_Y + 3), street="Maple Street", side=flipped["other_side"]["side"])
        assert reg_ids(back) == ["maple-north"]

    def test_gps_slightly_off_still_picks_the_nearer_curb(self, data):
        # 1m past the north curb line (on the sidewalk side).
        assert reg_ids(lookup(data, *ll(100, MAPLE_Y + 7), street="Maple Street")) == ["maple-north"]

    def test_one_curb_only_falls_back_without_a_side(self, data):
        result = lookup(data, *ll(100, 2003), street="Lonely Street")
        assert reg_ids(result)[0] == "lonely"
        assert result["side"] is None


class TestRegulations:
    def test_only_regulations_on_the_users_side(self, data):
        assert reg_ids(lookup(data, *ll(100, 6), street="Elm Street")) == ["elm-north"]
        assert reg_ids(lookup(data, *ll(100, -6), street="Elm Street")) == ["elm-south"]

    def test_cross_street_regulation_at_the_corner_is_excluded(self, data):
        # Near the corner, Oak's east-curb regulation is only ~8m away -- closer than
        # it is to plenty of real curbs -- but it runs across Elm, not along it.
        assert reg_ids(lookup(data, *ll(15, 5), street="Elm Street")) == ["elm-north"]

    def test_no_anchor_falls_back_to_nearest(self, data):
        # No sweeping block of the hinted street nearby: nearest regulations are still
        # returned, since none at all would read as "no permit needed".
        result = lookup(data, *ll(100, 6), street="Pine Street")
        assert reg_ids(result)[0] == "elm-north"
