# SpotOn

**"I just parked here. Is it legal?"** SpotOn answers that for San Francisco in one tap.

It reads your phone's GPS and works out which block and which side of the street you're on. It then shows the rules for that exact curb: whether it's a driveway, bus stop or loading zone, the permit zone and time limit, when the street is next cleaned, and whether the hill is steep enough that you must curb your wheels.

<p align="center"><img src="app/assets/images/icon.png" width="120" alt="SpotOn icon: a map pin landing on the green stretch of a coloured curb"></p>

## Screenshots

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/francisco-st-shuttle-zone.jpg" width="240" alt="Francisco St: the curb strip shows a purple shuttle zone and the verdict reads Shuttle zone, no parking until 4:30 PM"><br>
      <sub><b>Curb rules, right now.</b> A school's commuter-shuttle zone on Francisco St: no parking until 4:30 PM. The cards it makes moot fade out.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/valencia-st-christmas.jpg" width="240" alt="Valencia St on Christmas Day: a holiday banner, and the loading zone reads OK to park because it is not enforced today"><br>
      <sub><b>Holidays.</b> On Christmas Day Valencia St's metered loading zone is off, so it's OK to park until the next rule starts.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/22nd-st-steep-grade.jpg" width="240" alt="22nd St: a 32% street grade with the advice to curb your wheels"><br>
      <sub><b>Street grade.</b> 22nd St, one of SF's steepest blocks, at 32%: which way is downhill, and how to turn your wheels.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/van-ness-bus-zone.jpg" width="240" alt="Van Ness Ave west side: Bus zone, no parking, with the permit and cleaning cards faded"><br>
      <sub><b>Bus zones and driveways.</b> Van Ness Ave's west side is almost all bus stops, driveways and red curb.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/van-ness-cleaning-now.jpg" width="240" alt="Van Ness Ave east side: Street cleaning now, 8 AM to 10 AM, in red"><br>
      <sub><b>Street cleaning.</b> A decisive call, colour-coded by urgency: here, sweeping is happening now.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/francisco-st-near-driveway.jpg" width="240" alt="Francisco St south side: a warning that a driveway is about 2 m away"><br>
      <sub><b>Honest about GPS.</b> Within GPS error of a zone edge, it warns rather than guessing.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/van-ness-east-side.jpg" width="240" alt="Van Ness Ave east side: area A and M permit circles, next cleaning in 5 days, flat grade"><br>
      <sub><b>Permit zones.</b> SFMTA's own area colours, including blocks where two permits are accepted.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/church-st.jpg" width="240" alt="Church St: the curb strip runs south to north between 22nd St and Hill St"><br>
      <sub><b>Oriented like the street.</b> The curb strip is laid out by compass direction, with the cross streets at each end.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/street-picker.jpg" width="240" alt="The street picker sheet listing 22nd St, Church St and Vicksburg St"><br>
      <sub><b>Near a corner?</b> One tap to pick the street you're actually parked on.</sub>
    </td>
  </tr>
</table>

---

## What it shows

| Card | What you see | Where it comes from |
|---|---|---|
| **This curb** | Shown when you're in a zone: 🚫 "Bus zone — no parking", 🚐 "Shuttle zone — no parking until 4:30 PM", ♿ "Disabled placard only", ✅ "OK to park until 7 AM tomorrow". When the curb rules parking out, the cards below are dimmed. | SFMTA Digital Curb |
| **Your side of the block** | A strip of the whole block face, curb by curb in colour (driveways, red, bus, loading, disabled, ordinary parking), with a dot where you are | SFMTA Digital Curb |
| **Parking permit zone** | The Residential Permit Parking letter, styled and coloured like the real SF signs, plus any time limit ("2 hr limit, Mon–Fri 8 AM–6 PM, unless you have an Area A or M permit") | SFMTA parking regulations |
| **Street cleaning** | A decisive, colour-coded call: 🚨 today/now (red), ⚠️ tomorrow (orange), ⏳ in 2–3 days (yellow), ✅ later or not swept (green). Skips holidays and says so ("No cleaning Thu, Nov 26 (Thanksgiving)") | DPW street sweeping schedule |
| **Street grade** | ⛰️ "Curb your wheels **8.2%**, downhill toward Van Ness Ave", or ✅ "Flat — no need to curb" | Computed: USGS lidar elevation sampled along every SF street block |

The screen also has:
- A **map thumbnail** with your block highlighted.
- **"Not this street?"** to pick a different nearby street.
- **"Switch to north side"** to change sides.
- A **low-accuracy warning** when GPS is unreliable.

Each card falls back to an honest "no data, check the signs" state. It never shows a falsely reassuring answer.

## The interesting problems

The data is public, but turning a raw GPS point into the right answer for this curb took most of the work.

- **Which block, which side.** Street cleaning is published per centerline segment and side (left/right of the line's drawing direction). Regulations are separate curb lines with no street name at all. SpotOn projects the point onto nearby centerlines, picks the block the user is alongside rather than one they're merely near the end of, and pairs regulation lines to that block. It keeps a regulation only if it runs parallel to the block, sits close to it, and doesn't spill past the intersection onto the next block.
- **Corners.** At an intersection, the cross street is often closer than your own street. The app sends the phone's reverse-geocoded street name as a hint, and the backend anchors every rule to that street instead of guessing per dataset.
- **Divided streets.** Van Ness Avenue has two roadways with a median between them. "The other side" of one roadway's centerline is the median, not the far curb. Side switching therefore works with compass sides ("West"), and the backend finds the roadway that actually lies in that direction.
- **Unswept blocks.** Many real blocks never appear on the sweeping schedule. When there's no centerline to work from, the two curbs' regulation lines show where the street is and which side the user is on.
- **Picking the wrong street.** If the user picks a street that isn't actually nearby, the app says "Too far from Chestnut St to tell" rather than showing another street's rules under that name.
- **Curb zones smaller than GPS error.** Driveways are 3–5 m and phone GPS is good to 5–10 m. SpotOn gives a zone verdict only when the fix is clearly inside one. Within 5 m of a different zone's edge it says "Shuttle zone ~3 m away, check the curb" instead, and the strip shows what's on either side.
- **Curb data with no sides, and a misleading catch-all rule.** Digital Curb zones carry no side of street, so the block face is chosen by geometry: of the street's faces beside you, the one farthest toward your side. That also takes the outer curb, not the median, on Van Ness. The data also attaches a generic "no parking, 24/7" policy to nearly every zone, ordinary 2-hour spaces included. It's only honoured where a zone has no parking rule of its own.
- **Holidays.** SFMTA relaxes some rules on its 12 parking holidays, in two tiers: on New Year's, Thanksgiving and Christmas almost everything is off, while on the rest daytime cleaning, time limits and unmetered loading zones are off but meters and nightly sweeping run. The calendar is computed from the rules (third Monday in January, weekend dates moved to Friday or Monday), so it doesn't run out, and it's tested against every date SFMTA publishes. The screen shows a holiday banner, and each card applies only the relaxations that fit it. Red, blue and no-parking zones are never relaxed.
- **Street grade without a grade dataset.** No city dataset publishes street grades. A script samples USGS 3DEP 1 m lidar every ~10 m along all ~15,000 street blocks. The app measures the slope over the 20 m of street around the user, not the block average, because terraced blocks like Filbert average about 21% but have a 32% stretch. Ends are kept clear of the intersections, which are graded flat.

  Checked against SF Public Works' published steepest streets:

  | Block | Official | SpotOn |
  |---|---|---|
  | 22nd St, Church–Vicksburg | 31.5% | 31.3% |
  | Jones St, Union–Filbert | 29.0% | 28.9% |
  | Filbert St, Hyde–Leavenworth (steep stretch) | 31.5% | 32.0% |
  | Duboce Ave, Buena Vista–Alpine | 27.9% | 26.3% |

  SF requires curbing your wheels on grades over 3%. The app warns from 2% to allow for the ±1 point lidar error.

## Architecture

```
┌──────────────────────┐      GET /nearby?lat&lng&street&side      ┌─────────────────────────┐
│  Expo / React Native │ ────────────────────────────────────────▶ │  FastAPI (Python)       │
│  app (TypeScript)    │ ◀──────────────────────────────────────── │  in-memory geo lookup   │
│  GPS, reverse geocode│      block, side, rules, grade (JSON)     │  over cached open data  │
└──────────────────────┘                                           └────────────▲────────────┘
                                                                                │ loaded at startup
                                                              ┌─────────────────┴─────────────────┐
                                                              │ data/*.json  (scripts/fetch_*.py) │
                                                              │ DataSF Socrata API + USGS 3DEP    │
                                                              └───────────────────────────────────┘
```

- **One point lookup, not map browsing.** The app makes a single `/nearby` call with the location plus optional street and side hints. All the geometry runs server-side and returns in about 0.1 s.
- **Offline-cached data.** Fetch scripts download the datasets once. The server loads them into memory and does its geometry in plain Python, with local equirectangular projection and point-to-segment distance. There's no GIS stack or database.
- **Card logic is pure and tested.** Turning a server response into a card, such as cleaning urgency, the permit badge, or the grade verdict, happens in small pure TypeScript modules in `app/src/lib/` that have Jest tests.

### Repository layout

```
app/                    Expo app (React Native, TypeScript, expo-router)
  src/app/index.tsx       the Here screen and its cards
  src/hooks/use-here.ts   location → geocode → lookup state machine
  src/lib/                pure logic: api client, curb verdict, street cleaning, permit badge, street grade
  src/components/         curb card and strip, street picker
server/                 FastAPI backend
  main.py                 endpoints, data loading
  lookup.py               block/side matching, regulation pairing, street verification
  geo.py                  projection, nearest-segment search
  grade.py                grade at a point from a block's elevation profile
  curbs.py                Digital Curb: the user's block face and what each zone is
  streets.py              street-name normalisation ("3rd Avenue" ↔ "03RD AVE")
scripts/                Data fetchers (DataSF Socrata, USGS 3DEP, SFMTA Digital Curb)
app/scripts/make-icons.js  Draws the app icon, splash and favicon in code
tests/                  pytest: unit tests plus real-data tests at known SF locations
```

## Data sources

| Dataset | Source | ID |
|---|---|---|
| Street sweeping schedule | DataSF | `yhqp-riqs` |
| Parking regulations (RPP, time limits) | DataSF | `hi6h-neyh` |
| Street centerlines (for grade) | DataSF | `3psu-pn9h` |
| Curb zones and their rules | SFMTA Digital Curb API (Curb Data Specification 1.1) | n/a |
| Ground elevation | USGS 3DEP 1 m lidar, ImageServer `getSamples` | n/a |
| Parking meters (fetched, not shown yet) | DataSF | `8vzz-qzz9`, `6cqg-dxku`, `fwjv-32uk` |

All are public and need no API key. The data isn't committed. Re-run the fetch scripts to refresh it.

## Running it locally

**Requirements:** Python 3.10+, Node 20+, and the Expo Go app on a phone on the same Wi-Fi network.

### 1. Backend

```bash
python -m venv venv
venv/Scripts/activate            # Windows (macOS/Linux: source venv/bin/activate)
pip install -r requirements-dev.txt

python scripts/fetch_sweeping.py
python scripts/fetch_regulations.py
python scripts/fetch_curbs.py          # optional; without it there's no curb card or strip
python scripts/fetch_street_grades.py   # optional, ~35 min; without it the grade card says "unknown"

python -m uvicorn server.main:app --host 0.0.0.0 --port 8001
```

To check it's running, open `http://localhost:8001/health`. It reports how many rows of each dataset were loaded.

### 2. App

```bash
cd app
npm install
npx expo start
```

Scan the QR code with Expo Go. The app finds the backend automatically on the same machine that serves the app, at port 8001.

Optional settings go in `app/.env.local`:

| Variable | Use |
|---|---|
| `EXPO_PUBLIC_API_URL` | Point the app at a specific backend, e.g. when using `--tunnel` |
| `EXPO_PUBLIC_TEST_LOCATION` | Development only: fake your GPS, e.g. `37.75486,-122.42829` (22nd St, ~31% grade). A banner shows while it's active. |
| `EXPO_PUBLIC_TEST_DATE` | Development only: fake the clock, e.g. `2026-12-25T10:00` (Christmas Day). A banner shows while it's active. |
| `EXPO_PUBLIC_HIDE_TEST_BANNERS` | Development only: `1` hides the two test banners above, for clean screenshots. |

A ready-made demo, with verified spots and dates, is in [docs/DEMO.md](docs/DEMO.md).

## Tests

```bash
venv/Scripts/python.exe -m pytest     # backend: unit tests plus real-data scenarios
cd app && npx jest                    # app logic
cd app && npx tsc --noEmit && npx expo lint
```

The real-data tests check spots found while testing on the street, among them:
- Chestnut St near Van Ness: both sides, and the corner.
- Walking both sides of Van Ness.
- Francisco St by the school, including its shuttle zone.
- The steepest-block grades above.

They're skipped automatically when the data files haven't been fetched.

## Roadmap

- Oversized-vehicle restrictions.

## Disclaimer

SpotOn is a personal portfolio project, not affiliated with the City of San Francisco or SFMTA. Open data can be out of date or incomplete. Always check the posted signs.

## License

The code is released under the [MIT License](LICENSE). The city data it reads (DataSF, SFMTA, USGS) is not part of this repo and keeps its own terms.
