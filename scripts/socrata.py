"""Shared helper for pulling a full Socrata dataset (data.sfgov.org) via pagination."""
import requests

BASE_URL = "https://data.sfgov.org/resource/{dataset_id}.json"
PAGE_SIZE = 5000


def fetch_dataset(dataset_id: str) -> list[dict]:
    url = BASE_URL.format(dataset_id=dataset_id)
    rows = []
    offset = 0
    while True:
        resp = requests.get(
            url,
            # Socrata doesn't guarantee stable row order across paginated requests
            # unless you explicitly sort -- without this, $limit/$offset silently
            # returns some rows twice (and skips others) across page boundaries.
            params={"$limit": PAGE_SIZE, "$offset": offset, "$order": ":id"},
            timeout=30,
        )
        resp.raise_for_status()
        page = resp.json()
        if not page:
            break
        rows.extend(page)
        print(f"  Fetched {len(rows)} rows so far...")
        offset += PAGE_SIZE
    return rows
