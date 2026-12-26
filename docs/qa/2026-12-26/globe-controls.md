# TurboWorld globe controls in Chromium, 26 December 2026

Fourth review run for `freebuff/flight-map-review`. No application defect was found in this run. Three Chromium test scripts were changed to add drag-interrupt coverage, remove a blank evidence frame, and allow slow software rendering more time.

- Review branch: `freebuff/flight-map-review`; `main` stays at `a5f88fe`. `origin/fix/recording-duration-qa` was `f63d878` at run start (already an ancestor of the branch) and was fetched again before the push: it had moved to `885a23d` (two commits, `adf534f` and `885a23d`, touching 18 source files and playback QA docs). Those two commits came after the build and test runs; they are not merged into the review branch and this record does not cover them
- Branch HEAD at run start: `e8ec4dc`; the test changes and this record are in the commit pushed to `freebuff/flight-map-review` after this run
- Build on `e8ec4dc`: `npm ci` exit 0; `npx tsc --noEmit` exit 0; `npm test` 319 pass, 0 fail; `npm run build` exit 0 in 12.93 s. Entry `dist/assets/index-DbIGhJ-O.js` (411.12 kB, gzip 133.73 kB) plus `dist/assets/index-CqcWGMcI.js` (18.93 kB, gzip 7.46 kB)
- Preview: `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`, started fresh after the build; `http://127.0.0.1:4173/` returned 200 and served `/assets/index-DbIGhJ-O.js`
- Browser: Playwright Python 1.66.1 with Chromium (Google Chrome for Testing 161.0.8219.4, headless shell, revision 1260, `--no-sandbox --enable-unsafe-swiftshader`) on Ubuntu 24.04 libraries and fonts
- Renderer and drawing path: WebGL 2.0 on `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`, vendor `Google Inc. (Google)`. A full Chrome for Testing launch on the same machine gave the same software renderer; Mesa GL could not start (`ANGLE Display::initialize error 12289: Failed to get system egl display`). The app set `data-rendering-mode="adaptive-software"`, `data-aircraft-model="plane-icons"` and, after selection, `data-selected-visual="symbol"`. Live, replay, parked and selected aircraft drew gold 2D fallback symbols (jet glyphs, and a helicopter glyph for N136KY); no 3D model drew in Chromium on this runner.
- Replayed reports: `tests/fixtures/flight-replay.json` and the rotorcraft fixture (two original adsb.fi reports, N136KY and AAY869, from the 00:29 UTC scan) through the local replay server. Fixture clocks are fixed, so report times in replay screenshots differ from run timestamps.

## Required Chromium checks

All six scripts ran against `http://127.0.0.1:4173`. Evidence is in `playwright-results/2026-12-26-globe/` (workspace diagnostics, not committed).

### `tests/globe-navigation-check.py` — exit 0, `passed: true`, `errors: []`

First run (results written 16:12:36 UTC) covered views, keyboard and button zoom/return, reduced motion and drag. After the new drag-interrupt check was added, the retest passed (results written 17:25:10 UTC). Keyboard zoom height 710,842.7; keyboard return 1,066,454.7; button return 2,399,533.1; reduced motion changed heading to 2.95°.

Drag-interrupt check (fake clock paused, real mouse down/move/up, then `run_for`; `interrupts` in `playwright-results/2026-12-26-globe/retest/globe-navigation-chromium/results.json`):

| Case | Height before → after (later) | Target height | Longitude before → after | Result |
| --- | --- | --- | --- | --- |
| `=` key zoom, then drag | 2,400,000 → 2,400,144.1 (2,400,144.1) | 1,600,000 | −74 → −78.151 | Zoom stopped, drag rotated |
| Zoom-in button, then drag | 2,400,144.1 → 2,400,498.8 (2,400,585.0) | 1,600,096.0 | −78.151 → −89.424 | Zoom stopped, drag rotated |
| `=` key zoom, no drag (control) | 2,400,585.0 → 1,600,416.8 | 1,600,390.0 | −92.494 → −93.240 | Target reached |

### `tests/globe-tools-check.py` — exit 0, `errors: []`, `console: []`

Ran 16:15:40–16:26:45 UTC (about 11 min). Seven checks passed in `playwright-results/2026-12-26-globe/globe-tools-chromium-1280/report.json`:

1. Zoom controls change camera height; dragging rotates; the renderer remains healthy.
2. Share link restarts at the same coordinates and altitude and restores the flight scan area.
3. Planes in view, saved aircraft AAL2153, callsign Enter, Follow, reports, Cockpit, free view and return.
4. Browse all preserves the globe. Five media filters work; Nearby sorts real listings by distance.
5. Camera search, save, persisted favorite, delete, playing WLNG, reopened camera link and snapshot navigation.
6. Local units, hourly forecast, map-center weather, rain scan and opacity, USGS sorting and source links.
7. ISS position, predicted track, locate and disable, NOAA space forecast and manual source check.

Network: 95 responses; one `net::ERR_ABORTED` for `play.video.serverroom.net` (a live video segment replaced during playback, not an error in the report).

### `tests/globe-route-check.py` — exit 0, `passed: true`, `errors: []`

First run exit 0 (results written 16:15:40 UTC). Retest after the evidence-wait change exit 0 (results written 17:07:54 UTC; 97 s) in `playwright-results/2026-12-26-globe/retest/globe-route-chromium/`:

- Terrain grids: initial `reduced`, before route `reduced`, overview `ellipsoid`, returned `reduced`, detail `full`; quality `auto`.
- Route arc at 390, 320 and 844 px widths: dash pixels 673, 490, 605; bend 44.6, 35.7, 57.6 px; both labels, selected icon and unclipped card in each view.
- Escape restored the same flight (CPA840), Follow camera and previous terrain grid.
- Failed update returned the selected aircraft to the exact source point (id `789214`, lon −73.935364, lat 40.610229, mode `stale`).
- Detail used the full grid after returning from the route.

### `tests/rotorcraft-check.py` — exit 0

Results written 16:14:59 UTC (36 s) in `playwright-results/2026-12-26-globe/rotorcraft-chromium/results.json`:

- Selections N136KY → AAY869 → N136KY: `rendered: "symbol"` for all three, `modelStatus: null` for all three.
- Atlas glyph match: N136KY track 203.29°; rotorcraft silhouette residual 0.0625 at 204°; plane silhouette residual 0.2497 at 192°.

### `tests/parked-aircraft-check.py` — exit 0, `passed: true`, `errors: []`

Results written 16:14:23 UTC (81 s) in `playwright-results/2026-12-26-globe/parked-chromium/results.json`. Twelve views passed: ground, near, far, phone, phone-zoom, 390, expanded-390, 320, expanded-320, 844, expanded-844 and auto. The ground marker stayed anchored (667.96, 419.01); gold pixels 243–347; the `auto` view (N507AY, id `a65408`) kept lon/lat equal to the source and mode `stale`.

### `tests/immersive-workspace-check.py` — exit 0, `passed: true`, `errors: []`

First run failed at 16:27:51 UTC: `.cinema-flight-row-select` first click timed out after 18,000 ms while the live list refreshed (N256SA was already selected; `cinema/failure.txt`, `cinema/failure.png`). Second run failed at 16:33:55 UTC: `Capture current view` click timed out after 18,000 ms for the second Director scene (`cinema-rerun/failure.txt`) after the globe, Follow, Cockpit, storm and NASA imagery steps had passed.

Cause: slow frames under SwiftShader on 2 cores make Playwright click actions wait longer than 18 s. The same controls worked in the same runs and pass with a larger timeout, so this was test timing, not an app failure. Change: `page.set_default_timeout(18000)` → `45000`; all assertions kept.

Retest exit 0 at 17:20:25 UTC (516 s) in `playwright-results/2026-12-26-globe/cinema-final/` with six checks and 13 screenshots:

1. Real 3D globe, actual flight follow/model and cockpit controls.
2. Director captures, persists and plays actual camera views.
3. Actual archived NOAA storm data loads with forecast geometry.
4. NASA dated imagery and two-date split comparison are usable.
5. Two Director scenes advance and export valid saved camera positions (`scenes.json`, 2 shots; heights 21,000,000 and 2,199,999.99).
6. Phone controls remain within viewport; comparison dates clear sheets and controls at both slider extremes.

## Screenshot inspection

- Free view: `cinema-final/globe.png` (1440×1000) shows the live globe with satellite imagery over the Northeast US, 851 aircraft (715 airborne), gold plane symbols drawn at their positions, the Flights panel, all seven tabs, Adaptive, Atlas & tools, Planes in view, zoom buttons, status "3D terrain · adaptive aircraft markers" and the footer "3D SATELLITE GLOBE | ESRI WORLD IMAGERY | CESIUM ion Data attribution". `globe-tools-chromium-1280/satellite.png` shows 954 aircraft with the same gold symbols. `independent/marker-free-view.png` shows the replay of N136KY (EC35) and AAY869 (B38M) as gold symbols with the Flights panel and credits.
- Follow: `cinema-final/follow.png` shows UAL1864 in Follow with the gold jet symbol inside the gold ring at the centre, label UAL1864, HUD 32,000 ft, 393 kt, Track 278°, Recent source report 7 s ago, the 15-second estimate note, Follow pressed, and the credits. `cinema-rerun/follow.png` shows N256SA with the same layout. `independent/marker-aircraft-selected.png` shows AAY869 selected from the canvas.
- Cockpit: `cinema-final/cockpit.png` shows UAL1864 in Cockpit view with sky, horizon and terrain, HUD 32,000 ft, 393 kt, Track 278°, Recent source report 5 s ago, Cockpit pressed, footer "COCKPIT VIEW", and no map marker (first-person view).
- Route return: `retest/globe-route-chromium/returned.png` (844×390) shows CPA840 in Follow with the arc and shoreline imagery rendered, the gold jet symbol in the ring with label CPA840, HUD 13,550 ft, 321 kt, Track 159°, Last known report 57 s ago, tabs and footer credits. White fraction of the map area is 0.0.
- Helicopter selection: `rotorcraft-chromium/0-rotorcraft.png`, `1-aircraft.png`, `2-rotorcraft.png` and `atlas.png` show the N136KY helicopter glyph, the ring and the Atlas glyph match. `independent/marker-rotorcraft-selected.png` shows N136KY selected from the canvas: gold helicopter symbol in the ring, label N136KY, HUD EC35 2,800 ft, 86 kt, Track 203°, Last known report 34 s ago, Follow pressed, tabs and credits. In the `rotorcraft-chromium` screenshots the 3D background is flat olive with footer "Loading detailed imagery…" because the close Follow view had not yet loaded detailed tiles at capture; marker, HUD, tabs and credits are clear.
- Ground report: `parked-chromium/ground.png` and `hover.png` show N978NN over Esri imagery with the hover label "N978NN | B738 | On ground · 0 kt | True heading 39° | Position held". `phone.png`, `expanded-320.png` and `auto.png` show the same card on phone, short and auto views.
- Other tab screenshots from `globe-tools-chromium-1280/`: `globe-weather.png` (Open-Meteo forecast, US AQI 45, European AQI 43, forecast bars), `rain-radar.png` (RainViewer 16:10 UTC, opacity 46%, "No active storms in this source's coverage"), `earthquake.png` (M 5.5 Indonesia card and USGS link; background tiles still loading in this frame), `iss-track.png` (ISS 51.39° N, 166.03° E, 422 km, 27,592 km/h, predicted track, Kp 0.67), `source-health.png` (adsb.fi 945 reports, London 889 and California 1,666 cameras loaded), `directory-nearby.png` (24 of 2,608 cameras, WLNG nearest at 148 km).

## Independent audit: attribution, tabs, zoom interrupt, markers, route return

Script: `playwright-results/2026-12-26-globe/independent_globe_check.py` (workspace diagnostics, not committed). It reads only app state, the recorded feed requests, canvas pixels and the visible DOM. Unified run: 17:37:01–17:46:18 UTC, parts live, zoom, route, marker, **exit 0, `passed: true`, `errors: []`**; results in `playwright-results/2026-12-26-globe/independent/independent-globe-check.json`.

- Live Free view (page 1280×860, 17:38:13 UTC): renderer and dataset as above; quality `auto`, effective quality `native`, basemap `ready`; aircraft 861, shown 40; `selectedVisual: "none"`; canvas 1280×860 with `CANVAS` as top element.
- Attribution (17:38:46 UTC): footer "3D SATELLITE GLOBE | ESRI WORLD IMAGERY | Data attribution"; the Data attribution button (rect [1164, 830, 94, 30]) stayed hittable and opened the Cesium credit overlay with "Aircraft data · adsb.fi / adsb.lol · display estimates stop after 15 seconds", "Sources: Vantor, Airbus DS, USGS, NGA, NASA, CGIAR, GEBCO, N Robinson, NCEAS, NLS, OS, NMA, Geodatastyrelsen and the GIS User Community" and "Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community". Close restored focus to the Data attribution button; Escape also closed it and refocused the button. The same overlay and footer passed with the Flights tab open (17:39:40 UTC).
- Tabs (17:42:33 UTC): all seven tabs (Flights, Imagery, Space, Weather, Director, Cameras, Sources) opened their own region at [102, 108, 310, 652] with `aria-pressed="true"`, closed again, and left the footer attribution intact.
- Drag interrupts animated zoom (17:43:50–17:44:27 UTC): keyboard zoom 2,400,000 → 2,400,144.1 (target 1,600,000; 800,144.1 margin), longitude −74 → −78.151, latitude 40.7 → 41.09, later height unchanged, `targetReached: false`, `dragRotated: true`, `stableAfter: true`. Button zoom 2,400,144.1 → 2,400,489.7 → later 2,400,572.3 (target 1,600,096; 800,393.7 margin), longitude −78.151 → −89.136 → later −92.078, `targetReached: false`, `dragRotated: true`, `stableAfter: true`. Control keyboard zoom without drag: 2,400,572.3 → 1,600,367.0 against target 1,600,381.6, `reachedTarget: true`.
- Marker selection (17:45:46–17:46:18 UTC): replay Free view with two aircraft, `selectedVisual: "none"`. Hover labels: "N136KY | EC35 | 2,800 ft · 86 kt | Ground track 203° | Position held" at (793.9, 358.0) and "AAY869 | B38M · N818NV | 34,000 ft · 451 kt | Ground track 206° | Position held" at (476.7, 499.9). Click on the N136KY canvas marker selected id `a09273`, Follow, `selectedVisual: "symbol"`, HUD 2,800 ft, 86 kt, 203°, Last known report · 40s ago, and motion sample at screen (640, 430) with lon −75.096859 and lat 41.096176 equal to the source, mode `stale`. Clear selected restored the Free view with both markers back at the same pixels (793.9, 358.0 and 476.7, 499.9). Click on the AAY869 marker then selected id `ab2854`, Follow, symbol, HUD 34,000 ft, 451 kt, 206°, Last known report · 58s ago, motion sample at (640, 430), lon −79.145691 and lat 39.688622 equal to the source, mode `stale`.
- Route return sampling (844×390, 17:45:15 UTC): at 0 ms the frame was still white (pixel [255, 255, 255], white fraction 0.335) with basemap `ready` and tiles not loaded; at 150 ms the map showed terrain colour ([72, 91, 78]) and white fraction 0.0, and stayed non-white at 500, 1000, 2000 and 3500 ms; tiles reported loaded (`tilesLoaded: "true"`) only at 3500 ms; terrain grid `reduced`; render count 76 → 83 → 118. This shows that the first restored frame can be white for a short time: it is a capture-timing issue, not a lasting blank view, and the new wait for loaded tiles plus 250 ms catches the painted view.

## Results, fixes and gaps

- No application defect appeared in this run; no source file changed.
- `tests/globe-navigation-check.py`: added `interrupt_check()` with a paused fake clock. It asserts that a drag stops a keyboard or button zoom step (height within 1% of start, far from the 1.5× target, longitude changes, height stable later) and that a control zoom without drag reaches the target. It pauses the clock before moving the pointer and retries with a larger forward jump if page time lags the driver clock behind a slow frame.
- `tests/globe-route-check.py`: before the `returned.png` capture, wait for `data-basemap="ready"` and `data-tiles-loaded="true"` plus 250 ms, so the evidence shows the restored view rather than the blank first frame.
- `tests/immersive-workspace-check.py`: default action timeout 18,000 → 45,000 ms for the slow software renderer. No assertion changed.
- Limits: only software rendering (SwiftShader) was available. The two new `fix/recording-duration-qa` commits (`adf534f`, `885a23d`) that appeared after the run are not in this branch. The 3D model path was not exercised in Chromium; the rotorcraft-check and all screenshots show fallback symbols. Hardware GPU rendering and WebKit were not run in this prompt. Animated zoom was checked with a paused fake clock, because real-time drags arrive too late under SwiftShader.
- Screenshots (workspace diagnostics): `playwright-results/2026-12-26-globe/cinema-final/` (globe, follow, cockpit, storm, imagery-controls, phone, comparison-390/320/844/768/1280), `retest/globe-route-chromium/returned.png`, `retest/globe-navigation-chromium/`, `parked-chromium/`, `rotorcraft-chromium/`, `globe-tools-chromium-1280/`, `independent/` (live-free-view, marker-free-view, marker-rotorcraft-selected, marker-aircraft-selected, marker-free-view-restored, route-return-0/150/500/1000/2000/3500ms).
- No deployment was done. Only `freebuff/flight-map-review` was pushed.
