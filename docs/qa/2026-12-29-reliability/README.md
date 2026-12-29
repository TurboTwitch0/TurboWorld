# TurboWorld reliability checks · 29 December 2026

[Application revision 7418ae3](https://github.com/TurboTwitch0/TurboWorld/commit/7418ae38837255bf94a350ba662471bf2c4749b1) is on `fix/playback-and-globe-readiness`. The production site still served its earlier bundle at 21:46 UTC. No release, domain, pricing or account changes were made.

## Verification status

- **Build** passed `npx tsc --noEmit`, `npm test` (407 passed, zero skipped), the Vite production build and catalogue verification. The catalogue contains 237,174 places and 86,366 airfields, 486,321 aliases and 2,039 buckets. The main JavaScript entry went from 453.59 to 407.60 kB, or 151.18 to 136.28 kB gzip. These measurements exclude the separately loaded engine and other chunks.
- **Browser scope** covers Linux Chromium 156 and Playwright WebKit 26.5 with software rendering. The initial 8d80898 matrix completed 123 cases, with 103 passes and 20 failures under concurrent load. [Check records](checks.json) include all baseline failures and the builds used for targeted retests. The full expanded matrix was not rerun on 7418ae3. Physical Apple Safari, hardware GPU performance and full recording endurance remain unverified.
- **Endurance** was stopped early to wrap up. [Sampled results](sessions.json) cover 304 minutes on Chromium at 8d80898 and 262 minutes on WebKit at 9ac4c8f. Four locally generated numbered H.264 feeds per browser recovered from an offline period and a 150-minute pause on one tile. No sampled interruptions or live pictures outside the moving test window were flagged. Both runs ended before the six-hour teardown checks.
- **Real ADS-B** ran for 34 of the planned 110 minutes on 7418ae3. The last checkpoint covered 257 scans in two regions. All 158 retained points for the selected aircraft came from observed reports. The history stayed at its 5,000-row cap. The JavaScript heap measured 21.2 MiB after one minute and 30.6 MiB at minute 34. One history worker was active at that checkpoint. Final cleanup and memory assertions were not reached.


## What changed on phones

The direct camera sheet repeated the editor heading. On a 320 × 568 screen, the last 84 pixels of the camera were below the visible area. At 844 × 390 the whole picture started below the screen. The sheet now uses one visible heading. In wide, short windows, navigation sits beside the picture. The same video stays mounted when a phone turns.

Both engines measured 48 pixels below the picture in portrait and 36 in landscape with the controlled camera. The picture also fit at 360 × 800, 390 × 844, 430 × 932 and 768 × 1024. At 320 pixels, a held aircraft's **Find aircraft** and **Reports** controls now fit together without losing either action.

| Controlled camera | Before | After |
| --- | --- | --- |
| 320 × 568 | [Clipped still](screens/portrait-before.jpg) | [Full still](screens/portrait-after.jpg) |
| 844 × 390 | [Picture below screen](screens/landscape-before.jpg) | [Controls beside picture](screens/landscape-after.jpg) |

In the unmocked preview at [d8a7dab](https://github.com/TurboTwitch0/TurboWorld/commit/d8a7dab7823831f462f5fd997efd213a684a34a9), a camera in Douarnenez advanced in both orientations. The test checked the original DOM video element, playback time, displayed frames and visibility. The coast was dark at the time. These are browser viewport checks on Linux.

| Engine | 320 × 568 | 844 × 390 |
| --- | --- | --- |
| Chromium | 32 new frames over 1.77 media seconds | 33 over 1.87 |
| WebKit | 37 over 1.88 | 26 over 1.71 |

## Real operators

- **All 16 built-in cameras** advanced in pairs in each browser on both 0d79f35 and d8a7dab. The grid uses six Iowa DOT streams listed in the [public catalogue](https://data.iowadot.gov/datasets/c4063f200a7b4da5826e2ac86c677cf5_0/explore). All six decoded before inclusion. The preview remains available during a Caltrans directory outage.
- **Simultaneous playback** on 7418ae3 peaked at 15 of 16 in Chromium and 16 of 16 in WebKit. Each shared sample required more than five displayed frames, advancing media time and a live label. Jeju Road 1100 missed Chromium's best interval. The Chromium recording check produced a 350,251-byte file. The first attempts timed out opening the workspace. Both initial exits and the isolated retry appear in the [camera report](direct.json). The [wall screenshot](screens/direct-wall.jpg) captures one moment, so its live count can differ from the peak.
- **California mix** yielded 14 of 16 in Chromium and 15 of 16 in WebKit on 1c50b3b. On d8a7dab all 16 advanced in pairs in both browsers. Chromium recovered after a 403 on Pioneer Trail. WebKit needed a manual retry from the still for three Caltrans cameras. Six access errors failed the WebKit check even though all 16 subsequently decoded. Each camera retains its real identity. A still from the same camera says **Snapshot**. Other locations require an explicit choice.
- **Native HLS** on Linux WebKit played the public WLNG studio video at 1280 × 720 for ten minutes on 2ca8825. Its displayed-frame counter advanced from 80 to 14,551, with 9,537 distinct compositor callbacks by the last sample. It loaded no HLS.js chunk and issued no further requests after closing.
- **YouTube** supplied metadata for all 16 official embeds. The media hosts failed to deliver advancing video in this environment. Neither engine claimed any were live. The 16 individual Chromium attempts also failed. On 7418ae3 both real walls offered **Try direct cameras**. The controlled tests checked that a single failure leaves other players undisturbed and a fully failed wall can open other locations and return to the original 16 idle sources. No media is proxied. The [embed results](youtube.json) retain the failed exits.

[Pair, layout and simultaneous checks](direct.json) · [WebKit grid](screens/direct-webkit.jpg) · [Blocked grid](screens/blocked.jpg) · [Iowa cameras](screens/iowa.jpg) · [Temporary operator choice](screens/operator-choice.jpg)

## Live data and the ISS

[All 24 live checks](providers.json) passed at 20:41 UTC on 29 December using 08843d7. They used the Vite preview handlers and upstream responses. The New York scan returned 743 aircraft, including 91 with a true heading, 635 with a ground track and 17 with neither. The lookup returned real route reference data. No current storm was reported. A separate NOAA archive check exercised a storm with geometry.

An earlier run had failed on ISS position and prediction. A later successful primary observation took 3.065 seconds, longer than the previous three-second timeout. The revised server handler allows slower responses and bounds the total wait. With the primary tracker and CelesTrak deliberately unavailable, a real SatNOGS record produced a labelled orbit estimate. A comparison of 46 predictions from elements with matching epochs differed by at most 2.16 metres. This checks consistency between element formats. The comparison cannot measure error against an actual spacecraft position.

## Rendering and recovery

- An aircraft could disappear on the first two draws while its selection ring loaded. The selected silhouette now remains visible during the transition. The replay used previously captured reports. Separate tests loaded the actual aircraft model files and checked painted pixels.
- Delaying Atlas tile responses exposed a missing aircraft hover result. The map now resolves the target after painting the relevant tile. A location result retains its identity while geocoding finishes.
- A controlled WebKit test originally showed the wrong side of an imagery split after a drag, then stale colours on a date swap. It now paints the requested split and exchanges the dates without fetching tiles again. On reconnect, imagery and elevation recovered on the same canvas in both engines.
- When video kept advancing outside a moving HLS playlist, the player could remain over nine seconds behind the oldest listed segment. The controlled streams returned to the window for three successive readings in each engine. The tests also covered intentional rewind, **Go live**, paused feeds, and missing or frozen frame statistics.

[Targeted measurements and build IDs](targeted.json) · [Held aircraft](screens/held.jpg) · [Imagery comparison](screens/compare.jpg) · [ISS estimate](screens/orbit.jpg)
