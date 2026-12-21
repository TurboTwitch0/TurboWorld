# TurboWorld verification • 21 December 2026

## Project and baseline

The starting checkout was clean on `work` at `ab34461`. Branches, history, stashes, reflog, available objects and workspace copies did not contain the previously reported uncommitted work. The initial TypeScript check, 192 Node tests and production build passed. This revision builds on that source. No user data was migrated or erased. [Five handoff prompts](freebuff-handoff.md) describe how to repeat the checks.

## Fixes and additions

- **Globe and Atlas** received adaptive rendering, terrain simplification for software renderers, sharper projected aircraft, screen-space spacing, protected camera clusters, improved navigation, responsive panels, focus handling and context recovery. Fixed a MapLibre retry with no texture and WebKit errors on reload during tile requests. Three repeat WebKit reloads went from up to 32 page errors to zero.
- **Aircraft** use genuine community reports. Icons distinguish heading from ground track, avoid inventing missing directions, and reveal more traffic on zoom. Follow and Cockpit respect available telemetry. Selected aircraft persist between views. A Chromium run over 402 reports showed 5, 21 and 67 globe markers at increasing zooms. WebKit showed 5, 20 and 66. Pixel direction checks had median errors under two degrees. The full report list stays accessible.
- **Environment and analysis** now include Open-Meteo air quality, NOAA space weather, dated World Bank indicators with partial results, inline news and quote details, charts, filters and CSV. The tests include delayed responses, changed locations, stale values, missing hourly fields and the NOAA 9-minus boundary. Search now reaches all indexed places and airfields. Optional regional layers display their coverage and sources.
- **Cameras and workspace** received HLS on demand, snapshot recovery and timestamps, clearer clip and live labels, a 16-slot wall, recording checks, improved Director handling, grouped alerts, notebook safeguards, imported-point management and validated backup and restore. Fixed the quick watch-zone action failing to persist, stale tabs overwriting edits, interrupted writes and international IDs changing on GeoJSON round trips. Storage tests cover rollback, the 50,000-character limit and 10,000,000-byte limit.

## Evidence

| Check | Result |
| --- | --- |
| Final source | TypeScript, 282 of 282 Node tests and production build passed. [Full catalogue audit](qa-2026-12-21/catalogue.json) confirmed 323,540 unique records and 486,321 aliases in 2,039 buckets. |
| Previously unfinished scripts | browser-smoke, expanded-browser-smoke, immersive-workspace-check, globe-atlas-handoff-check and 4k-rendering-check were updated and each completed successfully during development. The initial combined run exposed an obsolete basemap request assertion. The corrected test tracks completed responses and failures across navigations. |
| Browser regressions | [18 of 18 cases](qa-2026-12-21/atlas-recovery-access.json) passed in the last Atlas, recovery and accessibility group. It includes 63 axe scans across three sizes with no reported violations. Manual sizing still found 11 px globe navigation text on the narrowest phone and smaller attribution links. |
| Mobile | Chromium 156 and Playwright WebKit 26.5 exercised both views before and after selection at 320×568, 360×800, 390×844, 430×932, 844×390, 768×1024, 1280×860 and 1920×1080. Tests included rotation, tap workflows and Chromium touch pinch. Hosted fallback and camera playback recovery checks passed. Linux WebKit used a working TLS and GStreamer environment. |
| [Live endpoints](qa-2026-12-21/live-checks.json) | 23 of 23 checks passed at 03:02 UTC. The sample included 399 ADS-B reports, a separate lookup, 571 vessels, ISS position and 46 predicted points, USGS, EONET, NHC active and historical data, RainViewer image bytes, geocoding, BBC and Coinbase. NHC returned zero active storms. |
| Independent comparisons | Matched 10 current weather fields, 6 hours and 5 days, nine air-quality fields with 24 forecast hours, seven observed and 17 forecast Kp rows, and all six latest US World Bank series. |
| [Camera sample](qa-2026-12-21/camera-sample.json) | Chromium verified 39 of 39 tested sources including 22 snapshots, 12 HLS feeds, four embeds and a clip. WebKit verified 37 of 39. Two IPCamLive embeds remained unverified. Other Caltrans requests intermittently returned 403. The 889 TfL clips and 1,665 Caltrans listings were counted separately from playback. |
| Camera wall | A real mix of three advancing HLS sources and 13 images filled 16 slots. The 17th was refused and a removed slot was reusable. Chromium recordings decoded with ffprobe. The controlled YouTube tests passed in [Chromium](qa-2026-12-21/youtube-protocol-chromium.json) and [WebKit](qa-2026-12-21/youtube-protocol-webkit.json). The separate real YouTube audit verified **0 of 16** advancing videos. Googlevideo media connections failed through this network. |
| [Performance](map-performance.md) | On matched replay, animation callback rate rose from 16.91 to 27.27 per second. Long-task time fell from 13.03 to 4.16 seconds. Sampled peak memory increased. A separate twelve-cycle switching check ran for about eleven minutes. |

## Screenshots from the browser runs

The following Playwright captures show sampled states during the audit. They are stored in WebP at their original capture dimensions. A still image documents the interface. Playback results come from the separate media tests above.

| View | Captures |
| --- | --- |
| Globe | [Desktop](qa-2026-12-21/screens/globe-desktop.webp) · [Phone](qa-2026-12-21/screens/globe-phone.webp) · [Landscape](qa-2026-12-21/screens/landscape-globe.webp) · [4K](qa-2026-12-21/screens/desktop-4k.webp) |
| Atlas | [Desktop](qa-2026-12-21/screens/atlas-desktop.webp) · [Phone](qa-2026-12-21/screens/atlas-phone.webp) · [Landscape](qa-2026-12-21/screens/landscape-atlas.webp) · [Tablet](qa-2026-12-21/screens/tablet.webp) |
| Aircraft | [Selected](qa-2026-12-21/screens/aircraft.webp) · [Follow](qa-2026-12-21/screens/follow.webp) · [Cockpit](qa-2026-12-21/screens/cockpit.webp) |
| Cameras | [Directory](qa-2026-12-21/screens/camera-directory.webp) · [Player](qa-2026-12-21/screens/camera-playing.webp) · [Wall](qa-2026-12-21/screens/camera-wall.webp) |
| Analysis | [Weather and air quality](qa-2026-12-21/screens/weather-and-air.webp) · [Analyst Desk](qa-2026-12-21/screens/analyst-desk.webp) · [Country](qa-2026-12-21/screens/country.webp) |
| Local tools | [Watch zones](qa-2026-12-21/screens/extensions.webp) · [Backup preview](qa-2026-12-21/screens/backup.webp) |

## Remaining limits and release

Results span incremental builds. The full browser matrix and endurance run were not repeated on the final commit after the last validation and playback changes. Screenshots document sampled states. These results cannot certify every button on every device, every listed camera, hardware GPU speed, or native iPhone Safari playback and recording. Linux WebKit could exercise HLS.js but lacked native HLS and recording support in this environment.

Before the GitHub handoff, the canonical domain returned HTTP 200 and the prior production alias redirected to it. The specific earlier protected preview could not be identified. The public version still lacked the new air-quality route. The [tested application commit](https://github.com/TurboTwitch0/TurboWorld/commit/6c25b26a3ec521bff570a26b749b86a55e7f1b36) can be checked out directly from GitHub. The audit introduced no competing site, domain change or paid integration. See [release notes](deployment.md) and [reproduction steps](../design-qa.md).
