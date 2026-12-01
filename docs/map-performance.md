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
