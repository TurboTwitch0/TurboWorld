# Camera recovery and WebKit verification

27 December 2026, UTC. This follow-up started from [the Freebuff review](https://github.com/TurboTwitch0/TurboWorld/commit/0ca8ac782459b32d7205ee2ea0cf50ec93927312), 15 commits ahead of `885a23d`. The [review report](consolidated.md) describes its own environment. The tests ran on a fresh checkout of the public repository. The [camera recovery patch](https://github.com/TurboTwitch0/TurboWorld/commit/54919ad6a6e388d081e2563a97a7716696adff62) includes the complete review. A [follow-up commit](https://github.com/TurboTwitch0/TurboWorld/commit/24523b0185697978dccb4d5526f3cb7204f55bea) updates the English Bay camera and playback checks. At the time of the comparison the review was 57 commits ahead of `main` (`a5f88fe`). The public site served `index-D3WtwVVJ.js` when checked. No production deployment was made.

## Results at a glance

- The final build passed 325 Node tests and the two controlled outage tests. All 16 official YouTube players advanced individually. The full wall of 16 embeds did not pass on this machine.
- The earlier camera recovery build played all 16 direct cameras across eight pages in Chromium and WebKit 26.5 with native HLS enabled. WebKit 27.2 with MediaSource played 14.
- Atlas passed the live heading test in WebKit. The default 3D run timed out twice. The flight model, route, recording and mixed wall results below belong to the indicated builds.
- See the [machine-readable results](camera-recovery.json) for frame counts, measurements and failed runs.

## What changed

- A Caltrans entry can be marked available while the HLS playlist returns an error. A snapshot keeps its own label and original location. In **Try direct cameras**, a failed stream or snapshot can now offer **Try another camera** with the closest unused operator camera's name and distance. Only a deliberate choice replaces the tile. The original same-location controls remain available.
- Selection uses the current Caltrans feed, separate from custom cameras. It checks the district, operator host, media type and coordinates. It skips all previously tried cameras, other pages and aliases of the same playlist. No hidden source is probed. The wall still opens at most two previews on desktop and one on phones. Switching is locked during recording. Returning discards replacements and preserves the saved wall.
- On mobile WebKit, opening the workspace and immediately choosing Camera wall could leave Extensions selected. Three instrumented runs logged both input and change with value `cameras`, followed by focus moving to the close button and the selector reverting. A second choice worked in each run. The dialog now initializes the selected tab and focus before paint. The 320×568 regression uses the first choice and checks keyboard focus on the replacement, an exhausted catalogue, saved settings and an imported ID collision.

## Reproduction

The backup runner had one CPU, about 1 GiB of RAM, temporary swap and no hardware GPU. Unless a row specifies otherwise, the tests used Node 24.22.1, Debian 13, Python 3.13, Playwright 1.66.1, Chromium 161 with ANGLE Mesa llvmpipe, headless WPE WebKit 27.2 and FFmpeg 7.1.5. Locally extracted Mesa, EGL, GLES, GIO TLS and GStreamer plugins enabled both browsers. See the [WPE setup](../2026-12-22/README.md#linux-browser-setup). Both engines returned HTTP 200 over HTTPS with normal certificate checking. Linux WebKit cannot certify standalone iPhone Safari.

```sh
npm ci
git diff --check
npx tsc --noEmit
npm test
npm run build
node scripts/verify_catalog.js --lookup dist
npm run preview -- --host 127.0.0.1 --port 4191 --strictPort
```

With the preview running, use a second terminal. Run GPU-heavy checks one at a time.

```sh
export TURBOWORLD_TEST_URL=http://127.0.0.1:4191
python3 scripts/verify_live.py
python3 tests/direct-camera-recovery-check.py
TW_ENGINE=webkit python3 tests/direct-camera-recovery-check.py
python3 scripts/browser_suite.py direct
python3 scripts/browser_suite.py direct --webkit
python3 scripts/browser_suite.py youtube
python3 tests/youtube-individual-audit.py
```

## Review build · `index-BFE8fXhb.js`

- TypeScript, diff checks and production build passed. Node reported 322 passes. The catalogue audit counted 323,540 records, 486,321 aliases and 2,039 buckets.
- Chromium and WebKit passed `rotorcraft-check`. Both loaded the helicopter and airliner GLBs over HTTP 200, switched N136KY → AAY869 → N136KY and recorded the model path on each selection. These were archived reports. The [Chromium image](screens/mesa-aircraft.jpg) captures the airliner while terrain tiles were loading.
- WebKit passed `globe-route-check`. The HKG–JFK great-circle reference remained marked unconfirmed. Both endpoint labels and the selected marker were visible at [320×568](screens/webkit-compact-route.jpg), 390×844 and [844×390](screens/webkit-landscape-route.jpg). The measured bend was 35.9, 44.9 and 57.4 CSS pixels respectively. Escape restored the same aircraft, Follow and the prior terrain. A failed update returned to the exact last report.
- WebKit passed `safari-hosted-fallback-check`. Eight simulated missing local API replies triggered eight real hosted feeds. WebKit also passed `safari-flight-check`. Of 816 common aircraft, 777 changed reported coordinates. A rendered marker moved 0.52 px between unchanged observations. Switching to London returned 499 real reports from adsb.fi. Neither test reported a page error.
- The WebKit density check timed out at the original 90 s globe settle condition, before it scored any icons. The screenshot showed imagery and markers. The run listed 674 moving reports, no page errors and no tile HTTP errors. This attempt did not measure headings.

## Operator evidence and first patch · `index-DMJR74bl.js`

At 20:27 the California API returned 1,666 entries. Of 12 preferred playlists, 11 returned HLS manifests and `caltrans-4-204` returned 404. Two subsequent checks still got 404 there, while the six initial Caltrans streams advanced their sequence numbers. Both feeds that failed in the review returned playlists during these checks. The app retains those locations and makes no permanent assumptions about availability.

- All 24 checks in `scripts/verify_live.py` passed at 20:40:01. The checks included real ADS-B reports and lookup, ISS and orbital data, vessels, radar, forecasts, the two camera regions, country data and independent Open-Meteo, NOAA and World Bank comparisons.
- The unchanged Chromium direct test passed 16/16 across eight pages with no replacements or retries, preserved the saved wall and verified recording protection. At `caltrans-3-1`, presented frames rose from 9 to 30 over 0.6–2.2 s. At [`caltrans-3-209`](screens/caltrans-live-pair.jpg), they rose from 6 to 24 over 0.4–2.0 s. These are direct HLS streams, distinct from the separately hosted YouTube wall.
- The controlled recovery check passed in Chromium and exposed the mobile WebKit selection race above. The desktop WebKit direct test stopped at the five-second dialog assertion, before any playback check.

## Dialog fix · `index-B6ChuQV6.js`

Both Chromium and WebKit passed the controlled recovery test on a 320×568 viewport. The [WebKit screenshot](screens/webkit-camera-alternative.jpg) shows an intentionally generated test still after a forced 404. The test verifies explicit switching without issuing a request for the alternate before selection. The replacement's own snapshot is also forced to fail. The player reports that failure and offers no exhausted or duplicate choice.

Additional checks on this build used real videos and inspected the downloaded files.

| Check | Observation |
| --- | --- |
| `camera-recording-check:phone` | Passed at 320×568. [Atlas](screens/phone-recording-atlas.jpg) recorded 55 decoded frames and [3D](screens/phone-recording-3d.jpg) recorded 31 at 1280×720. Both files played through in Chromium and WebKit. The picture and stop control stayed visible, and the recording lock protected the workspace during export. |
| `director-edit-record-check` | Passed capture, rename, reframe, duration, reorder, export, rejection of an invalid import, restore and reload. Both browsers played and sought within the 8.08 s VP8 recording. The 19 frames at 1418×1080 demonstrate compatibility, with a low frame rate on this machine. |
| `camera-wall-check` | The 2.619 s wall recording played through in both engines. The custom save rollback, rotation, persistence and deletion checks passed. The script then timed out loading the South Pole snapshot. Independent HTTPS requests retrieved both NOAA images with HTTP 200. Both JPEGs decoded, at 1920×1080 and 1280×960. |

Desktop WebKit again timed out waiting for the workspace dialog before playing a direct camera. The loader was still visible at the standard five-second assertion. A separate timing probe showed the browser first requesting the Extensions module after the user selected a tool.

## Loading on menu open · `index-Rz8SExG-.js`

The direct preview recovery check passed in both engines. The original Chromium direct test again verified all 16 initial streams without retries, with the recording guard active and the saved wall unchanged. South Lake Tahoe advanced from 9 to 27 frames, Sacramento from 11 to 27.

The first loading change requested the Extensions module as soon as Tools opened. Desktop WebKit still timed out at the dialog assertion. In a separate 1440×1200 probe the module finished loading 653 ms before the menu item was chosen, but the dialog appeared 5,170 ms after that click. The previous build measured 2,497 ms in the same probe. These are single observations with variable rendering load, so the early download alone did not establish an improvement.

In the repeat of `camera-wall-check`, an extra listener recorded response times without altering any requests, tests or timeouts. This run passed. NOAA returned HTTP 200 for the South Pole snapshot. The wall showed 13 actual images and three independent HLS players with moving frames. It rejected a seventeenth source, accepted a new source after a deletion and released the players on exit.

## Workspace and playback · `index-BruTChDz.js`

When the user opens Tools with a pointer or the arrow keys, the app now prepares the dialog for the next selection. A resolved module can render on that click. Direct entry points keep their lazy loader. This keeps the workspace out of the initial bundle.

- `git diff --cached --check`, `npx tsc --noEmit`, `npm test` (325 passed, zero skipped), `npm run build` and the catalogue audit passed. The build contains 237,174 places and 86,366 airfields. The entry grew from 134.15 to 134.24 kB gzip. The separate Extensions chunk is 17.07 kB gzip.
- The existing 1440×1200 WebKit direct preview check passed the original five-second dialog assertion and reached playback with the original 16 sources. The earlier failures are retained in the [per-build results and frame counts](camera-recovery.json).

- The final timing probe observed Tools at 2,954 ms, the menu selection at 3,837 ms and dialog insertion at 4,483 ms. That is 646 ms from selection to insertion on this run. This figure measures a local browser and one selection, with noise from software rendering. It does not measure network latency on a phone.
- The controlled camera test passed at 320×568 in both WebKit (6.9 s) and Chromium (9.2 s).

### Operator playback

The test loads two cameras per page across eight pages. It counts a stream only when playback time increases by over one second and the displayed frame counter by more than five. It checks the original camera IDs and never clicks **Try another camera** to increase the count.

- **WebKit 27.2 with MediaSource** verified 14/16. The test exited 1. Witseoreum stalled even with a retry. The other exception, `caltrans-3-1`, showed an image and reached 50 frames, but the final sample was still connecting. Neither counted. There were no recorded HTTP failures or page errors and the saved wall was intact. A later direct request showed the Witseoreum playlist advancing from sequence 279414 to 279418 in eight seconds. A playlist alone cannot demonstrate playback.
- At [Pioneer Trail in WebKit](screens/webkit-caltrans-pair.jpg) the counter rose from 3 to 20 but the early image is mostly gray. [Chromium](screens/caltrans-live-pair.jpg) captured a clear picture at the same location in an earlier run. A separate FFprobe inspection at 21:02 UTC found a keyframe at the first video packet in all three then-current segments for each of `caltrans-3-1` and `caltrans-3-209`. Those were later segments. Frame counts alone cannot certify picture quality.

- **Chromium 161** passed the original test in 80.9 s with 16/16 advancing, no retries, recording protection and the original saved layout restored. The [Chromium recheck](screens/final-chromium-pair.jpg) again showed the road at Pioneer Trail. Its frame count rose from 6 to 26. Sacramento rose from 6 to 30.
- **WebKit 26.5 with native HLS enabled** used Playwright 1.62.0 and `WEBKIT_GST_ENABLE_HLS_SUPPORT=1`. It verified 10/16 on the original test. For the other six, the first sample had zero duration and no seekable range. Later samples contained 269 to 1,480 displayed frames, with WebKit reporting both playback and `ended` at the live edge. With no initial seekable end, the script could never demonstrate growth against that baseline.

### Test correction for native video

The real camera test now starts a new measurement on a change of transport or when the previous native sample had no usable window at the reported end. That sample cannot itself pass. A later measurement must show both duration and seekable end increasing by more than one second and both within 0.75 s of the playing edge. Playback time and frame growth, status, maximum wait and the sixteen original IDs remain mandatory.

A separate local comparison of 15 sample sequences included an empty first range followed by two growing windows, frozen durations, a fixed seekable end, a paused stream, two different transports, exactly five frames of growth and snapshot status. All produced their expected outcomes. The uncorrected code missed the first positive case and accepted a cross-transport comparison. Reproduce the full provider check with the original WPE installation after building the app.

```sh
WEBKIT_GST_ENABLE_HLS_SUPPORT=1 TW_ENGINE=webkit python3 tests/direct-camera-preview-check.py
```

On the same production build the WebKit 26.5 recheck passed all 16 original IDs across eight pages in 174.8 seconds. Twelve used the direct video transport and four used MediaSource. No manual retry, replacement or page exception occurred. The saved wall stayed intact. [Pioneer Trail](screens/native-road-pair.jpg) showed a clear image, with 11 → 27 displayed frames. Sacramento advanced from 12 to 33 frames. The app used **Video playback** when the stream was moving but a live designation was still unconfirmed. This test correction only affects native sampling. It does not explain the separate MediaSource failures in WebKit 27.2.

### YouTube

The original `youtube-wall-audit` in Chromium attempted all 16 official embeds. All 16 advertised playable live broadcasts in metadata. Only Fort Myers Beach showed qualifying movement during sampling, from 586 to 1,202 displayed frames over 20.36 seconds of video. The Funchal sample remained at 1,057 frames. Fourteen players reported YouTube error 5, including Fort Myers. By the final reading the wall had no active players and claimed zero live. The test exited 1. It recorded no failed HTTP requests or page exceptions. This run does not identify a specific network block or prove 16 concurrent streams.

The new opt-in [individual audit](../../../tests/youtube-individual-audit.py) kept the same 16 saved IDs. It opened the wall for each camera, requested playback of only that embed, measured video time and presented frames, closed the dialog and checked the player was released. [Sydney](screens/youtube-sydney.jpg) and 14 other cameras advanced. The only exception was [Vancouver](screens/english-bay-offline.jpg). The script exited 1 and preserved the saved IDs.

At 21:23 UTC YouTube returned `LIVE_STREAM_OFFLINE` for the [original English Bay video](https://www.youtube.com/watch?v=3wksap3cIDo) even though it still advertised live content. [Bluemist's channel](https://www.youtube.com/@BluemistDesign/live) identified [another English Bay broadcast](https://www.youtube.com/watch?v=cxXPrNQBy2o) with the same channel ID and player status OK. The next build updates only that source in the application. The camera ID, location and saved references are unchanged. Runtime checks decide whether to show a live label.

### Flight map cross-checks on `index-BruTChDz.js`

- Chromium at 1280×860 displayed [Follow in the route overview](screens/desktop-route-follow.jpg). The test used the archived CPA840 HKG–JFK report. The first ad hoc probe waited for the mobile camera height and timed out. The desktop probe then checked the visible aircraft ID and bounds, route text, route control focus, camera mode and terrain. The 87×44 px Follow button was visible and enabled. Clicking it closed the overview, restored Follow and kept CPA840 selected with no page error. A further run waited for the satellite tiles to finish loading and confirmed the same behavior. The existing mobile assertions were unchanged.
- The [Atlas check in WebKit 27.2](screens/webkit-atlas-aircraft.jpg) found 1, 14 and 54 aircraft silhouettes at zoom 2.5, 4.5 and 6.5 around New York. All three pixel counts matched the visible marker count. The median heading error was 1.19° across 38 matches. All 380 tile responses completed. The test used a live scan with 666 moving reports at selection time.
- A second Adaptive 3D run on WebKit 26.5 received 667 moving reports and reached the same 90 s globe settlement timeout as 27.2. Neither run reached the silhouette scorer. A separate WebKit 27.2 run at 1440×1000 set the persisted quality preference to Speed and logged the render state. Detailed imagery was ready in the 34 s sample. At regional zoom the globe reported 20 aircraft. The [first capture](screens/speed-regional.jpg) visibly showed dim silhouettes but the original color filter returned zero. The same filter found 20 components in the [failure screenshot](screens/speed-diagnostic.jpg) moments later. The code uses reduced opacity for stale reports. This is consistent with a timing issue, but the test did not record the age of every marker at capture. This run failed. The pixel threshold remains unchanged.

## English Bay update · `index-Zpb6cAQT.js`

The Git diff check, TypeScript, all 325 Node tests, the production build and the catalogue audit passed. The application entry was 412.03 kB before compression and 134.30 kB gzip. The controlled camera recovery check passed again in WebKit and Chromium. The only application change since `index-BruTChDz.js` is the Vancouver camera entry and its source metadata.

The individual audit passed in 180.9 seconds. **16/16** embeds showed advancing video and 16 displayed a confirmed live label. Shibuya Crossing advanced from 32 to 70 displayed frames. [Vancouver after the update](screens/english-bay-restored.jpg) advanced from 51 to 78 displayed frames in 1.29 seconds of video. This test kept one embed mounted at a time. The complete wall test above used a different load and the previous broadcast. Sixteen simultaneous players remain unverified.

### Additional 3D check on the final build

A separate 1440×1000 WebKit 27.2 diagnostic used Speed and 576 moving New York reports at scan selection. It followed the same zoom sequence, globe settlement condition, pixel filters and heading assertions in `aircraft-density-check.py`. At each level, after the map settled, it also waited for the next completed flights request, checked its HTTP status and required a subsequent frame with the basemap ready and tiles loaded. No screenshot was chosen by its score. An initial instrumentation error stopped the probe before opening the map. The corrected probe ran to completion.

The screenshots contained 4, 22 and [74 silhouettes](screens/webkit-3d-near.jpg) at wide, regional and near zoom. The corresponding earlier DOM reads were 6, 21 and 74. Reports and the painted frame can change between those measurements. The median heading error across 65 unambiguous matches was 1.7°. There were no page or tile errors. This supports a timing explanation for the earlier color mismatch. The standard Adaptive timeouts remain unresolved.

## Limits

These checks focused on gaps in the review. The full matrix and endurance run were not repeated on this patch. Tests that exercised the unchanged flight models and live ADS-B feed ran on the review build identified above. The browser tests used CPU rendering. There are no measurements from a physical GPU or standalone iPhone Safari. Earlier iPhone captures came from an in-app browser on a different build. Public operators control their own stream uptime and embed permissions. The patch changes neither production settings nor the canonical domain.
