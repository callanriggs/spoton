# Demo script

SpotOn reads two development-only settings from `app/.env.local`. They're ignored in release builds:

```
EXPO_PUBLIC_TEST_LOCATION=37.80345,-122.42403
EXPO_PUBLIC_TEST_DATE=2026-12-25T10:00
```

- **`EXPO_PUBLIC_TEST_LOCATION`** is `latitude,longitude`. It replaces the phone's GPS.
- **`EXPO_PUBLIC_TEST_DATE`** is `YYYY-MM-DDTHH:MM`, in local time and with no `Z`. It replaces the clock. The time is frozen: it doesn't tick.
- **Banners:** each setting shows an orange test banner while it's active.
- **One at a time:** either setting can be left out. Put `#` in front of a line to switch it off.
- **After every change:** stop Expo (Ctrl+C) and run `npx expo start --clear`. The values are baked in when the app is bundled, so a plain reload keeps the old ones.

The backend must be running as usual (`venv/Scripts/python.exe -m uvicorn server.main:app --host 0.0.0.0 --port 8001`).

## Spots

Every spot below has been checked against the live data.

| # | Spot | `EXPO_PUBLIC_TEST_LOCATION` | Shows off |
|---|---|---|---|
| 1 | Chestnut St, Van Ness–Polk, north side | `37.80244,-122.42440` | ~7.5% grade, "curb your wheels" toward Van Ness. Area A permit circle with a 2-hour limit. ✅ OK to park: this side isn't swept. |
| 2 | Francisco St, Van Ness–Polk, north side (by the school) | `37.80345,-122.42403` | 🚐 Commuter shuttle zone on weekdays. Holidays turn it off (see below). |
| 3 | 22nd St, Church–Sanchez, north side | `37.75495,-122.42813` | One of SF's steepest blocks: ~32% grade. Area S permit, 2-hour limit. |
| 4 | Valencia St, 22nd–23rd, west side | `37.754396,-122.420995` | 🟡 Commercial loading zone, 8 AM–12 PM weekdays, with a 30-minute limit. Next street cleaning. |
| 5 | Van Ness Ave, Chestnut–Francisco, west side | `37.802474,-122.42500` | 🚌 Bus zone: no parking. The permit and cleaning cards below dim, because they're moot. |

## Dates

| `EXPO_PUBLIC_TEST_DATE` | What it is |
|---|---|
| `2026-12-09T10:00` | An ordinary Wednesday morning: every rule is in force. |
| `2026-11-11T10:00` | Veterans Day (a partial holiday). Time limits, daytime cleaning, shuttle zones and unmetered yellow zones are off. Meters and white zones still apply. |
| `2026-12-25T10:00` | Christmas Day (a full holiday). Cleaning, meters, time limits and metered yellow zones are off too. |

## Combinations that tell a story

| Location | Date | Expect |
|---|---|---|
| 2 Francisco | `2026-12-09T10:00` | 🚐 Shuttle zone — no parking until 4:30 PM |
| 2 Francisco | `2026-11-11T10:00` | 🎉 Veterans Day banner. ✅ OK to park until 7 AM tomorrow · "Shuttle zone isn't enforced today (Veterans Day)" |
| 4 Valencia | `2026-12-09T10:00` | 🟡 Commercial loading only until 12 PM |
| 4 Valencia | `2026-11-11T10:00` | Still a loading zone: it's metered, and meters run on Veterans Day. Cleaning card: "No cleaning Wed, Nov 11 (Veterans Day)" |
| 4 Valencia | `2026-12-25T10:00` | Christmas banner. Loading zone off: the meters are off. Cleaning card: "No cleaning Fri, Dec 25 (Christmas Day)" |
| 1 Chestnut | `2026-11-11T10:00` | Permit card: "✅ Time limits aren't enforced today (Veterans Day)" |
| 5 Van Ness | `2026-12-25T10:00` | Still 🚌 Bus zone — no parking. Red and bus zones are never relaxed. |
