# TurboWorld release verification, 22 December 2026

[Release status](../../deployment.md) · [Public requests](public-checks.json) · [Browser results](browser-results.json) · [Layout measurements](layout-checks.json) · [Camera providers](provider-checks.json) · [Recording measurements](recording-checks.json) · [Earlier audit](../2026-12-21-audit/README.md)

This check separates the public release, an unchanged checkout of [`43b3fb0`](https://github.com/TurboTwitch0/TurboWorld/commit/43b3fb0ab81f16c2cf38e4792ec288014ccfdab3), and the follow-up work on `fix/recording-duration-qa`. The canonical site was inspected without authentication. This verification did not publish a new build.

## Verification results

The ten groups of the [57-case browser run](browser-results.json) started on 22 December. The last six cases ran on 25 December after the runner restarted, using the same production assets. **54 cases passed on the first attempt.** All 57 have a passing result when the follow-up checks are included. The three initial failures are retained in the record.

- New York had too few moving aircraft to reach the initial zoom step. A London run passed the original pixel and angle checks. A later run also required increasing counts of aircraft-shaped objects. See [Aircraft rendering](#aircraft-rendering).
- The visibility check spent over eight seconds waiting for a rendered frame. A normal refresh occurred in the meantime. The same case passed in isolation and again with the landscape fixes.
- In WebKit the Durban camera did not advance before the media request was cancelled. Repeating the complete 39-camera audit recorded 17 advancing video streams and 22 snapshots. Chromium also passed the provider audit.

The separate 16-source YouTube wall returned metadata for all 16 broadcasts and **zero verified advancing streams**. Thirty Google Video requests failed at the network tunnel. The results below distinguish media decoding, player state and workspace layout.

## Public site

- The HTML, all 31 JavaScript and CSS assets, the aircraft model and the catalogue metadata matched the clean build at `43b3fb0`. The catalogue returned the correct 1,024-byte range. Deep links loaded and missing assets returned 404. Public content checks do not identify the Vercel deployment ID.
- All 18 production API checks passed. Responses included 170 aircraft in the New York sample, 24 hours of modelled air quality, an observed Kp value and 17 forecast intervals, and six country indicators with publication years. These were point-in-time observations.
- The release and follow-up previews each passed 23 checks in `scripts/verify_live.py`. These included separate comparisons of nine hourly air quality fields, five days of forecasts, NOAA observations and forecast intervals, and six World Bank indicators. At 07:30 UTC the follow-up flight scan reported 89 aircraft. It supplied 16 true headings and 39 ground tracks. The remaining 34 had no direction. The catalogue decoder found 237,174 populated places and 86,366 airfields. The lookup index contained 486,321 aliases across 2,039 buckets.
- A WebKit phone session retained the same aircraft identifier from the [globe](public-follow.png) to [Atlas](public-atlas.png) and back. The capture waited for a visible marker and 24 successful Atlas tile responses. The WLNG camera played through the same round trip.

## Reproduced issues

| Workflow | Observation | Follow-up check |
| --- | --- | --- |
| Director and camera downloads | A 7.53-second recording reported an infinite starting duration in Chromium. WebKit initially read 0.776 seconds and stopped a four-second seek there. | Both players read 7.53 seconds and sought to four seconds. Four existing files retained all 481 encoded packets and timestamps when duration and cues were added. [File checks](recording-checks.json) |
| Follow on a 320×568 phone | Expanding the flight sheet obscured the selected marker while a slow frame was pending. | Reserve the larger sheet's bounds before expansion and check the marker with the model deliberately unavailable. [Before](reports-before.png) · [After](reports-after.png) |
| Follow in 844×390 landscape | About 20 pixels of the 44-pixel reports button fell below the scrollable card in both engines. The original test checked whether the card itself was visible. | Reduce vertical gaps while retaining both timestamps and the full button target. Measure its top and bottom bounds before scrolling. Open it, read the last position, close it and verify Follow. [Before](landscape-before.png) · [After](landscape-after.png) |
| Atlas zoom buttons | With a visible flight card, zooming about the centre of the canvas pushed the selected aircraft beyond the left or top edge. In one motion test all 20 projected samples lay outside the canvas. | Anchor button zooms to the rendered aircraft while it is visible. Keep normal zoom behaviour after panning away. Verify the same ID, actual zoom level and hit target after each step. [Phone before](zoom-before.png) · [After two zooms](zoom-after.png) |
| Atlas Follow during an automatic scan | Recentring on a report 315 km from the scan centre triggered a new regional request. Follow was disabled for 247 ms even though the existing feed covered the aircraft. | Preserve the current scan for a move that focuses on a known report. A 337 km selection kept Follow available. Both engines requested new regions after an intentional pan. [Request and control traces](focus-checks.json) |
| Globe attribution | The development server's workspace stylesheet could cause removal of Cesium's own credit styles. The dialog appeared behind navigation. | Deduplicate identical base styles and check full overlay bounds, keyboard opening, Escape and focus return. [Before](credits-before.png) · [After](credits-after.png) |
| Atlas attribution | Some links had a 15-pixel target. Reference and regional credits together exceeded the available width in a one-row layout. | Keep the basemap and radar links in view. On narrow maps, **All credits** opens the complete list with a scrollable body. [Intermediate layout](layers-before.png) · [Phone](layers-after.png) · [All sources](layers-sources.png) |
| Radar and aircraft | On a short phone the timestamp and detail card left just 21 pixels for the aircraft. Toggling radar over an existing selection could hide the aircraft centre. | Use the space beside the timestamp when vertical clearance is insufficient. Recheck the ring when the badge changes size. [Before](radar-before.png) · [After](radar-after.png) |
| Failed online place search | Local Lisbon results pushed the retry button completely below the scrollable area's visible bounds. The status could still say “Searching” when only the catalogue was pending. | Name the pending provider and show retry controls before matches. Hold the real local index during an online outage and require the entire button and the top result to remain visible. [Before](search-before.png) · [Desktop](search-after.png) · [Phone](search-phone.png) |
| Screenshot timing | A smoke test could capture a blank mobile Atlas or a half-loaded basemap while still reporting success. | Wait for completed tiles and check errors. Verify an actual radar tile and timestamp. |

The recording tests delay a local WebM read to check navigation and duplicate-save guards, then release the original bytes. They inspect downloaded files with ffprobe, play to completion and seek in a fresh player. A new 80-frame Director export played to 7.822 seconds in both browsers. Both players also sought to 3.911 seconds. The [format notes](../../recording-compatibility.md) cover supported structures. The [performance notes](../../map-performance.md) describe the separate container stress test.

## Clean build and reproduction

The release passed 290 Node tests. Four new recording tests and three new map-layout tests bring this branch to 297. A clean archive of [`0b5cdd0`](https://github.com/TurboTwitch0/TurboWorld/commit/0b5cdd08a5882f2683d9287f18d45f4851102c70) installed 202 packages using the lockfile and an offline npm cache. It passed all 297 tests, TypeScript, the production build and the full catalogue lookup check. All 2,436 files in its build matched the tested preview byte for byte. The [build checksums](build-checks.json) cover the entry point, archive and JavaScript and CSS assets.

The screenshot review led to two more stylesheet changes. [Landscape spacing](https://github.com/TurboTwitch0/TurboWorld/commit/cc20604cd031bae068761ac1a20e97278d3e6d6c) made the entire reports button visible. A separate check of the open report found a 212×15-pixel aircraft provider link. The [touch target change](https://github.com/TurboTwitch0/TurboWorld/commit/2eebb6aa1bc33d9bff18085c877f499bf22cf0ec) gives that link a minimum height of 44 pixels on narrow or touch displays.

The [clean build with both changes](landscape-build.json) produced `index-CvRwujQ-.js` and passed the same installation, type, test, build and catalogue checks. Comparing both sets of 2,436 files after replacing generated asset names with their logical names showed one content difference. The immersive workspace stylesheet gained 394 bytes of landscape rules and 87 bytes for the link. The JavaScript logic was identical.

Run the following from a clean checkout. In two other terminals, start `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` and `npm run dev -- --host 127.0.0.1 --port 4175 --strictPort` after building. The live checks need internet access. Keep the output directory for each run separate.

```sh
npm ci
npx tsc --noEmit
npm test
npm run build
node scripts/verify_catalog.js --lookup dist
python scripts/verify_live.py
python scripts/browser_suite.py all --endurance
python scripts/browser_suite.py youtube
```

The full run used `index-CtUGbhDp.js`. The `all --endurance` command ran ten default groups sequentially. The checkouts used distinct local ports. The media harnesses load the development modules. The other workflows use production assets. The external YouTube wall has its own command and exit status. The earlier runs called each case with the repository's `browser_suite.execute` and reordered cases to start with the previously blocked workflows. The intermediate run repeated its first 24 cases after the search change. Some supplementary checks ran concurrently. Timing comparisons use a separate browser run.

Two additional checks ran on the same production assets after test-only changes. [Flight screenshots](https://github.com/TurboTwitch0/TurboWorld/commit/9522a18a152c3d47be658b7145d69a7e6fb9bd33) waited for the basemap. The desktop and phone sessions completed 508 and 18 tile requests respectively. The [density test](https://github.com/TurboTwitch0/TurboWorld/commit/da5c7c52c6f6f84c351ed5148750c048556ed4ee) chose a busy region before starting the browser. Run it directly with `TW_DENSITY_REGION=new-york python tests/aircraft-density-check.py` to keep the original location regardless of traffic.

The test surfaces include live providers and controlled errors. In particular, the flight timing fixture delays an empty, unavailable response for nine seconds. Camera recovery checks can interrupt the network or use a controlled player. The provider checks measure independent media responses and decoded frames. Do not use successful error-handling tests to infer availability.

## Interaction and recovery

- Two successive adsb.fi responses in the Chromium test had 78 aircraft in common. Reported positions changed for 57 of them. In WebKit, 58 of 77 shared aircraft changed coordinates. A separate WebKit pair measured 2.57 pixels of rendered motion between provider reports. The London scan returned 504 reports. Actual positions and any short visual estimates are distinguished in the [performance notes](../../map-performance.md).
- When eight local API routes deliberately returned HTML, WebKit used the canonical public API and received eight successful feeds. A separate imagery outage used 36 local tiles and recovered remote detail on retry. Three cold WebKit launches at 320, 390 and 430 pixels each fetched the 128,249-byte compressed entry script once. No script or stylesheet response body was transferred twice in any of those launches.
- The [layout run](layout-checks.json) covered 320×568, 360×800, 390×844, 430×932, 844×390, 768×1024, 1280×860 and 1920×1080. Across 34 states per engine, Chromium measured 952 controls and WebKit measured 953. Neither found horizontal document overflow, blocked centres or overlap failures. These checks exclude controls below the fold in a scrollable sheet, which is why the landscape button also needs a bounds test. The shortest measured mobile map credit was 44 pixels tall. The compact Details controls rounded to 42×44.
- Chromium cancelled 127 Esri tile requests and WebKit cancelled 106 during layout checks. All 233 were base imagery or label tiles. The logs recorded no HTTP failures, page errors or console errors in those checks. WebKit logged four warnings about the entry script preload. The three cold launches above checked actual transfer sizes separately.
- In Chromium and WebKit, the wall accepted 13 snapshots and three independently advancing HLS sources. It refused a seventeenth source, then allowed a freed slot to be reused. Chromium exercised direct and canvas recording. This Linux WebKit installation lacks camera capture support, so it verified the unsupported message and played the files produced by Chromium.
- The globe, Atlas, camera and workspace tests exercised manual retry, hidden-tab polling, selection handoff, lost WebGL contexts and unavailable code chunks. The workspace checks covered grouped alerts, imported GeoJSON, the damaged-data case, the 10 MB backup limit, storage failures during restore and two tabs editing saved state.
- Accessibility checks ran axe in 21 states at each of 320×568, 844×390 and 1280×860. They reported zero violations in those 63 scans. The rules that axe left for manual review included colour contrast, ARIA attributes and video captions. The scan does not certify accessibility. Some credits and the system bar still have smaller pointer targets on desktop. At 320 pixels wide, the seven-button navigation and compact footer retain 11-pixel text.
- Initial WebKit wall testing reached the workspace loading screen but exceeded the five-second dialog expectation during concurrent rendering. The final build opened the wall and passed the same check without changing that deadline. The search test now controls the order of the two requests and checks both the pending and completed states.

## Reading the results

The [case list](browser-results.json) separates the untouched release, intermediate runs and the final code. In the first release run, 55 of 57 cases exited successfully. The phone tracking check exposed a hidden aircraft. The polling test observed a second request at 13.35 seconds with a nine-second fixture, beyond its 12.5-second limit. It saw only one active flight request. The original camera audit exited successfully even though two providers lacked advancing frames.

The intermediate build at `f60ef3f` repeated the previously failing wall and search cases successfully. Three cases remained open. The stricter provider audit reported the IPCamLive failures and the motion check caught the zoom issue. The pagination test expected a second page when an overnight New York scan had just 40 matching airborne aircraft out of 93 reports. The [revised test](https://github.com/TurboTwitch0/TurboWorld/commit/1c23248cf67e7de0d679c8092cb22069483df0b9) verified that all 40 appeared without an extra page, selected a busier region, then required exactly 50 rows and working pagination.

A subsequent 53-case run on `index-CGSVW5C0.js` exposed an intermittent Follow failure on a 390×844 Chromium phone. The selected identifier was correct but the first tap did not activate Follow. The first run lacked event tracing. Three attempts with instrumentation all registered the tap, and one showed the button becoming disabled and enabled again before the tap. An independent test confirmed that the camera movement triggered an automatic change of region. The [Follow traces](focus-checks.json) include that reproduction, the patched result and a separate test of manual panning with the card open. They cannot prove the cause of the first missed tap.

A separate reproduction lost the aircraft after a single press at both 320×568 and 1280×860. After the fix the check performed two zooms in and two out, with an additional landscape case at 844×390. Pinch and pointer gestures continue to use MapLibre's own handlers.

## Aircraft rendering

On the final landscape and touch build, the independent silhouette test counted **5 → 20 → 72** planes on the globe and **1 → 12 → 54** in Atlas. The application reported 5 → 20 → 72 and 1 → 13 → 54 respectively. The middle Atlas screenshot contained one fewer matching shape than the preceding application sample. Median orientation errors were 1.55° and 0.88°.

The phone screenshots below show different live flights. For both captures the test deliberately blocked the 3D model so that the fallback silhouette had to remain visible. Sampling the same 49×49 area centred at (160, 108) after opening the report, the colour checks in `tracking-visual-check.py` found 0 amber ring pixels and 36 light pixels on the release. On the follow-up they found 146 amber ring pixels and 294 light pixels. The test also checks clearance before another WebGL frame can move the selection.

| Release, 320×568 | Follow-up, 320×568 | Local results during an online outage |
| --- | --- | --- |
| <img src="reports-before.png" alt="The expanded flight report covers the aircraft symbol" width="210"> | <img src="reports-after.png" alt="The flight and selection ring remain above the report" width="210"> | <img src="search-phone.png" alt="Retry place search and the local Lisbon result are visible on the same screen" width="210"> |

The reported zero-marker screenshot did not recur on these scans. The density test requires increasing counts at all three scales, independently matches the silhouette to projected provider observations, and checks heading errors. The original thresholds were retained. [Per-level results](aircraft-checks.json) include the number of source reports, application counts, image counts and the sample size for each angle measurement.

| Build and renderer | Globe image counts, wide to near | Atlas image counts, wide to near | Median heading error, globe / Atlas |
| --- | --- | --- | --- |
| Release, Mesa | 4 → 16 → 47 | 1 → 9 → 41 | 1.87° / 0.98° |
| Before search fix, Mesa | 4 → 17 → 39 | 1 → 9 → 27 | 1.33° / 0.90° |
| Before search fix, Chromium default | 4 → 17 → 40 | 1 → 10 → 25 | 1.44° / 0.82° |
| Before the automatic scan fix, Mesa | 4 → 9 → 18 | 1 → 6 → 17 | 1.40° / 0.94° |
| Final build in New York, Mesa | 3 → 12 → 21 | Timed out before wide view | 1.34° / unavailable |
| Final build in London, Mesa | 11 → 25 → 73 | 1 → 19 → 54 | 1.92° / 1.13° |
| London, Chromium default | 11 → 23 → 73 | 2 → 18 → 54 | 3.01° / 0.80° |

In the overnight New York test, Atlas had 31 moving aircraft among 74 reports. It timed out waiting for 16 visible markers before zooming out. The revised check counts live reports with speed above 80 knots before launching either map. It tries New York, London and Tokyo in order and requires more than 65 moving reports. It never selects a region based on a screenshot. In the Mesa repeat it found 32 in New York and 387 in London. It checked 78 globe headings and 50 Atlas headings with 368 successful Atlas tile responses and no tile errors.

The table retains the original image counts from the colour and size thresholds. Visual inspection of the [London wide view](london-wide.png) showed five planes and six false matches in the terrain. All six differed from the closest aircraft silhouette by 29.9% or more. The application count is sampled just before capture, so it can also differ when the camera or feed changes. In Atlas the same Mesa run reported 1 → 19 → 48 immediately before the screenshots. All 54 shapes in the last screenshot were planes.

The [silhouette check](silhouette-comparison.json) compares each candidate against 120 rotations of the actual sprite. It requires the count of shapes with at most 20% pixel disagreement to increase independently. The original raw count and heading assertions still run. On the saved London screenshots the corrected globe counts were 5 → 25 → 73 on Mesa and 5 → 23 → 73 in default Chromium. The Atlas counts were unchanged. These samples establish progressive visibility. They cannot establish why the earlier run detected zero markers.

With the aircraft model enabled, WebKit rendered a live flight in [Follow](follow.png) and [Cockpit](cockpit.png). A separate handoff test verified the same identifier from the [3D view](handoff-flight.png) to [Atlas](atlas-handoff.png) and back in 3D. It also reopened the [WLNG source](handoff-camera.png) and verified playback after the round trip. A separate 320×568 WebKit check selected a real airfield by keyboard with the online geocoder offline, saved it, checked local and online retries, and verified the globe target.

WebKit checked the high-detail city view at a 3840×2160 drawing buffer, the change to 1920×1080 in Speed mode, and a 390×844 phone viewport at device pixel ratio 3 with a 1170×2532 drawing buffer.

## Browser captures

These are original screenshots from the production preview. Images document layout at one instant. See the [player measurements](provider-checks.json) for video progress and the [layout checks](layout-checks.json) for control bounds.

| Workspace | Captures |
| --- | --- |
| Globe | [Desktop](desktop-globe.png) · [Phone](phone-globe.png) · [Image comparison in landscape](comparison-landscape.png) · [Landscape Follow in Chromium](landscape-after.png) · [Landscape Follow in WebKit](landscape-webkit.png) · [Open report](expanded-landscape.png) |
| Atlas | [Desktop](desktop-atlas.png) · [London](london-flights.png) · [Phone](phone-atlas.png) · [Follow at 320 px](phone-selection.png) · [Follow in landscape](landscape-selection.png) |
| Cameras | [Directory](directory.png) · [Outdoor HLS camera](outdoor-camera.png) · [Wall](wall.png) |
| Analysis | [Weather and air quality](conditions.png) · [Analyst Desk](desk.png) · [Country indicators](country.png) |
| Workspace tools | [Backup and restore preview](backup.png) |

## YouTube broadcast replacements

The first 16-player wall check found no advancing media. A separate check of official player messages found five unavailable broadcasts. All five returned player error 150. The other eleven returned both `isLive` and `isPlayable`. These flags describe the broadcast. Proof of playback requires observed media time and decoded frames to advance.

| Camera | Retired video | Updated broadcast | Published source |
| --- | --- | --- | --- |
| Airlie Beach | `09kxk_KOx-U` | [Whitsunday Reflections](https://www.youtube.com/watch?v=7EqdsR1KAq0) | [Airlie Beach](https://www.webcamtaxi.com/en/australia/queensland/airlie-beach-cam.html) |
| Natal | `8quWDK9i-v0` | [FVF DRONE LIVES 24H](https://www.youtube.com/watch?v=REMzX0-Sths) | [Praia dos Artistas](https://seetheview.com/cam/1054/praia-dos-artistas-forte-dos-reis-magos-ponte-newton-navarro-natal-live) |
| Buenos Aires | `yJUkpUO16TU` | [ARGENTINA NEWS](https://www.youtube.com/watch?v=1aEodCn83mI) | [Obelisco](https://overlookcams.com/es/cam/obelisco-de-buenos-aires/) |
| Koh Samui | `IkK0jDdISVs` | [STREETS OF THAILAND](https://www.youtube.com/watch?v=lB7qoou_-hc) | [Bang Po Beach](https://www.webcamtaxi.com/en/thailand/surat-thani/karma-two-palms-beach-cam.html) |
| Funchal | `BYd19W4uy0Y` | [Madeira-Web](https://www.youtube.com/watch?v=sf8BtlhCHo4) | [Funchal Marina](https://www.webcamtaxi.com/en/portugal/madeira/funchalmarina-cam2.html) |

The [operator checks](youtube-broadcasts.json) recorded the requested video ID, reported title and operator through TurboWorld's embedded player. All 16 updated targets returned live and playable flags in batches of up to four. Auckland still uses the channel's live URL. Its verification record now names the broadcast observed during this check. The catalogue keeps the same camera IDs for saved cameras and wall slots. Both browsers checked that all 16 links resolve to their intended embed targets and stay out of the playback-verified live filter.

The final [production-preview wall run](provider-checks.json) repeated the check with all 16 iframes at once. Each reported the same video ID and operator as the batch check. The browser reported 30 failed connections to Google video delivery hosts. No player demonstrated advancing video. The wall showed **0 playing · 0 live** and the separate test returned exit code 1. This run cannot establish how many videos will play on a network with working media delivery.

## Linux browser setup

The runner used Debian 13, Node 24.22.1, Python 3.12, Playwright 1.62.0, Pillow, Chromium 156, WebKit 26.5, GStreamer 1.26.2, FFmpeg/ffprobe 7.1.5 and Mesa software rendering. There was no X11 session. WPE WebKit ran headless with EGL and GLESv2. The main matrix requested Mesa through the shared Chromium launcher. Scripts that launch Chromium directly kept their own renderer settings. Rendering modes named by the web application cannot establish whether a physical GPU was used.

Follow the [browser instructions](../../../design-qa.md#reproduce). When packages must be extracted locally, use verified packages matching the system release. Add their library directory to `LD_LIBRARY_PATH`, point `GST_PLUGIN_PATH` at the corresponding GStreamer plugin directory, and preserve the system's TLS modules and certificate store. For this runner, additional dependencies included GLESv2, GTK 4, Graphene, HarfBuzz ICU, Manette, HIDAPI, Hyphen, WOFF and the GStreamer libav plugin. Check both the WPE executable and its bundled libraries with `ldd`. Check the HLS demuxer and H.264 decoder using `gst-inspect-1.0`.

The following wrapper illustrates the launch environment for Playwright's WPE build. Set `WPE_DIR` to the installed browser's `minibrowser-wpe` directory, make the wrapper executable, and set `TURBOWORLD_WEBKIT_EXECUTABLE` to its path. Standard installations may use Playwright's default launcher.

```sh
#!/bin/sh
set -eu
export WEBKIT_EXEC_PATH="$WPE_DIR/bin"
export WEBKIT_INJECTED_BUNDLE_PATH="$WPE_DIR/lib"
export WEBKIT_INSPECTOR_RESOURCES_PATH="$WPE_DIR/share"
export LD_LIBRARY_PATH="$WPE_DIR/lib:$WPE_DIR/sys/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$WPE_DIR/bin/MiniBrowser" "$@"
```

Two IPCamLive players on the release displayed a static poster and a spinner. Their playlists returned 200 or 206. GStreamer reported a missing decoder for `application/x-hls` even though `hlsdemux` and `hlsdemux2` were installed. Setting `WEBKIT_GST_ENABLE_HLS_SUPPORT=1` enabled native playback. The first implementation set the variable after starting Playwright and its driver never received the setting. The corrected provider audit sets it before starting the driver on Linux WebKit and respects explicit overrides.

With the flag disabled, the updated audit returned a nonzero exit for Camps Bay. With the automatic setting, the same player advanced at 1920×1080. In the first full retest, the decoded frame counters advanced from 4 to 20 at Camps Bay and from 8 to 40 at Portillo. The complete native-HLS run verified 17 moving videos, including a recorded clip, and 22 snapshots.

These tests cover desktop Linux engines, simulated phone viewports and public media available at the time. They leave physical Apple devices, real GPU throughput and YouTube decoding on other networks unverified.
