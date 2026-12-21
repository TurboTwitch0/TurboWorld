# Map performance and catalogue validation

[December verification](verification-2026-12-21.md) · [Audit evidence](qa/2026-12-21-audit/README.md) · [Data and licensing](catalog-sources.md)

The PMTiles archive contains **323,540 unique records**, including 237,174 GeoNames populated places and 86,366 OurAirports records. Zooms 0–5 use aggregates and zoom 6 stores the individual features. Original coordinates remain in properties. Run `node scripts/verify_catalog.js --lookup dist` after building to verify the checksum, decoded totals and generated aliases. Search fetches a routing table and the appropriate name bucket, retaining up to five recent buckets. The full index stays off the startup path.

Aircraft icons use observed positions, true heading when available and ground track otherwise. Short forward estimates use reported track and speed and stop after 15 seconds of source age. History and alerts use the observations. Flights and ISS target eight-second polls with five-second server caches. Inactive tabs suspend automatic work. Lighting, terrain and resolution depend on the renderer. Adaptive reduces geometry work on software renderers. Detail and 4K remain selectable.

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
