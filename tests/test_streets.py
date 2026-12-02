import pytest

from server.streets import normalize_street_name as n


@pytest.mark.parametrize(
    "geocoded, dataset",
    [
        ("Chestnut Street", "Chestnut St"),
        ("Van Ness Avenue", "Van Ness Ave"),
        # DataSF zero-pads 1st-9th; device geocoders don't.
        ("3rd Avenue", "03rd Ave"),
        ("9th Street", "09TH ST"),
        ("1st Street", "01st St"),
        ("19th Avenue", "19th Ave"),
        ("St. Francis Boulevard", "Saint Francis Blvd"),
        ("Mt Vernon Avenue", "Mount Vernon Ave"),
        ("Embarcadero", "The Embarcadero"),
        ("O’Farrell Street", "O'FARRELL ST"),
        ("Saint Joseph's Avenue", "SAINT JOSEPHS AVE"),
        ("Lapu-Lapu Street", "Lapu-lapu St"),
        ("Buena Vista Avenue East", "Buena Vista Ave East"),
        ("Doctor Carlton B Goodlett Place", "Dr Carlton B Goodlett Pl"),
    ],
)
def test_geocoded_names_match_dataset_names(geocoded, dataset):
    assert n(geocoded) == n(dataset)


@pytest.mark.parametrize(
    "a, b",
    [
        ("3rd Avenue", "3rd Street"),
        ("10th Avenue", "1st Avenue"),
        ("Geary Boulevard", "Geary Street"),
    ],
)
def test_different_streets_stay_different(a, b):
    assert n(a) != n(b)


def test_trailing_st_is_street_not_saint():
    assert n("Market St") == "market st"


def test_empty():
    assert n(None) == ""
    assert n("  ") == ""
