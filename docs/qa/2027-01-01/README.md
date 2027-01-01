# TurboWorld verification · 1 January 2027 UTC

This record covers the work on `fix/playback-and-globe-readiness`. The tests ran on Linux with Chromium and Playwright WebKit. Browser replays use captured reports or controlled media. Live provider checks are listed separately. No test here measures an iPhone's hardware or the installed Safari app.

The closing tree passed TypeScript with `--noEmit`, 552 Node tests, 16 Python directory tests and a production Vite build with entry `index-BI1H2VTe.js`. The catalogue contains 8,407 regional entries across 5,794 sites, plus 134 links to external camera pages. These are listings. Availability varies.

## Camera additions in the closing build

The regional directory adds 269 still views. The application identifies them as **Snapshot**. File modification time and observation time can differ. Source media stayed with the publishers. [Camera sources](../../camera-sources.md) lists the discovery repositories, operator links, terms and credits.

| Source | Added | Checks |
| --- | ---: | --- |
| USGS HiVIS | 192 views across 29 US states | Of 246 rechecked stations, 238 had two distinct, decodable JPEGs and fresh dates. Review excluded 46 more for image quality, subject or update delays. Real phone-sized players opened Savannah River in Chromium and Bright Angel Creek in WebKit. Each received one 720 × 405 JPEG with a readable file time, aged 258 and 323 seconds respectively. |
| MeteoSwiss | 31 views | All 36 candidates passed the initial file check. The selected 31 passed visual review. Two operator images were tested in the application. A second network-wide sample was not completed. |
| AviationWX | 32 views at 20 airfields | Two public inventories showed newer capture times for each selected view. Each had a decoded, visually reviewed JPEG and a local airfield match within 500 m. This is a sample from the available network. |
| National Park Service | 14 views | The full and smaller files each changed across checks, as did the station observation times. Each reading was under 45 minutes old. One additional viewpoint was too obscured to include. |

A mobile button hit test caught a clipped second airport view even though Playwright could scroll it into view to click it. The expanded list now scrolls into the available space after the camera directory loads. In both Chromium and WebKit the controlled 1280 × 860 Atlas and 390 × 844 globe trials passed. They also checked an older file, a new file, fitting and enlarging a panorama, a return to normal aspect ratio and the lack of an image request before selection.

The isolated development trial used a larger candidate list than the final directory. With actual operator images, WebKit opened Vernonia (05S) in Atlas and Chromium opened Mulino (K4S9) in the globe. Each requested one JPEG and received HTTP 200. Vernonia measured 2560 × 720 and was 123 seconds old. Mulino measured 2375 × 720 and was 71 seconds old. Other feeds in these pages were controlled to keep the test focused on the selected camera.

### Scope at close

An extra WebKit endurance run on an earlier build was stopped after about four hours. Its saved checkpoint had 247 samples and 13 interruptions, including frame-age and delayed callback checks under software rendering. It did not establish a twelve-hour pass. Separate results below identify the builds and test lengths used. The full browser matrix was not repeated on this closing tree. No physical Apple device, hardware GPU or unrestricted YouTube wall test was available here.

## Camera map and navigation

On the same Finland view, the globe allocated 104 pairs of graphics for 104 visible locations or groups, down from 5,547 pairs. Filtering to offscreen Japanese sites released every pair. The 104 visible IDs, positions to 0.1 CSS pixels and symbol keys matched the earlier build on return. A slow initial upload previously left 94 groups without symbols for two frames. With the change, the first frame had 104 targets. The group numbers then replaced the temporary dots.

On `c01731e` both browsers passed `globe-camera-budget-check.py`. Each showed all 56 unobstructed groups, zoomed into a group of 45 sites, showed all eight remaining unobstructed groups and selected a newly visible Finnish station by tapping its symbol. The test intercepts the image after selection. The [measurements](../../map-performance.md#drawing-the-camera-directory) describe what was counted. The regional checks on this build also covered three views sharing a marker, reopening a saved link to a withdrawn Iowa camera and fitting a wall with Alberta and British Columbia credits.

In Atlas, `nearest-flight-check.py` passed on this build in both browsers. It used an unchanged ADS-B report from the THY1 fixture. The nearest-flight action cleared the other map controls at 1280 × 860, 844 × 390, 320 × 568 and 390 × 844. It disappeared while offline, returned on reconnect and disappeared when the report expired. A tap on a fresh run selected the aircraft, kept the current scan region and zoom, and left Follow off.

## Playback under controlled failure

The real Venice streams exposed a failure during an encoder reset. A moving playlist acquired an end tag and several of its final media files disappeared together. Two different observations matter here. The publisher can still stop supplying video. The player can avoid asking for the same missing file over and over after the broadcast closes.

On `0672c71`, `stream-restart-check.py` passed all ten Chromium cases and eleven WebKit cases with zero page errors. They use H.264 video with controlled playlists. With the third-last segment missing from a newly ended playlist, the previous build requested that missing file four times in each browser. Each browser on the revised build requested it once, drained the playable video and started a new load with distinct footage.

| Engine | Time from last frame to first new frame | Decoded frames observed on new load |
| --- | ---: | ---: |
| Chromium | 1.56 s | 17 |
| WebKit | 2.13 s | 20 |

The cases also cover a deliberate pause, a finite clip, a frozen decoder, a frozen playlist, switching renditions, dated sequence resets, repeated closure, the missing final segment and a delayed playlist update on WebKit. These measurements apply to the controlled cases only.

## Aircraft and camera clearance

The production build at `9b8459b` passed the Chromium aircraft density check over London. These are three separate zoom levels on a 1440 × 1000 CSS pixel map. The source returned live aircraft. Counts are expected to change between runs.

| View | Wide | Regional | Near | Measured headings | Median error |
| --- | ---: | ---: | ---: | ---: | ---: |
| Globe | 6 | 24 | 74 | 79 | 2.8° |
| Atlas | 2 | 16 | 54 | 56 | 0.8° |

In an isolated Atlas replay of two reported flights, a filter of just two Maryland cameras could hide CPA840 even when their cluster was clear. Another pair let the icon for AAY869 cover the number on its cluster. The [replay](../../../tests/atlas-cluster-clearance-check.py) renders the real MapLibre layers over blank local tiles. Before the change, both filters gave wrong results on both applications of each filter in Chromium. At `1d1672f`, Chromium and WebKit each passed ten changes or initial states. Clicking CPA840 selected the aircraft. Clicking the overlapping cluster on the other view expanded it. The fixtures do not load remote cameras.

## Public camera checks and outages

The January wall checks distinguish service availability, frame movement and recording. Two NOAA GML images returned HTTP 503 here at 07:35 and 07:36 UTC. The original wall checks at `9b8459b` failed at the custom Utqiaġvik photo after the 6.839 s direct Chromium clip and the 8.688 s Chromium canvas clip each played through and sought correctly in Chromium and WebKit.

The optional `--wall-stills polar` run uses Yellowstone for the custom photo, plus USAP and the Norwegian Polar Institute on the wall. It still requires 13 loaded images, three HLS videos advancing together and rejection of a 17th source. It leaves the default NOAA checks unchanged. In the first attempt a direct Chromium capture was short. TurboWorld warned that 5.9 of 11.2 seconds had been saved. ffprobe measured 5.928 s. A separate 17.341 s canvas recording passed in both playback engines. WebKit reached the full grid but logged three CORS errors from redundant Yellowstone HEAD requests.

At `d7d037c` both engines passed the controlled `imageOnly` and `imageHttp` cases. A display-only custom image required one unchanged GET. HTTP 403 and 410 paused polling even across a simulated network return and twenty minutes of clock advancement. Explicit retries showed the subsequent 404 and 503, then a good image cleared the error. HTTP explanations require the browser to expose the status.

At 07:46–07:48 UTC the Caltrans catalogue offered `caltrans-4-410` at Alum Rock Avenue. The stream failed with HTTP 503 in Chromium and an access control error in WebKit. Both browsers showed the labelled photo. Neither recorded a successful video check.

The 07:52–08:00 UTC browser sample on `1d1672f` requested 46 entries per engine. It ran the real development player. Both loaded 19 stills. Chromium found 22 advancing videos plus one Caltrans snapshot fallback. WebKit found 23 advancing videos but also reported access control errors on the Caltrans stream. The four NOAA GML stations returned HTTP 503 in both browsers. Both audit commands exited nonzero. The sample includes a recent clip, so the advancing count does not describe 22 or 23 continuous webcams. The four preset cameras at Jeju, Douarnenez, Tybee and Camps Bay advanced in both runs.

## A saved camera wall

On `1d1672f`, choosing **Load verified live wall** after saving two cameras removed both IDs and saved an empty list. The wall could also report zero sources while showing the saved pictures. On `136e827`, the [preset regression](../../../tests/wall-presets-check.py) passed in both production browsers. It verifies that the original wall stays unchanged until selection, switches to four distinct cameras while offline, and recovers the four saved IDs after reload. This test uses a local image for layout. The separate provider run above checks real playback.

In rotation mode the old picture extended 104 CSS pixels beyond the editor at 320 × 568 and 433 pixels at 844 × 390 in the baseline reproduction. The replacement keeps all rotation controls at least 44 CSS pixels wide and tall. Both engines passed visibility, hit testing, horizontal fit and separation of the tile from the custom form at 320, 360, 390, 430, 568, 667, 768, 844, 1280, 1440 and 1920 CSS pixels wide. The three short landscape runs used 568 × 320, 667 × 375 and 844 × 390.

## Station age and retry checks

All three `--wall-stills polar` cases on `136e827` failed at the three-camera grid. In each screenshot, USAP's Elevated Station from ARO returned HTTP 503 and Zeppelin loaded. The Yellowstone custom camera loaded and the redundant HEAD errors did not recur. Chromium recorded direct and canvas 1280 × 720 VP8 clips from WLNG. ffprobe counted 37 frames in 8.726 seconds and 54 in 13.387 seconds. Both downloads played through and sought correctly in both browsers. These are low frame rates on the shared runner. WebKit correctly reported that its MediaRecorder was unavailable.

The USAP status returned both flags set to Live. At 08:14 UTC a check of the exact rotating file returned a 07:39:19 UTC modification time, 2,083 seconds old. TurboWorld rejected that photo. In the revised local development service at 08:18:45 UTC the 503 included the checked file time and 30 seconds of retry delay. Four seconds later, the cached failure returned 26 seconds of delay. The first retry used to hit that same cached failure.

A controlled HTTP and clock test failed before the fix. Afterward, Chromium and WebKit each waited until both the 30-second hold had elapsed and the tab was visible. Each requested exactly one replacement listing, decoded one picture, and stopped requesting when paused. A second test exposed a separate 30-minute grace period on the paused picture. Now the same 20-minute age limit applies when the player is paused. INGV uses its own 15-minute limit.

On `680a00c`, production WebKit received a 503 at 08:21:23.96 UTC for the 07:39:19 image and waited until 08:21:55.10 before the next request. The other South Pole lens was also old when checked separately at 08:23 UTC. Neither observation certifies a fresh picture.

## Aircraft model and fallback

On `680a00c` Chromium followed MXY9074 on the 320 × 568 layout. Its ADS-B report indicated 38,000 feet, 428 knots, and a track of 212°. All four checks in `tracking-visual-check.py` passed. The glTF aircraft appeared above its card with real satellite tiles underneath. Cockpit retained the selection with a clear horizon. A distinct run within the test forced an asset outage. The bright aircraft symbol remained visible with the reports panel both collapsed and expanded. I inspected all four captures. The renderer was Mesa llvmpipe through ANGLE, so this demonstrates the 3D model path on a CPU. No hardware GPU measurements were available.

## Preserving saved cameras

The Seattle and Iowa review checked 390 Seattle playlists and 559 Iowa playlists, including a featured Iowa feed outside the 558-row regional list. On `8c3b8c1`, 27 repeated Seattle 404s and 19 unavailable Iowa camera pairs retain their saved locations as operator links. Fifteen Iowa entries with failed video still have verified changing photos. A new media path is eligible independently. Among Seattle's other playlists, 354 eventually returned a playlist and nine had inconclusive errors. Listings alone do not earn a verified live label.

The same build passed TypeScript, 525 Node tests and the five selected functions in `regional-camera-check.py` on production Chromium and WebKit. These covered the two road maps, a saved photo outage, a second failed station view, globe selection and an unavailable stream. The real imagery behind the cards loaded. Media failures and alternate station photos in this test were controlled. At 320 × 568 both operator cards kept their links and headings inside the panel. Before the final build, a draft with colliding React keys showed three Return buttons. The test now requires exactly one, verifies focus on both swaps and checks that the adjacent player stays mounted.

## Three minutes at Cedar Rapids

An instrumented Chromium check of Iowa DOT `iowa-d6tv04` on `680a00c` recorded 192 successful media responses. The test itself failed with a missing compositor timestamp. The video had reported decoded frames before the first compositor callback. The revised test waits for two distinct presented frames in browsers that support this counter, then starts the complete observation period. It rejects non-finite JSON and checks frame age at the first sample and every 30 seconds thereafter.

In the real 08:35 UTC Chromium retest on `8c3b8c1`, all seven samples showed Live HLS at 480 × 270. It received 199 successful Iowa media responses, with no other media status and no traffic after close. The browser reported 1,718 distinct presentation callbacks. The decoder's displayed count rose from 78 to 2,197. It also reported 599 cumulative dropped frames and a longest presentation gap of 2.93 seconds. A single stream can stay connected while the machine still drops frames.

A 120-second WebKit run on the same build also passed. Five samples showed the live 480 × 270 feed. It recorded 1,260 distinct compositor callbacks, 16 dropped frames, a 1.65-second maximum gap and 133 successful media responses. Neither browser made a media request during the eight seconds after close. Both used MediaSource.

## Traffic wall performance

The camera wall checks the Maryland traffic picture for an operator notice. That notice moves, so playback counters alone cannot distinguish it from a working camera. During a controlled 16-tile Chromium run, seven Maryland tiles alternated reading the video element directly and reading its current VideoFrame. The 47 direct calls took a combined 4,517 ms. The 47 frame calls took 602 ms, including construction. Their 90th percentiles were 180 ms and 38 ms respectively. The fixture used generated motion, and the timing applies to drawing those pictures on this host. It does not measure real network latency.

That first experiment did not solve the problem. A full CPU profile showed that the expensive work had moved into the pixel read. Both browsers correctly rejected the moving outage pattern, but a busy wall could still block the controls. The next experiment compared four ways to inspect the same pictures under load. Median main-thread time was 129 ms drawing and reading the video element, 229 ms drawing and reading a VideoFrame, 145 ms copying RGBA pixels and 0.2 ms sending the frame to a shared worker. Those figures measure the time spent on the playback thread. Sampling still consumes CPU in the worker.

An interim 94-second Chromium run with the first experiment used the six Iowa, seven Maryland and three Norwegian cameras in **Lower-resolution traffic**. All 16 clocks and displayed-frame counters advanced within 17 of 22 shared intervals. One interval also showed Live HLS on all 16 at both ends. Between seconds 43.6 and 46.6 every player gained at least 20 displayed frames and 2.98 seconds. The browser reported no HTTP failures, player errors or page exceptions. This was intermittent success. The final screenshot showed 12 live tiles and four starting. An earlier 83-second run on `680a00c` had three common intervals out of 13 and four Iowa media 404s. The operator responses and CPU load varied between runs.

## Buffered playback and polar service messages

The browser can deliver a waiting event, keep presenting frames, and dispatch their time updates late. With five time updates deliberately held back on a generated H.264 feed, both browsers briefly displayed Connecting while 15 frames advanced. The player now checks for actual frame and clock progress at the end of the grace period. On the same case Chromium and WebKit kept the playing status. A simulated freeze still gave a warning. Both recovered to the current end of the buffer with one seek.

At 09:00 and 09:01 UTC the two real U.S. Antarctic Program listings marked the camera Live but also said “Waiting for Satellite Visibility”. The endpoint correctly withheld the old image. It now returns a fixed satellite-wait reason for exactly this combination and a matching station filename. The browser explains the wait and respects the cooldown. In controlled tests Chromium and WebKit covered this response, the stale-file response, backgrounding, recovery and a paused picture aging out. These tests do not imply that the station had resumed transmitting.

The implementation on `5029c43` uses a shared worker on compatible walls, one pending frame per Maryland tile, with no camera URL sent to the worker. Each frame handle is transferred, sampled at 64 × 40 and closed. If the browser cannot transfer frames, the original canvas check remains available. A blocked read cannot trigger another route, and an expired sample cannot indefinitely preserve a Live decision. This change does not change the source resolution or recording permissions.

Both browser engines sampled the animated notice four times and the generated working picture four times in the recovery exercise. Each opened and closed two workers. Both also passed the three-segment playlist test, advancing through two window changes. A controlled Chromium profile with 16 generated feeds recorded 187 long tasks totalling 33.4 seconds against 228 totalling 46.6 seconds before the change. Main-thread script time per second dropped from 0.48 to 0.30. The total process CPU rate increased from 0.97 to 1.11. Motion on all 16 feeds together appeared in 15 of 18 consecutive intervals in this run and all 17 before the change. These single profiles demonstrate a reduced main-thread cost and a remaining CPU limit, not a guaranteed playback improvement.

## California preview

At 09:06–09:08 UTC the current operator directory listed Caltrans 3-232, 7-268 and 4-36. Chromium got HTTP 503, 503 and 403 respectively from the stream host. All three displayed the operator's separate snapshot with the Snapshot label. The diagnostic stopped on the access restriction and failed the video check. No candidate was promoted on the strength of an accessible still. In particular, the earlier moving 4-36 result in two browsers does not guarantee later service.

## Real traffic wall after the worker change

The Chromium production preview on `5029c43` observed 24 samples over 92.7 seconds. In 21 of the 23 intervals, every camera advanced both its media clock and displayed-frame counter. All sixteen showed Live HLS at three samples. Only one pair of adjacent samples met both the live-label and motion conditions for all sixteen. Between 9.9 and 12.9 seconds each camera gained at least 26 displayed frames and 2.948 seconds. All sixteen retained their original player sessions. The report recorded zero HTTP, stream or page errors. The final screenshot showed 13 live. These are six Iowa, seven Maryland and three Norwegian public HLS feeds. They are separate from the YouTube and California cases. Neither a single screenshot nor the best interval demonstrates continuous simultaneous service.

## A camera that has stopped

A screenshot of the controlled outage in Chromium and WebKit showed Feed unavailable twice, a time labelled Loaded here and advice about live-feed latency. Those last two fields belonged to the moving notice. On `2ad049f` each browser showed one failure label and the operator explanation. The page retained Retry feed, the source and the link to alternatives. After restoring video, the load time and latency note returned. Both 390 × 844 screenshots were inspected. The stale and satellite-wait cases also passed in both engines.

### Station retries and search

On the production build at `2ad049f`, WebKit at 390 × 844 saw “Waiting for a satellite link to the station” for ARO at 09:37:33 and again at 09:38:05 UTC. Both responses were 503 with a 30 second hold and no usable image. The second attempt closed “Try other snapshots” under the viewer's finger. Isolated Chromium and WebKit tests reproduced the disclosure closing, then passed after keeping it mounted through the request. Both kept the first choice focused and Enter selected the same alternate station. Eight controlled retry and image checks passed per engine, including rejection of withdrawn files and returning from a hidden tab.

On `06e1ed0` both engines passed the 3D and Atlas regional search and saved-wall flows with a controlled directory. WebKit needed a separate rerun after a timeout loading workspace tools on a page reload. With the regional catalogue before adding weather stations, plain “Tromso” went from zero results to three, “Bodo” to six, “Hveragerdi” to three and “Kjaer” to one. The lists retain the publisher's spelling. These extra search forms apply only to cameras.

A second 390 × 844 WebKit check on the candidate that retains the menu reached the actual USAP service. The first request at 09:59:11 UTC and the retry 30.4 seconds later both returned 503 for the satellite link. The expanded list remained usable. Tapping the radio telescopes selected that tile, identified it as temporary and preserved the saved ARO ID. The other station also reported satellite trouble at 10:00:19 UTC. Neither returned a photograph during this run.

### Consistent flight readings

A screenshot at minute 30 of the VJT783 endurance run showed 9,300 ft and 264 kt on the selected card beside 9,150 ft and 263 kt on the row. A separate browser replay of four saved SKW5327 reports reproduced the cause. The row changed before the card on all three updates in both Chromium and WebKit. The revised card resolves the selection in the render that displays the scan. The existing retention logic still keeps the most recent known report when a later poll fails. A DOM observer recorded four matching readings with no intermediate disagreement in each engine, down from seven pairs including three mismatches. This is a presentation fix. No provider values were edited.

At `578308d` the same 3D search, camera switch and share tests passed in both browsers. In a separate 3D phone layout pass on the label change, the Norway operator line went from overflowing the available width in all eight Chromium sizes to fitting in all eight. WebKit also passed all eight sizes. Each first result received a centre hit. No visible button, search field or filter inside the panel was under 43 pixels in either dimension. The final 320 × 568 check keeps Nearby, Browse all and Saved in one row with 44-pixel controls and leaves room for the filters above the first result. TypeScript, all 534 Node tests and the production build passed with entry `index-BQsF8Bcr.js`.

### Last-known aircraft and Follow

In the 60-minute Atlas screenshot, an aircraft that had left the scan was still selected. A current plane overlapped its last-known marker. Selected reports that have dropped from a scan use a separate layer. The live icon spacing calculation was skipping this layer.

On an isolated map with two genuine New York reports, the projected centres were 24.4 CSS pixels apart. Both Chromium and WebKit failed to protect the selection before the fix. In the retest both showed one current icon, hid it when the other report was selected, then restored it when the selection cleared. The current aircraft stayed in the scan count throughout. No positions were moved. The earlier cluster and angle checks still passed.

On the production assets for `c356499` both browsers passed the full `scan-continuity-check.py` replay. The test controls both the report clock and elapsed poll time, waits for the map to consume each exact fix before comparing the archive, and counts the manual ISS requests. This prevents a slow software renderer from consuming the second scan before the test taps Follow. Aircraft selection made no early request. The two subsequent checks confirmed one region change and reuse of the new region. Another case delivered a late result after Unfollow. A brief loss of coverage kept Follow waiting without adding a position. An extended gap released it and raised a dismissible notice naming the aircraft. The 3D replay covered Follow, Cockpit and the last fix on returning to Follow. The ISS checks include an older response, reconfirmation of the same report, metric CSV, finding a previous observation and deleting reports without reinsertion on the next poll. These are controlled reports. A screenshot taken before an imagery layer settles is not used as proof of tile quality.

### Incomplete globe builds

A scratch preview moved the output folder too early. The Cesium plugin logged a failed copy after Vite printed its success line, but the command exited 0. We reproduced this separately with a tiny Vite build in a temporary folder where a file blocks the Cesium output directory. `tests/build-assets.test.js` failed on the old plugin and passed on the new write hook, which propagates the filesystem error. The preview used for the early camera prototypes was repaired from the same dependency and compared byte for byte before use.

At `8756e27`, TypeScript, 535 Node tests and Vite passed. A recursive comparison found the same 343 files, with the same bytes, under `cesium/` as in the previously completed build. The engine still loads on demand. The change prevents a false success when the output directory cannot be written.

### Shared cameras during a map outage

Two different failures previously prevented a link such as `?camera=hktd-H429F` from showing a working camera. Failure to load the Cesium engine left the link waiting for a ready signal. Failure to load TurboWorld’s separate 3D renderer replaced everything with a page recovery screen.

At `81ec432`, `camera_before_map` in `regional-camera-check.py` passed in both browsers with HTTP 503 injected at each file separately. The Hong Kong photo was a controlled image. In all four cases the player mounted while the map was unavailable, the source attribution remained visible and the same image element survived the retry. Each case used one GET for the image and one directory request. We checked the centre hit on the image, retry and Atlas controls at 390 × 844, 844 × 390 and 320 × 568. After recovery, the globe centred within 0.002° of the published site.

The standalone map recovery tests also passed. All five `startup-recovery-check.py` scenarios and all three `optional-retry-check.py` scenarios passed in each browser. The latter exercises interrupted downloads of the player, featured and regional directories, tools and wall. The ordinary map-only launch still avoids downloading the camera player. TypeScript, 535 Node tests and the production build passed with entry `index-oAMgdEhD.js`.

### Original camera wall with NOAA restored

The Utqiaġvik image returned HTTP 200 at 11:11 UTC. From 11:11 to 11:24 I reran all three original `camera-wall-check` cases against the production build of `81ec432`. WebKit 26.5, Chromium 156 and Chromium with the canvas recording path all passed. Each wall loaded 13 images with zero image errors. The WLNG and two Jeju streams advanced together in the same observation window. All three runs rejected a 17th source, reused a freed slot and unmounted the players on exit. The checks included the failed custom camera write and seven window sizes between 320 × 568 and 1440 × 960.

| Recording in Chromium | Duration | ffprobe decoded | Chromium playback | WebKit playback |
| --- | ---: | ---: | ---: | ---: |
| Direct capture | 9.129 s | 38 frames | 38 frames | 37 frames |
| Canvas capture | 7.193 s | 38 frames | 38 frames | 37 frames |

Both files were VP8, 1280 × 720. Both engines sought to the middle of each file and played to the end. The Linux WebKit build lacked MediaRecorder and used MSE for HLS. Earlier NOAA outages are recorded above. These runs establish availability for those particular photos during this check.

### Station functions and real pictures

Between 11:25 and 11:29 UTC `camera-provider-audit.py` on the development server at `81ec432` rendered the following seven public photos in both engines. The [station sample](../../camera-sources.md#checking-station-functions) covers Keelung, SCT, both Japanese image formats, INGV, ARSO and USAP. Every photo displayed the Snapshot label.

| Station | Decoded dimensions in Chromium and WebKit |
| --- | ---: |
| `klcg-T000002` | 800 × 450 |
| `sct-nc85` | 704 × 480 |
| `moej-113` | 1280 × 720 |
| `jma-10401` | 640 × 360 |
| `ingv-emov` | 1024 × 768 |
| `arso-1402-n` | 800 × 600 |
| `usap-torgersen` | 1280 × 720 |

WebKit used the Keelung station function. Chromium read the stream directly and recorded `net::ERR_ABORTED` from its municipal host. The first complete JPEG decoded. The multipart reader cancels the rest of that response as covered by `tests/keelung.test.js`. The other thirteen camera results had empty network failure lists.

## Expanding the public camera directory

Repository links in [camera sources](../../camera-sources.md#discovery-and-attribution) identify discovery leads. The app uses the publishers' own listings, media and terms. A successful file check means the operator delivered a decodable image during sampling. File age is based on HTTP Last-Modified unless a different clock is specified. A photo can go out of date after a check.

### Weather stations in Europe

| Publisher | Added | Evidence |
| --- | ---: | --- |
| ČHMÚ | 74 views at 67 sites | Reviewed 99 views. For each retained view, both JPEGs were unique within their sample. The modification time advanced, the centre of the image changed and the institute's visible credit was checked. In the second pass, 10:42–11:55 UTC, the files were 18–499 seconds old. |
| MeteoGalicia | 32 | Full and small images changed between night and day. The day sample had five 3840 × 2160, 22 full HD and five 720p pictures. Operator thumbnails totalled 139,514 bytes versus 5,806,842 for full pictures, a 97.6% reduction. The player uses full images and the compact wall requests the small files. |
| MET Norway | 10 | Compared 30 December with 1 January. Bø i Vesterålen sent a 187-byte non-image marked JPEG on the first attempt. At 11:02 UTC the station returned a new 1280 × 960 JPEG. All ten accepted images had changed. File age was 7–849 seconds. Test stations are marked experimental. |

The MeteoGalicia listing returned a null collection in a successful response at 09:30 UTC. At 11:10 the 34 entries were back and the 32 selected pairs agreed with the earlier listing. The refresh script now rejects this failure without replacing the working directory.

### Additional traffic video

On 1 January, 24 additional Norwegian public road streams showed moving video in Chromium 156 and WebKit 26.5. The two samples ended at 11:31 and 11:55 UTC. The lowest frame increases were 16 and 27 respectively. All player clocks advanced by at least 2.5 seconds and the published URLs matched across engines. This brought Statens vegvesen to 45 checked streams. The untested HLS listings remain searchable separately.

### Loading the same cameras in TurboWorld

The first Chromium pass displayed Cheb and České Budějovice (1600 × 1200), Bø i Vesterålen (1280 × 960) and Hurum (640 × 480). Both Galicia images failed. WebKit displayed all six. A separate Chromium run saw 341-byte HTML errors with HTTP 500 for both Galicia URLs, despite successful image downloads outside the browser.

The Galicia function checks the operator address and image size against the directory, bounds the response and returns the original JPEG with its own file time. At 12:14–12:19 UTC the updated player displayed Coruña-Langosteira at 3840 × 2160 and Ribadeo at 1280 × 720 in both browsers. All four showed a dated Snapshot with the source credit and no failed requests. The smaller Coruña-Langosteira file returned at 12:20 UTC was 280 × 158. The portal's smaller image has its own timestamp. On a static host without functions, browser support for direct images still varies.

In both engines, a controlled Galicia wall requested the small photo. The open player used the larger one. An older response, a missing function and a refusal left the previous image and its original time visible. The refusal paused refresh. In a separate layout test, one long Calgary junction name lost its ending at 568 × 320. Letting touch captions wrap kept the full name visible on both engines at widths 320, 360, 390, 430, 568, 768 and 844. At 568 × 320 the photo measured 142 pixels high and its source link was still visible below it. Switching views kept all five sources and made no extra image requests.

## Flight history storage

Ten local flight requests around London at 12:01–12:04 UTC returned community ADS-B observations from adsb.fi and ADSB.lol. The normal history function retained 5,000 rows. Each timing used the same 4,193,720-character JSON string in a browser worker. The order alternated in seven pairs, with the first sample per implementation excluded from timing. Every output was inflated by TurboWorld and compared with the original text. Timing covers encoding in the worker, excluding message transfer, decoding and localStorage writes.

| Browser | Previous stored characters | New stored characters | Median previous | Median new |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 885,273 | 673,181 | 688.5 ms | 441.1 ms |
| WebKit | 885,273 | 707,269 | 951 ms | 517.5 ms |

The built-in CompressionStream reduced the example by 24% and 20% respectively. Timings varied considerably under software rendering and background work. The saved object still uses the v1 zlib format. Workspace files still export ordinary JSON. A missing or failed compression stream falls back to the existing encoder. A synchronous save remains available for page exits and explicit flushes.

### Keeping the initial observation

A 110-minute westbound run lost the first 161 seconds of the saved track after the older positions were thinned. The tested fix [8854ed4](https://github.com/TurboTwitch0/TurboWorld/commit/8854ed4f8a91302517874c852b45baef82694d62) also protects the first actual report when the priority budget has room. The same rule applies to the ISS. It cannot evict the recent part of a track. Two regression cases exercise the earlier loss.

On the corrected build, a 72-minute live Chromium run started at 11:23 UTC with 244 reports and selected DAL1019. Across 536 aircraft scans the monitor saw 377 distinct reports for that aircraft. After landing, the panel showed Last known when contact stopped and Follow was released. The last sample had 31 selected-aircraft reports spanning 3,215.6 seconds in a 5,000-row workspace. The first received position was present and every saved position checked against a received report. All 230 history workers stopped. There were no page errors and the session stayed in one document. Browser heap readings went from 23.4 to 42.3 MiB and listeners went from 475 to 395. Heap varied during the test. These two readings alone cannot rule out a leak.

This run used the original encoder. Its 167 localStorage writes took a median 20.4 ms and a 95th percentile of 120 ms on a shared software-rendering host. The async compression measurements above are a separate comparison.

## Playback evidence during a closing broadcast

On `6312ca2`, the player checks the media clock separately from frame evidence. If live frame evidence stops for more than 2.2 seconds, the next one-second check withdraws Live without dropping the buffered data. A playlist that has already closed can continue playing through a gap in frame notifications. When both the clock and frame reports stop the existing recovery and backoff rules still apply.

The tests use local FFmpeg segments and the real player. With frame callbacks and counters withheld for 3.8 seconds, Chromium and WebKit both kept reporting Live before the change. On the first fix, the repeated run changed the label after about 2.21 s in Chromium and 2.47 s in WebKit. Both restored Live without reloading once pictures were reported again.

WebKit exposed a test source error when its rendition switch requested segment 16. The generator produced only 16 segments starting at zero. Each variant now has 120 seconds of footage. The startup, frame, quality and recovery requirements are unchanged. A separate WebKit missing-tail run on the interim version fell short of the last-frame threshold, with a last callback at 13.17 s for 14 s of playable media. That run did not record enough events to attribute the shortfall to one cause.

A new test delayed frame notifications during a normal closing playlist. Before the clock guard, both players emptied a moving buffer with readyState 4. The figures use the last recorded timeupdate just before teardown. After the change the ended event was observed at the end of the playable buffer. The diagnostic listener recorded actual player events, separately from the delayed frame notifications.

| Engine | Before the guard | After the guard | Last presented time after | Reopen gap after |
| --- | --- | --- | --- | --- |
| Chromium | 9.353 of 18 s | 18 of 18 s | 17.92 s | 300 ms |
| WebKit | 13.276 of 22 s | 22 of 22 s | 21.75 s | 92 ms |

The two-second live playlists advanced at different times during startup. Independently, the three-missing-segments case ended at a presented time of 11.83 of 12 s in Chromium and 13.83 of 14 s in WebKit. Both rejoined on one new load. WebKit also completed the delayed 15-segment test, with a longest observed gap of 571 ms. These controlled runs test recovery. They are separate from the public camera checks.

## History cancellation and recovery

On `d79fe71` the native compressor and fallback passed the production browser exercise in both engines. A deliberately repetitive 2,503-row **test** archive shrank from 1,844,883 bytes to 18,489 characters. This artificial compression ratio is only a compatibility check. The test independently decodes the saved bytes and compares every row to the ordinary JSON backup. Hiding the page between worker posts saved all 2,504 rows once.

An earlier test sometimes counted a write after the first Clear click. Chromium tracing showed the five-second progress watchdog fired at 39.601 s, the write at 40.020 s, the **Delete all reports** confirmation at 40.037 s and the deletion at 40.047 s. The late reply left storage empty. On a faster WebKit run the same sequence reached deletion before the deadline and made no writes. The two cases need different checks.

For the interrupted-save case, the fixture holds the deadline registered on the same turn as the last mock post. It requires explicit timer cancellation by the app, invokes both late callbacks and still requires zero writes. In a separate test the real five-second watchdog runs, one save is decoded and compared, both confirmation clicks run, and storage must stay empty after a late reply. An interrupted backup restore must also cancel its outstanding save and deadline. Chromium and WebKit passed both orderings. Production timers have not changed.

## Searching a wall with the keyboard open

On a 320 × 568 phone profile with a simulated keyboard and 272 CSS pixels of visible height, WebKit placed the search field at 447–491 and the first match at 644–759. At 844 × 390 the first match started at 442 with just 182 visible. Narrowing a long list could leave it scrolled down 1,650 pixels, and changing the region left it 1,320 pixels down.

The wall picker now moves its own scroll area, keeping the field and the first result together. Search and region changes start at the first result. Arrow keys move through available choices. Enter on a nonempty query can add the first result. A second Enter in that field leaves the saved camera alone. You can still remove it explicitly from its row.

The browser regression checks both engines at widths 320, 360, 390, 430, 768 and 844, including the switch from no matches to one result, long names, a panned viewport and pinch exclusion. The 360 and 430 cases caught a residual clipping error while testing. These are simulated visual viewport events. A real iPhone keyboard and native Safari still require a device check.

On `bc33bd4`, Chromium passed all 15 production layout checks. WebKit's first run timed out waiting five seconds for the keyboard styling to clear after flight selection. At failure capture the field was gone and the right plane was in Follow. A second pass with event tracing passed all 15. The 320 px wall field now occupied 86–130 and its first match 139–248, both inside the visible 272 px. A separate held-press test is described below.

## Foto-Webcam images

Two GitHub projects led to the European directory and public image linking examples. The selection covers 15 stations in Austria, seven each in Germany and Italy and five in Switzerland. Partner feeds and restricted listings are outside this selection. Of 40 candidates, 34 passed the four samples and visual review. Several missed a freshness check and two lenses remained obscured by ice.

| Requested size | First pass | Second pass | Second pass age |
| --- | ---: | ---: | --- |
| 720 × 405 | 4,514,534 bytes | 4,506,651 bytes | 13–612 s |
| 400 × 225 | 1,582,528 bytes | 1,531,743 bytes | 19–1,773 s |

At both sizes each of the 34 pictures changed in time and pixel content between passes. The second wall sample used 66% fewer bytes than the second full sample. The two sizes were sampled at different times. This measures picture sizes, independent of the application bundles.

Between 13:54 and 13:58 UTC both engines displayed Leogang–Asitz and Brunnen in the live provider check. Each original picture decoded at 720 × 405. The player showed **Snapshot**, the expected source and a link to the correct page on the full picture. No image failures occurred on those four opens.

### Press and release

A separate test held the pointer down while dismissing the on-screen keyboard. On the 390 × 844 profile, a camera row moved from 177 to 405 CSS pixels during that press. Releasing at the original point selected nothing in either engine.

The revised handler keeps the layout stable while the pointer is down. It leaves the click decision to the browser and handles cancellation. On `beefe2e` both production runs passed with the keyboard closing during a press of at least 420 ms, including a drag away that must leave the wall empty. Both engines also passed the full touch sequence for aircraft, camera, Atlas and wall search.

### Two-photo wall

The 320 × 568 screenshot revealed a credit link cut off at the bottom. The previous layout placed the second tile at 340–630. Asking Playwright to scroll each link into view hid this problem. The new check measures simultaneous bounds and hit-tests both credits before any such scroll. Both engines failed on the old CSS. With the compact portrait rule, the controlled full-player link and all nine wall sizes passed in Chromium and WebKit. The separate mixed-network wall also passed at eight sizes. The photo tests use 320 × 568, 360 × 800, 390 × 844, 430 × 932, 568 × 320, 844 × 390, 768 × 1024, 1280 × 860 and 1920 × 1080.

One development-server diagnostic could not load the camera chunk in time on a cold Chromium launch. WebKit finished the layout checks but the development server has no production directory chunk to count. The reported production runs both checked for a single directory import and used the normal player and timeouts.

## Four cameras over twelve hours

The build at `c4fba1f` ran four local H.264 test cards from shortly after 02:20 to 14:23 UTC. Each player decoded 160 × 90 video at 6 fps with a visible clock and a machine-readable segment number. The two engines used different playlist lengths. These tests cover sustained playback, network recovery and cleanup. They do not measure full-resolution operator bandwidth or the capacity of an iPhone.

| Engine | Window | Recorded samples | Largest buffered duration | Result |
| --- | --- | ---: | ---: | --- |
| Chromium | Six segments | 724 | 36 s | Passed |
| WebKit | Three segments | 724 | 28 s | Failed five tile checks across three samples |

Both runs kept the first tile paused from hour three to hour eight. It stopped polling and did not start after the 30-second offline interval at hour six. By the next scheduled minute check the other three tiles were showing current pictures. All four showed current pictures at the end. Neither run reported a page error or made additional playlist or video requests in the final 8.5-second check after closure. The screenshots capture the pause, offline state, reload and final clocks. The reload screenshots show the waiting interval before video returned.

For Chromium, the median of the first and last five scheduled garbage-collection samples was 18.75 and 20.65 MiB of JavaScript heap, 2,827 and 2,833 DOM nodes, and 662 listeners in both windows. The largest heap reading across all samples was 22.47 MiB during reconnection. This measures the page heap and excludes native buffers and graphics memory.

At 8 h 56 min and 10 h 45 min in WebKit, two tiles each exceeded the 3.5-second picture-age limit when read. The ages were 3,797, 4,039, 3,729 and 3,733 ms. At 11 h 58 min one tile still showed Starting with a 51 ms old frame callback. None of those checks was waived. A later test version clears the pixel probe between tiles and rejects transparent reads so it cannot use a previous tile as evidence of playback.

### Unreadable pictures and returning frames

A local H.264 clip showed the Maryland CHART outage card at a moving media time. Two empty canvas draws used to count as two samples without a notice. Chromium and WebKit on `beefe2e` briefly showed Live HLS. The new check treats transparent pixels as missing evidence while still accepting an opaque night scene. The player needs two readable samples before confirming either a clear picture or an operator notice. Both engines on `aca2e3d` rejected the notice at startup and during playback, stopped requests and reopened a working stream. Controlled empty reads and padded credit areas passed as well.

The stricter wall test caught one missing pixel read on a four-minute WebKit run. At 200 s tile one had reported 59 new display callbacks since the last check. The last callback was 24 ms old at the start of the read. The read took 548 ms and returned transparent pixels. The next sample decoded the correct segment. The original failure remains in the results because the probe could not verify that particular picture.

In a separate test, the browser continued to decode moving video while the test withheld display reports. It then released genuine compositor callbacks while briefly delaying time updates and one-second polls. In the old build Chromium stayed at Connecting for seven new callbacks over 1,139 ms. WebKit stayed there for thirteen over 1,109 ms. An initial Chromium run timed out opening Tools before reaching the test and was repeated. With `49b01b1` the normal clock, counter and playlist checks run when the first new picture report arrives after a stall. On the production build Chromium showed Live HLS by the first returning callback after 119 ms and WebKit by the second after 91 ms. Neither player reloaded. The test verifies at least twelve additional callbacks after recovery. This change does not introduce a continuous per-frame polling loop.

A follow-up compared two ways to read decoded pixels under WebKit. Cropping the held VideoFrame directly before drawing gave wrong results throughout 310 comparisons, even when drawing the video itself returned the correct pixels. Drawing the complete held frame at the source size before reading the test strip agreed with the direct method for all 200 live comparisons. The wall test uses the full frame and releases it immediately. It keeps the same strict segment and opaque-pixel assertions and does not sample every frame on startup. The four-minute, four-tile Chromium test passed. A separate WebKit run missed the display freshness requirement at 210 and 220 seconds and recovered by 230 seconds. The callback ages were already over four seconds before reading the pixels. That gap is distinct from the transparent sample on the old probe.

### Iowa playback checks

The Iowa batch included 24 Iowa DOT video feeds. Chromium initially decoded 23 and fell back to a labelled still on `iowa-dmtv077` after an HTTP 404. WebKit decoded all 24. A separate check of that same stream at 15:05–15:06 UTC decoded 39 frames over 2.916 seconds in Chromium and 31 over 2.786 seconds in WebKit. All 24 records are bound to their media URLs. This brings the regional directory to 126 streams with evidence in both engines. A recorded success cannot guarantee the next request.

### Atlas resizing and short screens

The same six resizes at widths of 320, 844, 390, 768, 1920 and 1280 pixels produced 23 drawing buffer resets in Chromium and 12 in WebKit on the earlier build. With a single observer there were six in each browser. In both versions the first WebKit capture at 1920 was too early to judge imagery. A separate settled run loaded 111 of 111 tiles. On `2d7b59b` the flight-navigation check verified the aircraft anchor, two Pacific route rotations, endpoint labels, hover readings, Follow, the scan area and zoom. Initial runs during parallel four-tile playback timed out at callsign selection in Chromium and route retrieval in WebKit. Both passed with the same assertions when run separately from that test.

The collapsed Analyst Desk now shares a row with the map credits on landscape phones. This returned 48 pixels of map height at 844 × 390 and 94 pixels at 568 × 320. Both browsers passed the hit tests with Layers and Activity open, including 59-pixel horizontal and 21-pixel bottom inset simulations. Before the compact flight-card fix, WebKit needed a scroll to reach the actions at 568 × 320. After the fix the five primary controls fit, have targets at least 44 pixels square and respond alongside the selected aircraft at 568 × 320, 667 × 375 and 844 × 390.

### Retry after a failed route refresh

On `2d7b59b`, both browsers still showed an active Retry button for the full 2.5-second observation window after a manual request had started. The new check holds the response, activates Retry twice and sends a pageshow event. On the new build it verified one request, no cancellation, both cached airports and the unconfirmed label throughout the delay, then a restored reference. Chromium and WebKit each passed in Atlas and 3D. The same check still exercises a 503, a 429 with a 90-second cooldown, automatic recovery, and withdrawal of a reference on a successful response with no match. The cases use archived flight reports and controlled responses.

### Directory timestamps and simultaneous playback

On the production build with `b99dca3` and the landscape controls, the visible label on `iowa-80tv020` was “HLS TESTED 1 JAN 2027” in Atlas and “Tested 1 Jan 2027” in 3D. Both fully fit their controls at widths of 320, 390 and 844 in both browsers. Searching the directory issued zero streaming media requests in all four runs.

A six-minute WebKit test supplied four separately decoded local videos with short, moving HLS windows. The test passed 38 checks and all 127 Live readings met the segment, state and frame age requirements. The 95th percentile age after reading the pixels was 319 ms and the maximum was 384 ms. Peak buffer was 24 seconds. The test includes a deliberate manual pause, network loss, reconnection, resume and close. Other heavy browser suites were kept off those CPUs during the run.

## Making a reference flight visible while tiles load

On `2a53a46` a WebKit screenshot showed the Istanbul and New York labels, with zero pixels of the curve between them. Deliberately holding the reference worker for another test reproduced it in both browsers. After release the old build showed 212 curve pixels in WebKit and 211 in Chromium. The first trial fix drew the line only until MapLibre reported its source loaded. One WebKit run then showed only the eastern segment. An extra repaint helped in isolation, but a full run still lost the line after the preview disappeared.

The fix removes the extra reference tile source. A single projected vector drawing now uses the same map movement and layout as the two labels. It reads the selected plane from the feature used for the map. The operator-supplied airport pair stays explicitly unconfirmed and separate from the recorded ADS-B trace. The route is split at the date line and clipped at the polar projection limit. Off-screen line segments are clipped before creating dashes so zooming in cannot request a pattern hundreds of millions of pixels wide.

On the production build `index-CANCXiJa.js` we deliberately held aircraft tile work during a route fit. WebKit showed 214 curve pixels before and after release, 363 gold pixels inside the symbol and 459 in the ring. Pacific captures had no repeated purple route pixels outside the airport pair on desktop, a 320-pixel phone and landscape. Both airport labels remained visible.

Chromium passed the same delayed worker check with 214 pixels on the arc, zero on the straight chord, 363 on the plane and 459 on its selection ring. The phone arc covered 169 pixels. The repetition check also returned zero in all three layouts. All 13 navigation cases passed in each engine on this build. We inspected images from both engines.

## Panoramic weather cameras

The Swiss federal map identifies MeteoSwiss as data owner at each of 36 weather cameras. Both published sources agreed on each station and thumbnail. The first pass from 16:04 to 16:29 UTC read all 36 thumbnails with HTTPS redirects to dated files, valid JPEGs, timestamps and cross-origin access. A manual check removed five from the next round for a repeated panorama or near-total obstruction. Camera files stay with the operator.

On a 320 × 568 viewport the first draft put attribution below the visible part of the card. Both browsers then exposed a wrapped size control. Putting the credit beside the shorter **Fit image** control kept them together. In the controlled direct player the 980 × 150 picture fit in 274 × 42 without distortion. Keyboard scrolling worked. An older response kept the existing picture, and a newer one replaced it. In a fitted wall both engines showed the entire photo by default, kept attribution visible through rotation to 844 × 390 and opened a scrolling view through the tile header. No extra image request occurred when changing size or rotating.

The development server provided the directory for these real photo checks. Chromium followed one Disentis thumbnail request through a redirect to a 905 × 150 JPEG. WebKit loaded Landquart at 1,079 × 150. Both showed a capture time of 16:10 UTC on the image. The file dates displayed separately were 16:11:41 and 16:11:56. The fitted views were 274 × 45 and 274 × 38 respectively. The operator link opened the official Château-d'Oex station and its full panorama in Chromium. A separate pollen request there returned 404.

## Keeping the callsign on screen

On the previous build, opening Details on the archived SWA1677 replay left B38M in the fixed header. The callsign scrolled off at 611, 768, 1024, 1280 and 1920 pixels. At 611 × 814 the card also exceeded its width by six CSS pixels. A first draft still split the last character of the callsign at 611 and 768.

The Atlas card now uses the callsign in its header, with type, registration and vertical speed together beside Follow. When space is tight, the inline silhouette and decorative chevrons give way to the buttons. The 611-pixel capture showed zero excess width and a 19-pixel-high single line for the callsign. The details buttons stayed at least 44 × 44 and passed tests of the actual hit target, including with the header pinned.

At `1faae7e`, TypeScript, 551 Node tests and a production build passed. Both browsers completed all 17 navigation checks, including opening and scrolling to the bottom of the replay at 1280 × 860, 768 × 1024 and 611 × 814. We inspected screenshots of the header in both engines.

### First search on a slow connection

The initial catalogue search fetches a small routing file and then one bucket of records. Previously one 6.5 second deadline covered both. The first search could display “Reference places and airfields unavailable” after the server returned both files with HTTP 200. When other observations were already present, an airport camera could become the first result. This occurred in both engines in development under software rendering. For K4S9 in Chromium, Playwright recorded the first request at 13.43 s and the second response finishing at 20.83 s.

The original `index-BaMLc4q8.js` also failed a controlled test with two delayed real BGBW files and the geocoder unavailable (`ref-timed-before`). Each file now gets a separate 6.5 s timeout and both share cancellation when the user changes the query. The test expects Narsarsuaq Airport from the local records. The first development repeat failed in busy Chromium, passed in WebKit and passed on a diagnostic Chromium repeat. On the production build `index-a1hHhnMu.js` the check passed in Chromium (4.06 and 4.52 s) and WebKit (4.11 and 3.55 s) with no page errors. Those waits include injected latency. The recorded HTTP header length can read zero for a chunked response. The operator camera itself was tested separately.
