# TurboWorld consolidated flight-map review, 26–27 December 2026

Tenth review run for `freebuff/flight-map-review`. This document consolidates review runs 1–9 and the final verification pass. Runs 1–9 found and fixed four application defects (three mobile/focus defects and one live-camera stream URL) and repaired five browser tests. The performance run proved no regression. The final pass found no new application defect. It ran the remaining Chromium checks on the final code state; one real-provider direct-camera check failed on Caltrans streams, as recorded below. No deployment, Vercel change, force-push or merge to `main` was made.

- Review branch: `freebuff/flight-map-review`.
- Final source commit checked: `9f55700`; the final QA commit adds only this document.
- Base: `origin/fix/recording-duration-qa` = `885a23d` (fetched 27 December 2026 at 03:53 UTC; no new commits). It is an ancestor of the review branch; `git merge --no-edit origin/fix/recording-duration-qa` reported `Already up to date.` Earlier merges `a7010f2`, `550c88b`, `00bd338` and `a09fd23` incorporated the upstream branch without dropping review work.
- `main` stays at `a5f88fe`; merge base with `main` is `a5f88fe`.
- Browser: Playwright Python 1.66.1 with Chrome for Testing 161.0.8219.4 (headless shell) on SwiftShader software rendering. No hardware GPU or WPE WebKit is installed in this container.
- Evidence: committed QA records and screenshots under `docs/qa/`; browser diagnostics under `playwright-results/` (workspace only, not committed).

## Complete diff review

Before this document, the branch differs from `origin/fix/recording-duration-qa` by 24 files, 2,433 insertions and 24 deletions (`git diff --stat origin/fix/recording-duration-qa...HEAD`). This document adds one file.

| Area | Files | Change |
| --- | --- | --- |
| Application source | `src/ImmersiveFlightPanel.tsx`, `src/ImmersiveWorkspace.tsx`, `src/analyst-desk.css`, `src/verifiedOutdoorCameras.ts` | Clear-search focus return; 3D Route/aircraft focus return; analyst desk header fit at 360 px; Witseoreum Hallasan stream path `/0/1`. No other source, API, dependency or deployment file changed. |
| Scripts | `scripts/browser_suite.py` | Add `feed-lifecycle-check`, `feed-lifecycle-3d-check` to `recovery`; add `mobile-controls-check` to `mobile`. |
| Tests | 10 files: new `mobile-controls-check.py`, `feed-lifecycle-check.py`, `feed-lifecycle-3d-check.py`, `feed_lifecycle_fixture.py`; changed `responsive-layout-check.py`, `globe-navigation-check.py`, `globe-route-check.py`, `atlas-interactions-check.py`, `workspace-restore-check.py`, `immersive-workspace-check.py` | Phone/replay/focus coverage; drag-interrupt and route-screenshot waits; partial-feed and live-timing tolerance without weakening product assertions; 45 s action timeout on the software renderer. |
| QA records | `docs/qa/2026-12-26/{build-checks,feed-lifecycle,globe-controls,live-reports,mobile-accessibility,navigation}.md`; `docs/qa/2026-12-27/{live-cameras,workspace,performance,consolidated}.md` | Run records and this summary. |

Run history: `83e941a` (run 1), `35d08a9` (run 2), `e8ec4dc` (run 3), `8c2611f`, `cb08053` (run 4), `696025c` (run 5), `a528b83` (run 6), `13281d4` (run 7), `f53d8f9` (run 8), `9f55700` (run 9), plus merge commits `a7010f2`, `550c88b`, `00bd338`, `a09fd23`. Runs 1, 2, 3, 4, 6, 8, 9 and 10 changed no application source.

## Final checks on the final code state

Run on 27 December 2026 from 03:54:12 to 04:07:28 UTC against a fresh build on `9f55700`. The preview on `http://127.0.0.1:4173` was restarted after the build and served `/assets/index-BFE8fXhb.js`; the development server on `http://127.0.0.1:4175` served the media-component checks.

| Command | Exit | Time | Result |
| --- | ---: | ---: | --- |
| `git diff --check origin/fix/recording-duration-qa...HEAD` | 0 | — | Clean |
| `npx tsc --noEmit` | 0 | 15 s | No output |
| `npm test` | 0 | 7 s | 322 tests, 322 pass, 0 fail, 0 skipped |
| `npm run build` | 0 | 36 s (Vite 16.75 s) | 2,446 files in `dist`; entry `assets/index-BFE8fXhb.js` 411.78 kB / 134.15 kB gzip; CSS `assets/index-da4opex3.css` 64.75 kB / 14.35 kB gzip; 39 JS/CSS chunks. Same hashes as runs 7 and 9. |

### Remaining Chromium checks

These are the Chromium-only suite checks not covered by review runs 2–9. They ran sequentially, one browser workload at a time, from 03:55:52 UTC. Evidence is in `playwright-results/2026-12-27-final/suite/`.

| Check | Exit | Time | Observed result |
| --- | ---: | ---: | --- |
| `browser-smoke` | 0 | 42.9 s | 17 checks, 0 errors; 383 basemap and label tile responses. |
| `expanded-browser-smoke` | 0 | 48.0 s | 10 checks, 0 errors; real camera, radar, country indicators and mobile workflows. |
| `polish-recovery-check` | 0 | 23.2 s | 6 checks, passed. |
| `product-polish-check` | 0 | 27.9 s | 6 checks, passed; live HLS decoded and advanced. |
| `unified-site-check` | 0 | 35.9 s | 8 checks, passed. |
| `globe-texture-reuse-check` | 0 | 7.7 s | Initial 377 aircraft, London 68, `textureUploads` 2. |
| `atlas-tiles-check` | 0 | 19.5 s | 3 checks, 0 errors; retry, recovery and cancellation. |
| `environment-browser-check` | 0 | 23.0 s | 6 checks, 0 errors. |
| `atlas-recovery-check` | 0 | 10.8 s | 3 checks, 0 errors. |
| `reference-search-check` | 0 | 31.3 s | 6 checks, 0 errors. |
| `regional-layers-check` | 0 | 29.6 s | 8 checks, 0 errors. |
| `aircraft-density-check` | 0 | 229.5 s | New York, 376–378 reports; silhouettes 3D 5 → 18 → 68, Atlas 1 → 10 → 54; median heading error 3D 1.6° (62 checks), Atlas 0.9° (49 checks); 473 Atlas tile responses, 0 failed. |
| `device-check` | 0 | 25.0 s | 3D 1.7 fps, 693 ms p95; Atlas 15.7 fps, 97 ms p95; both 1062 × 497, software renderer; HLS via MediaSource 1280 × 720, 66 frames in 2.2 s. |
| `direct-camera-preview-check` | 1 | 142.0 s | 15 of 16 streams advanced. `caltrans-3-209` fell back to `Snapshot` after three HTTP 404 responses from `wzmedia.dot.ca.gov`. No page errors; recording guard and saved-wall checks passed. |

`direct-camera-preview-check` is the separate opt-in real-provider group. Its isolated retest on the same preview at 04:10–04:12 UTC ran 115 s and exited 1 with 14 of 16: `caltrans-3-209` again returned 404, and `caltrans-3-1` fell back after HTTP 403 responses (it had advanced in the first run). Direct requests at 04:05 UTC confirmed the operator URLs: the five other selected Caltrans playlists returned HTTP 200, `caltrans-3-209` returned HTTP 404 (`https://wzmedia.dot.ca.gov/D3/50_Pioneer_Trail_ED50_EB_1.stream/playlist.m3u8`), and its Caltrans snapshot returned HTTP 200. The app uses the URL supplied by Caltrans and labels the fallback `Snapshot`. This is an operator stream availability failure, not a proven application defect; no source or test change was made.

## First failures, fixes and exact retests

| Run | First failure | Cause | Fix or disposition | Exact retest |
| --- | --- | --- | --- | --- |
| 1 | None | — | No change | All checks passed on `6f37e5a`: `npm ci`, tsc, 314 Node tests, build, catalogue lookup (323,540 records / 486,321 aliases / 2,039 buckets). |
| 2 | None | — | No change | `scripts/verify_live.py` 24/24 at 03:13:44 UTC; 863 of 864 regional reports matched direct source; 0 UI mismatches. |
| 3 | None | — | No change | `flight-navigation-check` 10 PASS; `flight-state-check` 4 PASS; 21-step gesture audit 0 mismatches. |
| 4 | `immersive-workspace-check` click timeouts (first 16:27:51, second 16:33:55 UTC) | Slow SwiftShader frames exceeded the 18 s action timeout | Test timeout raised to 45 s; no assertion changed | Exit 0 at 17:20:25 UTC (516 s), 6 checks, 13 screenshots. New drag-interrupt check in `globe-navigation-check` passed at 17:25:10 UTC; route-return screenshot wait passed at 17:07:54 UTC (97 s). |
| 5 | `responsive-layout-check --select` failed at `3d-320` | Live flight lost track/speed while the test waited, disabling `Cockpit` | Test tries up to six listed flights for an enabled `Cockpit`; keeps all layout/marker assertions | Exit 0 at 19:31:33–19:39:45 UTC: 16 view files, 34 views, 999 controls, 0 failures/overlaps/off-screen controls. |
| 5 | Analyst desk button off screen at 360×800 (`Show analyst desk` right edge 369 px) | `.tw-desk-header-actions { flex: 1 }` starved the three controls | `src/analyst-desk.css`: `flex: 0 0 auto; margin-left: auto`, preserve `flex: 1` with navigation; add off-screen assertion | After: button right edge 354 px; audit 16/16 layout cases clean except known desktop credit links. |
| 5 | `Clear 3D search` dropped focus to `BODY` at seven widths | Clear button did not refocus the input | `src/ImmersiveFlightPanel.tsx`: focus input after clear; add assertion | After: `INPUT "Find aircraft"` focused at all 8 widths; `mobile-controls-check` passed (18:07–20:24 UTC audit). |
| 5 | 3D `Route` view lost focus on entry and Escape return | Replaced control unmounted the focused button | `src/ImmersiveWorkspace.tsx`: focus `.route-action` on open, summary on return; add assertion | After: entry `route-action`, Escape `SUMMARY "Reports & aircraft info"`; replay probe and live 1280/1920 audit passed. |
| 6 | New controlled tests failed on authoring assumptions only | Pinned snapshot aged past 15 s; missing `ageMs` dataset field | Final controlled tests use live steps before pinning and the available fields | `feed-lifecycle-check` 6 PASS and `feed-lifecycle-3d-check` 5 PASS at 22:32:59–22:37:55 UTC; all 5 requested checks exited 0. |
| 7 | `live-flight-ui-check` exit 1 twice (51.4 s; rerun 47.6 s) | Witseoreum `/0/0` playlist froze at 2.99 s; `/0/1` advanced | `src/verifiedOutdoorCameras.ts`: `/0/0` → `/0/1`; no other field changed | Exit 0 at 01:06:34–01:07:32 UTC (57.4 s), 2.090 → 5.294 s, 9 → 105 frames, `Live HLS`; provider audit 39/39 (77.3 s). |
| 7 | YouTube wall exit 1 (one run) | Provider restriction: 15 error 150, 1 metadata-only | No catalogue change; provider block, not proven retired | Kept separate; not rerun. |
| 8 | `workspace-restore-check` exit 1 (32.7 s): 9 alerts after `Clear history` | New live aircraft entered the wide Harbor zone about 1 s after the clear | Test pauses Automatic feed updates during alert checks (5 lines); alert assertions unchanged | Rerun before fix passed (61.3 s); after fix final exit 0 (59.4 s). |
| 8 | `atlas-interactions-check` exit 1 (60.1 s): expected `8 feeds`, saw `7 feeds connected · 1 partial` | Caltrans D04/D07 files slower than the 8 s public-feed timeout; supported partial state | Test accepts 7/8 feeds and scales only the camera floor while partial (`All > 1000`); all other assertions unchanged | Partial-feed run exit 0 (219.1 s); final run exit 0 (222.4 s), 8 checks, counts `All` 1216. |
| 9 | `terrain-performance` exit 1 in the suite (96.6 s) and rerun (86.18 s) | Fixed low-altitude 3D view does not settle within 85 s on SwiftShader (basemap stuck `loading`, about 1 fps) | Matches documented 21 December SwiftShader limit; no app change | Rerun reproduced the same limit; `pageErrors` []. Not claimed as data failure or regression. |
| 10 | `direct-camera-preview-check` exit 1 (15/16) | Operator `caltrans-3-209` playlist HTTP 404; snapshot fallback worked | No app change; app used the live Caltrans URL and labelled `Snapshot` correctly | Isolated retest exit 1 (115 s, 14/16); 3-209 404 again, 3-1 fell back after 403s though it advanced in the first run. |

## Real feed timestamps and screenshots

All times are UTC. Live checks used real public providers; controlled replay fixtures use their captured source times and are noted separately.

| Run | Window | Real-feed observations |
| --- | --- | --- |
| 2 | 26 Dec 02:18:42, 02:21:02–02:21:16, 03:13:36–03:14:20 | Verify live 24/24 at 02:18:42 and 03:13:44; `providerUpdatedAt` 03:13:36 with 240 aircraft; 863/864 reports matched direct source; UI card/route checks at 03:14:04–03:14:20; rate-limited exact retries 02:26–02:27 recorded as unavailable. |
| 3 | 26 Dec 03:35:25–03:48:27 | Replay fixture source 25 Dec 23:28 (New York adsb.fi); VRS standing data via adsb.lol; runs passed. |
| 4 | 26 Dec 16:12:36–17:46:18 | Live globe, cameras, weather, ISS, Earthquakes, NOAA; 95 responses in `globe-tools`; screenshots listed below. |
| 5 | 26 Dec 18:07:45–20:24:31 | Live mobile workflows/accessibility plus replay ground reports; 0 axe violations in 63 scans. |
| 6 | 26 Dec 21:28:42–22:37:55 | Real feeds for 5 checks (flight cadence gap 12.15 s; compatibility retry 10.18 s after 503; startup/graphics recovery passed); controlled Atlas/3D runs 22:32:59–22:37:55. |
| 7 | 27 Dec 00:48:19–01:08:49 | Provider audit 39/39 (22 snapshot, 12 HLS, 4 embeds, 1 clip advancing); Witseoreum after fix 2.067 → 3.099 s, 0 → 39 frames; YouTube wall 00:55:42–00:57:42: 0/16 advancing, 15 error 150, 1 metadata-only. |
| 8 | 27 Dec 01:41:50–02:16:50 | Live Harbor watch zone, workspace restore, imported points, Atlas interactions; final 4 checks exit 0; 322 Node tests. |
| 9 | 27 Dec 02:24:37–03:08 | Captured 16 API response files at 02:24:37 (395 initial flights); compare runs 02:25:16; performance suite from 02:27:42; endurance 12 × 24 s cycles; 128 flight requests all 200. |
| 10 | 27 Dec 03:54:12–04:12:16 | Static checks 03:54:12–03:55:10; remaining suite 03:55:52–04:07:28; direct retest report 04:12:16; Caltrans direct probe at 04:05: 5 playlists 200, `caltrans-3-209` 404, snapshot 200. |

Screenshots:

- Committed independent evidence: [date-line phone](../2026-12-26-flight-map/webkit-date-line-320.png), [landscape route](../2026-12-26-flight-map/webkit-date-line-844.png), [label delay before](../2026-12-26-flight-map/labels-before-loading.jpg), [during](../2026-12-26-flight-map/labels-after-loading.jpg), [settled](../2026-12-26-flight-map/labels-after-settled.jpg), [wide Atlas aircraft](../2026-12-26-flight-map/atlas-wide.png), [WebKit Follow](../2026-12-26-flight-map/webkit-follow.png), [Cockpit](../2026-12-26-flight-map/webkit-cockpit.png), [fallback report](../2026-12-26-flight-map/webkit-expanded.png), [recovered camera](../2026-12-26-flight-map/webkit-reconnect.jpg), [22 December report before](../2026-12-22/reports-before.png), [report after](../2026-12-22/reports-after.png), [21 December YouTube wall](../2026-12-21-audit/screens/youtube-wall.png). These belong to the builds listed in the WebKit section below.
- Workspace diagnostics for review runs (not committed): `playwright-results/2026-12-26-mobile/{before,after}/responsive-chromium/atlas-360.png` and `independent/{before,after}-3d-route-focus.png`; `playwright-results/2026-12-26-globe/cinema-final/{globe,follow,cockpit}.png` and `retest/globe-route-chromium/returned.png`; `playwright-results/2026-12-26-feed/controlled-after/feed-lifecycle-{chromium,3d-chromium}/*.png` (12 screenshots); `playwright-results/2026-12-27-cameras/after/live-flight-ui-check/actual-outdoor-camera.png` and `youtube-wall/youtube-wall.png`; `playwright-results/2026-12-27-workspace/` (baseline failure and final runs); `playwright-results/2026-12-27-perf/terrain-rerun/terrain.png` and `suite/`; `playwright-results/2026-12-27-final/suite/` (83 screenshots, including `direct-camera-preview-check/direct-preview-chromium/caltrans-3-209-before-retry.png`, `phone.png` and `saved-wall.png`).

## Benchmark deltas (run 9, software renderer)

Compared `2eebb6aa1bc33d9bff18085c877f499bf22cf0ec` with the current source in two worktrees, replaying the same 16 captured response files (395 initial flights). Renderer: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`, WebGL 2.0. These are software-rendering measurements, not hardware GPU frames or display latency.

| Measure | Baseline `2eebb6a` | Current | Delta |
| --- | ---: | ---: | ---: |
| Animation callbacks per second | 11.36 | 10.99 | −0.37 (−3.3%); within baseline spread 10.39–12.33 vs 10.96–11.02 |
| Long tasks (>50 ms) | 150.5 | 143.5 | −7 |
| Long-task total | 14,013.5 ms | 14,090.0 ms | +0.5% |
| Warm / settled JS heap | 14.84 / 18.01 MB | 14.75 / 18.32 MB | −0.09 / +0.31 MB |
| Input-to-next-frame median (all inputs) | 71.0 ms | 58.3 ms | −12.7 ms |
| Wheel input-to-next-frame median | 338.2 ms | 303.8 ms | −34.4 ms |
| Entry chunk raw / gzip | 395.71 / 128.25 kB | 411.78 / 134.15 kB | +16.07 / +5.90 kB |
| `WorldMap` raw / gzip | 1,107.78 / 302.79 kB | 1,116.83 / 305.42 kB | +9.05 / +2.63 kB |
| `hls`, `deckFlightTrails` | 596.60, 784.21 kB | 596.60, 784.20 kB | unchanged |
| Chunk files | 31 | 39 | +8 lazy chunks |

Endurance (`session-check`, 12 cycles × 24 s, 25 samples): all samples had 1 connected WebGL context and 0 active detached contexts; 3D heap 45.6 → 46.1 MiB, listeners 512 → 512, DOM 677 → 677; Atlas heap 43.9 → 49.5 MiB (44.4 at cycle 11), listeners 610 → 624, DOM 1,516 → 1,540. Follow-up growth probes attributed the Atlas DOM variation to live Lucide climb/descent activity indicators, not retained elements; no sustained leak or proven regression, so no threshold or code changed. `terrain-performance` failed only at the documented SwiftShader settle limit. Details: [performance.md](performance.md).

## Independently supplied WebKit evidence (kept on its actual builds)

The review runs in this container used Chromium only; WPE WebKit 26.5 is not installed here. The WebKit evidence below is unchanged and remains tied to the builds that produced it. Its commits are ancestors of the final review branch, but these results were not rerun on the final commit.

| Record | Evidence | Build actually tested | Recorded WebKit result |
| --- | --- | --- | --- |
| 21 December audit | [README](../2026-12-21-audit/README.md), [suite results](../2026-12-21-audit/suite-all-results.json) | Base `fbf5045`, Chromium 151 + WPE WebKit 26.5 | 47/57 first pass; 7 WebKit cases passed after environment-only GIO TLS fix; documented `terrain-performance`, `4k-rendering-check` and `session-check` limits. |
| 22 December release verification | [README](../2026-12-22/README.md), [browser results](../2026-12-22/browser-results.json) | Public release `43b3fb0`; clean build `0b5cdd0` | 54/57 first pass, all 57 passing with follow-ups; 297 Node tests; WebKit 26.5 layout, rendering and playback measurements. |
| 26 December flight map | [README](../2026-12-26-flight-map/README.md), [webkit matrix](../2026-12-26-flight-map/verified-webkit.json), [retests](../2026-12-26-flight-map/retests.json), [matrix build](../2026-12-26-flight-map/verified-build.json), [route build](../2026-12-26-flight-map/route-build.json) | WebKit matrix `4bb8db8` (`index-y0JjkovO.js`); targeted retests `fcc3e66` (`index-DbIGhJ-O.js`) | 24/27 first pass; the three first failures cleared on the corrected build; WebKit screenshots listed above. |
| 26 December playback and device | [README](../2026-12-26-playback/README.md), [device](../2026-12-26-playback/device.json), [direct](../2026-12-26-playback/direct.json) | `adf534f` (`index-iptZLxjA.js`) | 322 Node tests; 16/16 direct HLS cameras in Chromium and WebKit; YouTube wall 0 verified of 16 in both; device frame measurements. |
| 26 December review deliverables | [live reports](../2026-12-26/live-reports.md), [navigation](../2026-12-26/navigation.md), [globe controls](../2026-12-26/globe-controls.md), [mobile/accessibility](../2026-12-26/mobile-accessibility.md), [feed lifecycle](../2026-12-26/feed-lifecycle.md) | Run-specific Chromium commits listed in each document | No WebKit claim. |

## Skips and remaining gaps

- WebKit and mixed-engine checks were skipped on this final pass because WPE WebKit is not installed: `4k-rendering-check`, `globe-atlas-handoff-check`, `globe-imagery-recovery-check`, `tracking-visual-check`, `safari-flight-check`, `safari-hosted-fallback-check`, all `:webkit` variants, and `camera-wall-check`, `camera-recording-check`, `director-edit-record-check` (they require WebKit playback of Chromium recordings). WebKit evidence above stays tied to its actual builds.
- No hardware GPU, physical display, touch device or Apple device was available. All performance, frame-cadence and input-latency numbers are software-rendered main-thread measurements. `terrain-performance` cannot settle within 85 s under SwiftShader in this container; no hardware GPU result is claimed.
- 3D aircraft models did not render in Chromium on SwiftShader; the fallback symbols drew and were checked. The model path is covered only by the earlier WebKit records.
- YouTube real playback remains unproven on this network: 0 of 16 advanced (15 provider error 150, 1 metadata-only). Controlled protocol checks pass.
- `direct-camera-preview-check` remains red on real Caltrans streams: `caltrans-3-209` operator playlist returned 404 in both runs; `caltrans-3-1` advanced in the first run and fell back after 403s in the retest. The app correctly labels the snapshot fallback. No durable fix is possible in app code while the operator URLs fail.
- Caltrans catalogue requests can yield a supported partial feed when district files exceed the 8 s timeout; checks now accept 7/8 feeds with the scaled partial floor.
- Live providers can rate-limit or time out during checks (for example adsb 503s in run 2 and Caltrans partial responses in run 8); these were recorded as unavailable, not as data.
- On desktop 3D route view the Follow button is not shown while the route is open; phone/short-screen checks cover Follow across Route and Aircraft. This observed behaviour was not changed.

## Files changed in this run

- `docs/qa/2026-12-27/consolidated.md`: this document.

No application source, test, script, threshold, dependency or deployment configuration changed. No deployment or Vercel change was made. Only `freebuff/flight-map-review` was pushed.

Workspace evidence for this run: `playwright-results/2026-12-27-final/` (`npm-test.log`, `build.log`, `remaining.log`, `run_remaining.py`, `suite/results.json`, per-check `run.log` and reports/screenshots, `direct-rerun/`). Earlier evidence: `playwright-results/2026-12-26-{live,navigation,globe,mobile,feed}/`, `playwright-results/2026-12-27-{cameras,workspace,perf}/`.
