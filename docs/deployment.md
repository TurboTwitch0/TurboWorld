# TurboWorld release status

The canonical site is **[turboworld.vercel.app](https://turboworld.vercel.app/)**. The existing Vercel project is `turboworld` under `turbo-twitch` (project ID `prj_KFd1zTDL2tlp281rnchs4AYsAbSG`). The verified release source is now `main` at merge commit `43b3fb0` (PR #2, merged 21 December 2026), which contains `fix/webm-alpha-playback` commits `fbf5045`, `5ffe0f7` and `b1e40a1`. Deployed to production on 21 December 2026 as deployment `dpl_Cz8daHmecsPMnJHnti8YeJ95z6Ks` (READY/PROMOTED), aliased to `turboworld.vercel.app`. The previous deployment `dpl_B68gddjJrxWbg98z7hFkmH7XNWaG` remains available for rollback.

## Release audit status — 21 December 2026

Local release checks passed: `npm ci`, TypeScript, 290 of 290 automated tests, production build, catalogue validation (323,540 records), 23 of 23 live endpoint checks, fresh Chromium/WebKit recording playback tests, browser smoke checks and the final endurance session check. See [verification](verification-2026-12-21.md), [audit evidence](qa/2026-12-21-audit/README.md) and [recording compatibility](recording-compatibility.md). No critical application defect was found in the verified scope; software-rendering, provider and Linux WebKit limitations are listed in the audit.

## Production state and deployment blocker

Anonymous checks on 21 December 2026 found the canonical site returning HTTP 200 with the old build assets `assets/index-CbplDdEB.js` and `assets/index-B7k5DP7k.css`. The local production build produces `assets/index-D3WtwVVJ.js` (395.50 kB) and `assets/index-Ba3YygDs.css`. The production `/api/feed?kind=airQuality` and `/api/feed?kind=spaceWeather` routes return HTTP 400 (`Unknown feed`), while `flights`, `markets` and `country` return HTTP 200 and `/catalog.pmtiles` returns HTTP 206 for `Range: bytes=0-1023` with `Content-Range: bytes 0-1023/19314481`. The public site is therefore serving an older client bundle and older serverless handler that predate the new feeds.

Vercel project inspection (authorized token, no deploy performed):

- Project: `turboworld`, scope `turbo-twitch` (team `team_zwYg8eNHdWmGQumxyrPcFBe6`), framework Vite, build command `npm run build`, output `dist`, node 26.x, region `iad1`.
- Production alias `turboworld.vercel.app` resolves to deployment `dpl_B68gddjJrxWbg98z7hFkmH7XNWaG` (READY/PROMOTED), commit `8561d4418c1452f9673ac434a9dea6be8d6a779c` on branch `work`, message "Make flights and cameras easier to read on TurboWorld". This is the source of the old assets above.
- Deployment history (10 entries) is entirely on branch `work`; there is no deployment for `main` or for merge commit `43b3fb0`.
- The project has no Vercel Git link (`GET .../link` returns "Project Link not found"). GitHub shows 0 deployments and 0 commit statuses for `43b3fb0` (state pending, total 0). `gitProviderOptions` are `{"createDeployments":"disabled","disableRepositoryDispatchEvents":true}`.
- Conclusion: merging `main` did not trigger a visible production deployment because the project is not linked to GitHub for auto-deploy and its production ref is `work`, not `main`. Deployments were made from a `work` checkout (CLI, with git metadata recorded), not by a GitHub push event.
- SSO protection is `prod_deployment_urls_and_all_previews`: deployment URLs (including the latest `turboworld-iy02njsx3-turbo-twitch.vercel.app`) return HTTP 302 to SSO; only the production alias is public. Production alias is unchanged and the previous deployment `dpl_B68...` remains promoted for rollback.
- No settings, domains, protection, aliases or deployments were changed during this inspection. The token value was not read into any file or output.

Post-deploy verification (performed 21 December 2026):

- Deployed `main` (`43b3fb0`) to the existing project via `vercel --prod --yes` from a clean `main` checkout. New deployment `dpl_Cz8daHmecsPMnJHnti8YeJ95z6Ks` (READY/PROMOTED), aliased to `https://turboworld.vercel.app`. Build produced `assets/index-D3WtwVVJ.js` (395.50 kB) and `assets/index-Ba3YygDs.css`. Previous deployment `dpl_B68gddjJrxWbg98z7hFkmH7XNWaG` remains available for rollback.
- Anonymous checks passed: root serves `assets/index-D3WtwVVJ.js`; `/api/feed?kind=airQuality` returns HTTP 200 with Open-Meteo CAMS data; `/api/feed?kind=spaceWeather` returns HTTP 200 with NOAA Kp data; `/catalog.pmtiles` returns HTTP 206. The old `Unknown feed` (HTTP 400) responses are resolved.
- No settings, domains, protection, aliases or rollback capability were changed during the deploy.

Remaining follow-up:

1. Connect the GitHub repository to the Vercel project with production branch `main` and enable deployment creation, so future merges auto-deploy (optional; CLI deploy remains available).
2. Re-run the full 57-case Playwright browser matrix on the deployed build if an environment with Chromium/WebKit system libraries becomes available; this environment could not run it (see verification note).

## Before releasing

1. Use the repository's Node.js lockfile and the existing Vercel project. Confirm project, scope, branch and deployment authorization before publishing. Keep the canonical alias and protection settings intact.
2. Run the [local checks](../README.md#verify-the-application) and review the [verification record](verification-2026-12-21.md). Confirm the four serverless handlers and their shared `lib/` dependencies are included with the frontend.
3. Keep `npm run build` as the build command. It generates the sharded place index before compiling the Vite assets to `dist/`. The checked-in PMTiles and regional reference files must be present. Deploy the functions and the matching built client together.
4. On an authorized deployment, verify anonymous reads of the root, a globe link and a catalogue-camera link. Check the air-quality, space-weather, regional aircraft, country, markets and storm endpoints. Check a real HTTP range on `/catalog.pmtiles` for status 206 and an accurate Content-Range. Confirm missing reference chunks and engine assets return errors instead of the SPA shell.
5. Inspect a new browser profile and an existing local workspace on the canonical domain. Verify viewport handoff, visible attribution, media playback, alerts and a backup round trip. Preserve previous deployment history for rollback.

`vercel.json` keeps API, Cesium, model, reference and map assets out of the single-page fallback. Hashed frontend assets can be cached immutably. Function cache lifetimes depend on source freshness. Credentials, local browser test output and private workspace backups should stay outside the repository.

## Historical release log

The following entries describe earlier deployments. Their IDs, counts, screenshots and URLs are historical evidence.

- One canonical site: **https://turboworld.vercel.app**
- Production deployment: `dpl_B68gddjJrxWbg98z7hFkmH7XNWaG` (READY).
- Project: `turboworld` in the existing `turbo-twitch` scope; project ID unchanged.
- Verified anonymously: December 8, 2026 (Central time).

The requested Vercel subdomain is verified and attached to the project, so future production deployments follow it. It is public under the existing production visibility policy; individual deployment URLs remain protected. The previous owned production address permanently redirects with HTTP 308, preserving paths and queries, including API requests. Historical JSON evidence retains the URLs where those earlier tests ran. No environment configuration was republished.

## December 8 update

Both maps use wider aircraft spacing at wide zoom and reveal nearby planes as the user zooms in. Selected and followed flights retain priority. The live source and searchable flight list keep the full scan. Plane icons have stronger silhouettes, and camera markers distinguish continuous sources with a green glow and other sources with a blue glow.

Portrait phones start with the map open and tools at the bottom. Camera Browse all opens the complete directory. A 320-pixel WebKit check verified 2,573 listings, the player above the navigation dock, and advancing video from the Holwerd waterfront webcam. All 192 automated tests passed.

The globe also offers a Planes in view picker and more forgiving targets on touchscreens. Closing a selected plane returns to the previous view. The Cameras panel opens at the current map position, and Nearby sorts the current results by distance from the chosen center. Browser checks covered both workflows at 320 pixels wide.

## December 7 update

Space on the 3D globe shows the ISS position with the source and timestamp. Its optional dashed ground track covers the next 45 minutes, calculated with satellite.js and dated CelesTrak elements. Resium manages the on-demand station marker, label, and track. A phone-sized WebKit check verified the drawn track and position, as well as keyboard focus when Locate ISS closes the controls to clear the map.

Atlas can show regional trails from received ADS-B positions. deck.gl uses the existing map canvas in 2D. MapLibre draws the same trails in Atlas globe projection and if the optional renderer fails. Chromium verified 327 real aircraft paths with deck.gl and checked the native fallback when the deck.gl module or its WebGL2 context was unavailable. RainViewer and plane selection remained usable. All 189 deterministic tests passed.

## December 6 update

RainViewer radar carries between Atlas and the globe. The globe can select an earlier observed scan and adjust opacity. Switching maps also preserves the visible location and approximate map scale. Open-Meteo provides six upcoming forecast hours in local time alongside the existing forecast.

The globe shares a marker texture across aircraft, with a second texture for a selected aircraft. Natural Earth stays visible until detailed imagery is ready. WebKit verified a 3840×2160 desktop buffer, detailed city imagery and a 1170×2532 Retina phone buffer. The Airfields tab reads only the reference archive ranges around the current flight scan. Flight status uses position timestamps and clearly indicates held reports.

The camera directory can search beyond the current filter, browse video streams and show saved entries across types. The Witseoreum webcam in Hallasan National Park played at 720p in desktop Chromium and phone-sized WebKit. Compatible HLS players offer a Go live button and report when video stops advancing.

If the primary ISS tracker is unavailable, TurboWorld estimates the position from fresh public CelesTrak orbital elements. The details card shows the element epoch and labels the position as an orbit estimate. The 180 deterministic checks and the production build passed.

## December 1 update

The midnight update added period-based satellite imagery controls and saved comparison settings in Director, preset regions and optional scan-as-you-pan, exact callsign lookup, aircraft report charts, shareable public cameras, live USGS earthquakes, and local weather with persistent units. Moving between Atlas and 3D preserves the selected flight or camera. Source cards distinguish fresh reports, retained reports, and camera directory availability.

The globe keeps a bundled Natural Earth overview available when Esri imagery is unavailable. Retry restores Esri detail when requests succeed. Optional Auto quality uses native device density when the map is still and reduces resolution during movement and aircraft tracking. The explicit 4K option still provides a 3840×2160 buffer at the verified desktop viewport. Imagery takes time to refine after a close jump.

Atlas preserves layer state while switching basemaps, provides a retry control for reference tiles, and pauses repeated motion work when all aircraft positions are held. Desktop and phone-sized browser checks covered live flights, camera playback, phone rotation, source statuses, imagery, and workspace tools. Ski Portillo's public camera decoded 720p video in Chromium. Linux WebKit opened the official player and decoded no frames. See [playback evidence](portillo-camera-check.json).

The globe now offers saved aircraft, newest and fastest sorting, a toggleable 250 nautical mile scan boundary, and links that restore a map view and its flight scan area. Camera search separates verified live video, YouTube, snapshots, and clips. The player can step through the filtered results. Traffic camera directories load when Cameras opens. The follow-up build passes 152 deterministic checks.

The 3D view loads its controls and first flight request while Cesium downloads. Atlas loads its renderer and additional feeds when opened. Flights have 21 region shortcuts, a map-center scan, separate aircraft and place search, current report age and a trail made from received positions. During a brief outage, the flight endpoint can retain the last reports from the same area with their original timestamps and an unavailable status.

The live camera player automatically switches playback methods where supported and offers a manual reconnect. WLNG's replacement stream and the Holwerd waterfront stream produced advancing video in WebKit. In Atlas, the 323,540 reference records load on demand, grouped counts are readable at wide zoom, and small airfield markers have larger touch targets. All 150 deterministic checks and the production build passed.

## Map resolution and aircraft

The 3D workspace defaults to 4K rendering with Native and Speed choices. The renderer now honors physical display density and uses a 3840×2160 frame limit while preserving the viewport aspect ratio. Retina phones retain their full native pixel density. Satellite and terrain refine with a lower screen-space error, and place shortcuts center a close overhead view on the selected city. City detail appears progressively while full-resolution imagery loads. Imagery detail still depends on the provider and location, and NASA daily archives retain their published spatial resolution.

Aircraft use high-resolution, heading-aware silhouettes at overview distances. Nearby flights use a bounded pool of generic 3D models. SwiftShader uses plane silhouettes. Atlas also retains plane silhouettes at all zooms and provides a 4K pixel budget in Detail. Positions and motion limits continue to use actual source reports.

143 deterministic checks and the production build passed. WebKit measured a 3840×2160 desktop drawing buffer and a 1170×2532 native buffer on a 390×844 DPR 3 phone. Classic Atlas checks verified Retina rendering and real plane hover/click selection.

Map-resolution evidence includes [public 4K checks](map-4k-public-check.json), [city tile refinement](map-4k-city-check.json), and [city imagery](map-4k-city.png).

## 3D workspace

The default workspace now uses a Cesium satellite globe, public Esri terrain, real aircraft follow and cockpit cameras, dated NASA MODIS comparison, NOAA storm geometry, geolocated live video and Director camera sequences. Director views persist in the current browser and export/import JSON. The Atlas & tools button opens the existing workspace.

The aircraft mesh is an original generic model. SwiftShader uses simpler selected markers for performance. Between-report positions still stop extrapolating after 15 seconds. NASA daily coverage varies, and the Melissa case study explicitly retains its 2025 advisory date. The current NHC feed returned zero active storms.

All 139 deterministic tests and the production build passed. The compiled workspace passed WebKit workflows for aircraft/cockpit selection, Director capture/playback/export, storm geometry, dated imagery comparison and phone layout. Public Cesium assets, the GLB model, both storm API modes and deployed bundle hashes were verified.

## Search, follow and camera switching

The map starts at the selected flight area. Flights use directional aircraft silhouettes at every zoom, and the selected plane remains distinct. The compact flight controls offer 21 regions, a map outline for the 250 nautical mile range, and a scan at the map center on phones. Place detail cards can start a flight scan at that location. Selected aircraft cards update whenever a new report arrives.

Cape Town, Durban, and Ōhope add three coastal streams through their official embedded players. All three played advancing video in Chromium. Durban and Ōhope also played in Linux WebKit. Cape Town's player returned a native HLS media error in that runtime. The Images filter includes six GeoNet volcano views, refreshed from their operator snapshots. Phone camera cards show the full player above the scrollable source details.

Every activity feed has literal search, relevant sorting, accurate match/loaded counts and additional results in batches of 50. Aircraft search includes callsign, registration and aircraft type. Fastest, nearest and newest-report sorts use actual source values; fresh and saved filters can be combined. The map and list share aircraft classifications.

Flight detail cards show Follow, reported altitude/speed/heading, exact source time and a one-second report-age indicator before the tabs. Positions older than 15 seconds are explicitly held. Cameras have Previous/Next controls; switching is disabled while recording. Mobile Activity → Aircraft stays open. Section changes return the activity drawer to its top.

Same-region failures preserve original reports/timestamps with a visible last-received banner and Retry. Switching regions removes previous-area aircraft immediately, including when the new region is unavailable. Place search clears old results while querying, offers Retry on failure and cancels cleanly below two characters. Transient renderer diagnostic-query failures cannot interrupt the aircraft animation loop.

## Readability and one-site behavior

The default flight view uses a clear dark basemap, ivory/yellow aircraft with dark outlines, a prominent selected-plane ring, and no dense reference-point grid. All 323,540 reference records remain available in Layers. Existing workspaces get a one-time clarity preset; later layer/style choices are retained.

Main text is 14 pixels with readable metadata and controls of at least 44 pixels. Layers open as a drawer; the analyst desk starts collapsed. Desktop flight controls sit in the activity sidebar, leaving the map clear. Phone and tablet navigation uses a simple Flights / Cameras / Events / Tools bar, with compact source controls and short detail sheets that leave the selected aircraft visible.

News summaries and market values/timestamps open inline. Original source links remain optional; selecting news or quotes no longer opens another tab. Camera walls, notebook, watchlist, history, geofences, exports, source status and preferences remain reachable through the same site.

## Verification

- All 132 deterministic tests and the production TypeScript/Vite build passed.
- The November 16 public workflow checks covered aircraft search/sort, shared map/list filters, additional results, Follow, HLS camera switching and phone layout.
- Five isolated recovery checks passed. Their injected responses are empty unavailable failures; successful positions, source timestamps and place results come from real providers.
- The November 20 public WebKit check observed new reported coordinates for 925 of 974 shared aircraft and rendered movement between reports. Switching to London returned 757 aircraft.
- A real WebKit static-preview fixture recovered all eight feeds through the canonical public API and CORS. Fixtures replaced only missing local API routes, never provider data.
- Linux WebKit is the Safari engine, not a physical user-device test. Source observations remain real; intermediate movement is estimated for at most 15 seconds and stale aircraft stop.

Evidence: [domain/redirect checks](canonical-domain-check.json), [public interface checks](unified-site-public-check.json), [WebKit flight check](safari-unified-public-check.json), [preview API recovery](safari-unified-preview-check.json), [desktop](unified-desktop.png), [phone](unified-mobile.png), [phone aircraft detail](unified-mobile-detail.png), [inline markets](unified-markets.png), [live outdoor camera](unified-live-camera.png).

ADSB.fi data remains subject to its documented personal/noncommercial, attribution and rate terms, with ADSB.lol as an independently attributed fallback. The Live filter includes nine playback-checked sources. The YouTube filter lists sixteen more operator streams. Operator availability can change.

Latest evidence: [public workflow checks](polish-public-check.json), [WebKit flight movement](safari-polish-public-check.json), [outage/recovery checks](polish-recovery-check.json), [layout checks](polish-layout-check.json), [canonical asset/redirect verification](polish-deployment-check.json), [desktop](polish-desktop.png), [phone aircraft detail](polish-mobile-flight.png), [live camera switching](polish-live-camera.png).

Current 3D evidence includes [public WebKit workflows](cinema-public-check.json), [renderer/model/API checks](cinema-assets-check.json), [globe](cinema-overview.png), [aircraft follow](cinema-flight-follow.png), and [phone layout](cinema-phone.png).
