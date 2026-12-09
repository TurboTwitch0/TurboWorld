# TurboWorld

A free, independent world observation workspace inspired by the public Argos Atlas feature descriptions. React, TypeScript, MapLibre GL and Vercel Functions. No accounts, subscriptions, tracking analytics or paid feature gates are implemented.

## Develop

Requires Node.js 22.17 or later (validated with Node 24.22.1).

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 4173 --strictPort
```

The Vite server runs the same `api/feed.js` handler used by Vercel. Use the existing checkout; cloud tasks are already isolated and do not need a Git worktree. Installation leaves tracked dependency files unchanged when using `npm ci`.

```sh
npm test        # deterministic API and workspace utility tests
npm run build  # TypeScript + production bundle
npm run preview -- --host 0.0.0.0 --port 4173
```

`preview` includes the local API middleware, so production-bundle checks exercise the same feed integration. External data is not required for unit tests. Live feeds and basemaps need network access; the app shows unavailable sources rather than invented data.

## Available now

The default 3D workspace includes satellite terrain, aircraft follow and cockpit views, dated NASA imagery comparisons, NOAA forecasts, USGS earthquakes and local weather. Use the optional Auto quality setting to reduce map resolution while moving and restore native resolution when the map settles. The Atlas & tools button opens the 2D workspace at the visible map center. If the 3D renderer fails to start, the error panel provides a shortcut to Atlas. Director scenes and watchlists are saved in the current browser. Director sequences support JSON import and export, including saved imagery comparisons.


- Worldwide continuous webcam sources on a globe-wide initial/reset map, with bright green webcam rings and visible observation glows in every rendering mode. Camera filters keep continuous streams, recent clips and still snapshots separate. Official YouTube embeds and public HLS report actual player status; static source labels never imply that video is playing.
- Clear dark interactive 2D map and 3D globe; dark/light basemaps and satellite imagery, zoom, global reset, distance measurement and fullscreen. Wide views show a spaced subset of aircraft. Zooming in reveals more nearby planes, and the flight list retains the full scan. Dense reference layers are optional.
- Search each activity feed, sort actual reports by speed, distance or source time, filter saved observations, and load additional results in batches. Aircraft classifications stay consistent between the map and activity list.
- Live public USGS earthquakes, NASA EONET open natural events, community ADS-B aircraft within 250 nautical miles of the selected scan area, ISS position, Open-Meteo city search/weather and BBC world headlines.
- Open **Space** on the globe to locate the ISS or display its predicted ground track for the next 45 minutes. The live marker uses the public tracker when available and a labeled estimate from CelesTrak during an outage. Resium manages the globe's marker and dashed track. The track uses satellite.js and shows the date of the published orbital elements.
- Aircraft and event detail cards, attribution, source observation times and original-source links. Flight cards put Follow, telemetry and live source age above the tabs; stale positions are explicitly held. News is explicitly not geolocated. Weather is modelled, not a ground-station observation.
- **2,527 official camera catalogue entries:** 889 TfL recent traffic clips and 1,638 Caltrans cameras across districts 3, 4 and 7. Select a camera to play video or an updating snapshot in its detail card. Counts describe catalogue coverage, not simultaneous verified playback.
- Live cameras with Previous/Next switching, including official coastal players in South Africa and New Zealand. The Images filter includes six updating GeoNet volcano cameras.
- **177 clickable country boundaries and rich profiles**, with World Bank capital/income-region metadata and six latest-available national indicators, retaining actual published years.
- **RainViewer weather radar** in both map views. The 3D globe can show earlier observed scans and adjust radar opacity. The weather panel shows six upcoming forecast hours in local time, and Atlas weather cards retain the five-day forecast.
- **Coinbase BTC, ETH and SOL quotes**, actual trade times, 24-hour changes, high/low and volume. Non-geolocated prices are never plotted as incidents.
- An **editable analyst desk** with pinned panels, list/table/tile/figure formats, filter/sort, width, reorder, add/remove and local persistence.
- Aircraft filters, observed trails, altitude and speed charts, and reported vertical rate when the provider supplies it. Choose one of 21 regions, turn on scanning as you pan, or look up an exact callsign. **Flights → Airfields** searches nearby reference airfields by name or code. Select an airfield to start a flight scan around it.
- In Atlas, open **Map layers & map style → Regional flight trails** to see recent paths for aircraft in the active scan. The optional deck.gl renderer loads only when there are tracks to show. Atlas can draw the same trails with native map layers if the deck.gl renderer cannot run.
- Share a globe viewpoint or a public camera using a TurboWorld link. Camera bookmarks sync with the same browser's Atlas watchlist. The streaming-video filter separates HLS cameras from clips and snapshots. **Go live** resumes near the current stream position where the player supports seeking.
- Curated reference airports, ports, power facilities, stock-exchange locations and official public webcam directories. Reference locations are approximate and never represented as live telemetry or current market prices.
- Browser-local watchlists, notebook, unlimited local circular geofences and deduplicated area-match alerts while the app is open. Optional browser notifications honour configured quiet hours.
- A **16-source video wall** with real default camera sources, grid/hero/single layouts, rotation, catalogue search and custom image/video/HLS URLs; updating operator snapshots, periodic clip reloads, fullscreen and browser-supported local video clip download. Recording depends on codec support, media permissions and CORS. Official camera-directory links open at the operator site; they are not embedded streams.
- Observed aircraft/ISS history collected during this session, retained locally for 24 hours (up to 5,000 observations). No historical data is invented or extrapolated.
- GeoJSON point import and GeoJSON/CSV export, with input validation and spreadsheet formula escaping.
- A deterministic local observation-search assistant. It is **not an AI model** and does not claim generated intelligence.
- The portrait globe starts with an open map and a bottom tool bar. **Planes in view** offers a short list near the map center. **Cameras → Nearby** sorts the current camera matches by distance, and **Browse all** opens the full library. Maps, tools, and extensions are free to use.

## Scope and remaining integrations

This is not an exact copy of the signed-in Argos Atlas service. Its private map and Pro workflows could not be inspected without an account. No Argos authentication, entitlements, proprietary API or paid dataset is bypassed or reused.

AIS vessel tracking, verified conflict/frontline intelligence, cable datasets, sanctions/VIP tracking, all-satellite prediction, photorealistic city meshes, AI language-model analysis, hosted/scheduled camera recordings, long-range historical data, notification delivery through email/Slack/Discord/Telegram, antenna/WebUSB ingestion, account sync and MCP require additional implementation and/or provider integrations. They are not represented as working features. Cloud storage, commercial data and model inference may have costs even when TurboWorld has no paywall. See the in-app Data sources section for coverage.

Workspaces use localStorage in the current browser. Closing the app stops collection and alert evaluation. Clearing site data removes local records; use exports/notebook backups where needed. This app does not send camera URLs, notes, watchlists or geofences to a server.

## API

`GET /api/feed?kind=earthquakes|events|flights|flightLookup|iss|weather|search|news|cameras`

Camera catalogues accept `region=london|california`. Additional routes are `GET /api/country?code=USA`, `GET /api/markets`, and `GET /api/storms?mode=active|archive`. Country statistics are dated national series, not streaming demographic estimates.

Regional aircraft and weather accept bounded `lat` and `lon`. Place search accepts `q`. The on-demand `flightLookup` route accepts an exact, case-insensitive callsign of 2–8 letters or numbers in `q`. Replies include `items`, `source`, `updatedAt` and `status`. Provider requests have timeouts and short caches. Failures return a non-success status and an unavailable result. Public deployment must follow each provider's current terms and fair-use limits.

## Deploy to Vercel

`vercel.json` configures Vite output and serverless API routes. An owned deployment can use the Vercel integration or a signed-in CLI:

```sh
npx vercel deploy --prod
```

The logged-out CLI also offers a **temporary**, claimable deployment:

```sh
npx --yes vercel@65.16.0 deploy --temporary --yes --non-interactive
```

Temporary deployment lifetime is assigned by Vercel. Claim it using the private claim link before expiry, then use your own account for future deployments. Never commit claim links, tokens or `.vercel` credentials. Verify both the deployed UI and `/api/feed` after publishing.

## Sources and attribution

USGS · NASA EONET · ADSB.fi / ADSB.lol communities · Where the ISS at? · Open-Meteo / GeoNames · BBC World RSS · Caltrans · Transport for London · Deutsche Welle · World Bank · Natural Earth (public domain) · RainViewer · Coinbase Exchange · Esri basemaps/imagery and their credited providers · official infrastructure operators and NPS webcam pages. Font files are bundled locally (Inter, IBM Plex Mono and Michroma). Provider availability and source licences remain independent of TurboWorld's free local tools.

## Browser validation

With Python Playwright and the corresponding browser installed, run the checks against a compiled preview. The live checks use third-party sources, so provider availability can affect the result. `npm test` runs the deterministic suite without those connections.

- `TURBOWORLD_TEST_URL=http://127.0.0.1:4173 python3 tests/product-polish-check.py` covers Atlas on desktop and a phone viewport.
- `TW_4K_URL=http://127.0.0.1:4173 python3 tests/4k-rendering-check.py` measures 4K and Retina rendering in WebKit.
- `python3 tests/globe-atlas-handoff-check.py` checks that a real selected flight or live camera carries between Atlas and the globe.
- `python3 tests/globe-imagery-recovery-check.py` stages an Esri outage in the test browser and verifies that Retry loads real Esri tiles.

WebKit checks use the installed Playwright browser by default. Set `TURBOWORLD_WEBKIT_EXECUTABLE` when your environment provides a different executable.

See [design-qa.md](design-qa.md) for functional evidence and the remaining exact-reference-parity blocker, and [docs/preview-desktop.png](docs/preview-desktop.png) for the browser-rendered dashboard.

Video playback checks require advancing decoded frames or increasing video time. Camera catalog counts describe available listings and do not verify playback.

Current verified production build: https://turboworld.vercel.app . See [deployment evidence](docs/deployment.md).

## Scalable map and live motion

The global reference catalogue contains **323,540 genuine records**: 237,174 GeoNames populated places and 86,366 OurAirports airfield records. These are reference locations, including heliports and closed airfields; they are not 323,540 live cameras or aircraft. The archive is 19.3 MB on disk, but PMTiles loads only needed byte ranges and viewport tiles. Zooms 0–5 aggregate genuine record counts; zoom 6 and overzoom show individual source records. Credits, licence links, source checksums, snapshot dates and validated counts are in `public/catalog-metadata.json` and `docs/catalog-sources.md`. `scripts/build_catalog.py` reproduces the data with the documented Python dependencies.

Aircraft have a separate motion layer. Display positions interpolate actual reports and may use source speed/heading for up to 15 seconds after the latest observation, then freeze and become stale. Estimated display positions never overwrite source data or saved history. Flight/ISS API caching is 5 seconds; independent browser polling is an 8-second start-to-start target, one request per feed at a time. Slow catalogues refresh separately. Failed feeds retain their last received data with an unavailable/stale state; background tabs pause automatic polls.

Map quality has Adaptive, Speed and Detail choices. Adaptive lowers canvas resolution on a software renderer; UI controls retain normal resolution. Catalogue points are GPU vector tiles, not hundreds of thousands of DOM markers or React objects. Performance depends on hardware, current scene and network availability; measurements are recorded rather than promising universal zero lag.

The map revision passes 92 deterministic tests and 27 production browser checks. Anonymous production requests verify actual changed aircraft/ISS coordinates and HTTP 206 catalogue access. See [performance evidence and reproduction](docs/map-performance.md) and [live API checks](docs/map-live-api-checks.json).

## Feed recovery and worldwide live webcams

The current revision removes the browser-only `AbortSignal.any`/`AbortSignal.timeout` dependency that prevented every API request on some otherwise supported browsers. Plain AbortController cancellation and timeouts, independent bounded failure retries, visibility/online recovery and the provider's canonical regional aircraft route restore real requests. Stale last-good observations remain visibly unavailable; errors are not replaced by simulated data.

The continuous directory contains **17 camera sources across six continents and 12 countries**. WLNG's indoor studio webcam was verified through advancing decoded HLS frames and a current live playlist. Sixteen official YouTube webcam embeds reported current `isLive`/`isPlayable` metadata. Googlevideo media delivery is blocked by this build environment's egress, so those sixteen were **not** claimed to have decoded video here. At runtime a YouTube camera is labelled LIVE only when its current player metadata says live and its actual state is PLAYING. Otherwise the app offers reconnect and the official source, with explicit paused/buffering/blocked/ended states. Stable channel embeds are supported where the operator publishes them. No signed-stream restrictions or embed denials are bypassed. See [source verification](docs/global-live-cameras.json) and [player checks](docs/youtube-player.md).

The current feed/webcam revision passes 98 deterministic tests, 19 controlled YouTube protocol checks, and real local/public browser workflows. See [current deployment and limitations](docs/deployment.md). Sampled TfL clips currently return upstream404 despite operator catalogue availability; the live view defaults to continuous webcam sources.


## Current actual-flight and Safari revision

The latest public build opens directly on fresh real aircraft at close zoom, with regional switching, responding-provider credit, source-age labels and changed-observation counts. The documented ADSB.fi regional API is primary and ADSB.lol is an independent fallback. ADSB.fi data is for personal/noncommercial use with attribution and at most one request per second; source code paces requests locally and documents the serverless limit. Invalid/missing source times never become current observations.

Primary live-camera views now contain six actually decoded direct HLS streams (five outdoor), and the sixteen YouTube sources are a separate optional filter. Playback/history are never invented. The older17-camera metadata-first layout is superseded.

All 119 deterministic tests and the build pass. Public Linux WebKit checks show all 8 feeds,759 actual aircraft coordinate changes and visible rendered movement; static-previewCORS recovery also passes. Linux WebKit is not a physical user-device test. Use the [fresh build](https://turboworld.vercel.app/); see [current deployment evidence](docs/deployment.md).


## One canonical TurboWorld site

Use **https://turboworld.vercel.app** for flights, live cameras, events, news, markets and workspace tools. The existing Vercel project was renamed `turboworld`; this project domain follows future production deployments. The previous owned production address redirects permanently to it, including API paths.

The current interface has larger text/controls, a clear map, muted optional reference layers, a collapsed desk, and readable phone/tablet detail sheets. News and market details open within the app. All 132 deterministic tests and eight public interface workflows pass; real WebKit verifies all eight feeds, changing actual aircraft positions, rendered movement and preview API recovery. See [current deployment evidence](docs/deployment.md).

## Feed explorer and recovery checks

`npm test` covers 192 deterministic checks. `python tests/product-polish-check.py` checks aircraft search and sorting, shared map filters, Follow, decoded live HLS camera switching, and phone navigation. `python tests/polish-recovery-check.py` checks same-region retention, new-region isolation, and place-search recovery. Its outage fixtures return no observations. Successful reports and timestamps come from the providers. Set `TURBOWORLD_TEST_URL` and `TURBOWORLD_TEST_OUTPUT` to check a production deployment and choose an evidence directory.
