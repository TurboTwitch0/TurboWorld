# TurboWorld verification • 21 December 2026

## Project and baseline

The starting checkout was clean on `work` at `ab34461`. Branches, history, stashes, reflog, available objects and workspace copies did not contain the previously reported uncommitted work. The initial TypeScript check, 192 Node tests and production build passed. This revision builds on that source. No user data was migrated or erased. [Five handoff prompts](freebuff-handoff.md) describe how to repeat the checks.

## Final release verification (21 December 2026, 17:12 UTC)

The verified branch `fix/webm-alpha-playback` contains `fbf5045` (WebM recording repair and initial audit evidence) and `5ffe0f7` (final QA fixes and sanitized evidence) on `main` at `5a2e9aa`. The full diff was reviewed: source fixes, tests, documentation and sanitized evidence; no credentials, private recordings or sensitive user data are committed.

| Final check | Result |
| --- | --- |
| Source and build | `npm ci`, `npx tsc --noEmit`, 290 of 290 Node tests, `npm run build` and `node scripts/verify_catalog.js --lookup dist` passed. Catalogue: 323,540 records, 486,321 aliases, 2,039 buckets. |
| Live providers | `python3 scripts/verify_live.py` passed 23 of 23 checks at 17:13 UTC, including genuine Open-Meteo CAMS air quality (Moderate/Fair categories) and NOAA SWPC space weather (observed Kp 1.33, 17 predicted intervals). |
| Recording compatibility | Fresh built-app clips passed on the final source: Director globe (32 frames, 14.94 s), Atlas camera (105 frames, 3.58 s), 3D camera (62 frames, 2.43 s), phone Atlas (90 frames, 2.99 s), phone 3D (49 frames, 1.64 s), camera wall (96 frames, 9.91 s) and wall canvas fallback (59 frames, 11.29 s). All reached `ended` with a picture in Chromium and WebKit; ffprobe found no false alpha tag, duplicate timestamps or trailing audio. See [compatibility details](recording-compatibility.md) and [evidence](recording-compat-evidence.json). |
| Browser regressions | Full `all --endurance` on `fbf5045`: 47 of 57 cases passed initially; seven WebKit failures passed after the environment-only GIO TLS module fix. Two cases remain environment-bound: `terrain-performance` passes with Mesa software GL in 56.1 s, and `4k-rendering-check` verifies the 3840×2160 buffer before the Places click times out in software WebKit. After final edits, fresh runs passed `browser-smoke`, `expanded-browser-smoke`, all recording flows, wall canvas fallback and `globe-tools-check`; the fixed 12×12 s `session-check` passed in 582.2 s with 0 errors and stable heap, DOM nodes, listeners and GL contexts. |
| Providers and cameras | Chromium 39 of 39 sources verified (17 advancing, 22 snapshots); WebKit 37 of 39 (15 advancing, 22 snapshots; two IPCamLive embeds remain buffering in WPE WebKit). Real YouTube playback: 0 of 16 due provider bot checks and unavailable streams; controlled protocol tests pass in both engines. |
| Performance | Local SwiftShader Atlas replay: 19.57 animation callbacks/s versus 10.84 at `ab34461`; long-task time 9,432 ms versus 14,186.5 ms; sampled peak heap 53.33 MB versus 56.18 MB; settled heap 20.03 MB versus 17.30 MB. See [map performance](map-performance.md) and [comparison data](qa/2026-12-21-audit/compare-atlas.json). |

Detailed logs, reruns, screenshots and provider reports are in the [audit record](qa/2026-12-21-audit/README.md); fresh final recording and smoke results are summarized in [release-rerun.json](qa/2026-12-21-audit/release-rerun.json).

## Fixes and additions

- **Globe and Atlas** received adaptive rendering, terrain simplification for software renderers, sharper projected aircraft, screen-space spacing, protected camera clusters, improved navigation, responsive panels, focus handling and context recovery. Fixed a MapLibre retry with no texture and WebKit errors on reload during tile requests. Three repeat WebKit reloads went from up to 32 page errors to zero.
- **Aircraft** use genuine community reports. Icons distinguish heading from ground track, avoid inventing missing directions, and reveal more traffic on zoom. Follow and Cockpit respect available telemetry. Selected aircraft persist between views. A Chromium run over 402 reports showed 5, 21 and 67 globe markers at increasing zooms. WebKit showed 5, 20 and 66. Pixel direction checks had median errors under two degrees. The full report list stays accessible.
- **Environment and analysis** now include Open-Meteo air quality, NOAA space weather, dated World Bank indicators with partial results, inline news and quote details, charts, filters and CSV. The tests include delayed responses, changed locations, stale values, missing hourly fields and the NOAA 9-minus boundary. Search now reaches all indexed places and airfields. Optional regional layers display their coverage and sources.
- **Cameras and workspace** received HLS on demand, snapshot recovery and timestamps, clearer clip and live labels, a 16-slot wall, recording checks, improved Director handling, grouped alerts, notebook safeguards, imported-point management and validated backup and restore. Fixed the quick watch-zone action failing to persist, stale tabs overwriting edits, interrupted writes and international IDs changing on GeoJSON round trips. Storage tests cover rollback, the 50,000-character limit and 10,000,000-byte limit.

## Earlier verification (03:02 UTC and during development)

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

Results span incremental builds. The full 57-case browser matrix ran on `fbf5045`; after the final QA edits in `5ffe0f7`, targeted browser checks and the 12×12 s endurance run passed, but the full matrix was not run a second time. Screenshots document sampled states. These results cannot certify every button on every device, every listed camera, hardware GPU speed, or native iPhone Safari playback and recording.

No physical GPU was available. Chromium used SwiftShader or Mesa llvmpipe and WebKit used WPE software rendering. Linux WebKit could exercise HLS.js but lacked native HLS and recording support in this environment; two IPCamLive embeds remained in the provider buffer. `4k-rendering-check` timed out at the Places click in software WebKit after verifying the 4K buffer. Real YouTube playback failed 0 of 16 because of provider bot checks and unavailable streams; provider restrictions were not bypassed.

The canonical site and its deployment status are tracked separately in [deployment.md](deployment.md). No competing site, domain change or paid integration was created. Reproduction steps are in [design-qa.md](../design-qa.md).
