# Map performance and catalogue validation

The [January measurements](qa/2027-01-01/README.md) cover marker reuse, flight paths during tile loading, history storage and slow catalogue requests.

The [29 December measurements](qa/2026-12-29-reliability/README.md) include entry sizes, a real ADS-B session and local HLS tests in both browsers.

## Opening Atlas tools

At startup the map limits simultaneous image requests to six on software or unidentified renderers. The first load, drag or zoom restores the original limit. A layout resize also fires `movestart`, so that event cannot reliably identify a user gesture. While the Tools menu or a workspace dialog covers Atlas, one request at a time keeps the queue moving and leaves time for the panel and media decoders. Unmounting restores the previous page-wide limit. The map requests the same tile levels and imagery.

Run `tests/workspace-opening-check.py` on a local Vite server in Chromium and WebKit to check loading, editing, Escape, zoom and menu closure against MapLibre’s public request limit.

## Idle motion and on-demand data

When an individual satellite tile drops while the browser is online, Cesium can request just that tile again. The layer budgets three retries per rolling 30 seconds and at most one per URL in that window. The short delays are staggered. An inactive, replaced or hidden layer cannot start a delayed retry. Rate limits, exposed `Retry-After` directives, missing tiles and access denials skip this path. `tests/globe-tile-retry-check.py` returns a single 503 without an offline event and checks that the map finishes on the first metadata request.

The production build imports Cesium's official prebuilt ES module on first use. Vite copies it without recompiling it and gives it a content hash under `assets/`. This lets the browser reuse it across visits. The application sets `CESIUM_BASE_URL` before import so workers, widget files and terrain support assets still resolve under `cesium/`. The compatibility bundle stays in the output for older clients. A manual retry uses a fresh module URL because a failed import can stay cached in the current document. An expired import cannot overwrite a later successful one.

The 3D view loads the built-in camera catalogue when a camera is requested. Atlas controls, catalogues and the map renderer load on entry to Atlas. A failed directory download leaves the globe usable and shows recovery inside the camera panel. A shared link waits for the listing before reporting a missing camera.

At rest with no selection, Cesium can skip redundant motion updates for distant aircraft. The interval uses camera height, the longer drawing-buffer edge and the fastest visible ground speed. It aims for about one fifth of a pixel of movement between samples and never exceeds 250 ms. The view keeps its original resolution. Fresh reports, camera movement, selection and layout changes bypass the interval. Follow, Cockpit and close views retain the renderer's regular cadence. `tests/globe-rest-check.py` advances archived report ages against the real renderer and counts draws during motion and after expiry.

Atlas resolves aircraft hover after the map paints. Replies from adjacent tiles can precede the tile under the pointer. `tests/flight-hover-check.py` releases those replies in a controlled order without altering the aircraft reports.

Each failed globe layer can retry once per connection return. The image and terrain handlers also catch failures reported up to five seconds after the browser goes online. A hidden document defers recovery until it becomes visible. A later provider attempt supersedes any pending earlier one. `tests/globe-reconnect-check.py` interrupts imagery and elevation, restores real network responses and checks the camera position, canvas identity and behaviour on a repeated online notification.

[Long sessions and recovery](qa/2026-12-28-endurance/README.md) · [Flight map checks](qa/2026-12-26-flight-map/README.md) · [Previous verification](qa/2026-12-22/README.md) · [Earlier comparison](qa/2026-12-21-audit/README.md) · [Data and licensing](catalog-sources.md)

The optional [device check](qa/2026-12-26-playback/README.md) runs the actual Cesium and MapLibre components in isolation. It counts rendered changes in camera position over a fixed move. The rate is the number of intervals divided by the time between the first and last samples. The 95th percentile uses the nearest rank. Instant jumps, incomplete moves and samples shorter than one second are rejected. Traffic, other live layers and the Analyst Desk are absent, so compare only runs of the same check at the same viewport, display scale and power settings. The reported rate measures rendered map changes. It does not measure physical display refresh or GPU execution time.

Both renderers recognize software backends such as SwiftShader and llvmpipe. Generic names including `Apple GPU` and `WebKit WebGL` remain unidentified. A named GPU is a browser hint. Verification of a physical GPU or Apple Safari also requires independent information about the machine running the check.

The PMTiles archive contains **323,540 unique records**, including 237,174 GeoNames populated places and 86,366 OurAirports records. Zooms 0–5 use aggregates and zoom 6 stores the individual features. Original coordinates remain in properties. Run `node scripts/verify_catalog.js --lookup dist` after building to verify the checksum, decoded totals and generated aliases. Search fetches a routing table and the appropriate name bucket, retaining up to five recent buckets. The full index stays off the startup path.

Aircraft icons use observed positions, true heading when available and ground track otherwise. Short forward estimates use reported track and speed and stop after 15 seconds of source age. History and alerts use the observations. Flights and ISS target eight-second polls with five-second server caches. Inactive tabs suspend automatic work. Lighting, terrain and resolution depend on the renderer. Adaptive reduces geometry work on software renderers. Detail and 4K remain selectable.

The flight layer keeps one reusable selection billboard in addition to its per-aircraft symbols. It appears when the shared ring texture is ready. Until then the existing aircraft silhouette remains visible. Once the 3D model takes over, both icons are hidden. The map’s aircraft counter counts unique reports in the marker collection.

The imagery comparison requests one additional draw when a new split has rendered. This lets WebKit present the final divider position before Cesium returns to idle. Repainting an unchanged split schedules no further work.

## Globe markers on 30 December

For perspective views, flights and cameras now share one projection matrix and viewport measurement per visibility pass. Hit testing still uses Cesium. Other projection modes use the original Cesium conversion. `tests/globe-projection.test.js` checks oblique, offset, polar, date-line, near-eye and 4K examples against the engine.

`tests/marker-projection-check.py` runs on the local Vite development server with the actual camera directory. It compares both methods on the same canvas and the same points, alternating their order in blocks of ten passes. It includes visibility checks and clustering. The results below are median milliseconds per pass after three warm-up blocks, with 13 measured blocks per method. The wide view near New York covered 3,525 of 4,850 test sites. The test index included one Slovenian pilot site.

| Engine | Viewport | Individual Cesium calls | Batched |
| --- | --- | ---: | ---: |
| Chromium | 1280 × 860 | 21.34 | 4.60 |
| Chromium | 390 × 844 | 39.97 | 5.32 |
| WebKit | 1280 × 860 | 10.20 | 8.20 |
| WebKit | 390 × 844 | 6.90 | 3.60 |

The six locations at each size had identical visible IDs and cluster counts in both engines. The maximum placement difference was below 0.00001 CSS pixels. Times vary with CPU contention. The check excludes tile loading, rendering and GPU work, so these numbers cannot predict a device's frame rate.

## Drawing the camera directory

The globe keeps a position for each eligible camera site. Only visible single pins and representatives of visible groups need a Cesium point and billboard. As the map moves, pairs can take on a new site and pick ID in the same pass. The globe releases any extra pairs. While Cesium uploads the number on a group, a mint dot at that position can already be tapped to zoom.

A 1 January comparison used the same 8,195 directory results, including links, over Finland. The viewport was 1024 × 720 at 63.8° N, 25.6° E and 780 km altitude. The table counts allocated point and billboard pairs in Chromium. It excludes the other map layers.

| Filter | Before (`e6fe303`) | After (`c01731e`) | Visible representatives |
| --- | ---: | ---: | ---: |
| All locations | 5,547 | 104 | 104 |
| Japan, offscreen | 130 | 0 | 0 |
| Finland | 790 | 103 | 103 |
| All locations again | 5,547 | 104 | 104 |

The IDs, symbol keys and positions rounded to 0.1 CSS pixels matched at each step. The all-locations view used 98.1% fewer graphics pairs. Memory and frame rate require separate measurements.

Run `python3 tests/globe-camera-budget-check.py` against the production preview, then repeat with `TW_ENGINE=webkit`. The test uses the bundled directory, checks the rendered rings in screenshots and opens a newly revealed camera with a controlled image. Both browsers painted all 56 unobstructed groups and all eight in the zoomed view. The test also checks that no group vanishes while waiting for its number. Directory growth can change the exact counts.

## Keeping the map responsive during a long session

When WebGL reports a software renderer, the globe inserts one WebGL 2 fence after a draw. If work is still pending on the next frame, Cesium briefly stops submitting more work. The browser can still process input. The check uses a zero timeout, gives up after 2.5 seconds and releases its fence on tab hide, context loss or teardown. The normal Cesium loop handles rendering at the selected resolution. Hardware and unidentified renderers bypass this check.

To exercise rapid changes of aircraft, run `python3 tests/air-data-check.py`. The test compares both wings of the rendered models with archived roll readings and uses the normal browser screenshot deadline. Run timing comparisons in isolation. Concurrent software WebGL sessions compete for the same CPU cores.

Atlas checks for visible position changes at intervals of at least 80 ms. A short timer now waits until just before the next check, then requests a browser frame. The renderer still uses the report clock for interpolation and expiry. A new report wakes the map. After the last position settles, only the one-second status clock runs. Hiding the page or opening a full-screen workspace dialog stops the flight animation.

The [browser measurements](qa/2026-12-28-endurance/README.md) separate animation callbacks, map updates and presented video frames. In one 4.5-second replay the most frequent callback ran 266 times before this change and 67 times after in Chromium. WebKit went from 157 to 56. The aircraft layer received six incremental updates in each run. These were development comparisons on software graphics. Run `tests/atlas-rest-check.py` to repeat the moving, empty and stale cases.

### Observed history

A busy aircraft scan can fill the 5,000-row archive in a little over a minute. When it fills, up to 240 reports each for the selected aircraft and the ISS, plus 520 across watched flights, get priority. At least 4,000 places remain available for recent observations. Within each priority budget, the most recent 20 minutes come first. Older reports use two-minute UTC intervals up to an hour and ten-minute intervals after that. Each retained sample keeps its actual timestamp and coordinates. Trails break across gaps.

Large local archives use lossless compression when it saves space. A worker receives batches of at most 100 rows so input can run between messages. A changed selection, clear, restore or incoming report cannot cause an old worker to overwrite a newer archive. Export reads the current in-memory observations even while a save is in progress. Small logs, workspace backup files and CSV exports keep their existing formats.

| Measurement on two real flight sessions | Single worker message | Batched messages |
| --- | ---: | ---: |
| Time following an aircraft | 25 min | 35 min |
| Messages measured | 69 | 4,262 |
| Median main-thread time per message | 44.1 ms | 0.5 ms |
| 95th percentile | 100.6 ms | 5.6 ms |
| Longest measured message | 420 ms | 126.6 ms |

The batched timing includes preparing the JSON. The two runs tracked different aircraft with different traffic and machine load. The smaller messages reduce individual interruptions. A full save can take longer overall. On the 35-minute run the last 5,000 records occupied 735,097 characters in storage, down from 3,884,678 in the equivalent JSON. Storage quotas and synchronous writes still apply.

## Adaptive terrain during initial loading on 28 December

The globe now checks for sustained slow rendering during a stationary tile load as well as during camera motion. A pending request only contributes when the frame counter also advances. Five slow intervals can select a lighter elevation grid in Adaptive. Idle tabs, a slow connection alone and explicit quality choices do not trigger that change. The drawing buffer and imagery selection stay independent of the elevation grid.

In a paired, single-core Linux WebKit run over New York at 1440 × 1000, the first sample with both imagery ready and tiles loaded moved from 86.49 s to 60.52 s. Peak submitted WebGL indices and array vertices per frame fell from 5,189,082 to 479,718. Both runs kept the 1440 × 1000 buffer and received 225 successful imagery responses. These counts include repeated indices. The baseline reached the test deadline before a full steady-state window, so there is no paired steady frame rate. This is one software-rendered comparison with live tile requests.

Use the same CPU affinity on an available core for each build. The comparison used this view and an isolated browser. See [the verification record](qa/2026-12-28/README.md) for the aircraft checks and limits.

```sh
taskset -c 2 python3 tests/terrain-performance.py --engine webkit --quality auto \
  --viewport 1440 1000 --height 4800000 --lon=-74 --lat=40.7 --pitch=-90 --heading=0 --maximum 90
```

An open extension dialog also suspends Atlas aircraft animation while the map is inert. Reports can still arrive. Closing the dialog draws the current tracks before animation continues.

## Flight map measurements on 26 December

With THY1 selected from the [same archived scan](../tests/fixtures/flight-replay.json), Atlas at 1440×1000 reduced the flight card from 360×636 to 342×350 CSS pixels. The list rows decreased from 134 to 68 pixels high. Hiding the list expanded the map from 1,040 to 1,374 pixels wide. On the shortest phone the card grew by 21 pixels to keep all five actions accessible. Collapsing search still freed 5,608 square pixels overall. The [layout measurements](qa/2026-12-26-flight-map/layout-comparison.json) use the bounding rectangles of the search control and flight card.

| Viewport | Card area change | Area freed by card and search together |
| --- | ---: | ---: |
| 1440×1000 | −47.7% | 109,111 px² |
| 390×844 | −23.9% | 31,743 px² |
| 320×568 | +12.0% | 5,608 px² |
| 844×390 | −9.2% | 26,153 px² |

The [four-run comparison](qa/2026-12-26-flight-map/interaction-comparison.json) ran builds `2eebb6a` and `1770ceb` in A–B–B–A order with 350 initial reports and network map tiles. Chromium used SwiftShader. Average animation callbacks per second were 24.69 and 24.79. Long tasks totalled 6.75 and 6.58 seconds per run. Sampled peak JavaScript heap was 50.37 and 49.03 MB, settling at 18.07 and 18.06 MB. The runs varied too much to infer a speedup. They predate the later 3D model and direction caption.

The [build measurements](qa/2026-12-26-flight-map/build.json) compare identical gzip settings. At `da5483b` the main entry grew by 5,568 compressed bytes and the MapLibre module by 2,639. The 71,884-byte jet uses one glTF primitive. Nearby aircraft reuse the original 10,820-byte model. The 64,668-byte helicopter uses its own rotor animation. These files are separate from the entry script.

### WebKit Follow at 1920×1080

The [ROU1842 comparison](qa/2026-12-26-flight-map/webkit-motion.json) used a 1920×1080 window, a device scale of 1, and an isolated WebKit 26.5 process for each run. It replayed 12 successive regional ADS-B responses captured about six seconds apart. The camera followed an aircraft travelling over Pennsylvania. The test counted Cesium post-render events against elapsed wall time, beginning when the model appeared. Terrain and imagery came from the live services.

| Experiment | Drawing buffer | FPS over about 40 s | FPS after 10.5 s |
| --- | --- | ---: | ---: |
| Baseline | 1920×1080 | 1.42 | 1.20 |
| Smaller buffer with a larger screen space error | 1280×720 | 1.55 | 1.25 |
| Smaller buffer, larger screen space error and lighter terrain | 1280×720 | 3.30 | 2.70 |
| Baseline repeated | 1920×1080 | 1.41 | 1.15 |
| Lighter terrain only | 1920×1080 | 2.41 | 1.92 |
| Lighter terrain and a larger screen space error | 1920×1080 | 2.41 | 1.79 |
| Adaptive mode on `4bb8db8` | 1920×1080 | 2.34 | 1.77 |
| Adaptive mode after the route correction on `fcc3e66` | 1920×1080 | 2.41 | 1.89 |

The [callsign crops](qa/2026-12-26-flight-map/README.md#keeping-the-aircraft-legible-on-slower-devices) show why the default keeps the full buffer in this case. The lighter terrain prototype delivered 2.41 fps. The [first Adaptive build](qa/2026-12-26-flight-map/plane-adaptive.png) measured 2.34 fps, about 65% higher than the initial 1.42 fps. After 10.5 seconds it averaged 1.77 fps versus 1.20 fps. The absolute rate was still slow. Increasing the screen space error did not improve the mean for the full buffer with lighter terrain. These results cannot predict device GPU performance. The first Adaptive build reported the globe tiles loaded at 39.636 seconds. The [route correction](qa/2026-12-26-flight-map/plane-final.png) measured 2.41 fps, roughly 70% higher than the initial run. It reported the globe tiles loaded at 40.735 seconds. Both kept the 1920×1080 drawing buffer and restored the full terrain grid in Detail mode. Differences between the two Adaptive measurements fall within the variability of these short runs.

## Build size on 22 December

Both checkouts used the same lockfile. The [first clean build](qa/2026-12-22/build-checks.json) includes the Atlas credit dialog, improved phone targeting, search recovery and recording changes. The [landscape and touch updates](qa/2026-12-22/landscape-build.json) raised the compressed immersive stylesheet from 10.19 to 10.25 kB. Compared to production, the main script grew by 0.15 kB compressed and the Atlas map script by 1.16 kB. The HLS engine remains a separate dynamic import. The wall tests check for premature HLS loading, and the native playback test checks that a working native stream can play without fetching that library.

| Vite output, gzip kB | Release `43b3fb0` | Follow-up `2eebb6a` |
| --- | ---: | ---: |
| Entry script | 128.10 | 128.25 |
| WorldMap | 301.63 | 302.79 |
| deckFlightTrails | 222.32 | 222.31 |
| hls | 186.63 | 186.63 |

## Release comparison on 25 December

The [four-run comparison](qa/2026-12-22/compare-atlas.json) alternated `43b3fb0` and `2eebb6a` in A–B–B–A order. Both used the same captured responses with 456 initial aircraft and requested real tiles. On this software renderer, mean animation callbacks per second changed from 23.23 to 22.42. Long tasks changed from 125 to 136 and their total duration from 7,687 to 8,345 ms. Mean sampled peak heap fell from 45.68 to 42.47 MB. Warm heap changed from 15.08 to 14.94 MB and settled heap from 18.91 to 18.75 MB. With two runs per build and variable network and rendering costs there is no demonstrated speedup.

The nine-second flight response check measured 13.351 seconds between request starts on the loaded release run and 11.704 seconds in isolation. The follow-up build measured 12.398 and 11.442 seconds respectively. The 12.5-second assertion and polling schedule stayed unchanged.

## Switching views on 22–25 December

The [completed endurance check](qa/2026-12-22/browser-results.json) took 729 seconds for 12 round trips with 24 seconds in each view. All 25 samples after garbage collection had one connected WebGL context and zero active contexts on detached canvases. No page or console errors were recorded. After warmup Atlas heap went from 44.0 to 44.9 MiB, peaking at 47.1 MiB. The globe went from 45.3 to 44.2 MiB. Listener counts changed by +28 and 0 respectively. Median times to the ready checks were 1.91 seconds for Atlas and 2.98 seconds for the globe.

An [intermediate endurance session](qa/2026-12-22/browser-results.json) ran 12 round trips with 24 seconds in each view. In 763 seconds, all 25 samples showed one connected WebGL context and zero active contexts on detached canvases. There were no page or console errors. After warmup, Atlas heap rose from 36.0 to 40.2 MiB and globe heap rose from 36.9 to 39.7 MiB. Listener counts changed by −17 and −1 respectively. This session ran alongside other browser tests. Its timings are sensitive to processor load and a single 12-cycle run cannot rule out slower memory growth.

## Recording export on 22 December

The exporter now keeps adjacent encoded packets in a single Blob range. It splits ranges only when it must rewrite a timestamp, then writes the duration and seek table. A Node.js container stress test repeated the cluster layout of an 8.37-second wall clip 100 times with increasing timestamps. Preparing the resulting 79,747,118 bytes and 900 clusters took 1,106 calls to `Blob.slice` compared with 23,204 on `43b3fb0`, a 95.2% reduction. This test measures file preparation after capture. It provides no estimate of mobile frame rate, hardware acceleration or process-wide memory savings.

The [recording checks](qa/2026-12-22/recording-checks.json) include comparisons of real camera and globe recordings. The Node regression suite also checks the number of slices on a 1,000-block input.

## Final audit comparison (21 December 2026)

The release audit measured baseline `ab34461` against the updated build on Chromium 151 with SwiftShader at 1440×1000 (1040×840 map), using local API replay with 704 captured initial aircraft and network map tiles. The order was baseline, update, update, baseline; values are means of two runs per version, measured at 13:54 UTC. [Machine-readable result](qa/2026-12-21-audit/compare-atlas.json).

| Measurement | ab34461 | Updated build |
| --- | ---: | ---: |
| Animation callbacks per second | 10.84 | 19.57 |
| Main-thread tasks over 50 ms | 144.5 | 141 |
| Combined long-task duration | 14,186.5 ms | 9,432 ms |
| Warm JS heap | 14.64 MB | 14.91 MB |
| Sampled peak JS heap | 56.18 MB | 53.33 MB |
| Settled JS heap after collection | 17.30 MB | 20.03 MB |

Scheduling improved and long-task time fell; settled heap increased by 2.73 MB. These are software-renderer scheduling measurements, not presented GPU frame rates. The final 12-cycle switching run (12 s dwell, 582.2 s total) reported 0 errors, 3D heap 43.2 → 44.2 MB with listeners 508 → 508 and constant DOM nodes, Atlas heap 43.7 → 43.7 MB with listeners 611 → 622 and constant DOM nodes, and 1 connected / 0 active detached GL context in each view ([session evidence](qa/2026-12-21-audit/session.json)).

## Earlier development comparison on December 21

Two runs per version used Chromium 156 with SwiftShader, the same 1440×1000 viewport and 1040×840 map, a captured initial set of 460 real aircraft and subsequent provider responses. The order was baseline, update, update, baseline. A common replay clock preserved observation ages. Tiles still used the network. Values are means for a 15-second sequence of three pans and two zooms. The updated build was measured during development, before the last recovery and validation changes.

| Measurement | ab34461 | Updated build |
| --- | ---: | ---: |
| Animation callbacks per second | 16.91 | 27.27 |
| Main-thread tasks over 50 ms | 199 | 72.5 |
| Combined long-task duration | 13,028 ms | 4,163.5 ms |
| Sampled peak JS heap | 66.09 MB | 79.37 MB |
| Settled JS heap after collection | 17.67 MB | 18.32 MB |

Scheduling improved while peak memory increased. These measurements describe browser scheduling on a software renderer. They cannot establish presented GPU frame rates. A separate 12-cycle Atlas and globe session checked detached contexts and settled heap. The player now loads the HLS engine on demand. The camera module fell from roughly 620 kB to 31 kB uncompressed, with a separate 597 kB HLS chunk.

For a new comparison, serve a clean baseline checkout on port 4177 and the updated preview on 4173. Run `python3 scripts/compare_atlas.py --baseline http://127.0.0.1:4177` without other test browsers. Run `python3 scripts/browser_suite.py performance --endurance` separately for motion, terrain, cadence and repeated switching. Use the browser setup in [design QA](../design-qa.md).

<details>
<summary>Archived performance report from the earlier public version</summary>

# Catalogue and moving-map validation

The reference archive contains 323,540 unique records: 237,174 GeoNames populated places and 86,366 OurAirports airfield records. They are reference locations, including closed airfields and heliports, rather than live telemetry. Source snapshots, licences and counts are recorded in [catalog-sources.md](catalog-sources.md) and `public/catalog-metadata.json`.

PMTiles serves viewport tiles through HTTP byte ranges. Zooms 0–5 contain aggregates whose counts sum to the actual records; zoom 6 contains individual records. Original coordinates remain in feature properties because tile geometry is quantized. Deterministic tests verify the archive checksum/header, exact aggregate totals, and real New York/JFK records.

Aircraft display motion uses actual ADS-B coordinates, groundspeed and heading. Estimates stop at 15 seconds of source age; old aircraft hold position. Estimates never become saved observations. Flights and ISS poll independently on an eight-second target cadence, one request per feed at a time; API caches expire after five seconds. Catalogues and slower event feeds have separate schedules. Failed requests preserve the last received observations with an unavailable/stale state.

## Responsiveness measurement

Fresh Chromium 156 contexts used a 1440 × 1000 CSS viewport, an 839 × 658 map, an eight-second warm-up, and the same 15-second sequence of three pans and two zoom gestures. No other test browser ran during measurement. The container uses SwiftShader software WebGL. RequestAnimationFrame scheduling is a main-thread measure, not proof that every GPU frame was presented.

| Measure | Previous public build | Updated public production build |
| --- | ---: | ---: |
| Mean scheduling frames/second | 25.3 | 50.6 |
| 95th percentile frame interval | 83.4 ms | 33.4 ms |
| Main-thread tasks over 50 ms | 151 | 1 |
| Combined long-task duration | 10,703 ms | 73 ms |
| Map canvas resolution ratio | 1 | 0.65 (Adaptive/software) |

The resolution change is part of the improvement: Adaptive reduces map canvas pixels on a software renderer while DOM text/controls keep normal resolution. Hardware renderers use a higher capped ratio; the user can select Speed or Detail. These are single-run observations with real external data and network variability, not universal zero-lag guarantees.

The final public build (`dpl_HmxwdhgAvWsKKKZTaDXDgo43oPho`) connected all eight initial feeds before warm-up. It made six flight requests 7.992–8.000 seconds apart; responses arrived 7.745–8.022 seconds apart. Actual coordinates changed for 216 of 230 common aircraft across the observation window. The catalogue loaded, 239 aircraft were tracked at measurement end, and motion/runtime errors remained zero. See [machine-readable results](map-benchmark-results.json).

These results include Adaptive/software canvas resolution 0.65, versus 1 in the baseline. They describe the measured whole application and its quality tradeoff, not an isolated causal comparison of one optimization. Browser scheduling is not a guarantee of every presented map frame. Network and feed sizes vary between runs.

## Rendered motion

On the final production artifact, two actual `queryRenderedFeatures` samples showed the selected aircraft moving 2.3125 CSS pixels while its received source coordinates/timestamp remained identical. Static-map updates stayed at 2 and no runtime or motion-source errors occurred. This demonstrates display movement between real reports, not additional measured ADS-B positions. See [motion evidence](map-motion-check.json) and [aircraft screenshot](moving-aircraft.png). Diagnostics publish approximately once per second; read-to-read times do not measure aircraft velocity.

## Reproduction

Run `npm test` and `npm run build`, then serve `npm run preview -- --host 0.0.0.0 --port 4174`. Python Playwright, Chromium and optional Pillow are needed for browser evidence. Use the scripts in `tests/map-performance.py` and `tests/map-motion-proof.py` with `--url`, `--label` and `--out`; run one browser at a time. Baseline and updated runs must use the same scenario and record their canvas resolution and renderer.

## Slow-response regression

An isolated browser test delayed its first flight response by 9.003 seconds and returned an empty unavailable test payload. The second flight request started 10.009 seconds after the first, with at most one flight request active and no runtime errors. This verifies that slow replies do not add another full eight-second wait. No synthetic aircraft were supplied or shipped. See [fixture result](flight-cadence-check.json); `tests/flight-cadence-check.py` reproduces the check.

</details>
