# TurboWorld design and browser QA

The [January checks](docs/qa/2027-01-01/README.md) cover flight-panel hit targets, slow searches, panorama controls and camera playback on Linux.

See the [29 December verification](docs/qa/2026-12-29-reliability/README.md) for real camera results, screen comparisons and partial long-session observations.

[Endurance checks](docs/qa/2026-12-28-endurance/README.md) · [Flight map checks](docs/qa/2026-12-26-flight-map/README.md) · [22 December results](docs/qa/2026-12-22/README.md) · [Previous audit](docs/verification-2026-12-21.md) · [Performance](docs/map-performance.md) · [Provider coverage](docs/catalog-sources.md) · [Release status](docs/deployment.md)

The December 2026 audit checks the free TurboWorld application on a local production build. The public Argos Atlas references informed the map-first hierarchy and information density. Its private workspace was outside the comparison. The screenshots and measurements in the current record come from TurboWorld.

## Device and playback checks

`tests/report-resume-check.py` holds the last real weather and air-quality results while moving the clock forward twelve hours. Both readings must be labelled **Last known** at the first paint on return. Releasing an old HTTP 200 response must keep the labels. Each manual refresh clears only its own label.

The ISS outage tests in `tests/feed.test.js` compare predictions from two independently retrieved representations of the same elements. The comparison measures consistency between calculations. To check the UI, open **Space**, select **Predicted track** and check the source link and orbit epoch. A backup estimate must be labelled **Orbit estimate** even if the operator returned HTTP 200.

The device check at `/?check=device` measures moving map frames and video in the browser that opens it. The optional YouTube check tests one player per tap. Verify that visiting the page alone makes no embed requests. Try an interrupted player, then a working one. Check that each result belongs to the right camera, **Next unchecked** waits for another tap, and clearing the results leaves saved cameras unchanged. Reports contain no signed stream addresses. A browser's generic GPU name does not prove hardware acceleration.

In a camera wall with two running players, open the controls of an unavailable YouTube tile. Temporarily change that tile to a listed direct stream. Confirm the new location and label, the original saved camera ID, the neighbouring player's continuity, and keyboard focus on return. Finish any recording before returning to the original embed. The original should remain idle until you press **Play stream**.

`tests/native-camera-recovery-check.py` exercises a real native WebKit decoder with a local H.264 pattern and injected media failures. It checks that the fallback stays visible offline, the resumed picture advances, cancellation prevents later stream requests and HLS.js stays unloaded. Report the public operator checks separately.

### Follow and imagery on a phone

`tests/selection-paint-check.py` delays the model download and inspects the actual WebGL buffer on the first frames of Follow. Each frame needs exactly one visible aircraft with a usable texture and painted pixels. The test ends when the selection ring is visible. The rotorcraft and air-data checks exercise the detailed models separately.

`tests/mobile-controls-check.py` selects a fresh archived flight, follows it, opens Route and returns by keyboard. It then advances the report age to 35 seconds. **Find aircraft** and **Reports & aircraft info** must be fully inside the flight card with a clear touch target at 320, 360, 390 and 430 pixels wide and in 844×390 landscape.

`tests/imagery-divider-check.py` checks the colour of the rendered central area when dragging from 5% to 95%. This catches a stale image even if the control value and the split reported by Cesium are correct. Use `TW_REAL_GIBS=1` for a separate run with NASA imagery.

### Extended viewing

Tap the selected callsign on the globe. Confirm that the folded card leaves the report age visible and keeps Follow active. Rotate to a short landscape view, expand the card and reach **Reports & aircraft info** with a single tap. Restore the portrait view. A parked aircraft in Free view should sit in the middle of the uncovered area after a rotation.

The controlled stream test serves a locally generated moving pattern. It freezes a playlist, sends the same segments after the reconnect, then advances the source. Check that repeated footage stays out of the live count. Pause for more than eight seconds and confirm that requests stop until Play. Verify public video separately using the stream endurance test described in the [README](README.md).

In `tests/stream-stall-check.py` the available video then moves ahead faster than playback. Check for three successive advancing pictures inside the current window without a reload. After a deliberate rewind, **Video playback** must remain visible through playlist updates with six and three segments. Press **Go live** to return. The last step holds the browser’s frame statistics constant and checks that the compositor still presents new pictures.

`tests/camera-quality-check.py` serves two locally encoded HLS renditions. Once the larger picture is moving, the test supplies a high dropped-frame ratio to the browser quality API. Require actual compositor callbacks at the lower resolution with an advancing clock and no second player load. This verifies adaptation to the signal. Measure real frame drops on the target device separately.

While recording, interrupt the request for the workspace tools module. Closing the failure dialog must leave the original video and stop control connected. Check the saved duration against the interval from Start to Pause or Stop. Verify that a seek works, that the clip has no audio beyond the last video frame and that the browser did not capture extra footage while preparing the download.

The recording pressure check uses a local HD test pattern with audio. It checks both a normal recording and a real encoder pause before the device stops. Confirm the partial clip warning is in view. On a phone with Safari, also run the device check on a direct stream. A Linux WebKit pass alone cannot establish iPhone behavior.

Check these transitions on both maps with a narrow viewport.

- Search for `Lisbon` with the geocoder down. Identically named US places should have distinct location labels. Try `33.86882° S / 151.2093° E` offline. The target should remain selectable without a geocoder. After reconnection, verify that Atlas leaves the destination visible between the search field and the forecast.
- In Atlas, zoom past the last visible plane. Check the distance on **Show nearest flight**, select it and verify that Follow remains optional. Disconnect, wait for the report to expire and check that the button stays hidden.
- On an empty regional refresh, check the held aircraft with its previous heading and age. Rotate while a callsign lookup is pending. A new report should offer **View aircraft** without switching the scan. Verify the muted silhouette, including the area inside the ring, with zero regional aircraft.
- Open Space and export the first ISS report. Clear history, then receive an identical cached response. The report must stay deleted. A new source timestamp can add another point.

1. Keep a flight selected through multiple full scans. Open its Atlas **Details**, review recorded positions and step back through the track. A new report must leave the selected pin in place. Compare the CSV with source timestamps and local receipt times, including a report near the date line.
2. In **Observed history**, hold a short time window, search for a registration and leave the tab open past the filter boundary. The held reports should remain until **Show latest**. Clear the log in one tab and verify an older tab cannot silently write its copy back.
3. Turn on **Keep screen awake**, switch maps and background the tab. Verify release on hide, recovery on return and reset on reload. A browser can decline or end a lock at any time.
4. Disconnect while reading the map or a camera wall. Verify last-known labels, an unchanged snapshot timestamp, no rotation and no new requests for paused media. Restore connectivity and wait for each source to confirm its own status.
5. Keep a muted wall video outside the scroll area for at least ten seconds. Check requests and frames before and after scrolling back. Repeat after manually pausing the video. Test **Cancel retry** during a camera operator delay and check that a manual retry cannot jump the queue.
6. Run `python3 tests/track-endurance-check.py --minutes 25` and `python3 tests/wall-endurance-check.py --minutes 125` against a local production preview. They use real reports and operator images. The wall test simulates a two-minute connection loss and disables other feeds to limit traffic. The separate `python3 scripts/browser_suite.py all --endurance` run exercises repeated view changes.

### Playback verification

See [the playback and rendering results](docs/qa/2026-12-28/README.md). Use `python3 scripts/browser_suite.py device` for the local check. Run `TW_ENGINE=webkit TW_FRAME_CALLBACK=1 WEBKIT_GST_ENABLE_HLS_SUPPORT=1 python3 tests/device-check.py` directly to exercise the compositor callback without playback quality statistics. The share tests intercept the browser API locally. Check the native share sheet separately on an actual phone.

The `youtube`, `direct` and `wall` groups contact public operators and run separately from `all`. The first checks official YouTube embeds. The second tests direct feeds in pairs. The third requires all 16 direct streams to advance during a common interval. Compare each of these with the controlled `wall-grid-check` in the `cameras` group, which uses player messages and contains no real YouTube video. Check the tile controls, retained recordings, Escape, focus, narrow portrait scrolling and the saved wall after returning.

Run `python3 scripts/browser_suite.py direct wall --camera-set built-in` for the default selection. The original command without the flag still checks the California mix. Check `wall --camera-set alternatives` separately to measure a user choosing named replacements after a failure. Keep the original results with any retry. A snapshot, an idle player or a different location cannot prove the original video works.

## Flight map regression checks

1. In Atlas, hover an aircraft and compare the callsign, bearing source, speed, altitude and vertical rate to its report. Check a helicopter and a report without a direction. Use the keyboard to hide and restore the flight list and verify focus moves with it.
2. Choose a distant flight, press zoom repeatedly, use the wheel and pinch around the selected icon. The same scan should keep updating and the aircraft should stay clear of the sheet. Follow tracks the displayed point. A pan releases Follow. Recenter returns to the report without a second scan.
3. Open a matching airline **Route**. Both airport labels should remain in view. Test a crossing of the date line and check for duplicate aircraft and a line across the opposite side of the map. Escape should restore the selection. A callsign without a plausible match must leave the track unchanged.
4. Turn on reduced motion. Interrupt a refresh while the report is younger than 15 seconds. Confirm the card, list, hover and marker agree about the held position. Reconnect and compare the observation timestamp with the response.
5. In 3D Free view, focus the globe, use the arrow keys and try several quick zoom presses. Confirm that dragging takes over. Select an airborne flight, use Follow and Cockpit and return through the route preview. Check the controls and marker on a short phone and after rotating into landscape.

The Atlas and globe suites include controlled replays. Use the [flight map record](docs/qa/2026-12-26-flight-map/README.md) to distinguish these from live requests.

On an airfield with only stationary reports, check **Show all aircraft** and search by registration. In 3D, verify that Follow and Cockpit are unavailable on the ground. Resize from desktop to 320×568, expand the full report and zoom. The entire marker must stay above the sheet. A scan with fresh stationary reports must remain connected even when it has zero moving aircraft.

Run `python3 scripts/browser_suite.py --webkit` with the local preview and dev servers running. Use `all --webkit --list` for the default cases and `--webkit --list` for the full selection including optional provider tests. The camera wall, Director and camera recording cases also launch Chromium for cross-browser playback. Keep `python3 scripts/browser_suite.py youtube --webkit` separate to distinguish provider access from app failures. A fully blocked wall must report zero advancing players.

## December 22 regression checks

- With an aircraft selected in Atlas and the flight card open, use the on-map controls to zoom in twice and out twice. Each step must change the zoom level and keep the same aircraft visible. Verify the ordinary map controls without a selection as well.
- Choose an aircraft well away from the scan centre and let Atlas finish moving to it. The regional feed should keep updating without disabling Follow. After switching Follow off, drag the map to a new region and confirm automatic scanning resumes.
- On Atlas, interrupt only the online place lookup, then search for Lisbon. The catalogue should keep working independently. Check that both the online retry button and the first Portuguese result fit in the visible list. Confirm the arrow keys still highlight a result and Enter opens it.
- Open **Reports & aircraft info** in Follow on a 320×568 phone. The selected aircraft should remain above the sheet, even when the renderer has yet to produce another frame. Repeat with the model request deliberately failed.
- Rotate to 844×390 with the same aircraft selected. The full 44-pixel reports button should fit in the flight card before scrolling. Open it, scroll to the last position and close it. Confirm that Follow stays active.
- When measuring aircraft density, confirm that both the application count and the screenshot silhouette count grow at each zoom level. Review any colour matches rejected as terrain. Override the live region only when reproducing a particular scan with the standalone density test.
- Use **Data attribution** in the globe, including on the Vite development server. The dialog should fill the globe, accept keyboard input and restore focus on Escape. In Atlas, enable reference points, vessels, cables and radar together. On a narrow map, use **All credits** to inspect each provider and licence, then close the dialog without changing the selection. Remove the layers and check that the compact control disappears.
- Record the globe, an Atlas camera, a 3D camera and a wall tile. Verify the preparation lock, open each download in a fresh player, inspect its initial duration, and play it to the end. Use a second player to seek to the middle before playback. The [recording notes](docs/recording-compatibility.md) explain the file checks.
- Check the handoff with the aircraft identifier and the marker's position on the visible canvas. Wait for real tiles before taking the Atlas screenshot. Check camera frame progress on both sides of the handoff.
- In Atlas at 320×568, select an aircraft, then turn on Weather radar. Its timestamp and the bottom card must leave the aircraft clear. Check the ring as well as the centre before and during Follow. The same test runs with the reference map and radar together.

## December 21 audit outcome (historical)

The final audit of `fix/webm-alpha-playback` is recorded in the [audit evidence](docs/qa/2026-12-21-audit/README.md). On the final source, TypeScript, 290 of 290 Node tests, the production build, catalogue verification (323,540 records), 23 of 23 live endpoint checks and fresh recording tests passed.

- Full Playwright suite on `fbf5045`: 47 of 57 cases passed in the first pass. Seven WebKit failures passed after an environment-only GIO TLS module fix. `terrain-performance` passes with Mesa software GL in 56.1 s and times out under default SwiftShader; `4k-rendering-check` verifies the 3840×2160 buffer before the Places click times out in software WebKit. The corrected `session-check` passed 12 round trips at 12 s dwell in 582.2 s with 0 errors and stable heap, DOM nodes, listeners and GL contexts.
- Fresh reruns on the final commit passed `browser-smoke`, `expanded-browser-smoke`, Director globe, Atlas and 3D camera recording (desktop and 320×568), camera wall, wall canvas fallback and `globe-tools-check`. Recorded clips play start to end in Chromium and WebKit.
- Chromium verified 39 of 39 camera sources and WebKit 37 of 39; two IPCamLive embeds stay buffering in WPE WebKit. Real YouTube playback was 0 of 16 because of provider bot checks and unavailable streams; the controlled protocol test passes in both engines.
- Performance on the local SwiftShader Atlas replay improved from 10.84 to 19.57 animation callbacks per second, with long-task time down from 14,186.5 to 9,432 ms; settled heap rose from 17.30 to 20.03 MB. See [map performance](docs/map-performance.md).

The December 21 counts excluded unverified sources. The [December 22 report](docs/qa/2026-12-22/README.md) records the later WebKit and rendering checks, including the original failures.

## What to inspect

| Surface | Expected interaction |
| --- | --- |
| Globe | Open sky and terrain at multiple heights, zoom with touch or buttons, pan to a new scan and switch rendering modes. Confirm that terrain, imagery, attribution and controls remain usable through context loss or a network interruption. |
| Aircraft | See fewer icons from far away, compare silhouette direction with reported bearing, and open the full list of reports. Preserve the identified aircraft through Follow, Cockpit, Free view and Atlas handoff. |
| Atlas | Keep space for search, credits and controls. Pin, fold or reopen the selected flight while checking that the marker remains reachable. Exercise the mobile drawers, desk, layer settings, radar, distance, fullscreen and projection switches. |
| Data | Check source timestamps, partial and stale labels, forecast categories, country years, chart keyboard input, sorting and exports. Change place during a delayed request and fail a refresh on the same place. |
| Media | Opening the directory should preserve the viewpoint. Check the source type, loading or buffering message, frames and media time, image dimensions and last refresh, selection and return focus. Stop recordings before removing a source. |
| Workspace | Add and remove a zone both from a card and from the full form. Verify alerts, deduplication, the notebook, imported points and saves through reload, cancelled navigation, damaged data, storage failures and simultaneous edits. |

The viewport matrix covers **320×568, 360×800, 390×844, 430×932, 844×390, 768×1024, 1280×860 and 1920×1080** CSS pixels. Inspect both views before and after selection. Look for clipped labels, content under the navigation bar, unwanted horizontal scroll, missing attribution and a control covered at its centre. Allow scroll inside long lists. Body text, compact measurement labels and inline legal links have different sizing needs. Primary phone actions target approximately 44 CSS pixels.

## Dated imagery

Run `python3 tests/imagery-divider-check.py` in Chromium and with `TW_ENGINE=webkit`. The default test uses local red and blue diagnostic tiles. Verify the actual pixels after a swipe, keyboard edits, a pan beside the handle and a swap. Fail one side and confirm the globe stays dark there until retry. Use `TW_REAL_GIBS=1` for a separate portrait and landscape pass against the public archive.

## Reproduce

Run the development server on port 4175 and the built preview on port 4173 as described in [README.md](README.md). Avoid rebuilding while a suite is using hashed preview assets. In a separate shell, create an isolated Python environment and install the browser dependencies.

```sh
python3 -m venv /tmp/turboworld-qa
. /tmp/turboworld-qa/bin/activate
python -m pip install -r tests/requirements.txt
python -m playwright install chromium webkit
python scripts/check_browser_runtime.py --https
python scripts/browser_suite.py --list
python scripts/browser_suite.py core compat
python scripts/browser_suite.py atlas globe recovery
python scripts/browser_suite.py mobile access
python scripts/browser_suite.py media cameras
python scripts/browser_suite.py performance --endurance
python scripts/browser_suite.py all --endurance
python scripts/browser_suite.py direct wall
python scripts/browser_suite.py youtube
python scripts/browser_suite.py youtube --webkit
```

Use `all --endurance` for a complete run of the standard groups. The separate `direct`, `wall` and `youtube` checks depend on public stream availability. The long camera tests use local numbered frames. Their real-time duration includes a manual pause, a network interruption and a check for requests after closing the wall.

```sh
python tests/wall-video-endurance.py --engine chromium --minutes 360 --tiles 4 --segments 6
python tests/wall-video-endurance.py --engine webkit --minutes 360 --tiles 4 --segments 3
```

On Linux, install the Playwright system dependencies, including the TLS backend, fonts and GStreamer codecs. Install FFmpeg for ffprobe verification of recorded files. The 22 December run used Debian 13, Chromium 156 and Playwright WebKit 26.5 with GStreamer 1.26.2. HTTPS verification stayed enabled. Linux WebKit leaves Safari on Apple hardware untested.

The [browser preflight](scripts/check_browser_runtime.py) needs no app server. It draws and reads a green WebGL 2 pixel, generates three seconds of test video in a temporary directory, checks all 45 H.264 frames with ffprobe, then requires both displayed frames and media time to advance. `--https` also loads the production favicon with normal certificate validation. Use `--engine webkit` or `--engine chromium` to isolate a failure. Renderer strings can be masked. WebKit on this Linux host reported “Apple GPU” even though no physical GPU was available. A MIME support string does not establish working HLS playback.

For a headless Linux runner with no X server, use the WPE MiniBrowser included with Playwright WebKit. Check shared libraries for the actual executable and its bundled WebKit library. Verify EGL, GLESv2 and Mesa software rendering, GIO TLS, and the GStreamer HLS demuxer and codec plugins. The [runner setup](docs/qa/2026-12-22/README.md#linux-browser-setup) includes the environment variables used here.

On a managed machine that allows package installation, use `python -m playwright install --with-deps chromium webkit` and install FFmpeg with libx264. On a restricted Debian runner, the stock WPE launcher can discard additional library paths. The shared test helper accepts an extracted library directory and supplies it only to the WebKit process. A custom `TURBOWORLD_WEBKIT_EXECUTABLE` takes precedence. The following example assumes Debian 13 amd64 with the normal CA certificates, glib-networking, Mesa, FFmpeg and GStreamer base, good and bad plugins already installed. Use the matching distribution's signed package repositories and adjust the package list to the missing libraries reported by the preflight.

```sh
libs=$(mktemp -d)
(
  set -e
  cd "$libs"
  apt-get download libgles2 libgraphene-1.0-0 libgtk-4-1 libharfbuzz-icu0 \
    libhyphen0 libmanette-0.2-0 libhidapi-hidraw0 libwoff1 liblzo2-2 \
    libcairo-script-interpreter2 gstreamer1.0-libav gstreamer1.0-tools
  for package in ./*.deb
  do
    dpkg-deb -x "$package" local
  done
)
export TURBOWORLD_WEBKIT_LIB_DIR="$libs/local/usr/lib/x86_64-linux-gnu"
export TURBOWORLD_CHROMIUM_GL=mesa WEBKIT_GST_ENABLE_HLS_SUPPORT=1
python scripts/check_browser_runtime.py --https
```

The live provider audit enables native HLS in Linux WebKit by default. To test the alternative path, set `WEBKIT_GST_ENABLE_HLS_SUPPORT=0` explicitly. An iframe owned by a provider may require native HLS even if TurboWorld can use HLS.js elsewhere. The audit saves per-source results and returns an error for an unverified source or a still image delivered in place of video. Review frame counts, media times and image sizes separately from the controlled player recovery tests.

The runner supports **all** for all default groups. The real YouTube wall is deliberately separate because it reports a failure when the provider does not deliver advancing frames. Keep the sequential ordering when measuring a software renderer. Each result directory contains a run log, individual evidence and an exit status in the top-level `results.json`. Inspect per-source reports as well as the overall exit code.

- Set `TURBOWORLD_CHROMIUM_EXECUTABLE` or `TURBOWORLD_WEBKIT_EXECUTABLE` for a specific browser binary. Chromium uses a system install if available, then the Playwright copy. The optional `TURBOWORLD_CHROMIUM_GL=mesa` selects ANGLE with software Mesa on Linux in the shared helper. The benchmark and texture checks also exercise SwiftShader.
- For one script, set `TURBOWORLD_TEST_URL` and `TURBOWORLD_TEST_OUTPUT`. Camera component fixtures require the development server. The suite sets per-script paths and viewport variants automatically.
- Tests use fresh browser profiles. Failure-injection cases intercept only their stated dependencies. The [provider script](scripts/verify_live.py) runs against real local API handlers independently of browser fixtures.
- The accessibility group runs axe-core and keyboard and layout tests cover additional interactions. Manual review is still needed for mobile assistive technology, device-specific safe areas and text or graphics drawn inside WebGL.

## Earlier design investigations

<details>
<summary>Historical screenshots, comparison notes and release-specific measurements</summary>

The entries below refer to earlier builds and retain links to their original evidence. They do not describe December 21 verification.

## Evidence and comparison target

- Public source pages: https://argosatlas.com/ and https://argosatlas.com/en/pricing/.
- Source visual truth: `/workspace/scratch/argos-capture/map-desktop.png` (1440 × 1000 CSS viewport, deviceScaleFactor 1; authentication screen, full-page capture includes additional offscreen source DOM), `/workspace/scratch/argos-capture/map-mobile.png` (390 × 844 CSS viewport, deviceScaleFactor 1), and the public map screenshot https://argosatlas.com/img/landing/duo-2d.webp (1400 × 802 pixels).
- Public feature references: https://argosatlas.com/img/pro/mock-analista-en.webp, https://argosatlas.com/img/pro/mock-wall-en.webp, https://argosatlas.com/img/pro/mock-history-sat-en.webp and https://argosatlas.com/img/pro/mock-fence-sat-en.webp.
- Browser-rendered implementation: [desktop](docs/preview-desktop.png), [mobile](docs/preview-mobile.png), [globe](docs/preview-globe.png), [extensions](docs/extensions.png), [mobile extensions](docs/extensions-mobile.png).
- Implementation screenshot dimensions / CSS viewport: desktop 1440 × 1000; mobile 390 × 844; density 1.
- State: independent TurboWorld initial atlas with real public feeds and a source-labelled extension workspace. Source private-map authentication state differs. A same-state full-view or focused source comparison is blocked. No pixel-level or exact-match conclusion is inferred from separate or differently sized images.

## Required fidelity surfaces

- **Fonts / typography:** Inter, IBM Plex Mono and Michroma were identified in public source HTML; those families are bundled locally in TurboWorld. Private panel font sizes, wraps and hierarchy remain unverified.
- **Spacing / layout:** desktop and mobile implementation screenshots were inspected; controls remain reachable with no document overflow at 390 pixels. TurboWorld uses an independent navigation/layer/activity layout. Private reference proportions and panel states are unverified.
- **Colors / tokens:** public references use dark panels and cyan accents. TurboWorld uses that broad palette with source-specific event colors. Exact private tokens remain unverified.
- **Image quality / assets:** actual Esri basemaps/imagery render with attribution. No watermark or placeholder map tiles remain. Brand and interface graphics are independently implemented rather than claimed as source-asset matches. Camera directories are explicitly external links; direct images/video require working operator URLs.
- **Copy / content:** TurboWorld branding replaces Argos naming. Counts come from current providers or explicitly labelled curated reference data. Missing services and local-storage limits are disclosed. No claim of Argos's camera count or private dataset coverage is made.

## Functional validation: passed

- Production TypeScript/Vite build passed.
- 26 deterministic API/domain tests passed: input validation, fixed-host request handling, cache hit/expiry, uncacheable provider errors, no invented fallbacks, unlocated RSS headlines, timezone conversion, geodesic distances, fences, deduplicated alerts, safe exports, constrained imports and stable IDs, local searches, observed-only history.
- All seven actual public feed handlers passed live checks: USGS, NASA EONET, adsb.lol, ISS, Open-Meteo weather/geocoding, BBC World.
- 17 browser interaction checks passed on desktop/mobile: layers, details, watchlists, zone creation, area-match alerts, notebook, history, actual downloads, import, local queries, city search/weather, globe projection, persistence and responsive drawers/modal.
- Camera checks passed with real public MP4/HLS test media: native video/HLS and HLS.js playback; valid WebM recording download; optional 30-second image refresh; stopping refresh and complete stream cleanup. Test media were confined to isolated browser storage and are not shipped camera records.
- Deployed-site verification passed: HTML and public data API endpoints return successful data; five initial feeds render; clicking an actual map observation opens the correct detail card; globe and lazy-loaded extensions work; fresh mobile layout has no document overflow. No browser runtime errors were observed.

## Corrections verified during implementation

1. Replaced a basemap returning an API-key watermark despite HTTP 200 with actual public Esri tiles. Recaptured desktop/mobile evidence shows the working map.
2. Replaced a style-readiness test that could skip observation-source updates while raster tiles loaded. Recapture and actual map point hit testing confirm visible, interactive observations.
3. Added a workspace-ID fallback for non-secure preview origins where crypto.randomUUID is unavailable. Browser zone creation and persistence now pass.
4. Replaced planar geofence outlines with geodesic destination points; aligned quiet-hour checks with saved preferences; fixed stable IDs for multiple no-ID imports.
5. Added media end/restart handling and cleanup for local video recording. Download and capture-stop checks pass.

## Implementation checklist

- Completed: independent no-subscription workspace, public feeds, responsive map, functional local extensions, tests and a verified public Vercel production deployment.
- Still blocked for exact parity: authorised source access and the missing service/provider integrations listed above.
- Deployment ownership: the user completed Vercel device authorization and the existing project is claimed. No credentials are committed and no environment configuration was republished.

## Expansion: live media and richer atlas

The next revision adds 2,527 official Caltrans/TfL camera catalogue entries, inline media playback, a 16-source wall with grid/hero/single layouts and rotation, a verified continuous DW English stream, 177 country boundaries/profiles, six dated World Bank indicator series, timestamped RainViewer radar, actual Coinbase crypto trades, live aircraft filters/regional autoscan/following, and a customisable pinned analyst board.

- The production build and **67 deterministic tests pass**.
- The original **17 browser regression checks pass** against the expanded app. Its geofence fixture was updated to use an actual selected earthquake rather than assuming the current aircraft scan remained over New York after navigating.
- **10 expanded browser checks pass**: eight source connections; TfL traffic frames advance; selecting a camera adds it to the wall; DW playback time and decoded frames advance; country profiles load six actual-year indicators; radar supplies an observed frame timestamp; a live market panel persists; aircraft filters respond; mobile camera cards and drawers remain usable; no runtime errors.
- Isolated actual-source wall checks confirm two TfL clips decoding frames, two Caltrans snapshots loading, grid/hero/single views, rotation, source searching, and HLS-to-snapshot fallback.
- A native-HLS capability report was insufficient for Chrome: playback now prefers HLS.js when MediaSource is supported. Verified actual DW frames render at 1920×1080 with advancing playback; the live label is based on the source playlist and actual playback, not a hardcoded claim.
- TfL footage is explicitly **recent looping clips**, refreshed every 60 seconds; Caltrans fallback imagery is **updating snapshots**, refreshed while the player is open. Neither is mislabelled as a continuous live camera. Caltrans HLS connections timed out through this environment’s egress path, which does not establish that the operator is offline.
- HDOnTap embeds with denied framing policies and Iceland examples that failed playback were excluded. No access controls, signed-token restrictions or framing headers were bypassed.

Updated implementation screenshots: [atlas](docs/preview-desktop.png), [mobile](docs/preview-mobile.png), [traffic video](docs/traffic-video.png), [continuous broadcast](docs/live-broadcast.png), [country indicators](docs/country-indicators.png), [video wall](docs/video-wall.png), [radar](docs/weather-radar.png), [mobile camera](docs/mobile-camera.png).

**Deployment authentication resolved:** the user completed Vercel device authorization. The expanded build was deployed to the claimed project and verified anonymously on its public production URL. No environment draft changes or environment publication were performed.

Exact private Argos feature parity remains blocked as stated above; the expanded independent implementation’s listed functionality is verified.


## Final production verification

The user-authorised Vercel deployment is live at https://prompt-juniper-zxawiz4-turbo-twitch.vercel.app. See [deployment.md](docs/deployment.md) for its confirmed deployment ID and checks. Individual deployment/preview URLs remain protected; only the production domain was made public using Vercel’s standard production visibility policy.

All67 unit tests and all10 production browser checks passed. The initial strict six-indicator production check found an actual upstream life-expectancy timeout; the UI was corrected to disclose partial statistics, and the test now requires real population/GDP, valid dated numeric provider values, exact API-to-UI row counts, and a visible partial-data notice whenever a series is absent. No missing series is replaced by a made-up value. Actual production video checks require advancing time and decoded frame counts.

Exact private Argos parity remains unverified; the implemented independent expansion and production deployment are verified.

## Map scale and live-motion revision

The latest map revision is deployed publicly as `dpl_HmxwdhgAvWsKKKZTaDXDgo43oPho`. Its build and **92 deterministic tests** pass. All **17 desktop/mobile regression checks** and **10 expanded real-provider browser checks** passed against the preceding renderer revision (`dpl_ARQkjynqmhabnYMQJQ3NaHahGBTd`) with no browser runtime errors. The final polling-cadence/tooltip change has a dedicated slow-response regression check and separate public map validation.

- **323,540 real reference points:** 237,174 GeoNames places and 86,366 OurAirports airfields, with licence/source metadata. Low zooms use real-count clusters, individual records appear from zoom 6, and the app labels this catalogue separately from telemetry. Full archive generation validated all unique IDs, coordinates and per-zoom totals; unit tests verify its checksum, aggregate counts and known records.
- **Actual HTTP byte ranges:** the deployed archive returns HTTP 206 with a correct PMTiles header and total length, so the map loads viewport data instead of creating 323,540 React/DOM markers.
- **Live aircraft motion:** source-preserving display estimates stop after 15 seconds. Flights and ISS poll independently on an eight-second target cadence, one request per feed at a time. Two direct production polls seven seconds apart show 237 shared aircraft with changed actual coordinates and an advanced ISS source time. History contains only received observations.
- **Responsive rendering:** separate static/aircraft/ISS sources, incremental aircraft updates with worker backpressure, throttled hit testing, batched feed publication and buffered history writes reduce repeated work. Adaptive/Speed/Detail modes provide an explicit resolution choice.
- The 390-pixel public deployment has no horizontal overflow; layers, pulse drawer, catalogue summary, quality selector and media cards remain reachable.

Detailed measurements and reproducible browser commands are in [map-performance.md](docs/map-performance.md); anonymous API checks are in [map-live-api-checks.json](docs/map-live-api-checks.json). Universal zero lag and exact private Argos parity are not claimed.

The final cadence deployment also passed the short anonymous checks in [map-final-api-checks.json](docs/map-final-api-checks.json): correct range/count metadata, 212 aircraft with changed actual coordinates across two polls seven seconds apart, and advanced ISS source position/time. An isolated nine-second response delay produced a second request at ten seconds with no overlap, validating the start-to-start cadence correction.

Final production browser verification confirms 7.992–8.000-second flight request intervals, actual changed provider positions, loaded catalogue tiles and visible source-preserving aircraft motion with no runtime/motion-source errors. The interaction benchmark improved from 25.3 to 50.6 scheduling frames/second, using Adaptive/software resolution 0.65 rather than 1. Results and the quality tradeoff are recorded in the linked performance evidence.


## Feed compatibility, visible global markers and continuous-camera revision

Latest specific revision: **passed**, deployed publicly as `dpl_3bBYivjb9Ak4Y2oPnPsREahEeQDZ`. Exact private Argos parity remains a separate unverified scope.

- The actual all-feed failure was reproduced by removing AbortSignal.any/timeout: zero requests in the old public bundle. Compatible cancellation now connects all eight real feeds. Regional aircraft route failures and slow failed-catalogue retries were corrected; transient failures recover independently.
- All 98 deterministic tests and the production build pass. Seventeen regression workflows and ten expanded workflows pass locally; nineteen controlled YouTube protocol checks pass. The revised expanded media fixture is a real continuous HLS webcam, because sampled TfL media URLs fail upstream.
- Public production checks verify all eight feeds under the compatibility condition, actual advancing continuous HLS frames, 17 global sources, source/player status separation, filters, responsive mobile layout and zero runtime errors. Public failure injection verifies real automatic catalogue recovery.
- Static marker glows remain visible in Adaptive/Speed. Continuous webcams have vivid green/white rings, reference clusters use blue/lavender, and initial/reset globe-wide views include Asia/Oceania on desktop and phone. Map quality modes, source click, pan, zoom, reset and globe rotation pass browser checks.
- The 17 sources cover six continents/12 countries. One public HLS source was verified through decoded frames; sixteen YouTube sources were verified as currently live/playable by provider metadata. Googlevideo playback is blocked in this test network; runtime labels require actual player playback and never inherit LIVE from a static source flag. Provider failures, embedding denials, ended videos and stalled streams are disclosed.
- Eight operator-marked-available TfL sources returned sixteen media404s, including a full GET confirming S3 NoSuchKey. This is a bounded upstream outage sample, not a claim that every TfL endpoint was tested or is offline.

Evidence: [deployment](docs/deployment.md), [public browser checks](docs/world-live-public-checks.json), [public recovery](docs/world-live-public-recovery.json), [worldwide sources](docs/global-live-cameras.json), [protocol checks](docs/youtube-player-check.json), [desktop](docs/world-live-desktop.png), [mobile](docs/world-live-mobile.png), [actual live HLS](docs/world-live-hls.png).


## Current actual-flight / Safari-engine revision

Current specific revision: passed, public `dpl_5cYcdZopU9sscvhB9tFL8VPWMcpB`. All 119 deterministic tests and the production build pass. The previous metadata-first camera/default world-view presentation is superseded by close-up real-flight tracking and six actual decoded direct-camera sources.

- Aircraft provider instability was reproduced across regions. Public primary/fallback sources now have bounded timeouts, timestamp integrity, attribution, pacing and cooldowns. ProductionNY polls returned 821/810/809 actual positions with 718/724 changing coordinates; London 812 andTokyo 47 returned successfully.
- Public actual WebKit connected all 8 feeds;759 of 798 shared aircraft changed actual coordinates, and an actually rendered aircraft moved5.11pixels between unchanged source reports. London switching returned 811 actual aircraft. No runtime errors occurred. The test engine is Linux WebKit, not a physical Safari device; current WebKit did not reproduce the old unbound-fetch hypothesis.
- A genuine public CORS fallback recovered all 8 feeds when local static-preview API routes were deliberately replaced with HTML, with no fake provider payloads. Genuine JSON failures and cancellations remain visible.
- Default view at zoom 9, recognizable plane icons, report-age/provider metrics, zero-duration follow, detail-card offsets, continuous stale-status checks and stale-boundary continuity address visibility/motion issues. Local desktop/mobile/source-switch checks and actual outdoorHLS playback pass.
- Six default direct HLS sources have decoded-frame proof; sixteen YouTube alternatives are explicitly separate. No metadata-only source is counted as the primary verified-live playback set.

Evidence: [current deployment](docs/deployment.md), [public backend](docs/current-public-aircraft.json), [WebKit public flight](docs/safari-flight-public-check.json), [WebKit preview recovery](docs/safari-preview-fallback-check.json), [actual outdoor cameras](docs/verified-live-camera-recovery.json), [flight UI](docs/actual-live-ui.json), [desktop](docs/actual-live-flights-desktop.png), [phone](docs/actual-live-flights-mobile.png).


## Canonical site and readability revision

Current specific revision: **passed**, public `dpl_9WVQxtDig2rgfvcZeZpAgkd9U7f1` at **https://turboworld.vercel.app**. The existing project is renamed, the domain is verified and follows production, and the old owned production URL redirects with HTTP 308 while preserving paths/queries. Historical evidence is not rewritten.

The map uses clear dark styling, high-contrast aircraft and optional subdued reference records. Layers and the desk are collapsed initially, duplicate map overlays are removed, primary navigation is unified, main text/metadata are enlarged and touch controls are at least 44 pixels. The phone detail sheet leaves the selected aircraft visible. Inline RSS summaries and actual quote metrics/times avoid automatic external navigation. Full Layers and workspace features remain available.

All 119 deterministic tests, production build and eight actual-provider public interface workflows pass. Public WebKit connects all eight feeds and demonstrates 793 real aircraft coordinate changes plus actual rendered movement. Canonical preview fallback also passes with genuine remote responses. Zero runtime errors were observed. Exact private Argos parity remains a separate unverified request, not the result of these functional checks.

Evidence: [deployment](docs/deployment.md), [domain verification](docs/canonical-domain-check.json), [public workflows](docs/unified-site-public-check.json), [Safari-engine proof](docs/safari-unified-public-check.json), [desktop](docs/unified-desktop.png), [phone](docs/unified-mobile.png), [selected aircraft on phone](docs/unified-mobile-detail.png).

</details>
