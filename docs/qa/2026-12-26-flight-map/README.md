# Flight map review · 26 December 2026

[Use the flight map](../../../README.md#track-a-flight) · [Reproduce the checks](../../../design-qa.md) · [Performance](../../map-performance.md) · [Release status](../../deployment.md)

**Scope.** This follow-up covers the WebKit failures, the disputed wide-view aircraft screenshot and recorded-file playback. It also records the flight changes already in progress at handoff. The [ten Freebuff prompts](../../freebuff-flight-handoff.md) describe the separate Chromium and release review. These runs used local previews. The public site has a different build.

## Route correction

[Source `fcc3e66`](https://github.com/TurboTwitch0/TurboWorld/commit/fcc3e6631b7bfc5c97c4ac5ce1f894ce879aca7f) produced `index-DbIGhJ-O.js`. The [build and focused checks](route-build.json) record a clean TypeScript run, 319 passing Node tests, a 15.35-second Vite build and 323,540 verified catalogue records. The matrix ran before this correction. Targeted retests on the corrected build cleared all three first-run failures. See the [route test](../../../tests/globe-route-check.py) and [recording checks](../../../tests/recording-playback.py). The application source is unchanged since the build.

- In WebKit, the HKG–JFK reference kept both labels and the aircraft in view at 390×844, 320×568 and 844×390. Escape restored the same flight and the same terrain grid it had in Follow. Adaptive restored reduced terrain when it had already switched during Follow. The immediate and repeated openings started with the full grid and restored it. Detail always returned to full terrain. The outage check returned the marker to the actual reported coordinates.
- The corrected build passed the delayed-label test in Atlas, the 3D navigation test and the 320×568 camera recording workflow. Each new phone recording played and sought in both Chromium and WebKit.
- [Follow performance](../../map-performance.md#webkit-follow-at-19201080) rose from 1.42 to 2.41 fps in a 1920×1080 WebKit replay on Mesa software rendering. This remains slow. The comparison retains the full drawing buffer.

## WebKit matrix before the route correction

[Source `4bb8db8`](https://github.com/TurboTwitch0/TurboWorld/commit/4bb8db898a04d646162b25dcddd0c29c0680e86b) produced `index-y0JjkovO.js`. The [build and catalogue checks](verified-build.json) recorded a clean TypeScript run, 319 passing Node tests, a 15.55-second Vite build and 323,540 records with 486,321 aliases in 2,039 buckets.

The [first run of all 27 WebKit cases](verified-webkit.json) on this build passed 24 cases and exited with three failures. It includes production previews, development fixtures and cross-browser playback. The [targeted retests](retests.json) preserve the initial failures separately. The separate public YouTube wall test is described under [camera providers](#live-camera-providers).

- Both 4K checks rendered 3840×2160 with the full terrain grid. The hosted fallback verified eight real responses, including 244 aircraft.
- The [wide Atlas screenshot](verified-atlas-wide.png) shows a 21×21 aircraft centred near (576, 524) in the map, with 123 connected pixels. Zooming in revealed 1, 11 and 44 silhouettes in Atlas and 4, 17 and 52 on the globe. Median direction errors were 1.15° across 46 Atlas measurements and 1.63° across 57 globe measurements.
- All 34 measured states across eight sizes passed the layout checks. WebKit reported two entry-script preload warnings and 125 cancelled Esri tile requests across the Atlas views, with no recorded HTTP errors. Some 3D captures still showed low-detail imagery immediately after selection. See [imagery timing](#resolution-and-imagery) for a separate check after the camera moved.
- Tapping the painted aircraft selected the matching transponder ID. Folding the report freed 142 pixels of vertical space without ending Follow. Tapping the WLNG marker opened the same playing camera in both views.
- The new downloaded Director clip decoded to 64 VP8 frames at 1418×1080. Chromium and WebKit both played through 8.164 seconds and completed the seek to 4.082 seconds.
- The final provider audit verified all 39 non-YouTube sources. Twelve HLS feeds, four embedded players and one recorded clip advanced. Twenty-two snapshots decoded. The Durban player advanced from 5 to 36 frames. Earlier attempts stalled, so the result is specific to this run.

### First failures and targeted retests

1. The Atlas test checked for pending labels 700 ms after zoom, before any new reference request arrived. Holding 16 base tiles reproduced that condition. The revised check still samples at 700 ms, then measures the screen while an actual reference request waits. It caught 20,718 oversized lettering pixels on `da5483b`. The current build passed with normal and delayed requests. In the latter run, the first reference request arrived after 3.104 seconds.
2. On Adaptive, the trace showed full terrain immediately before opening the HKG–JFK reference, the WGS84 ellipsoid during the overview and reduced terrain after Escape. The same trace in Detail restored full terrain. The globe now excludes the whole-Earth overview from terrain performance measurements. If the optional terrain module finishes loading during the overview, it waits for fresh evidence of slow local frames. On the next run, the grid changed from full to reduced during Follow, before the route opened. Escape correctly returned to reduced. The startup comparison failed again. The revised test now checks for that specific Adaptive transition and requires the exact grid from immediately before the route opened. It separately verifies that Detail restores the full grid.
3. The first 200 ms timer sample in Chromium arrived at playback time 0.901 s on a 1.730 s 3D phone clip. The first video packet was at 0.028 s. The unchanged test replayed the same bytes in both browsers, decoded 52 frames each, reached the end and passed a midpoint seek. The [updated playback check](../../../tests/recording-playback.py) samples the playing event and first presented video frame in addition to periodic timing. All seven original downloads passed in both engines. The first presented frame in each replay matched the first video packet. The entire 320×568 phone recording workflow also passed on a new pair of recordings.

## Earlier runs and fixes

The [earlier build log summary](build.json) records the source commits, asset sizes and catalogue counts. Both `dca569a` and the route fix `da5483b` passed TypeScript, 314 Node tests, the Vite production build and the catalogue audit. The generated index has 323,540 unique records, 486,321 aliases and 2,039 buckets.

The [first focused run](focused-results.json) passed 25 of 26 cases on `dca569a` with `index-D9gOI2iT.js`. It combines Chromium density measurements, WebKit workflows, recordings that play in both engines and media fixtures on the development server. The independent [route correction](route-fix.json) ran on `da5483b` with `index-DoLoAKMh.js`. The failed case was the independent camera provider check. The WebKit screenshots also revealed two defects in passing map tests. The sections below distinguish the builds and subsequent checks.

### A missing half of the map on WebKit

A Pacific reference crossing the date line showed the correct curve and both labels, but half of the background stayed dark after a resize. The server supplied both tiles. The renderer reported both as loaded and idle. Five seconds later the problem remained. Requesting one redraw restored both halves without requesting new imagery.

The fixed route schedules one redraw after the fit settles and cancels the callback on cleanup. The [browser regression](../../../tests/flight-navigation-check.py) now checks the pixels of the basemap in two clear 31×38 areas once tile requests finish. Previously only 190 of 1,178 pixels in the western sample showed the basemap. The new build passed with all 1,178 pixels in both samples at 320×568 and 844×390. The existing checks for arc shape, repeated lines, label placement, heading and unobstructed selection still run.

| Earlier WebKit capture | Corrected WebKit capture |
| --- | --- |
| <img src="webkit-before-320.png" alt="Blank map west of the date line under the Hong Kong label" width="260"> | <img src="webkit-date-line-320.png" alt="Complete map and Hong Kong to New York reference on a phone" width="260"> |

[Landscape route](webkit-date-line-844.png) · [Transatlantic route](webkit-route.png) · [3D airport pair](webkit-globe-route.png). These three views replay received aircraft reports.

### Oversized labels during flight selection

At 1920×1080, selecting JBU1371 zoomed into New York before the new raster lettering arrived. For roughly two seconds, regional names covered the selected plane. The [controlled test](../../../tests/atlas-label-zoom-check.py) selects SWA1677 and holds only the next set of reference tiles. The base tiles and plane updates continue.

After a jump of more than one zoom level, Atlas fades the old lettering and restores it once MapLibre has drawn a frame with the destination tiles loaded. In the [same map crop](webkit-labels.json), the number of bright neutral pixels while waiting fell from 20,718 to zero. Both builds had 1,618 after loading. The 1,089 aircraft-coloured pixels were present throughout the zoom comparison.

| Prior zoom labels | During the delay | Labels restored |
| --- | --- | --- |
| [![Oversized labels over the aircraft](labels-before-loading.jpg)](labels-before-loading.jpg) | [![Aircraft and coastline during tile loading](labels-after-loading.jpg)](labels-after-loading.jpg) | [![Aircraft with local place names](labels-after-settled.jpg)](labels-after-settled.jpg) |

### Live aircraft and real rendering

- [WebKit live scan](webkit-live.json) connected all eight feeds. Of 333 aircraft present in two New York responses, 306 changed coordinates. The London request then returned 40 live aircraft. A rendered aircraft moved 2.15 pixels over 412 ms with the same source timestamp. This last measurement checks smooth display motion only.
- [Chromium density](chromium-density.json) used real reports. The [wide Atlas viewport](atlas-wide.png) showed a single 21×21 aircraft near (594, 535) with 123 qualifying connected pixels. No controls or sidebar icons were counted. The original screenshot that returned zero was unavailable. Its cause remains unknown.
- [WebKit navigation](webkit-replays.json) covers wheel anchoring, keyboard input, camera transitions, lost updates, reduced motion, parked aircraft and the helicopter. The independent [fresh WebKit route run](route-fix.json) includes the bearing readout and corrected basemap comparison.
- [WebKit workflows](webkit-workflows.json) include the 3D to Atlas round trip for a flight and a live camera, imagery recovery and hosted fallback. In the fallback case the local test server deliberately returned HTML for API paths. All eight requests to the actual hosted API returned HTTP 200, including a flight scan with 328 reports.

| Renderer | Wide, regional and close aircraft silhouettes | Headings compared | Median absolute error |
| --- | ---: | ---: | ---: |
| Chromium 3D | 5, 20, 65 | 75 | 1.49° |
| Chromium Atlas | 1, 10, 54 | 51 | 0.95° |
| WebKit 3D | 3, 15, 55 | 60 | 1.46° |
| WebKit Atlas | 1, 11, 50 | 48 | 0.72° |

These [WebKit silhouette checks](webkit-density.json) used an earlier live New York scan. The first attempt exited successfully but logged two exceptions as a response callback tried to read the body after a page closed. The test now stores the latest completed request for each page, reads the body synchronously before taking a screenshot and requires a fresh source response. The repeat completed 373 Atlas tile requests with zero tile failures and no callback exceptions. The numbers above count visible silhouettes. They can be lower than the internal number of aircraft shown.

[Selected model and fallback checks](tracking-webkit.json) deliberately returned a 503 for the jet asset, verified the painted fallback, and then loaded the real asset. Follow uses a rear-quarter camera so the wings and tail are visible. Cockpit points along the reported bearing.

| WebKit Follow | Cockpit | Missing model, report expanded |
| --- | --- | --- |
| <img src="webkit-follow.png" alt="Follow view of DAL683" width="240"> | <img src="webkit-cockpit.png" alt="DAL683 from the forward view" width="240"> | <img src="webkit-expanded.png" alt="Fallback silhouette of UAL1321 above expanded report" width="240"> |

[Stationary aircraft](webkit-parked.png) · [Landscape on the ground](webkit-parked-landscape.png) · [Rotorcraft](webkit-rotorcraft.png). The last three images use controlled replays. N978NN appeared outside the visible area before the 3D ground fix. Its new position remains above the phone sheet when expanded. Ground reports with missing direction use a nondirectional marker.

### Mobile and desktop layout

The [WebKit layout checks](webkit-workflows.json) covered 34 states across 320×568, 360×800, 390×844, 430×932, 844×390, 768×1024, 1280×860 and 1920×1080. Each size included both maps with and without a selection. At 320×568, two additional states opened the radar and tested Follow. All measured states had zero horizontal overflow, no detected control overlaps and no page errors. The layout checks measure geometry. The date-line image check above independently measures what actually appeared behind the overlays.

### Resolution and imagery

The desktop test measured a 3840×2160 drawing buffer, selected downtown New York in Places and verified a detailed tile at the new centre. The mean channel difference inside the central crop was 58.17. The 390×844 WebKit context with device scale 3 produced a 1170×2532 buffer. The images below are scaled previews. See [WebKit workflows](webkit-workflows.json) for the original buffer measurements and the separate failure and retry checks.

[Regional 4K capture](desktop-4k.jpg) · [City 4K capture](city-4k.jpg) · [Phone capture](retina-phone.jpg)

In a separate [live imagery check](webkit-settled.json), Atlas completed 167 desktop and 42 phone tile responses without a failure. The phone globe reached a fully loaded state after the change to Follow. On the desktop, a 105-second wait for the entire globe tile queue to empty timed out. In a second run the central terrain was already detailed at 12 seconds. The global flag became true at 89 seconds after the report aged out of tracking. That measurement cannot establish a time to full resolution during continuous desktop Follow.

[Desktop Atlas](observed-atlas-1920.jpg) · [Phone Atlas](observed-atlas-390.jpg) · [Desktop Follow](observed-3d-1920.jpg) · [Phone Follow](observed-3d-390.jpg)

### Keeping the aircraft legible on slower devices

Linux WebKit reported “Apple GPU” on a Mesa software renderer. The name did not describe the machine. In Adaptive mode, TurboWorld now checks the time between Cesium ticks while the camera moves or tracks a flight. Five slow intervals over 120 ms can trigger a smaller terrain grid. Quick intervals discount the signal. Resting the camera, hiding the page and long pauses interrupt the count. The optional terrain module uses real ArcGIS elevation samples. It loads once per viewer, and further gestures reuse the provider. Detail and 4K still select the full terrain grid.

A [controlled WebKit comparison](webkit-motion.json) used 12 successive New York scans and the same aircraft, ROU1842 at 39,000 ft. After switching to Follow, the test counted rendered frames for approximately 40 seconds. Timings varied with the graphics workload, including which updates arrived during each interval. These are measurements on one software renderer.

| Original 1080p | 720p with lighter terrain and less tile detail | Full buffer with lighter terrain |
| --- | --- | --- |
| ![Original callsign and aircraft](plane-baseline.png) | ![Jagged letters at 720p](plane-both.png) | ![Crisp aircraft and callsign at 1080p](plane-mesh.png) |

Reducing the drawing buffer to 1280×720 made the callsign hard to read. The [first Adaptive build](plane-adaptive.png) kept 1920×1080 and measured 2.34 fps. The [route correction](plane-final.png) measured 2.41 fps using the same resolution, compared with the initial 1.42 fps. It remained slow on this software renderer. Detail mode restored the full terrain grid. [Comparison results and limitations](../../map-performance.md#webkit-follow-at-19201080).

### Live camera providers

The [initial WebKit provider audit](webkit-cameras.json) verified 38 of 39 non-YouTube sources. Twelve HLS streams, three operator embeds and one recorded TfL clip showed increasing playback time and frame counts. Twenty-two snapshots decoded. The Durban Angelcam iframe initially produced a single frame. An isolated retry and the first attempt in the application wall also stalled. The [Reconnect camera check](webkit-durban.json) then reached 64 presented frames at 1920×1080. The operator player reached 67 frames independently. The [recovered camera](webkit-reconnect.jpg) remains an intermittent source.

The [YouTube wall](youtube-webkit.json) used 16 official privacy-enhanced embeds. The earlier Chromium check found 15 playable live metadata responses and no progressing video. Natal's earlier broadcast returned player error 150. The operator's replacement restored that metadata. WebKit then received 16 playable live metadata responses and **zero verified videos**. The media servers returned 403 and the wall displayed zero playing and zero live. The test still fails when fewer than 16 videos advance. It removes temporary media URL query parameters from diagnostics while retaining the host, HTTP status and cause.

### Native HLS and recording support

The [native playback test](webkit-native.json) reproduced video that advanced without a live label. WebKit reported a finite duration and a seekable range starting at zero. Both the duration and the end of the range advanced with the playback clock. For a verified continuous HLS source, the player now checks for repeated growth in both values at the playing edge after confirming frame progression. [Regression checks](../../../tests/native-hls.test.js) cover fixed clips, seeks, missing measurements, brief growth, advancing downloads and unverified sources. Native Earnewâld and WLNG both reached Live HLS without loading HLS.js.

The [16-source wall comparison](webkit-wall.json) tested native playback and HLS.js independently. In an intermediate test, scrolling to the third video caused WebKit to suspend the first two offscreen videos. The test now keeps the original individual checks, brings all three into view, and also verifies that each has advanced in the same measurement window. All 13 snapshots loaded. The UI refused the 17th source, then allowed a replacement after deletion.

| WebKit playback path | Presented frame increases | HLS.js requested |
| --- | --- | --- |
| [Native HLS](wall-three-1.jpg) | 14, 14, 14 | No |
| [Media Source Extensions](wall-three-0.jpg) | 14, 13, 13 | Yes |

This WPE build has canvas capture and lacks MediaRecorder. It correctly explains why recording is disabled. It can still play the exported clips below.

### Recordings

[Director playback](director-playback.json) used a downloaded 1418×1080 VP8 clip. FFprobe decoded 70 frames. Both browsers reached 7.832 seconds and completed a seek to 3.916. The [recording results](recording-results.json) include seek times and frame counts for each browser.

Seven distinct recordings made in Chromium reached the end and passed a midpoint seek in **both Chromium and WebKit**. They cover Director, the camera wall with video and canvas capture, and the Atlas and 3D camera panels at 1280×860 and 320×568. The two phone recordings decoded to 89 and 60 frames respectively. These checks distinguish the ability to play a downloaded clip from the ability to record it in the current browser.

### How to repeat the focused checks

Use the [Linux browser setup](../2026-12-22/README.md#linux-browser-setup) and [test commands](../../../design-qa.md). The run used Playwright 1.62.0, WPE WebKit 26.5, Mesa software rendering, GStreamer with libav, and ffprobe 7.1.5. The WPE executable used EGL and GLESv2 without an X display. HTTPS certificate checks stayed enabled. Physical Apple Safari, physical touch and hardware GPU throughput remain unverified.

On this Debian 13 runner, `ldd` on WPE MiniBrowser reported missing HarfBuzz ICU and Hyphen libraries. Even after those resolved, the executable's dependency list did not show the missing `libGLESv2.so.2`. The following checks cover that library and the video decoders separately. Run them in the browser's library environment, with GStreamer tools on the path.

```sh
python3 - <<'PYTHON'
from ctypes import CDLL
for library in ('libEGL.so.1', 'libGLESv2.so.2'):
    CDLL(library)
    print('Loaded', library)
PYTHON
for plugin in hlsdemux2 avdec_h264 vp8dec
do
    gst-inspect-1.0 "$plugin" || exit 1
done
```

The GLES check failed before adding Debian's `libgles2` to the local library path and passed afterwards. The runner already had Mesa EGL, software drivers and GIO TLS. The working browser process loaded Mesa EGL, GLESv2 and GnuTLS. GStreamer 1.26.2 found the HLS demuxer, libav H.264 and VP8 decoders. A successful library check alone cannot verify rendering or playback. The browser checks below exercise both.

With the built preview and development server running, list just the WebKit cases and run them. YouTube remains a separate test because network policy can block its media servers.

```sh
python3 scripts/browser_suite.py --webkit --list
python3 scripts/browser_suite.py --webkit --preview http://127.0.0.1:4173 --dev http://127.0.0.1:4175
python3 scripts/browser_suite.py youtube --webkit --preview http://127.0.0.1:4173
```

The regular route test opens the reference after reading the expanded report. On a WebKit runner that starts with the full terrain grid, the additional check below opens the same reference as soon as its control appears. It verifies that the pressed camera mode is Follow, the selected callsign is CPA840 and Escape returns to the original full grid. The first diagnostic used the Atlas tooltip to identify Follow, which failed on the globe. The test now reads the pressed button directly.

```sh
TW_ENGINE=webkit TW_QUICK_ROUTE=1 TURBOWORLD_TEST_URL=http://127.0.0.1:4173 \
  TURBOWORLD_TEST_OUTPUT=playwright-results/quick-route python3 tests/globe-route-check.py
```

For Linux WebKit, enable its native HLS demuxer before starting Playwright. The refresh check uses a development module. The camera wall uses the production build.

```sh
TW_ENGINE=webkit WEBKIT_GST_ENABLE_HLS_SUPPORT=1 TW_REFRESH_STEPS=native \
  TURBOWORLD_TEST_URL=http://127.0.0.1:4175 python3 tests/camera-refresh-check.py
for hls in 1 0
do
  TW_ENGINE=webkit WEBKIT_GST_ENABLE_HLS_SUPPORT=$hls \
    TURBOWORLD_TEST_URL=http://127.0.0.1:4173 \
    TURBOWORLD_TEST_OUTPUT="playwright-results/hls-$hls" python3 tests/camera-wall-check.py
done
```

## Reading the map

The nose of an aircraft follows reported true heading. When that is missing, the icon follows the reported ground track. In a crosswind, the nose and the direction of travel can differ. TurboWorld moves the symbol along the ground track and labels the source of the bearing. A dot means that both directions are missing or invalid. Category A7 selects a helicopter symbol and a generic 3D helicopter. The type code, when available, identifies the reported airframe.

Teal trails join actual reports. A dashed lavender arc connects two airports from a public callsign reference. **The airport pair is unconfirmed.** The route view never moves the aircraft onto that arc. It has no effect on observations, saved paths, watch zones or alerts. Distance is the great-circle distance in nautical miles, independent of the distance the aircraft flies.

Report time controls the display. Interpolation can smooth the gap between two measurements. Forward motion requires a usable course and speed, and stops at 15 seconds of source age. Pausing or losing the feed returns retained aircraft to the last measured point. Reduced motion displays received points directly. A fresh report of a stationary aircraft is still evidence of a working feed.

## What the replays test

- [Flight navigation](../../../tests/flight-navigation-check.py) uses [archived reports](../../../tests/fixtures/flight-replay.json) to reproduce a late route response, a failed lookup followed by retry, and a flight far from the scan centre. It checks zoom anchoring, wheel bursts, keyboard focus, Follow, and the space around the entire selected ring. Pixel checks reject a straight chord, stray duplicate route and hidden airport labels.
- [Feed interruption](../../../tests/flight-state-check.py) injects an unavailable response in the same area, restores the original reports and checks both zero-speed reports. It also changes the reduced-motion preference at runtime. Chromium injects two simultaneous touch points through its browser protocol.
- [3D route](../../../tests/globe-route-check.py) measures the projected bend, both endpoint labels and selected aircraft in portrait and landscape. Escape restores the original selection, camera and terrain. A failed refresh checks the marker against its original coordinates.
- [Rotorcraft](../../../tests/rotorcraft-check.py) compares the painted marker with two distinct silhouettes and switches between a reported EC35 and a jet. The [second flight capture](../../../tests/fixtures/rotorcraft-replay.json) preserves the original timestamps.
- [Ground reports](../../../tests/parked-aircraft-check.py) selects N978NN, checks its reported 39° heading, counts visible gold marker pixels, zooms in and out, rotates the viewport and opens the full report. It also checks filter persistence and verifies that automatic scans do not replace a selected report from another part of the region.
- [3D navigation](../../../tests/globe-navigation-check.py) measures actual camera longitude, latitude and height after keyboard input, multiple zoom presses, reduced motion and a pointer drag.

Replay runs use a browser clock tied to the capture. They test presentation, motion and failure handling. The live checks use a separate browser context and the provider's current responses. Neither fixture is imported by the application.

## Measurements from the preceding flight build

Before the final WebKit fixes, build `1770ceb` passed [24 provider and source comparisons](live-checks.json). The regional scan contained 349 aircraft. Of these, 66 reported true heading, 275 supplied ground track alone and eight lacked both. The public reference for CPA840 matched the VRS source pair VHHH–KJFK.

The [desktop](live-atlas-1440.json) and [phone](live-atlas-390.json) Atlas checks of AAL3123 loaded 303 tiles without a failed tile or page error. The [phone capture](390-flight.png) shows the supplied LGA–MCO reference, even though the measured track pointed away from Orlando. This example prompted the added comparison of reported ground track with the initial bearing from the reported position. When they differ by more than 120°, the reference view now calls attention to that difference. This does not establish the next destination.

[Card and search measurements](layout-comparison.json) · [Four-run comparison](interaction-comparison.json) · [Performance notes](../../map-performance.md). With the same captured THY1 selection the desktop card area decreased 47.7%. On a 320-pixel-wide phone the earlier card clipped the report. Putting search behind a magnifier left more map visible overall and allowed direct access to the flight controls.

| Earlier desktop card | Compact desktop card |
| --- | --- |
| [![Earlier flight panel and list](baseline-1440.png)](baseline-1440.png) | [![Smaller flight panel and list](current-1440.png)](current-1440.png) |

[Earlier 320px layout](baseline-320.png) · [New 320px layout](current-320.png)

## Earlier evidence

The [22 December audit](../2026-12-22/README.md) covers the existing public release and earlier recording, playback and attribution fixes on this branch. The [21 December record](../2026-12-21-audit/README.md) documents the prior release checks.
