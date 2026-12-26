# TurboWorld live reports and routes, 26 December 2026

Second review run for `freebuff/flight-map-review`. No application defect was found in this run, so no source or test change was made.

- Date: 26 December 2026 (UTC)
- Review branch: `freebuff/flight-map-review`; `main` stays at `a5f88fe`
- Source branch fetched during this run: `fix/recording-duration-qa` moved `6f37e5a` → `da5483b` (01:56 UTC) → `a8713c2` (02:38 UTC, commits `c5a518f`, `9da78bf`, `a8713c2`)
- Merges kept both sides: `a7010f2` (with `da5483b`) and `550c88b` (with `a8713c2`); final SHA checked for the preview: `550c88b`
- The later source commits change Atlas label fading (`WorldMap.tsx`), native HLS detection (`CameraPlayer.tsx`, `nativeHls.js`) and browser scripts/tests only. The flight feed, aircraft normalization, route lookup, detail card and route panel code are the same as at `da5483b`.
- Environment: Node.js v24.22.1, npm 11.19.1; Playwright Chromium headless shell 161.0.8219.4 (software rendering with `--enable-unsafe-swiftshader`)

## Production preview and `scripts/verify_live.py`

- Build on `550c88b`: `npx tsc --noEmit` exit 0; `npm test` 317 pass, 0 fail; `npm run build` exit 0 in 26.87 s. Entry `dist/assets/index-asLodECD.js` (411.12 kB, gzip 133.73 kB) plus `dist/assets/index-CqcWGMcI.js` (18.93 kB, gzip 7.46 kB).
- Preview: `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`, started fresh after the build. `http://127.0.0.1:4173/` returned 200 and served `/assets/index-asLodECD.js`.
- `python3 scripts/verify_live.py --base http://127.0.0.1:4173 --out playwright-results/2026-12-26-live/live.json`: exit 0 at `2026-12-26T03:13:44Z`; 24 of 24 checks ok.
  - `flights`: ok, source adsb.fi, live, `providerUpdatedAt` 03:13:36 UTC, 240 aircraft, directions track 175 / true 49 / missing 16.
  - `flightRoute`: ok, VRS standing data via adsb.lol, callsign CPA840, airports VHHH-KJFK.
- An earlier run on the `a7010f2` build was also exit 0 at `2026-12-26T02:18:42Z` with 24 of 24 checks ok (278 aircraft, same route).

## Direct comparison with source reports (6 regions)

Script `playwright-results/2026-12-26-live/live_check.py` fetched the preview API and the same public upstream endpoint for each region, then compared each hex on the fields in the item. Raw values below are the upstream JSON fields (`flight`, `r`, `t`, `alt_baro`, `alt_geom`, `true_heading`, `track`, `baro_rate`, `geom_rate`, `gs`, `seen_pos`).

| Region (center) | Preview provider | Preview snapshot (UTC) | Direct fetch (UTC) | Preview items | Direct aircraft | Matched |
| --- | --- | --- | --- | --- | --- | --- |
| London (51.5, -0.12) | adsb.fi | 02:21:02.001 | 02:21:02.001 | 35 | 35 | 35 |
| New York (40.7, -74) | adsb.lol | 02:21:04.000 | 02:21:06.001 | 280 | 279 | 279 |
| Tokyo (35.68, 139.76) | adsb.lol | 02:21:07.001 | 02:21:08.501 | 184 | 184 | 184 |
| Dallas (32.78, -96.8) | adsb.fi | 02:21:08.000 | 02:21:10.001 | 242 | 242 | 242 |
| Sydney (-33.87, 151.21) | adsb.lol | 02:21:12.000 | 02:21:13.500 | 89 | 89 | 89 |
| São Paulo (-23.55, -46.63) | adsb.lol | 02:21:14.001 | 02:21:16 | 34 | 34 | 34 |

Totals: 863 of 864 preview items matched a direct hex. Preview item `a8a017` (New York) had no match in the later direct response. London used the same provider and the same `now` timestamp: all 35 items matched; the only recorded difference was timestamp string format (`...504Z` compared with `...504000Z`). In the other regions the direct fetch happened 1.5–2.5 s later, so differences were limited to position, time and telemetry that changed in that gap (for example track, speed, altitude, vertical rate). No callsign, registration, aircraft type, squawk, direction source or altitude/vertical-rate source mapping difference appeared.

### Timestamped aircraft examples (preview value = raw source field)

| Region | Report time (UTC) | Hex | Callsign / registration | Airframe | Direction (raw) | Altitude (raw) | Vertical rate (raw) | Speed (raw) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| London | 02:21:01.504 | a75f15 | UPS213 / N574UP | B744 | true heading 105.06° = `true_heading`, ground track 96.71° = `track` | 39,650 ft barometric = `alt_baro` (geometric 40,125 ft not shown) | −1,280 ft/min barometric = `baro_rate` (geometric rate −1,280) | 530.6 kt = `gs` |
| New York | 02:21:03.567 | a72f22 | JBU1677 / N562JB | A320 | true heading 95.98° = `true_heading`, ground track 222.38° = `track` | 30,025 ft barometric = `alt_baro` (geometric 29,975) | −64 ft/min barometric = `baro_rate` | 402.1 kt = `gs` |
| Tokyo | 02:21:05.829 | a62778 | GTI845 / N496MC | B744 | true heading 248.47° = `true_heading`, ground track 243.97° = `track` | 36,000 ft barometric = `alt_baro` (geometric 35,075) | 0 ft/min barometric = `baro_rate` | 332.7 kt = `gs` |
| Dallas | 02:21:07.746 | a39017 | DAL2891 / N329DN | A321 | true heading 271.18° = `true_heading`, ground track 273.91° = `track` | 29,975 ft barometric = `alt_baro` (geometric 30,275) | 0 ft/min barometric = `baro_rate` | 395.9 kt = `gs` |
| Sydney | 02:27:10.866 | 7c5321 | QFA23 / VH-QPF | A333 | true heading 291.88° = `true_heading`, ground track 295.33° = `track` | 34,000 ft barometric = `alt_baro` (geometric 35,025) | 64 ft/min barometric = `baro_rate` (geometric rate 32) | 497.9 kt = `gs` |
| São Paulo | 02:21:13.859 | 040033 | ETH507 / ET-ANR | B77L | ground track 43.50° = `track`, source `track` (no `true_heading`) | 39,000 ft barometric = `alt_baro` (geometric 41,650) | 0 ft/min barometric = `baro_rate` | 485.2 kt = `gs` |

Further checks:

- Geometric vertical rate: CYO198 (a18694, N198HB, LJ60), Dallas, report time 02:27:06.766 UTC: 41,000 ft barometric (`alt_baro` 41000, `alt_geom` 42325); vertical rate 0 ft/min with source `geometric` (`baro_rate` null, `geom_rate` 0); direction source `track`, ground track 105.95°.
- Ground report: ACI141 (3a348e, F-ONEO, A339), Sydney, 02:27:09.145 UTC: `alt_baro` "ground" became `altitude: "ground"` with `altitudeSource: null`, `verticalRate: null`, speed 0 kt, true heading 168.75°; no altitude, source or vertical rate was invented.
- Missing callsign: for example `ab663f` (N83329, E75L) and `86e0d8` (JA855A, DH8D) had no `flight` value and the preview returned `callsign: null` and showed the registration as the title.
- Units: altitudes in ft, speeds in kt, vertical rates in ft/min (signed), directions in degrees, position age in s. The raw values above match one-to-one.
- Exact-snapshot retry (`exact_snapshots.py`, 02:26–02:27 UTC, adsb.lol): London 34 of 34 matched (24 items identical in every field, 10 with differences only in fields that change between snapshots), Dallas 260 of 260 matched (61 identical), Sydney 86 of 86 matched (21 identical). New York, Tokyo and São Paulo returned 503 because both public providers were rate-limited at that moment; those retries contributed no data.

## Airport pairs, bearing and nautical miles

- VRS standing data checked for 750 live callsigns (`direct-compare.json` routes): 631 single-leg two-airport routes where preview route equals the direct VRS route; 68 routes with three or more legs where preview returns `route: null`; 51 direct 404 responses where preview returns `route: null`. No differing airport pair, code, name or coordinate appeared.
- Preview route API keeps the `Callsign reference only. The current flight plan is unconfirmed.` note; distance is `round(distanceKm / 1.852)` using airport coordinates, and the direction line uses reported ground `track` plus direct bearing from the report position to the destination airport.

### Route checks in the app logic (Node, 02:31–02:32 UTC)

`ui_route_check.mjs` read 4 live adsb.fi regions (London 41, New York 262, Tokyo 179, Sydney 78 aircraft) and compared rendered values built by the app's own functions with the API, raw VRS data and independently computed bearing and distance. Totals: 13 live reports checked with 0 mismatches; 40 routes: 32 API routes (30 near the arc, 2 hidden by the arc-distance check), 7 absent, 1 multi-leg; 0 mismatches.

| Callsign | VRS airports | nm (UI) | Direction line | Note |
| --- | --- | --- | --- | --- |
| DLH401 | KJFK-EDDF (JFK → FRA) | 3,341 nm | Track 101° · Bearing to FRA 107° | Report 02:31:41 UTC, lookup 02:31:43 UTC; London scan |
| JAL20 | ZBAA-RJTT (PEK → HND) | 1,130 nm | Track 107° · Bearing to HND 86° | Report 02:31:48 UTC; Tokyo scan |
| QFA649 | YSSY-YPPH (SYD → PER) | 1,770 nm | Track 261° · Bearing to PER 266° | Report 02:31:51 UTC; Sydney scan |
| UPS213 | KSDF-EDDK (SDF → CGN) | 3,781 nm | Track 99° · Bearing to CGN 94° | Report 02:31:44 UTC; London scan |

Absent and conflicting references in that check:

- VRS 404 → no route, no nm and no bearing: UKP41, UKP042, SQB09, EJA139, EJM645, TWB342, CEB040 showed `No matching route for this report.`
- Multi-leg route UAL1932 (`KRSW-KEWR-KPHX`, three airports) → `No matching route for this report.`
- SWA3682 had a single-leg VRS route `KSAN-KAUS`, but the live aircraft at 39.21, -78.87 was far from the great-circle arc, so the route was hidden (the app does not show a route that conflicts with the reported position).
- TVP7605 (`GVAC-EPWA`) was 474.2 km from the arc, above the 450 km tolerance → hidden.
- 503 during this window: TXLU01 and TXLU00 route lookups returned service unavailable from rate limits; no route was shown.

### Browser checks on the final build (`550c88b`, 03:13–03:14 UTC)

`atlas_live_ui_check.py` ran Chromium against the fresh preview, selected live aircraft from the app's own feed, read each block in one DOM call, and matched the rendered card to the captured `/api/feed?kind=flights` snapshot with the same report time. 3 cases, 0 mismatches, 0 page errors:

| Case | Callsign (hex) | Displayed report | Result |
| --- | --- | --- | --- |
| Matched reference | AAL2449 (a56862), N448AN, A21N, adsb.fi | Overview: N448AN · 0 ft/min (title "Reported vertical rate"), 37,050 ft barometric, 518 kt, ground track 91°; Details: `37,050 ft`, `518.2 kt`, heading 91.55°, source `Ground track`, `0 ft/min` barometric, `0.221 s`, `a56862`. Route: PHX → PHL, **1,800 nm** (3,332.8 km, 0.5 km rounding = round(3332.8/1.852) = 1800), "VRS reference · Unconfirmed", full names KPHX/KPHL, "Track 92° · Bearing to PHL 95°" (matched snapshot 03:14:11.779 UTC, track 91.55°, bearing 95°), unconfirmed warning, VRS link. | All fields and route values equal the source; row times matched (overview scan 03:14:04.000, details scan 03:14:12.000 UTC). |
| Absent reference | ACA1329 (c0130c), C-FHFN, BCS3, adsb.fi | Details: `29,675 ft`, 382 kt, heading 354.14°, `-1,664 ft/min` geometric, `0 s`, `c0130c` (scan 03:14:20.000 UTC). Route lookup returned `status: available`, no route. UI: no route header; `No matching route for this report.` | Correctly absent; no nm, bearing or airports shown. |
| Multi-leg reference | RPA3667 (aa7dd6), N775YX, E170, adsb.fi | Details: `20,000 ft`, 337.7 kt, heading 266.26°, source `Ground track`, `-64 ft/min` barometric, `1.173 s` (scan 03:14:20.000 UTC). Direct VRS `CYQB-KEWR-KPIT` (3 airports). Route lookup returned no route. UI: no route header; `No matching route for this report.` | Correctly rejected. |

Screenshots in `playwright-results/2026-12-26-live/`: `ui-atlas-matched-reference-AAL2449.png`, `ui-atlas-absent-reference-ACA1329.png`, `ui-atlas-multileg-reference-RPA3667.png`. An earlier run on the `a7010f2` build at 03:09 UTC (ROU1648, ACA1329, SKQ77) also had 0 differences.

Earlier 3D browser check (`ui-browser-check.json`, 02:44–02:49 UTC): ROU2095 (CYUL-MMMX, YUL → MEX, 2,005 nm, "Track 221° · Bearing to MEX 224°") matched the captured 02:45:30 UTC snapshot on all 12 telemetry values; the single recorded diff was line breaks in the route header text, not data. EJA857 (VRS 404) showed no route with 0 diffs. Screenshots `ui-matched-reference-ROU2095.png` and `ui-absent-reference-EJA857.png`.

## Failures, fixes and gaps

- No proven mismatch appeared in the live reports, route references or rendered UI. No fix or test was added in this run.
- Two rate-limit windows (both public providers) returned 503 for some lookups and exact-snapshot retries; these were recorded as unavailable and not treated as data.
- 3D browser runs were slow under software rendering; the fast Atlas-mode browser check on the final build covers the rendered card, route, absent and multi-leg states.
- No deployment was done.
