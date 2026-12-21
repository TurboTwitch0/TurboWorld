# TurboWorld QA audit — 21 December 2026

Scope: full regression suite, live-provider checks, browser performance, repeated 3D/Atlas switching, and mobile/desktop viewports on `fix/webm-alpha-playback` (base `fbf5045`). No deployment was made. All browser runs used software rendering: Chromium 151.0.7922.34 with SwiftShader or Mesa llvmpipe, and WPE WebKit 26.5 (MiniBrowser 2.53.3/WebKit 26.5). No physical GPU was available.

## Changes made in this audit

- `src/immersive-workspace.css`: fit the 3D workspace navigation labels at 430 px and narrower with 11 px text and tighter spacing. Before the fix, at 390 px the "Cameras" label was 52 px wide in a 48.9 px button and touched "Sources"; after the fix it is 44.6 px wide with a 9.8 px gap. At 360 px the minimum gap increased from 3.7 px to 8.7 px. No label overflows its button at 320, 360, 390 or 430 px.
- `src/YouTubePlayer.tsx`, `docs/youtube-player.md`: error codes 101/150 now say "YouTube did not allow this stream to play here, or it is no longer available. Watch it on YouTube." The previous message blamed the operator, but YouTube returns code 150 for embedding restrictions, sign-in checks and unavailable streams. The controlled protocol test checks the new text.
- `src/ImmersiveGlobe.tsx`: keep one copy of Cesium's credit lightbox `<style>` in `<head>`. Cesium 1.147 appends an identical 1,879-byte style for every viewer and does not remove it on destroy. Before the fix, each 3D mount added one `<style>` and total DOM nodes grew from 637 to 647 over three cycles. After the fix, `creditStyles` stayed at 1 and DOM node counts stayed flat at 644 in 3D and 1467 in Atlas across three cycles (the 3D view gains seven stylesheet links once on first load).
- `tests/session-check.py`: keep the same growth thresholds (<40 MB and <40 listeners), but read the lowest of four forced-GC snapshots and start the leak comparison after the two-sample warm-up. The lowest reading suppresses transient post-GC counts (for example 508 → 595 and back to 508 with another GC). The warm-up excludes one detached old renderer tree that CDP counts until Blink sweeps it (about 967 nodes and 95 listeners). After warm-up, 3D stayed at 508 listeners and Atlas stayed between 596 and 645 across cycles. The test comment records the measurements.
- Environment-only fix (not committed): `/tmp/webkit-run.sh` was missing `GIO_EXTRA_MODULES`, which broke TLS in WPE WebKit. Adding `export GIO_EXTRA_MODULES=/tmp/pwroot/usr/lib/x86_64-linux-gnu/gio/modules` fixed HTTPS, video and MapLibre tiles. All WebKit failures in the first full-suite pass were caused by this wrapper problem.

## Commands and results

| Command | Result |
| --- | --- |
| `npm ci` | Exit 0. |
| `npx tsc --noEmit` | Exit 0 after all edits. |
| `npm test` | 290 of 290 tests passed after all edits. |
| `npm run build` | Exit 0 after all edits. |
| `node scripts/verify_catalog.js --lookup dist` | Exit 0: 323,540 records, 486,321 aliases, 2,039 buckets. See `catalog.json`. |
| `python3 scripts/verify_live.py` | Exit 0: 23 of 23 live checks passed at 16:24 UTC. See `live-checks.txt`. |
| `python3 scripts/browser_suite.py all --endurance` | 47 of 57 cases passed on `fbf5045` before the final edits. The 10 failures were rerun after the WebKit TLS wrapper fix and are listed below. Raw results: `suite-all-results.json`. |
| `python3 scripts/browser_suite.py youtube` | Exit 1: 0 of 16 real YouTube streams verified. Provider responses are listed below and in `youtube-diagnostic.json`. |
| `python3 scripts/compare_atlas.py --baseline http://127.0.0.1:4177` | Exit 0. Atlas RAF rate 19.57/s versus 10.84/s at `ab34461`; long-task time 9,432 ms versus 14,187 ms; sampled peak heap 53.33 MB versus 56.18 MB. Settled heap 20.03 MB versus 17.30 MB. See `compare-atlas.json`. |
| Final `session-check` after all edits | Exit 0: 12 round trips, 12 s dwell, 582.2 s, 0 errors and stable heap, DOM nodes, listener counts and GL contexts. See `session.json` and below. |

## Full-suite failures and dispositions

The first full-suite pass ran WebKit without the GIO TLS module. After fixing the wrapper, these cases passed when rerun:

| Case | Rerun result |
| --- | --- |
| `atlas-tiles-check:webkit` | Exit 0, 19.4 s |
| `globe-imagery-recovery-check` | Exit 0, 18.7 s |
| `safari-hosted-fallback-check` | Exit 0, 40.6 s |
| `globe-atlas-handoff-check` | Exit 0, 22.9 s |
| `tracking-visual-check` | Exit 0, 157.6 s |
| `mobile-workflows-check:webkit` | Exit 0, 100.8 s |
| `camera-wall-check:webkit` | Exit 0, 55.0 s. Recording is correctly disabled because this WebKit build has no `MediaRecorder` or `captureStream`. |

These cases still fail in this environment:

- `terrain-performance`: default Chromium SwiftShader does not settle the fixed viewport within 85 s (about 1 fps; 411 imagery and 40 terrain tiles, peak 869,394 indices). With `TURBOWORLD_CHROMIUM_GL=mesa` it passes in 56.1 s (settled): 401 imagery and 40 terrain tiles, peak 869,460 indices, render rate 1.4 fps. The largest draw is Cesium's 256 × 256 sky-atmosphere shell (393,216 indices), not a terrain tile; all 40 terrain tiles use the reduced 33 × 33 or 65 × 65 grids. This is a software-rendering speed limit, not a data failure. See `terrain-mesa.json` and `terrain-swiftshader.json`.
- `4k-rendering-check`: WebKit software rendering does verify the real 3840 × 2160 DPR2 drawing buffer, 757 aircraft icons, basemap ready and full terrain grid (`4k-rendering-desktop.json`). The following Places click times out waiting for a stable element in the 4K software WebKit view; the full-suite attempt timed out earlier while waiting for the globe to settle. No application error was logged. See `screens/4k-desktop-buffer-3840x2160.jpg` and `screens/4k-places-click-timeout.jpg`.
- `session-check`: fixed measurement noise; see below.

## Endurance session (3D ↔ Atlas switching)

Final run (`session.json`): 12 round trips with a 12 s dwell (582.2 s total). It recorded 0 page errors, 0 console errors, 0 failed requests, 0 blob workers, 0 HLS resources and no video/audio element, error panel or inactive view container. 3D JS heap went from 43.2 MB to 44.2 MB, DOM nodes stayed constant at 3,023 (641 connected), GL contexts stayed at 1 connected / 0 active detached, and listeners were 508 → 508 (+0 after warm-up). Atlas JS heap was 43.7 MB → 43.7 MB, DOM nodes stayed constant at 4,315 (1,467 connected), GL contexts stayed at 1 connected / 0 active detached, and listeners were 611 → 622 (+11 after warm-up, limit <40).

The earlier full-suite endurance run (12 round trips, 24 s dwell, 1,044.9 s, 25 samples, on `fbf5045`) had stable heap, DOM nodes, GL contexts and zero errors, but failed only on `jsEventListeners` because raw post-GC snapshots transiently included one detached renderer tree (3D spikes to 595-597, Atlas up to 861). A diagnostic with an extra GC returned 3D from 595 to 508 listeners, showing that the spike was pending collection, not a growing live leak. Connected-listener instrumentation stayed at 206 in 3D and 230 in Atlas across cycles. The test now uses the lowest of four GC-settled readings, starts the comparison after the two-sample warm-up, and keeps the same <40 MB and <40-listener thresholds.

## Cameras and providers

- Chromium provider audit (`camera-provider-audit-chromium.json`): 39 of 39 sources verified, 0 page errors. 17 had advancing frames (12 HLS, 4 embeds, 1 clip) and 22 were snapshots. Caltrans HLS, TfL clip and Angelcam embeds advanced; Camps Bay and Portillo IPCamLive embeds advanced. No 403 responses occurred in this run.
- WebKit provider audit (`camera-provider-audit-webkit.json`): 37 of 39 verified, 0 page errors. 15 had advancing frames (12 HLS, 2 embeds, 1 clip) and 22 were snapshots. The two unverified entries are the IPCamLive embeds (`live-camps-bay-beach`, `live-portillo-laguna-del-inca`).
- IPCamLive in WPE WebKit (`ipcam-webkit.json`): the official player loads its poster and HLS stream URL, then remains on "BUFFERING" with `readyState` 0, `currentTime` 0 and `videoWidth` 0. Adding `mute=1` does not change the result. Both streams advance in Chromium. This is a WPE WebKit media limitation, not an app markup defect. See `screens/ipcam-webkit-camps-buffering.jpg`.
- YouTube real playback: 0 of 16 streams had advancing video. Per-frame text from the official embeds (`youtube-diagnostic.json`):
  - 11 streams showed "Sign in to confirm you're not a bot": Sydney, Auckland, Knysna, Naledi Dam, Vancouver, Toronto, Nazaré, Ol Donyo, Kalahari, Shibuya, Fort Myers.
  - 3 showed "This live stream recording is not available": Airlie Beach, Buenos Aires, Koh Samui.
  - 1 showed "Video unavailable": Natal Panorama.
  - 1 showed "Video has been removed by the uploader": Funchal.
  - The app showed `Stream unavailable` for all 16 and never claimed live. Provider restrictions were not bypassed. The controlled iframe protocol test passes in Chromium and WebKit after the wording change (see `youtube-protocol/chromium.json` and `youtube-protocol/webkit.json`).

## Mobile, desktop and interaction checks

The full suite passed `responsive-layout-check`, `responsive-layout-check:webkit`, `mobile-workflows-check`, `mobile-workflows-check:webkit`, `workspace-actions-check`, `atlas-interactions-check`, `map-motion-proof`, `map-performance`, `flight-cadence-check`, `aircraft-density-check`, `camera-recording-check`, `camera-playback-recovery-check`, `camera-refresh-check`, `visibility-polling-check`, and the three `accessibility-browser-check` viewports (phone, landscape, desktop, 0 axe violations). `globe-tools-check` passed all sections (the earlier timeout did not recur). WebKit cannot run local camera recording in this environment; Chromium passes recording and decoded clip playback. Aircraft rendering, headings and movement were covered by `live-flight-ui-check`, `flight-cadence-check`, `map-motion-proof`, `tracking-visual-check` and the 757-icon 4K snapshot.

Screenshots of the navigation fix at 320, 360, 390 and 430 px are in `screens/nav-320-after.png`, `nav-360-after.png`, `nav-390-before.png`, `nav-390-after.png`, `nav-430-after.png` and `nav-webkit-390-after.png`.

## Evidence index

- `suite-all-results.json`, `reruns.json`, `catalog.json`, `live-checks.txt`, `release-rerun.json` (fresh final recording, build and smoke reruns)
- `compare-atlas.json`, `terrain-mesa.json`, `terrain-swiftshader.json`
- `camera-provider-audit-chromium.json`, `camera-provider-audit-webkit.json`
- `youtube-wall.json`, `youtube-diagnostic.json`, `youtube-protocol/chromium.json`, `youtube-protocol/webkit.json`
- `ipcam-webkit.json`, `4k-rendering-desktop.json`
- `session.json` (final endurance run), `screens/`
