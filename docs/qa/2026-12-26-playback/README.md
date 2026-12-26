# Playback and device checks · 26 December 2026

[Playback rules and controls](../../youtube-player.md) · [Map measurement method](../../map-performance.md) · [Earlier flight map checks](../2026-12-26-flight-map/README.md)

## What changed

Opening a wall with 16 saved YouTube sources used to request 16 players and try to start all of them. The new wall sends **zero YouTube embed requests on open**. Each player starts on request and can be stopped separately. A narrow panel keeps the original operator link available. Reconnecting requires fresh playback evidence. The user can explicitly choose another location after a provider failure.

**Try direct cameras** temporarily releases the saved wall's players. Each page loads one row of public streams. The active list is fixed for the duration of the preview so a catalogue refresh or a phone rotation cannot replace a camera during recording. The preview leaves camera IDs, order, custom sources, layout and rotation interval in browser storage unchanged. Only the chooser can replace the saved list with the default set. The original 16-source limit is unchanged.

## What the runner could verify

The local production build of [adf534f](https://github.com/TurboTwitch0/TurboWorld/commit/adf534fb361c5fcd798e243125cb5f807d9c2b2b) served `index-iptZLxjA.js`. TypeScript and the production build passed. All 322 Node tests passed. The catalogue contained 323,540 unique records, 486,321 aliases and 2,039 lookup buckets. The entry script grew from 133.73 to 134.15 kB compressed. The 4.58 kB compressed device-check script loads only on request.

The [YouTube checks](youtube.json) used official privacy-enhanced players before the final changes to direct-camera paging and native HLS. Playwright pressed Play on **each of the original 16 sources**. Both browsers sent all 16 requests and received 16 reports of playable live broadcasts. Neither browser verified advancing video for any of them. The wall reported **0 playing and 0 live**. Chromium reported tunnel failures on 29 distinct Googlevideo hosts. WebKit saw 403 responses on 28 and reported 121 page exceptions. Both external audits exited unsuccessfully. A separate HTTPS CONNECT request also received 403 before TLS. This environment cannot establish whether the same broadcasts decode on another network.

All [29 controlled iframe checks](protocol.json) passed in each engine. They cover identifier validation, window and origin checks, blocked playback, visible user starts, narrow tiles, inactive tiles, recorded material, a change of broadcast, interrupted playback, explicit retries and removal. These tests use controlled messages without media.

### Direct camera preview

The [direct camera evidence](direct.json) counts each source only after both its media time and displayed frame count advance. Each qualifying interval exceeds one second and five displayed frames. Signed media URLs, media files, local storage values and raw browser exception logs are excluded.

Chromium played all **16 of 16 direct HLS cameras** in eight pairs on the production build. While recording the WLNG studio, attempts to close the wall and change rows were blocked. Downloading the clip cleared the warning. The phone check switched to a single camera at 320 × 568, then [restored the original wall](restored-wall.png) without contacting YouTube.

**WebKit also passed all 16 direct cameras in a single isolated run** on the production build, with no page exceptions. Both final passes took 71.9 seconds each, including navigation and the saved-wall checks. The result establishes that those public sources worked during the test window. Availability can change at any time.

WebKit reached 15 of 16 in an earlier two-camera run when Witseoreum stalled. In the next run it reached 15 of 16 with Witseoreum playing and Tybee Island reporting access-control errors even after Retry. Both retained the original saved layout and camera settings. During initial testing, a four-tile preview caused offscreen suspensions, and a native player reporting a moving live edge was miscounted as finished. The final interface loads a single row. The test checks independent growth of the native seekable window and duration if an active native stream reports that it has ended.

These are different cameras from the 16 original YouTube embeds. Each run pages through individual sources. No test here claims 16 simultaneous decoders.

### Browser measurements

The [Chromium and WebKit checks](device.json) ran on the same Linux runner as other browser work. They measure the behavior of these builds under load. The viewports differ and these results should not be used to rank the browsers.

| Check | Chromium 156 | WebKit 26.5 | WebKit with native HLS enabled |
| --- | --- | --- | --- |
| Drawing buffer | 1062 × 497 | 352 × 488 | 352 × 488 |
| Cesium moving frames per second | 3.6 | 4.7 | 4.7 |
| Atlas moving frames per second | 23.6 | 49.1 | 33.8 |
| 1280 × 720 studio camera | 63 frames in 2.3 s | 61 frames in 2.0 s | 7 frames in 4.0 s |
| Media path | MediaSource | MediaSource | Native HLS |

Globe imagery was still loading when Chromium finished measuring. Both WebKit runs reported ready. Each test stopped the globe, checked cleanup, started again, ran both maps, checked video time and displayed frames, then verified unchanged local storage. The initial interface passed width checks at 320, 360, 390, 430, 844 landscape, 768, 1280 and 1920 pixels. No Apple device was attached to this runner.

With native HLS enabled, WPE sometimes reported an ended video while its clock moved from 12.99 to 16.02 seconds and its frame counter rose from 19 to 99. The device check now requires independent evidence of an advancing native window in this case. See the [native measurement](native.json) and [phone-sized result](native-results.png). The default playback recovery test and both background refresh tests passed. An earlier WebKit background run reported a reset in frame counters while the runner was busy. A repeat passed with the same assertions.

### Real devices

Open **Sources → Check map performance and video on this device**, or open `/?check=device` on a build containing this revision. The page makes no requests for camera playback until a check is started. Keep the page visible and let both maps finish moving. The camera measurement requires video frames and at least two seconds of advancing media. The optional YouTube control is separate. Its cross-origin player events cannot provide decoded frame counts to the page. The report stays local. Review the reported renderer name and platform before sharing.

The runner had no hardware graphics device or Apple browser. Its Linux WebKit reported “Apple GPU” even on software graphics, so this generic name stays unidentified. Native HLS in Linux WebKit and Safari on a physical Apple device are distinct checks. A native Apple result needs the actual Safari and device versions alongside the local measurements.

## Reproduction

Use the [browser environment setup](../2026-12-22/README.md#linux-browser-setup). Run the development server and preview in separate terminals. The examples below use local loopback ports.

```sh
npm test
npx tsc --noEmit
npm run build
node scripts/verify_catalog.js --lookup dist
npm run dev -- --host 127.0.0.1 --port 4192 --strictPort
npm run preview -- --host 127.0.0.1 --port 4191 --strictPort
```

Run browser checks sequentially when measuring performance. The direct and YouTube tests require operator access and remain separate.

```sh
python3 scripts/browser_suite.py device --preview http://127.0.0.1:4191
python3 scripts/browser_suite.py direct --preview http://127.0.0.1:4191
python3 scripts/browser_suite.py youtube --preview http://127.0.0.1:4191
python3 scripts/browser_suite.py youtube --webkit --preview http://127.0.0.1:4191
TURBOWORLD_TEST_URL=http://127.0.0.1:4192 python3 tests/youtube-player-check.py
TW_ENGINE=webkit TURBOWORLD_TEST_URL=http://127.0.0.1:4192 python3 tests/youtube-player-check.py
WEBKIT_GST_ENABLE_HLS_SUPPORT=1 TW_ENGINE=webkit TURBOWORLD_TEST_URL=http://127.0.0.1:4191 python3 tests/device-check.py
```
