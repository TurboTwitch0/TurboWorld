# TurboWorld Atlas navigation checks in Chromium, 26 December 2026

Third review run for `freebuff/flight-map-review`. No application defect was found in this run, so no source or test change was made.

- Review branch: `freebuff/flight-map-review`; `main` stays at `a5f88fe`
- Source branch fetched during this run: `fix/recording-duration-qa` moved `a8713c2` → `f63d878` (seven commits, 02:47–03:31 UTC, with the verified flight-map fixes and QA evidence under `docs/qa/2026-12-26-flight-map/`)
- Merges kept both sides: `550c88b` (with `a8713c2`) and `00bd338` (with `f63d878`); final SHA checked: `00bd338`
- `origin/fix/recording-duration-qa` was still `f63d878` before the push
- Build on `00bd338`: `npx tsc --noEmit` exit 0; `npm test` 319 pass, 0 fail; `npm run build` exit 0 in 16.60 s. Entry `dist/assets/index-DbIGhJ-O.js` (411.12 kB, gzip 133.73 kB) plus `dist/assets/index-CqcWGMcI.js` (18.93 kB, gzip 7.46 kB)
- Preview: `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`, started fresh after the build; `http://127.0.0.1:4173/` returned 200 and served `/assets/index-DbIGhJ-O.js`
- Browser: Playwright Chromium (Google Chrome for Testing 161.0.8219.4, headless shell, `--no-sandbox --enable-unsafe-swiftshader`, software rendering) on Ubuntu 24.04 libraries
- Replayed reports: `tests/fixtures/flight-replay.json` — three in-flight and two stationary adsb.fi reports from the 2026-12-25 23:28 UTC New York scan, original positions and timestamps; VRS standing data via vrs-standing-data.adsb.lol (CC0); local Playwright replay only. The fixture clock is fixed at that capture time, so report times in this document are 2026-12-25 23:28 UTC; run timestamps are 2026-12-26 UTC.

## Required Chromium checks

### `tests/flight-navigation-check.py` — exit 0, `passed: true`, `errors: []`

Run against `http://127.0.0.1:4173`; results in `playwright-results/2026-12-26-navigation/flight-navigation-chromium/` (results.json written 03:35:25 UTC). Ten PASS lines:

1. Only the selected callsign is looked up. A late cancelled result cannot overwrite a later selection.
2. Rapid presses and keyboard zoom preserve the aircraft anchor. Hover shows reported readings.
3. Hiding and restoring the list preserves selection and transfers keyboard focus.
4. One dashed great circle, two visible endpoint labels and Escape back to the previous flight zoom.
5. Drag and arrow keys release Follow. Recenter returns without scanning the abandoned viewport.
6. Single and repeated wheel zooms preserve the distant aircraft's scan, marker and Follow control.
7. Failed lookup retries. Pacific arc, aircraft, labels and search survive rotation and restore the globe projection.
8. Phone route view, both endpoint labels, return, fold and expand keep the selected aircraft exposed.
9. All five flight controls fit and respond on short screens. Full readings remain available in Details.
10. At zoom 13 Follow stays centred on one report, holds at 15 seconds and preserves the painted marker.

Recorded values:

| Check | Value |
| --- | --- |
| Zoom anchors (THY1, `4ba947`) | initial `[296, 415]`, after zoom buttons `[296, 415]`, after keyboard zoom `[296, 415]` |
| Wheel zoom (THY1) | before `[296, 415]`, single wheel `[296, 415]`, after repeated wheel burst `[296, 415]`; scan regions `[[40.7, -74]]` only |
| Follow at zoom 13 (THY1) | marker `[296, 415]` at 2, 5, 10, 15 and 19 s; one source time `1798241287977`; latitude moves 0.0250° over 19 s (41.92591 → 41.90092); mode estimated at 2/5/10 s, stale at 15/19 s; ring pixels 464 |
| Date-line route (CPA840, HKG–JFK) | 1280×860 arc 945 px, repeated 0; 844×390 arc 236 px, repeated 0, basemap coverage HKG 1.0 / JFK 1.0; 320×568 arc 227 px, repeated 0, basemap coverage 1.0 / 1.0 |
| Curved route raster | desktop arc pixels 211, straight chord pixels 0; phone route 172, 0 |

### `tests/flight-state-check.py` — exit 0, `passed: true`, `errors: []`

Run against `http://127.0.0.1:4173`; results in `playwright-results/2026-12-26-navigation/flight-state-chromium/` (results.json written 03:36:17 UTC). Four PASS lines:

1. Pinch zoom keeps Follow, the screen anchor, scan and transponder.
2. Reduced motion displays the measured point and hides the estimate label.
3. Failed refresh retains the source point and timestamp. A successful refresh enables Follow.
4. A quiet airfield shows current reports with no invented motion, direction or route.

Recorded values (390×844 touch viewport, DPR 2, selected THY1 `4ba947`; source time `1798241287977`):

| State | Zoom | Marker x, y | Scan regions | Notes |
| --- | --- | --- | --- | --- |
| Following, before pinch | 9.0 | 195.00, 286.00 | `[[40.7, -74]]` | mode estimated, clear on canvas |
| Pinch in (two-finger spread, 17 touch moves) | 10.5 | 194.76, 286.00 | `[[40.7, -74]]` | Follow stays pressed; source time and estimated mode unchanged |
| Pinch out (two-finger close, 17 touch moves) | 9.1 | 194.84, 286.00 | `[[40.7, -74]]` | Follow stays pressed; marker within 0.4 px of the start |
| Reduced motion | 9.1 | 194.73, 281.92 | `[[40.7, -74]]` | mode observed, lat/lon equal source lat/lon, estimate label hidden |
| Failed refresh | 9.1 | 295.66, 392.74 (at 1280×860) | `[[40.7, -74], [40.7, -74]]` | mode stale, lat/lon equal source, "Last known"/"Refresh failed", Follow disabled |
| Retained at 320×568 and 390×844 | 9.1 | clear on canvas | unchanged | card fits (`scrollHeight - clientHeight <= 1`) |
| Restored | 9.1 | 296.45, 421.35 (at 1280×860) | `[[40.7, -74] × 3]` | mode estimated; same source time as before the outage; Follow enabled |

Ground reports: two real stationary reports (`N978NN` and the second quiet-airfield report) show "Recent report", "On ground", "0 kt", no "Motion estimated" text, no route action and no route lookup requests.

## Independent gesture audit

Script: `playwright-results/2026-12-26-navigation/independent_navigation_check.py` (workspace diagnostics, not committed). Run 03:47:35–03:48:27 UTC against the same preview; 21 recorded steps, exit 0, **0 mismatches, 0 page errors**. Each step reads the selected aircraft ID, the scan coordinates requested by the app (`regions`, from the recorded `/api/feed?kind=flights` requests), Follow state, route endpoints and the marker screen position from the map container before and after the gesture. Every recorded state kept the marker clear on the canvas.

Desktop page 1280×860, mouse and keyboard (THY1, hex `4ba947`, unless noted; scan coordinates are `[[40.7, -74]]` in every row):

| UTC | Gesture / event | Selected ID | Marker before → after (px) | Movement | Zoom | Follow |
| --- | --- | --- | --- | --- | --- | --- |
| 03:47:42 | Rapid wheel burst in: 5 wheel events, delta −130, at the marker | 4ba947 | [296, 415] → [296,415] | 0 | 9.0 → 9.9 | off → off |
| 03:47:46 | Rapid wheel burst out: 6 wheel events, delta +70 | 4ba947 | [296, 415] → [296,415] | 0 | 9.9 → 9.3 | off → off |
| 03:47:48 | Recenter | 4ba947 | [296, 415] → [296,415] | 0 | 9.3 → 9.3 | off → off |
| 03:47:49 | Keyboard zoom in (canvas focus + Equal) | 4ba947 | [296, 415] → [296,415] | 0 | 9.3 → 10.3 | off → off |
| 03:47:50 | Keyboard zoom out (Minus) | 4ba947 | [296, 415] → [296,415] | 0 | 10.3 → 9.3 | off → off |
| 03:47:52 | Follow on | 4ba947 | [296, 415] → [296,415] | 0 | 9.3 → 9.3 | off → on |
| 03:47:54 | Drag on the canvas while following (+150, +40 px) | 4ba947 | [296, 415] → [446,455] | 155.24 | 9.3 → 9.3 | on → off |
| 03:47:56 | Recenter after the pan | 4ba947 | [446, 455] → [296,415] | 155.24 | 9.3 → 9.3 | off → off |
| 03:47:56 | Follow toggle on | 4ba947 | [296, 415] → [296,415] | 0 | 9.3 → 9.3 | off → on |
| 03:47:57 | Stop following (button) | 4ba947 | [296, 415] → [296,415] | 0 | 9.3 → 9.3 | on → off |
| 03:47:58 | Open route (THY1, IST–JFK 4,333 nm) | 4ba947 | [296, 415] → [114, 448.2] | 185.00 | 9.3 → 1.3 | off → (control not shown in route view) |
| 03:47:59 | Escape | 4ba947 | [114, 448.2] → [296, 415] | 185.00 | 1.3 → 9.3 | (hidden) → off |
| 03:48:01 | Select distant flight CPA840 (hex `789214`, HKG–JFK 7,003 nm) | 789214 | [296, 415] → [296,415] | 0 | 9.3 → 9.0 | off → off |
| 03:48:04 | Open CPA840 route at 1280×860 (date-line crossing) | 789214 | [296, 415] → [493.64, 536.25] | 231.87 | 9.0 → 0.7 | (not shown) |
| 03:48:06 | Rotate to 844×390 landscape | 789214 | [493.64, 536.25] → [370.51, 185.93] | 371.33 | 0.7 → −1.0 | (not shown) |
| 03:48:07 | Rotate to 320×568 portrait | 789214 | [370.51, 185.93] → [248.15, 218.54] | 126.63 | −1.0 → −1.0 | (not shown) |
| 03:48:09 | Rotate back to 1280×860 | 789214 | [248.15, 218.54] → [493.64, 536.25] | 401.50 | −1.0 → 0.7 | (not shown) |
| 03:48:11 | Click Aircraft (leave route view) | 789214 | [493.64, 536.25] → [296, 415] | 231.87 | 0.7 → 9.0 | (hidden) → off |

Route and date-line details:

- Route open on THY1 showed `IST JFK 4,333 nm · VRS reference · Unconfirmed`, two endpoints, and control text `Aircraft / Great circle · Actual track may differ`. Escape removed both endpoints, returned zoom 9.3 → 9.3 and the marker to `[296, 415]`, and restored the `Route` button.
- CPA840 route view (1280×860) showed `HKG JFK 7,003 nm · VRS reference · Unconfirmed`; endpoints HKG (98, 586) and JFK (494, 536), span 396 px; both labels hit the map canvas, not the panel; arc-coloured pixels inside the span 945, repeated outside the span 0.
- 844×390 landscape: endpoints HKG (248, 201) and JFK (371, 186), span 123 px, labels on canvas, arc pixels 236 inside / 0 repeated.
- 320×568 portrait: endpoints HKG (126, 234) and JFK, span 122 px, labels on canvas, arc pixels 227 inside / 0 repeated.
- After rotation back and clicking Aircraft, zoom returned to 9.0, marker to `[296, 415]`, endpoints 0 and card title CPA840.
- Every scan request in all 21 steps was `[40.7, -74]` (one scan in total; no scan used a panned or panned-away viewport). After the drag, Recenter was clicked within the app's 1.4 s pan-scan debounce, as in the existing check, so no scan of the abandoned viewport started.

Mobile touch page 390×844, DPR 2 (THY1, Follow engaged; scan coordinates `[[40.7, -74]]`):

| UTC | Gesture | Selected ID | Marker before → after | Movement | Zoom | Follow |
| --- | --- | --- | --- | --- | --- | --- |
| 03:48:16 | Setup: select THY1 and Follow | 4ba947 | [195, 286] → [195, 286] | 0 | 9.0 → 9.0 | on → on |
| 03:48:22 | Two-finger pinch in, 40 → 116 px in 17 touch moves | 4ba947 | [195, 286] → [195, 286] | 0 | 9.0 → 10.5 | on → on |
| 03:48:27 | Two-finger pinch out, 116 → 40 px in 17 touch moves | 4ba947 | [195, 286] → [195, 286] | 0 | 10.5 → 9.1 | on → on |

## Results, fixes and gaps

- Intentional pans release Follow: mouse drag while following changed Follow from on to off, moved the marker 155.24 px and kept selection `4ba947`; Recenter returned the marker to `[296, 415]` without a scan. The existing check also covers arrow-key release.
- Zoom does not drop selection: wheel bursts, Equal/Minus, two-finger pinch and route zoom changes kept the selected ID (`4ba947` or `789214`) and a clear canvas marker. Anchored zooms moved the marker 0.00 px.
- A pan left idle beyond 1.4 s starts the app's normal scan of the new viewport; the replay fixture always answers with the original scan centre `[40.7, -74]`, so the audit checked pan/Follow release and Recenter inside the debounce window, as the existing check does. This is replay behaviour, not an app failure.
- On the desktop page the Follow button was not rendered while the route view was open; it returned, in the off state, when the route closed. The existing phone and short-screen checks keep Follow across Route and Aircraft.
- No regression appeared, so no source or test change was made and no test was added. Upstream evidence in `docs/qa/2026-12-26-flight-map/` was merged unchanged.
- Screenshots (workspace diagnostics): `playwright-results/2026-12-26-navigation/independent/date-line-1280.png`, `date-line-route-844x390-landscape.png`, `date-line-320x568-portrait.png`, plus the built-in `date-line*.png`, `route.png`, `phone-route.png`, `held-follow.png`, `in.png`, `out.png`, `outage.png`, `restored.png`.
- No deployment was done.
