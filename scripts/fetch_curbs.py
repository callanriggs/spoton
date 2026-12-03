"""Builds data/curbs.json: every regulated stretch of curb in SF with its rules, from
SFMTA's Digital Curb API (https://www.sfmta.com/DigitalCurb/API), for the "This curb"
card and the curb strip.

The API speaks the Curb Data Specification (CDS 1.1):
  * a curb *zone* is one stretch of one block face (a LineString), with the street,
    the cross streets, and a linear reference onto the block face (start/end in feet);
  * a zone lists the ids of the *policies* that apply to it; a policy is rules (what
    activity, for whom, how long) + time spans (when) + a priority (lower wins).
Zones are paged 1000 at a time over a bounding box; policies are fetched by id.

SFMTA says the data lags the street by 2-4 weeks, so a daily refresh at most is
plenty. No key needed.

Run with: python scripts/fetch_curbs.py (from the project root, venv active).
Takes ~30 minutes (~370k zones). The raw download is cached in data/curbs_raw/, so a
failure after it doesn't mean downloading again; pass --refresh to re-download.
"""
import json
import sys
import time
from pathlib import Path

import requests

BASE_URL = "https://services.sfmta.com/streets/curbs"
OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "curbs.json"
RAW_DIR = OUT_PATH.parent / "curbs_raw"
# All of San Francisco (Treasure Island included).
CITY_BBOX = {"min_lat": 37.70, "min_lng": -122.53, "max_lat": 37.84, "max_lng": -122.35}
PAGE_SIZE = 1000  # the API's maximum
POLICY_BATCH = 50
# The policy endpoint rate-limits (HTTP 429) a client that doesn't pause.
POLICY_PAUSE_S = 0.5
FEET = 0.3048
# Listed on every zone, but the API 404s it.
UNSERVED_EVERYWHERE = "50396405-0200-4cab-e063-501d240a3d71"


def get(url: str, params: dict | None = None) -> dict:
    for attempt in range(8):
        try:
            resp = requests.get(url, params=params, timeout=120)
            if resp.status_code == 429:
                wait = float(resp.headers.get("Retry-After") or 2 ** (attempt + 1))
                print(f"  rate limited; waiting {wait:.0f}s")
                time.sleep(wait)
                continue
            resp.raise_for_status()
            return resp.json()
        except (requests.RequestException, ValueError) as error:
            wait = 2**attempt
            # Not the URL: a policy query's is 2KB of ids.
            print(f"  request failed ({type(error).__name__}: {str(error)[:80]}); retrying in {wait}s")
            time.sleep(wait)
    raise RuntimeError(f"{url[:100]} kept failing")


def fetch_zones() -> list[dict]:
    params = {
        **CITY_BBOX,
        "include_geometry": "true",
        "page_size": PAGE_SIZE,
        # Only the zones in force today (the inventory also holds past/future versions).
        "time": int(time.time() * 1000),
    }
    zones = []
    url = f"{BASE_URL}/zones"
    while True:
        page = get(url, params)
        zones.extend(page["data"]["zones"])
        print(f"  {len(zones)} zones so far...")
        next_query = (page.get("links") or {}).get("next")
        if not next_query:
            return zones
        # `next` is a bare query string ("?min_lat=...&cursor=...").
        url, params = f"{BASE_URL}/zones{next_query}", None


def fetch_policies(ids: list[str]) -> dict[str, dict]:
    policies = {}
    for i in range(0, len(ids), POLICY_BATCH):
        page = get(f"{BASE_URL}/policies", {"ids": ",".join(ids[i : i + POLICY_BATCH])})
        for policy in page["data"]["policies"]:
            policies[policy["curb_policy_id"]] = policy
        if (i // POLICY_BATCH) % 40 == 0:
            print(f"  {len(policies)}/{len(ids)} policies...")
        time.sleep(POLICY_PAUSE_S)
    return policies


def slim_policy(policy: dict) -> dict:
    return {
        "priority": policy.get("priority"),
        "rules": [
            {
                key: rule[key]
                for key in ("activity", "purposes", "user_classes", "user_classes_except", "max_stay", "max_stay_unit")
                if rule.get(key) not in (None, [])
            }
            # Priced rules are meters; SpotOn doesn't show them (yet), but keep the flag.
            | ({"paid": True} if rule.get("rate") else {})
            for rule in policy.get("rules", [])
        ],
        "time_spans": [
            {
                key: span[key]
                for key in ("days_of_week", "time_of_day_start", "time_of_day_end", "months", "days_of_month", "start_date", "end_date")
                if span.get(key) not in (None, [])
            }
            for span in policy.get("time_spans", [])
        ],
    }


def slim_zone(zone: dict) -> dict:
    ref = (zone.get("location_references") or [{}])[0]
    return {
        "id": zone["curb_zone_id"],
        "street": zone.get("street_name"),
        "from_st": zone.get("cross_street_start_name"),
        "to_st": zone.get("cross_street_end_name"),
        # One ref_id per block face; start/end along it, converted from feet to meters.
        "face": ref.get("ref_id"),
        "start_m": round(ref["start"] * FEET, 1) if ref.get("start") is not None else None,
        "end_m": round(ref["end"] * FEET, 1) if ref.get("end") is not None else None,
        "spaces": zone.get("num_spaces"),
        "line": {
            "type": "LineString",
            # Some coordinates carry a third (elevation) value; keep lng, lat.
            "coordinates": [[round(c[0], 6), round(c[1], 6)] for c in zone["geometry"]["coordinates"]],
        },
        "policies": zone.get("curb_policy_ids", []),
    }


def cached(name: str, fetch, refresh: bool):
    """`fetch()`'s result, saved to data/curbs_raw/<name>.json and reused next time."""
    path = RAW_DIR / f"{name}.json"
    if path.exists() and not refresh:
        print(f"Using cached {path}")
        return json.loads(path.read_text(encoding="utf-8"))
    result = fetch()
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(result), encoding="utf-8")
    return result


def main():
    refresh = "--refresh" in sys.argv
    print("Fetching curb zones...")
    zones = cached("zones", fetch_zones, refresh)
    zones = [z for z in zones if (z.get("geometry") or {}).get("type") == "LineString"]
    ids = sorted({pid for zone in zones for pid in zone.get("curb_policy_ids", [])})
    print(f"Fetching {len(ids)} policies...")
    policies = cached("policies", lambda: fetch_policies(ids), refresh)
    # Some ids (one is on every zone) aren't served; drop them rather than keep dangling ids.
    missing = set(ids) - set(policies)
    if missing:
        print(f"  {len(missing)} policy ids not served by the API; dropped")
    # 370k zones: short keys ("0", "1", ...) instead of 36-character UUIDs keep the
    # file (and the server's memory) a good deal smaller.
    short = {pid: str(n) for n, pid in enumerate(sorted(policies))}
    slim_zones = [slim_zone(z) for z in zones]
    for zone in slim_zones:
        del zone["id"]
        # A zone whose own policies aren't served can't be described: flag it rather
        # than let it read as unrestricted. (The unserved policy on *every* zone
        # doesn't count; it says nothing about any one zone.)
        unserved = [pid for pid in zone["policies"] if pid not in short and pid != UNSERVED_EVERYWHERE]
        if unserved:
            zone["unserved_policies"] = len(unserved)
        zone["policies"] = [short[pid] for pid in zone["policies"] if pid in short]

    OUT_PATH.parent.mkdir(exist_ok=True)
    OUT_PATH.write_text(
        json.dumps(
            {"zones": slim_zones, "policies": {short[pid]: slim_policy(p) for pid, p in policies.items()}},
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    print(f"Saved {len(slim_zones)} curb zones and {len(policies)} policies to {OUT_PATH}")


if __name__ == "__main__":
    main()
