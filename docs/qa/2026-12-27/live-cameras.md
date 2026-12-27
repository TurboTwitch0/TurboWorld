# TurboWorld live cameras in Chromium, 27 December 2026

Seventh review run for `freebuff/flight-map-review`. The six requested Chromium checks ran. Five exited 0. `live-flight-ui-check` failed twice at the selected outdoor camera. The cause was a reproducible catalogue defect: the Witseoreum entry used an old Hallasan stream path that no longer advances. The current path advances and plays in the same player. One catalogue URL changed. The 16-player YouTube wall was inspected once: no video advanced, 15 players returned provider error 150, and one returned live and playable metadata only. No deployment was made.

- Review branch: `freebuff/flight-map-review`; starting commit `a528b83`; `main` stays at `a5f88fe`; `origin/fix/recording-duration-qa` is `885a23d`.
- Before the fix, the preview served `dist/assets/index-DXRUr0rB.js` (build on `696025c`; `a528b83` changed tests, scripts and documentation only). The dev server was started for this run on port 4175.
- After the fix: `npx tsc --noEmit` exit 0; `npm test` 322 pass, 0 fail; `npm run build` exit 0 in 14.29 s; entry `dist/assets/index-BFE8fXhb.js`. The same preview on port 4173 served the new entry.
- Preview URL: `http://127.0.0.1:4173`. Development URL: `http://127.0.0.1:4175`. `scripts/browser_suite.py` sends `camera-playback-recovery-check`, `youtube-player-check`, `camera-refresh-check` and `camera-provider-audit` to the development URL, and the other two checks to the preview URL.
- Browser: Playwright Python 1.66.1 with Chromium headless shell 161.0.8219.4, software rendering (SwiftShader).
- Evidence is in `playwright-results/2026-12-27-cameras/` (workspace diagnostics, not committed): `baseline/` (six checks before the fix), `rerun-flight-ui/` (second failure), `youtube-wall/` (one wall run), and `after/` (affected checks after the fix).

## Result counts, kept separate

Counts use only observed playback, image loads and player messages. Metadata alone never counts as playback.

| Result | Count | Evidence |
| --- | --- | --- |
| Advancing decoded frames | 17 of 39 catalogue entries in `camera-provider-audit`: 12 HLS (11 live cameras and 1 TV broadcast), 4 approved embeds and 1 recent clip. The 17 include the TfL clip below and WLNG (which also advanced in `live-camera-smoke`). YouTube wall: 0 of 16. | `chromium-providers.json` in `after/camera-provider-audit/`; `baseline/live-camera-smoke/results.json`; `youtube-wall/youtube-wall.json` |
| Periodic snapshots | 22 of 39 entries: 2 NOAA polar, 11 GeoNet, 2 NOAA Mauna Loa and 7 Fintraffic. All loaded a real image with the `Snapshot` label. | `chromium-providers.json` |
| Clips | 1 recent clip: TfL JamCam (`tfl-JamCams_00002.00865`), 0.167 → 1.399 s and 8 → 39 presented frames, label `Recent clip`. It is included in the 17 advancing entries. | `chromium-providers.json` |
| Blocked delivery | 0 failed network requests in the wall report (`failures` []) and 0 page errors in the provider audit. 15 of 16 YouTube players returned provider error 150 and delivered no media; the inspected wall screenshot shows YouTube's "Sign in to confirm you're not a bot" check in the first two tiles. | `youtube-wall/youtube-wall.json`, `youtube-wall.png` |
| Metadata-only | 1 of 16 YouTube players: `live-vancouver-english-bay` (video `3wksap3cIDo`, operator Bluemist) reported `isLive: true` and `isPlayable: true`, with no advancing time or frames and label `Stream unavailable`. | `youtube-wall/youtube-wall.json` |

Two qualifying notes:

- The provider audit stops each source when time advances by more than 1 s and presented frames by more than 4. A frozen playlist can pass that short check with its last segments. Before the fix, the audit counted `live-jeju-witseoreum` as advancing on the old `/0/0` path (0.829 → 2.134 s, 25 → 64 frames), but playback stopped at 2.99 s in `live-flight-ui-check`. The frozen playlist was proven directly (see below).
- The audit recorded network errors for some entries only after their `advancing frames` result was reached. In the baseline run these were `ERR_ABORTED` for `live-jeju-wanggwalleung` and the TfL clip; in the after-fix run they were `ERR_ABORTED` for `live-jeju-witseoreum`, `live-jeju-eoseungsaengak`, the TfL clip and `caltrans-7-1`, plus one `ERR_FAILED` for `caltrans-7-1`. All four entries had already advanced (for example, `caltrans-7-1` went from 12 to 31 frames). They occur when the harness replaces or opens the next player and do not change the results. They are not blocked first delivery.

## Requested checks on the starting build

The baseline run started at 00:48:19 UTC. Times are UTC.

| Check | URL | Window | Result |
| --- | --- | --- | --- |
| `live-camera-smoke.py` | preview | 00:48:19–00:49:27 | Exit 0 (68.1 s). 7 checks passed. WLNG live HLS advanced from 13.78 s / 60 frames to 17.34 s / 167 frames with label `Live HLS`. The list showed 14 continuous cameras. The Sydney YouTube embed used the official privacy-enhanced iframe and showed `Stream unavailable` with `liveConfirmed` false and an Open YouTube link. Live/clip filters, mobile view and opening the directory passed. `pageErrors` []. |
| `live-flight-ui-check.py` | preview | 00:49:27–00:50:19 | Exit 1 (51.4 s). Three flight checks passed. Witseoreum video advanced, then froze at 2.99 s; the status label became `Connecting`, so the `Live HLS` expectation failed. A rerun at 00:53:30 UTC failed the same way (47.6 s; 0.346 → 2.981 s, 8 → 83 presented frames, then `waiting`, `readyState` 2 and `Connecting` for the rest of the check). The mobile and screenshot steps after this assertion did not run. |
| `youtube-player-check.py` (Chromium) | dev | 00:50:19–00:50:27 | Exit 0 (8.2 s). 29 controlled checks passed; `errors` []. The fixture replaces the provider iframe and uses controlled messages without media. It covers identifier validation, origin and window checks, rejected live-flag-only claims, provider errors, stalls, pauses, retries, visibility, narrow tiles, stop and unmount. |
| `camera-playback-recovery-check.py` | dev | 00:50:27–00:50:35 | Exit 0 (7.8 s). 4 checks passed against the real WLNG stream. A controlled 503 first gave `Feed unavailable` and a View source link; Retry used HLS.js on decoded video. An injected media error reconnected, Reconnect opened a new advancing session, and Pause plus unmount cleared the player. |
| `camera-refresh-check.py` | dev | 00:50:35–00:51:24 | Exit 0 (48.9 s). 4 checks passed. The NOAA snapshot kept its last good image and timestamp on pause and a controlled HTTP 503, then refreshed on resume without HLS.js. Native HLS advanced on the real Earnewâld stream without HLS.js. Hiding the tab stopped HLS traffic and restored playback (or kept a user pause). `errors` []; 36 media requests logged. |
| `camera-provider-audit.py` | dev | 00:51:24–00:52:43 | Exit 0 (79.4 s). 39 of 39 entries verified in the real player; `unverified` []; `pageErrors` []. Results: 22 `Snapshot`, 12 HLS, 4 embeds and 1 clip with `advancing frames` (counts above). `TW_CAMERA_TYPES` was `hls,clip,snapshot,embed`, so YouTube was excluded from this audit. |

## The failing camera and the catalogue fix

`tests/live-flight-ui-check.py` opens the first primary live camera, Jeju · Witseoreum, and requires real advancing time and presented frames plus the `Live HLS` label. Both failures came from the provider stream, not from the player:

- `live-jeju-witseoreum` used `https://hallacctv.kr/media/api/v1/hls/vurix/194434/100003/0/0`. At 00:54–01:04 UTC this playlist stayed at `#EXT-X-MEDIA-SEQUENCE:481061` with three segments of 1.0–1.033 s and no `ENDLIST`. Playback moved through those segments to 2.99 s, then stopped. The player correctly changed to `Connecting` and waited. It did not claim live playback.
- The same camera's other official path `.../100003/0/1` advanced normally: `243555` at 01:04:22 UTC to `243561` at 01:04:34 UTC, with 2 s segments. `.../100005/0/1` (road1100) also advanced (`169659` → `169664` in 8 s), while `.../100005/0/0` was frozen at `235909`. Sibling cameras `100002` and `100004` advanced.
- The other Hallasan cameras in `src/observationCameras.ts` already use `/0/1`. Only the Witseoreum entry in `src/verifiedOutdoorCameras.ts` still used `/0/0`.

Fix: change the `live-jeju-witseoreum` `streamUrl` from `.../194434/100003/0/0` to `.../194434/100003/0/1`. No other source, test or catalogue field changed.

Checks after the fix (started 01:06:34 UTC):

| Check | Window | Result |
| --- | --- | --- |
| `live-flight-ui-check.py` | 01:06:34–01:07:32 | Exit 0 (57.4 s). All 7 checks passed. Witseoreum moved from 2.090 s / 9 presented frames to 5.294 s / 105 presented frames with 0 dropped frames, `readyState` 4 and label `Live HLS`. The screenshot is `after/live-flight-ui-check/actual-outdoor-camera.png`; it shows the snowy alpine view, `Live HLS`, and 14 playback-verified sources. The flight, tile, mobile and focus-scan checks passed; `pageErrors` []. |
| `camera-provider-audit.py` | 01:07:32–01:08:49 | Exit 0 (77.3 s). 39 of 39 entries verified; `unverified` []; `pageErrors` []. Counts stayed 22 snapshots, 12 HLS, 4 embeds and 1 clip advancing. Witseoreum now used `/0/1`: 1280 × 720, 2.067 → 3.099 s, 0 → 39 frames, label `Live HLS`. |

The other four checks use other cameras or controlled providers. They were run before the fix and were not rerun because the one changed URL is used only by Witseoreum. `live-camera-smoke` and the after-fix `live-flight-ui-check` both still report 14 continuous cameras.

## YouTube wall (one run)

`scripts/browser_suite.py youtube --preview http://127.0.0.1:4173` ran once at 00:55:42–00:57:42 UTC and exited 1. This is a real-provider check with a separate exit status.

- It clicked Play for all 16 official embeds. All 16 buttons were attempted and all 16 iframes appeared at 200 × 200 or larger. The toolbar read `16 / 16 sources` and `0 playing · 0 live`. `claimedLive` was 0; `verified` was empty; no frame or time sample advanced.
- 15 players returned YouTube error 150 with `isLive: false` and `isPlayable: true`; their labels were `Stream unavailable`. The inspected screenshot shows YouTube's bot check in the first two tiles. This is a provider restriction on this network. It does not prove that those broadcasts are retired, so no catalogue change was made from it.
- 1 player (`live-vancouver-english-bay`) returned `isLive: true`, `isPlayable: true` and no player error, but it produced no advancing frames and its label stayed `Stream unavailable`. It is counted as metadata-only, not playback.
- `errors` [] and `failures` []: no failed network request was recorded. Controlled iframe protocol coverage in `youtube-player-check.py` remains separate from this provider run.

## Files changed

- `src/verifiedOutdoorCameras.ts`: use the advancing `/0/1` Hallasan endpoint for `live-jeju-witseoreum`.
- `docs/qa/2026-12-27/live-cameras.md`: this document.

Evidence files: `playwright-results/2026-12-27-cameras/baseline/` (six check folders, `results.json`, logs and reports), `rerun-flight-ui/` (second `live-flight-ui-check` failure), `youtube-wall/` (`youtube-wall.json`, `youtube-wall.png`, `results.json`), and `after/` (`live-flight-ui-check/` with `report.json`, `outdoor-playback.json`, screenshots; `camera-provider-audit/` with `chromium-providers.json` and 39 screenshots; `results.json`). The directory also holds the small runner used to call `scripts/browser_suite.execute` with the suite's preview and dev URLs.
