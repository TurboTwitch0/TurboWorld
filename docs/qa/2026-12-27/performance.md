# TurboWorld performance and endurance in Chromium, 27 December 2026

Ninth review run for `freebuff/flight-map-review`. The current build and commit `2eebb6aa1bc33d9bff18085c877f499bf22cf0ec` were built in two separate worktrees and compared with the same captured API responses. The Chromium performance group ran with `--endurance`. One browser workload ran at a time. All measurements used the SwiftShader software renderer in this container, not a hardware GPU.

- Review branch: `freebuff/flight-map-review`; starting commit `f53d8f9`; baseline `2eebb6aa1bc33d9bff18085c877f499bf22cf0ec`; `origin/fix/recording-duration-qa` is `885a23d`; `main` stays at `a5f88fe`.
- Worktrees: `playwright-results/2026-12-27-perf/worktrees/baseline` and `.../current`. Both used the existing lockfile dependencies (`package.json` and `package-lock.json` are identical between the commits). `npm run build` exited 0 in 21.16 s for the baseline and 14.52 s for the current build.
- Previews: baseline `http://127.0.0.1:4177` and current `http://127.0.0.1:4178`. The older preview on 4173 and dev server on 4175 were not used for these measurements.
- Browser: Playwright Python 1.66.1 with Chrome for Testing 161.0.8219.4 (headless shell), `--no-sandbox --enable-unsafe-swiftshader`. The WebGL renderer reported `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`, vendor `Google Inc. (Google)`, WebGL 2.0. The 3D view reported `data-rendering-mode="adaptive-software"` and terrain grid `reduced`. These are software-rendering results. They do not describe hardware GPU frame rates or power use.
- Evidence is in `playwright-results/2026-12-27-perf/` (workspace diagnostics, not committed).

## Results summary

| Requested measure | Result |
| --- | --- |
| Renderer | SwiftShader software WebGL 2.0 through ANGLE Vulkan (full string above); Atlas drawing buffer 1040 × 840 at a 1440 × 1000 viewport; 3D buffer 1280 × 860. |
| Frame cadence | `compare_atlas` animation callbacks: baseline 11.36/s, current 10.99/s. `map-performance` current Atlas: 158 samples, median interval 100.0 ms, p95 150.0 ms, p99 166.6 ms, max 233.3 ms, mean scheduling 10.48 callbacks/s. Terrain 3D did not settle; it logged 91 draw samples over 84.5 s (about 1.07/s). |
| Input latency | Captured `compare_atlas` gestures: event-to-next-frame median mean 71.0 ms baseline and 58.3 ms current. Pointerdown event-to-paint duration 240 ms baseline and 184–192 ms current. No regression measured. |
| Long tasks | `compare_atlas`: 150.5 baseline vs 143.5 current; total 14,013.5 vs 14,090.0 ms. `map-performance`: 144 long tasks, 14,290 ms total, longest 227 ms. |
| Warm and settled heap | `compare_atlas`: warm 14.84 vs 14.75 MB; peak sample 20.5 vs 20.5 MB; settled 18.01 vs 18.32 MB. Endurance 3D 45.6 → 46.1 MiB; Atlas 43.9 → 49.5 MiB (single final sample; 44.4 at cycle 11). |
| Listeners | Endurance: 3D 512 → 512; Atlas 610 → 624 (range 610–639, non-monotonic). All 25 samples had one connected WebGL context. |
| Detached WebGL contexts | All 25 samples: `connected` 1, `detachedActive` 0. The previous view's detached context stayed at 1 after the first switch. `allocated` grew 1 → 25, one per view mount. |
| API cadence | `map-performance` flight requests 6 times at 8.02–8.29 s intervals. Endurance: 128 flight requests, all 200; median interval 8.76 s during view switches. |
| Chunk sizes | Main entry 395.71 kB / 128.25 kB gzip baseline vs 411.78 kB / 134.15 kB gzip current. WorldMap 1,107.78 / 302.79 vs 1,116.83 / 305.42. Shared index, deckFlightTrails and hls chunks were unchanged. See the table below. |

## Build sizes

Vite output sizes, uncompressed / gzip kB. The prebuild catalogue index step ran in both worktrees.

| Chunk | Baseline `2eebb6a` | Current `f53d8f9` | Change (raw / gzip) |
| --- | ---: | ---: | ---: |
| Entry `index` | 395.71 / 128.25 (`index-CvRwujQ-.js`) | 411.78 / 134.15 (`index-BFE8fXhb.js`) | +16.07 / +5.90 |
| Shared `index` | 18.93 / 7.46 (`index-CqcWGMcI.js`) | 18.93 / 7.46 (`index-CqcWGMcI.js`) | 0 / 0 |
| `WorldMap` | 1,107.78 / 302.79 (`WorldMap-CBt4Xcm5.js`) | 1,116.83 / 305.42 (`WorldMap-CprN4P93.js`) | +9.05 / +2.63 |
| `deckFlightTrails` | 784.21 / 222.31 (`deckFlightTrails-E3ZSVxM-.js`) | 784.20 / 222.31 (`deckFlightTrails-C-eNaDx1.js`) | −0.01 / 0 |
| `hls` | 596.60 / 186.63 (`hls-39WTWagW.js`) | 596.60 / 186.63 (`hls-39WTWagW.js`) | 0 / 0 |
| `atlasTools` | 97.02 / 27.02 (`atlasTools-CaIigDkW.js`) | 100.63 / 27.96 (`atlasTools-BxUK7dm_.js`) | +3.61 / +0.94 |
| `ImmersiveWorkspace` | 97.18 / 29.94 (`ImmersiveWorkspace-CxE-kaBB.js`) | 98.38 / 30.40 (`ImmersiveWorkspace-D3V8pMaV.js`) | +1.20 / +0.46 |
| `ImmersiveGlobe` | 33.35 / 12.32 (`ImmersiveGlobe-CGlXHDVG.js`) | 42.64 / 15.64 (`ImmersiveGlobe-B6OxbI83.js`) | +9.29 / +3.32 |
| `Extensions` | 50.57 / 16.08 (`Extensions-D32aa_ih.js`) | 52.53 / 16.70 (`Extensions-wgyuXrAo.js`) | +1.96 / +0.62 |
| `CameraPlayer` | 31.40 / 11.16 (`CameraPlayer-CiufejEM.js`) | 34.28 / 12.31 (`CameraPlayer-DI46JdFx.js`) | +2.88 / +1.15 |
| Entry CSS | 52.54 / 12.01 (`index-Ba3YygDs.css`) | 64.75 / 14.35 (`index-da4opex3.css`) | +12.21 / +2.34 |

Vite emitted 31 JS/CSS chunk files for the baseline and 39 for the current build. The extra lazy chunks cover newer features such as the device check, satellite overlays and shared icon modules. `hls` and `deckFlightTrails` stayed the same size. The main entry grew by 5.90 kB gzip. No performance regression was measured from this size change.

## Baseline and current Atlas comparison

`scripts/compare_atlas.py` captured API responses from the current preview at 02:24:37 UTC and replayed the same 16 files (5 flight scans, 4 ISS scans and the other six endpoints) to both builds. Initial flight count: 395. Map tiles came from the network. The four runs used baseline, current, current, baseline order, each in a fresh browser; measured at 02:25:16 UTC. Both builds requested all eight endpoints and logged no page errors.

| Measurement | Baseline mean | Current mean | Change |
| --- | ---: | ---: | ---: |
| Animation callbacks per second | 11.36 | 10.99 | −0.37 (−3.3%) |
| Long tasks (>50 ms) | 150.5 | 143.5 | −7 |
| Combined long-task duration | 14,013.5 ms | 14,090.0 ms | +76.5 ms (+0.5%) |
| Warm JS heap | 14.84 MB | 14.75 MB | −0.09 MB |
| Sampled peak JS heap | 20.50 MB | 20.50 MB | 0 |
| Settled JS heap after collection | 18.01 MB | 18.32 MB | +0.31 MB |

Individual baseline runs measured 12.33 and 10.39 callbacks/s; current runs measured 10.96 and 11.02. The scheduling difference is within the baseline spread. Long-task count fell by 7 while total duration rose by 76.5 ms; heap differed by 0.31 MB after collection. With two runs per build, no speedup or regression is demonstrated. These are main-thread animation callback and JavaScript heap measurements on the software renderer, not presented GPU frames.

## Chromium performance group with `--endurance`

The sequential suite started at 02:27:42 UTC and ran each check in its own browser:

| Check | Duration | Result |
| --- | ---: | --- |
| `map-motion-proof` | 29.0 s | Exit 0. Status `rendered-motion-demonstrated`; 20 samples; aircraft `a70bd1` moved 6.55 rendered pixels across 935 ms while source coordinates and source time stayed unchanged (`6.22` CSS pixels in display diagnostics). Screenshot difference was non-zero (mean channel change 1.65, 1.52, 1.11). 4 flight requests; `pageErrors` []. |
| `map-performance` | 49.5 s | Exit 0. Details below. |
| `terrain-performance` | 96.6 s | Exit 1. The fixed 3D viewport did not settle within 85 s. Details below. |
| `session-check` | 1,110.9 s | Exit 0. 12 Atlas/3D round trips with 24 s in each view. Details below. |

The suite exited 1 because of `terrain-performance` only.

### `map-performance` (current Atlas)

- Source readiness: `8 feeds connected` at 373.84 ms after navigation; 8 s extra warm-up. Measurement duration 15.24 s over three drags and two wheel gestures.
- Renderer and canvas: SwiftShader string above; canvas 1040 × 840 CSS and backing pixels at 1440 × 1000 viewport, device scale 1.
- Frame cadence: 158 animation callback intervals. Median 100.0 ms, p95 150.0 ms, p99 166.6 ms, maximum 233.3 ms. Mean scheduling rate 10.48 callbacks/s. 139 intervals exceeded 50 ms; 57 exceeded 100 ms.
- Long tasks: 144 tasks, 14,290 ms total, longest 227 ms.
- Heap sample peak: 42.1 MB during the 15 s measurement. This is a sampled `performance.memory` peak, not a collected heap.
- Flight API cadence: 6 requests at 164.35, 8,357.39, 16,375.42, 24,557.80, 32,603.22 and 40,891.84 ms after navigation. The five intervals were 8,193.04, 8,018.03, 8,182.38, 8,045.42 and 8,288.62 ms. 376 aircraft were present in both the first and last scan; 356 changed coordinates.
- `pageErrors` []; 0 failed requests.

### `terrain-performance` (current fixed low-altitude 3D view)

The check failed twice with the same software-rendering limit:

- Suite run: 85.2 s elapsed, 90 frame count in the last status check (91 draw samples over 84.5 s, about 1.07/s), 401 imagery-200 responses, 40 terrain-200 responses, peak 867,150 indices. `renderer` `adaptive-software`, terrain grid `reduced`, buffer 1280 × 860. `loaded` stayed false and `basemap` stayed `loading`; status text was `Loading detailed imagery… · adaptive aircraft markers`. `pageErrors` [] and `console` [].
- Isolated rerun (`terrain-rerun/`): exit 1 at 86.18 s; 84 frame count, 377 imagery-200, 40 terrain-200, peak 867,060 indices; same `adaptive-software`/`reduced` state and same `loading` basemap; `pageErrors` [].

This matches the documented SwiftShader limit in `docs/qa/2026-12-21-audit/README.md` (411 imagery and 40 terrain tiles, 85.8 s, peak 869,394 indices; Mesa software GL passed in 56.1 s there). It is a software-rendering settle limit, not a data failure. No application fix was made and no regression was proven. No hardware GPU frame rate is claimed.

### `session-check` endurance (12 cycles, 24 s dwell)

All 25 samples ended with `errors` [], `console` [], `http` [], zero HLS resources and zero blob workers. First-render medians were 6.27 s for Atlas (5.21–9.74 s) and 15.84 s for 3D (9.63–24.35 s).

| Sample | 3D warm n2 | 3D final n12 | Atlas warm n2 | Atlas final n12 |
| --- | ---: | ---: | ---: | ---: |
| Heap after collection, MiB | 45.6 | 46.1 | 43.9 | 49.5 |
| JS event listeners | 512 | 512 | 610 | 624 |
| Live DOM elements | 677 | 677 | 1,516 | 1,540 |
| CDP DOM nodes | 3,209 | 3,209 | 4,588 | 4,612 |
| Detached active WebGL contexts | 0 | 0 | 0 | 0 |

- WebGL contexts: every one of the 25 samples had 1 connected context and 0 active detached contexts. The initial 3D sample had 0 detached contexts; every later sample had 1 detached context. `allocated` reached 25, one per view mount. The count of detached contexts did not grow past 1.
- 3D heap ranged 44.0–50.6 MiB after warm-up, with a single 50.6 MiB sample at cycle 5 that fell to 44.5 MiB at cycle 6; final 46.1 MiB. The slope from n2 to n12 was −0.01 MiB per cycle. Listeners, live elements and CDP nodes were constant from n2 to n12.
- Atlas settled heap ranged 41.7–49.5 MiB after warm-up. Cycle 11 was 44.4 MiB and cycle 12 was 49.5 MiB, the highest sample. The slope from n2 to n11 was +0.16 MiB per cycle. Listeners ranged 610–639 and ended at 624; the sequence was not monotonic. Live DOM elements ranged 1,512–1,544.
- API cadence across the whole endurance run (all status 200): flights 128 requests, median interval 8.76 s (range 7.54–11.06 s) including view-switch gaps; ISS 48 requests, median 8.36 s (gaps up to 69.3 s during view changes); earthquakes and markets 12 each, median 87.07 s; events and news 4 each, median 333.4–333.9 s; cameras 8 requests across London and California (four refreshes, 337.7 s between refreshes).

## Input latency

A diagnostic probe (`input-latency.py`) replayed the same captured responses to baseline and current in baseline-current-current-baseline order. Each run performed the `compare_atlas` gesture sequence after 6.2 s warm-up. It recorded the browser's Event Timing duration (event to next paint, rounded by Chromium to 8 ms) and a local time from the input event timestamp to the next `requestAnimationFrame` callback (49 input events per run: 3 pointerdown, 41 pointermove, 3 pointerup, 2 wheel).

| Measure | Baseline mean (two runs) | Current mean (two runs) |
| --- | ---: | ---: |
| All inputs: input-to-next-frame median | 71.0 ms (71.6, 70.4) | 58.3 ms (56.8, 59.8) |
| All inputs: p95 input-to-next-frame | 139.3–141.5 ms | 107.8–111.7 ms |
| Pointerdown: input-to-next-frame median | 135.3 ms (137.7, 132.9) | 102.9 ms (100.0, 105.8) |
| Pointerdown: Event Timing duration | 240, 240 ms | 184, 192 ms |
| Pointermove: input-to-next-frame median | 69.7 ms (69.4, 69.9) | 58.2 ms (56.5, 59.8) |
| Pointerup: input-to-next-frame median | 55.2 ms (68.7, 41.7) | 52.5 ms (49.4, 55.6) |
| Pointerup: Event Timing duration | 176, 128 ms | 136, 136 ms |
| Wheel: input-to-next-frame median | 338.2 ms (336.25, 340.15) | 303.8 ms (304.7, 302.9) |
| Pointerup: Event Timing input delay | 40.2–66.6 ms | 48.6–54.8 ms |

The current build measured lower input latency than the baseline in this software-rendered gesture test. The values describe main-thread delivery and next animation frame; they are not physical display latency. With two runs per build and software rendering, this is not claimed as a universal speedup. No input-latency regression was measured.

## Growth investigation

The endurance run showed one high Atlas heap sample at cycle 12 (49.5 MiB) and a rise in Atlas live DOM elements from 1,516 to 1,540, while 3D stayed flat. Follow-up checks tested whether this was sustained retention:

- Four-cycle comparison (`TW_CYCLES=4 TW_DWELL=3`) ran on both builds in separate browsers; both exited 0 with no errors or console output. Baseline Atlas changed 39.1 → 41.0 MiB, listeners 612 → 620, live elements 1,467 → 1,467 and CDP nodes 4,325 → 4,325. Current Atlas changed 40.7 → 45.9 MiB (41.9 at n3), listeners 623 → 620, live elements 1,512 → 1,520 (1,508 at n3) and CDP nodes 4,584 → 4,592. Both 3D views stayed flat: baseline 41.5 → 41.6 MiB with 508 listeners and 641 elements; current 43.1 → 42.4 MiB with 512 listeners and 677 elements.
- Element-count probe (`growth-probe.py`, three cycles on the current build): Atlas live elements were 1,520 → 1,513 → 1,500. The only varying tags were `em`, `path`, `span` and `svg`, and the varying classes were Lucide `climb`/`descent` aircraft activity indicators. In Atlas, the document body (one `div`), head element count, MapLibre canvas (one), attribution links (two) and dialogs (none) did not change. 3D elements stayed at 677.
- The Atlas heap and DOM changes vary with live aircraft activity rows and between samples; they do not increase on every mount. No element or listener accumulated across the 12 cycles, and detached active WebGL contexts stayed at 0. No sustained leak or regression was proven, so no application code or test threshold changed.

## Files changed

- `docs/qa/2026-12-27/performance.md`: this document.

No application source, test, script or threshold changed. No deployment was made.

Evidence files: `playwright-results/2026-12-27-perf/compare-atlas.json`, `captured-responses/` (16 capture files and `times.json`), `suite/` (`results.json`, per-check `run.log`, `map-motion-proof/run/motion-report.json`, `map-performance/run/report.json`, `terrain-performance/terrain.json`, `session-check/session/session.json` and screenshots), `input-latency.py` and `input-latency.json`, `growth-baseline/`, `growth-current/`, `growth-detail/detail.json`, `growth-probe.py`, `terrain-rerun/` and `terrain-rerun.log`, `chunks.json`, and `worktrees/` build logs.
