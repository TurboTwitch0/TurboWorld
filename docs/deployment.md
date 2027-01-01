# TurboWorld release status

The canonical site is **[turboworld.vercel.app](https://turboworld.vercel.app/)**. The existing Vercel project is `turboworld` under `turbo-twitch` (project ID `prj_KFd1zTDL2tlp281rnchs4AYsAbSG`).

## Branch verification on 29 December 2026

The [latest checks](qa/2026-12-29-reliability/README.md) cover the review branch through application commit `7418ae3`. The public site returned HTTP 200 with `index-D3WtwVVJ.js` at 21:46 UTC. The local build produced `index-BZcFezPj.js`. This work did not change the production deployment.

## Local verification on 28 December 2026

The [long-session results](qa/2026-12-28-endurance/README.md) cover the existing `fix/playback-and-globe-readiness` branch. At 03:12 UTC the public site still served `index-D3WtwVVJ.js`. This review made no Vercel changes. Publish the client, server handlers and new aircraft models together on the existing project when authorized. Validate direct camera playback, both map views and `/?check=device` on the release before treating a device result as production evidence.

## Camera and device checks on 26 December 2026

The [playback changes](qa/2026-12-26-playback/README.md) were verified on the working branch. At 16:46 UTC the canonical URL responded with HTTP 200 and served `index-D3WtwVVJ.js`. The local build served `index-iptZLxjA.js`. The public deployment and domain were left unchanged.

## Flight map changes on 26 December 2026

The [flight map review](qa/2026-12-26-flight-map/README.md) covers the working branch and its local production build. At 03:28 UTC on 26 December, the canonical URL returned HTTP 200 and referenced `index-D3WtwVVJ.js` and `index-Ba3YygDs.css`. The tested route correction produced `index-DbIGhJ-O.js`. The existing public deployment predates these changes. Release the client and the updated feed handler together. An older handler cannot resolve `kind=flightRoute`. Verify that an eligible callsign with matching public data opens a labelled reference, and that a missing reference leaves the aircraft report usable. Check the jet, rotorcraft and nearby traffic models, plus keyboard and touch zoom controls.

## Deployment on 21 December 2026

The [release record on main](https://github.com/TurboTwitch0/TurboWorld/blob/a5f88fe9e50740cab072ca3e51c08ecc39e72c19/docs/deployment.md) documents the following Vercel inspection and deployment. These identifiers come from that record. Public requests independently verify the shipped files below.

- **Release source** was `main` at `43b3fb0` after [PR #2](https://github.com/TurboTwitch0/TurboWorld/pull/2), including `fbf5045`, `5ffe0f7` and `b1e40a1`. The local [verification](verification-2026-12-21.md), [audit evidence](qa/2026-12-21-audit/README.md) and [recording compatibility notes](recording-compatibility.md) cover 290 Node tests, 23 live checks, the catalogue, playback and browser checks.
- **Before release**, `turboworld.vercel.app` pointed to `dpl_B68gddjJrxWbg98z7hFkmH7XNWaG`, built from `work` at `8561d44`. The client loaded `index-CbplDdEB.js` and requests for air quality and space weather returned HTTP 400. The inspection found ten earlier deployments on `work`, no linked Git repository and automatic deployment creation disabled. Merging PR #2 did not publish the build.
- **Project configuration** during the inspection used team `team_zwYg8eNHdWmGQumxyrPcFBe6`, Vite, Node 26.x, `iad1`, `npm run build` and `dist`. Deployment URLs and previews required SSO. The canonical alias was public.
- **Production** was promoted via the Vercel CLI using a clean checkout of `43b3fb0`. The release log records `dpl_Cz8daHmecsPMnJHnti8YeJ95z6Ks` as READY/PROMOTED on the existing alias. The previous deployment remained available for rollback. Domain, project and protection settings stayed unchanged.
- **Verification after release** found `index-D3WtwVVJ.js` and `index-Ba3YygDs.css`, HTTP 200 for Open-Meteo air quality and NOAA space weather, and HTTP 206 for the catalogue range. Connecting the project to GitHub would be a separate administrative change. Local Playwright results are reported separately from public endpoint checks.

## Public verification on 22 December 2026

[PR #2](https://github.com/TurboTwitch0/TurboWorld/pull/2) was merged into [`main` at `43b3fb0`](https://github.com/TurboTwitch0/TurboWorld/commit/43b3fb0ab81f16c2cf38e4792ec288014ccfdab3). Anonymous requests between 05:23 and 05:38 UTC confirmed that the public site had moved past the older bundle recorded on 21 December.

- The deployed HTML and all 31 JavaScript and CSS files in `dist/assets` matched a clean local build of `43b3fb0` byte for byte. The entry files are `index-D3WtwVVJ.js` and `index-Ba3YygDs.css`. The aircraft model and catalogue metadata also matched.
- The globe and WLNG camera deep links returned the expected HTML. A byte-range request to `/catalog.pmtiles` returned HTTP 206 with `bytes 0-1023/19314481`. Those bytes matched the local archive. Missing JavaScript, Cesium, reference and model files returned HTTP 404.
- All 18 public API checks succeeded. Air quality returned a 24-hour forecast for New York and space weather returned a Kp observation and 17 forecast intervals. Both endpoints had returned HTTP 400 on the older deployment. A separate local run passed 23 live-provider checks, including comparisons against upstream sources.

See the [public checks and browser evidence](qa/2026-12-22/README.md). These observations apply to the release at the time of the checks. Subsequent changes to recording exports, flight maps and phone layout need a separate release.

## Before releasing

1. Use the repository's Node.js lockfile and the existing Vercel project. Confirm project, scope, branch and deployment authorization before publishing. Keep the canonical alias and protection settings intact.
2. Run the [local checks](../README.md#verify-the-application) and review the [verification record](qa/2026-12-22/README.md). Include all twelve handlers in `api/` and their shared `lib/` dependencies with the frontend. Four serve the main feeds, country profiles, markets and storms. Eight resolve public camera images or metadata for ARSO, MeteoGalicia, INGV, Japan, Keelung, the US National Park Service, SCT and the US Antarctic Program.
3. Keep `npm run build` as the build command. It generates the sharded place index before compiling the Vite assets to `dist/`. The checked-in PMTiles and regional reference files must be present. Deploy the functions and the matching built client together.
4. On an authorized deployment, verify anonymous reads of the root, a globe link and a catalogue-camera link. Check air quality, space weather, regional aircraft, country profiles, markets, storms and a current image from each camera handler. Verify that a missing station returns an API error and that the browser can load the image or metadata without signing in. Check a real HTTP range on `/catalog.pmtiles` for status 206 and an accurate Content-Range. Confirm missing reference chunks and engine assets return errors instead of the SPA shell.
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
