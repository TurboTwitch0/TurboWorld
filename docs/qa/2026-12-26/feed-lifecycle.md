# TurboWorld source interruptions in Chromium, 26 December 2026

Sixth review run for `freebuff/flight-map-review`. The five requested browser checks passed, and no application defect was reproduced. New controlled tests cover the Atlas map and the 3D globe for slow prior regions, failed refresh, pause and resume, hidden tabs, reduced motion, the 15-second estimate bound and stationary reports on a connected feed. No deployment was made and no `src/` file changed.

- Review branch: `freebuff/flight-map-review`; `main` stays at `a5f88fe`; `origin/fix/recording-duration-qa` is at `885a23d`.
- Starting commit for this run: `696025c`. Fresh build on that commit: `npx tsc --noEmit` exit 0; `npm test` 322 pass, 0 fail; `npm run build` exit 0 in 16.60 s; entry `dist/assets/index-DXRUr0rB.js` (same bundle as the previous run). This run changed tests, the browser suite list and this document only, so the build was not repeated.
- Preview: `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`, port 4173. `http://127.0.0.1:4173/` returned 200 for every run.
- Browser: Playwright Python 1.66.1 with Chromium headless shell revision 1260 (`--no-sandbox --enable-unsafe-swiftshader`). The renderer was SwiftShader (software), including the 3D globe.
- Evidence is in `playwright-results/2026-12-26-feed/` (workspace diagnostics, not committed). Baseline logs and reports are in `before/`; the first controlled Atlas run is in `controlled-before/`; the final controlled runs are in `controlled-after/`.

## Controlled tests and real provider checks

Controlled tests replace the page's `/api/` fetch with a labelled synthetic fixture in `tests/feed_lifecycle_fixture.py`. It creates two New York aircraft (CTL101, CTL102), two London aircraft (CTL201, CTL202) and two on-ground stationary reports (CTL301, CTL302). Source and positions are test-only; no provider traffic is used. Non-flight `/api/` requests return an empty `available` payload. Both tests record every `/api/` or hosted-origin request; the final runs recorded none, and `pageErrors` was empty.

- `tests/feed-lifecycle-check.py`: controlled Atlas map checks (6 checks).
- `tests/feed-lifecycle-3d-check.py`: controlled 3D globe checks (5 checks).
- `flight-cadence-check.py`: controlled request scheduling. Its flight response comes from a delayed in-page fixture (empty, `unavailable`), not from a real provider.
- Real provider checks, unchanged: `visibility-polling-check.py`, `feed-compatibility-check.py`, `startup-recovery-check.py` and `graphics-recovery-check.py`. They use live `/api/` responses; `feed-compatibility-check` and `startup-recovery-check` add deliberate failures on top of live feeds.
- `scripts/browser_suite.py`: both new controlled checks are in the `recovery` group after `flight-cadence-check`. Neither has a `:webkit` suffix, so the WebKit pass does not select them.

## Requested browser checks on `696025c`

All five exited 0 in Chromium against the fresh preview. Logs and reports are in `before/`.

| Check | UTC window | Result |
| --- | --- | --- |
| `flight-cadence-check.py` | 21:28:42–21:28:57 | Exit 0. Controlled fixture: first response latency 9008.4 ms; request 2 started 12147.7 ms after request 1 (check window 9000–12500 ms); maximum concurrent flight requests 1; `pageErrors` []. |
| `visibility-polling-check.py` | 21:28:57–21:29:50 | Exit 0. 6 checks, 17 requests logged; eight independent sources had no duplicate initial polls or refetch burst after rapid tab switches (4403 ms). Atlas hidden for more than 10 s: `motionUpdates` unchanged, no polls, resume fetches overdue sources. Pause stops automatic updates; manual refresh and London scan work while paused. Globe hidden: `renderCount` unchanged, no polls, resume fetches. Pause state survives Atlas → globe. Active globe camera layer renews once without waking Atlas sources. Real feeds; `errors` []. |
| `feed-compatibility-check.py` | 21:29:50–21:30:02 | Exit 0. Legacy `AbortSignal` methods removed. Initial London camera requests received 503 `unavailable`; retry started 10.18 s later (window 8–14 s) and returned 889 live camera items. 11 responses logged including live feeds (flights 756 and 754, California cameras 1666, earthquakes 199, news 30, events 100). Source button `8 feeds connected`; `pageErrors` []. |
| `startup-recovery-check.py` | 21:30:02–21:30:33 | Exit 0. 5 checks with live feeds: Cesium asset failure and retry; `atlasTools`, `ImmersiveWorkspace` and `WorldMap` chunk failures each give a working recovery action; 3D renderer module recovers on explicit reload. `pageErrors` [], `hostedFallback` []. The 18 console errors are the deliberate 503/dynamic-import failures for the blocked chunks (11 × HTTP 503, 7 × dynamic import failures naming the blocked chunks). |
| `graphics-recovery-check.py` | 21:30:34–21:32:04 | Exit 0. Default steps (`3d atlas`) with real feeds. 2 checks: real WebGL context loss replaces the stopped Cesium canvas and Retry restores zoom, position and aircraft; Atlas restores centre, zoom and traffic after context loss and layer reinitialization. `console` [], `errors` []. |

Note: the flight-cadence gap was 12.15 s against the 12.5 s ceiling on the software renderer. The scheduler targets about 10.2 s after the 9.19 s first response (8 s from start, minimum 1 s rest), and only one request was active at any time. The check passed; this run does not show the tighter gap under light render load.

## Controlled Atlas run

`tests/feed-lifecycle-check.py`, final run: screenshots 22:36:55–22:37:55 UTC, `results.json` at 22:37:55 UTC. Exit 0; 6 PASS lines; `networkApiRequests` []; `pageErrors` [].

- **A — Slow prior region after a newer selection.** New York request held; London selected. London served at 22:36:52.295 UTC (source time 22:36:51.295). New York was released at 22:36:53.996 UTC, after London; request 1 had been aborted. Rows stayed `CTL201`, `CTL202`; region `london`; map sample `sourceTime` stayed 22:36:51.295 and `sourceLat/sourceLon` stayed 51.54/−0.10; no source banner.
- **B — Failed refresh.** London live at source 22:36:55.622 UTC, card time `2026-12-26T22:36:55.622Z`. Injected 503. Card read `Last known · 5s ago 22:36:55 UTC Refresh failed.`; banner read `Showing last received data … Controlled refresh failure`; rows stayed London; motion was `stale` at `sourceLat/sourceLon`, estimated 0; card `<time>` stayed `2026-12-26T22:36:55.622Z`. After clearing the fault and refreshing, source time and card time became 22:37:00.089 UTC and estimates resumed.
- **C — Pause and resume.** Paused for 9 s: request log stayed at 2 entries, panel and source showed `Paused`, motion held at the source point with estimated 0. Resume fetched London immediately; resumed source time 22:37:13.626 UTC with `ageMs` 2106 and estimates active.
- **D — Hidden tab and 15-second bound.** London snapshot pinned at 22:37:17.077 UTC (source time 22:37:16.077). Hidden for about 16 s: request log unchanged. On resume with the pinned live snapshot, at age 16206 ms motion was `stale`, estimated 0, position 51.53999243974389, −0.05782376639399445 — the 15-second bound (13.5-second display clock) from speed 420 kt, track 90° — with source time still 22:37:16.077. The painted feature matched within 0.01° after up to 8 s and the position was identical after 2.4 s more; rows stayed London.
- **E — Reduced motion.** With `prefers-reduced-motion: reduce`, motion was `observed` at the source point, estimated 0, and the card had no `Motion estimated`. Held at the source point at age 15604 ms. Clearing the preference and refreshing restored estimates from a new source time 22:37:48.906 UTC and the `Motion estimated` label returned.
- **F — Stationary connected feed.** With the default Moving aircraft filter, panel showed `Live ADS-B`, `data-fresh-aircraft=0`, `"N feeds connected"`, rows `[]`, tracked 0, and no `Waiting for reports`. After switching Aircraft filter to `all`, rows were `CTL301`, `CTL302`, tracked 2, motion `observed` at source, estimated 0. CTL301 card: `Recent report · 4s ago`, `On ground`, `0 kt`, no `Motion estimated`. CTL302 reported heading `None`; no estimate.

## Controlled 3D run

`tests/feed-lifecycle-3d-check.py`, final run: screenshots 22:32:59–22:35:32 UTC, `results.json` at 22:35:40 UTC. Exit 0; 5 PASS lines; `networkApiRequests` []; `pageErrors` [].

- **Reduced motion.** With `prefers-reduced-motion: reduce`, the globe sample changed to `observed` at the source point (`lat/lon` equal to `sourceLat/sourceLon`), the HUD estimate text disappeared, and HUD time matched the source time. After clearing the preference, the sample returned to `estimated` with the estimate label and a fresh source time (22:33:10.779 UTC).
- **Failed refresh.** Injected 503 while the New York feed was live. Globe sample went to `stale` at the source point; HUD read `Last known report` with the held class and the source time of the latest successful snapshot (source 22:33:20.315, HUD `Sat, 26 Dec 2026 22:33:20 GMT`); source badge `Last known reports`; header `LAST RECEIVED POSITIONS`; region `40.70°, -74.00° · 250 nm radius`. After 1.4 s the HUD time, source time and position were unchanged. Recovery produced a new source time (22:33:52.388 UTC), `Receiving reports`, `RECEIVING ADS-B` and an estimate.
- **Pause and resume.** Unchecking `Automatic feed updates` held the globe sample at the source point with `Updates paused`, `FLIGHTS PAUSED` and source badge `Paused`; 2.6 s later the request log was unchanged (12 entries) and the source time was unchanged (22:34:03.038 UTC). Resuming logged a new New York request, restored estimates and the source time advanced to 22:34:26.428 UTC.
- **15-second horizon and region.** London selected with a pinned live snapshot (pinned source 22:34:40.007 UTC). The HUD showed `Position held` with London's source time; the globe sample went `stale` at 51.53999243974389, −0.05782376639399445 (same 15-second bound from speed 420 kt, track 90°) and kept source time 22:34:40.007. After 2.4 s the position and HUD time were unchanged. Source panel showed `London · 250 nm radius`, badge `Waiting for fresh reports` and header `WAITING FOR FRESH REPORTS` (not `Last known reports`).
- **Stationary connected feed.** With the default Moving aircraft filter, the Flights panel showed `No airborne reports in this area.` and no rows. Source panel showed `Receiving reports`, header `RECEIVING ADS-B`, centre `40.70°, -74.00°`, `Aircraft reports 2`. After `Show all aircraft`, CTL301 and CTL302 appeared. Selecting CTL301 showed `Altitude Ground`, `Ground speed 0 kt`, `True heading 39°`, `Recent source report`, sample `observed` at source, no estimate text. CTL302 showed `Ground`, `0 kt`, heading `Unreported`, `Recent source report`, sample `observed` at source, no estimate text.

## Defects and test adjustments

No application defect was reproduced in this run, so no `src/` fix was made. The new controlled tests failed only on test-authoring assumptions before the final passes:

- The first 3D draft pinned the New York snapshot before reduced-motion and screenshot steps. In SwiftShader a screenshot and panel step took long enough for the pinned snapshot to age past 15 s, so the restored-preference wait expected an estimate from an already stale source. The final test leaves the live New York steps unpinned and checks source-time membership, then pins only London for the horizon check.
- The 3D `motionSample` dataset has no `ageMs` field; the draft read it in one assertion. The final test uses the position, mode, source time and HUD time instead.

## Files changed

- New `tests/feed_lifecycle_fixture.py`: controlled synthetic reports and `/api/` stub shared by both controlled tests.
- New `tests/feed-lifecycle-check.py`: controlled Atlas lifecycle check (6 checks).
- New `tests/feed-lifecycle-3d-check.py`: controlled 3D lifecycle check (5 checks).
- Modified `scripts/browser_suite.py`: add both checks to the `recovery` group.
- New `docs/qa/2026-12-26/feed-lifecycle.md`: this document.

Evidence files: `playwright-results/2026-12-26-feed/before/` (five baseline logs and report folders), `controlled-before/feed-lifecycle-chromium/` (first passing Atlas run), `controlled-after/feed-lifecycle-chromium/` (final Atlas run, 6 screenshots, `results.json`, `feed-lifecycle-atlas-after.log`), `controlled-after/feed-lifecycle-3d-chromium/` (final 3D run, 6 screenshots, `results.json`, `feed-lifecycle-3d-after.log`).
