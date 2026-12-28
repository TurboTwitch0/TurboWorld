# Long sessions and recovery • 28 December 2026

The final application commit is [bb94fa2](https://github.com/TurboTwitch0/TurboWorld/commit/bb94fa2e4db5c9850cebbcf599c37cda5a239e40). The working branch is `fix/playback-and-globe-readiness`. The live site remained on the older deployment. See [measurements](measurements.json), [development failures and fixes](development.md) and the [earlier data](development.json). Measurements are from Linux software rendering. A Linux WebKit run does not certify iPhone Safari or hardware GPU speed.

## Scope and results

- **Final build** passed TypeScript, 380 of 380 Node tests, the Vite production build and catalogue verification. The catalogue contains 237,174 places and 86,366 airfields, with 486,321 lookup aliases in 2,039 buckets. The main entry grew from 134.32 to 151.18 kB gzip. HLS, deck.gl and MapLibre still load separately.
- **Browser matrix** on `e5e54ac` completed 21 of the 121 planned cases before the run was stopped for handoff. Twenty passed. One WebKit Atlas zoom check measured zero readable label pixels after the tile load. An instrumented rerun measured 1,638. The final build restores the label paint on the destination source event and removes its extra opacity transition. The unmodified WebKit zoom test then passed on the final build with 1,638 readable label pixels and 1,089 aircraft pixels. The two new imagery cases are in the mobile group. The entire matrix was not repeated after this change.
- **Live data** on `e5e54ac` passed 24 checks. The alternate adsb.lol network returned 156 aircraft, including 43 true headings, 86 ground tracks and 27 without a direction. Two genuine ISS updates reached the archive. Orbit predictions remain labelled and separate.
- **Flight session** on `eb3618e` ran for 105 minutes. CLX6 left coverage after 403 distinct observed positions. The test compared every retained position to actual responses. After 789 regional polls and over 51 minutes out of coverage, the capped 5,000-row log still contained nine earlier fixes spanning 45.6 minutes. All 266 workers had stopped. Final measured heap was 41 MiB. Follow released during a gap on that build. Later builds added a one-minute hold in Atlas.
- **Public cameras** on `e5e54ac` showed all 16 operator streams advancing together in Chromium and WebKit. These included Caltrans 3-1 and 3-209. Both paired runs also decoded all 16. A WebKit Tybee access error failed the first paired run. The unchanged test passed again with all 16, no page errors and no HTTP failures. Availability can change.
- **Controlled cameras** on the same build passed a four-minute short-playlist test in each engine. The test uses numbered frames to verify a pause, offline interval, recovery and teardown. The separate six-hour plan on `ce9a2fd` was stopped at 38 minutes with 156 of 156 sampled tile states live. It did not reach its scheduled interruption. A separate real snapshot run completed 125 minutes.
- **YouTube** gave no advancing playback on this network, including 16 individual attempts on the development build. Direct feeds are separate operator cameras, with their actual locations and providers. No attempt was made to bypass provider controls.

## Comparing satellite dates

In the controlled phone test, swapping two days originally re-requested 256 tiles. The revised globe requested zero on swap. A simulated HTTP 503 for one side previously left ordinary basemap imagery under a historical date. The revised side went dark and the footer reported Archive gaps. Retry fetched the affected date only. Blue and red diagnostic images in these tests are deliberately artificial. The landscape screenshot below shows real NASA GIBS imagery.

The controlled Chromium test checked the split pixels, panning beside the handle, keyboard controls, touch dragging, date swaps and retries. Its nine sizes include 320×568, 360×800, 390×844, 430×932, 844×390, 768×1024, 1024×600, 1280×860 and 1920×1080. The separate WebKit check fetched 176 real NASA tiles for each of two days and passed in portrait and landscape. Its first test drag landed on the slider after a centred screenshot. The rerun placed the handle at the edge before checking a pan beside it. The archive test build preceded the separate Atlas paint change.

## Selected screens

[Globe](screens/globe.jpg) · [4K city](screens/new-york.jpg) · [Phone](screens/phone.jpg) · [Follow](screens/follow.jpg) · [Cockpit](screens/cockpit.jpg) · [Atlas after coverage ended](screens/tracking.jpg) · [ISS](screens/station.jpg)

[Direct wall](screens/wall.jpg) · [Caltrans](screens/camera.jpg) · [Recording warning](screens/capture.jpg) · [Numbered recovery test](screens/recovery.jpg) · [Previous archive failure](screens/archive-before.jpg) · [Revised failure state](screens/archive-gap.jpg)

![NASA date comparison in landscape](screens/comparison.jpg)

The JPEGs are resized for review. Automated pixel counts use original screenshots. See [how to reproduce the checks](../../../design-qa.md#reproduce).
