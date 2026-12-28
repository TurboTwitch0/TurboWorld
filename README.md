# TurboWorld

[Open TurboWorld](https://turboworld.vercel.app/) · [Verification](docs/verification-2026-12-21.md) · [Audit evidence](docs/qa/2026-12-21-audit/README.md) · [Browser captures](docs/qa-2026-12-21/screens/) · [Design QA](design-qa.md) · [Data sources](docs/catalog-sources.md) · [Map performance](docs/map-performance.md)

TurboWorld is a free global observation workspace. Follow a reported aircraft, explore a region in 3D, compare satellite images, watch public cameras, or use Atlas to investigate a place. The application has no sign-in, premium tiers, paid API keys or hosted account storage. This README describes the working tree. See [deployment status](docs/deployment.md) for what has reached the public site.

## Run locally

Use Node.js 22.17 or newer. The final December 21 release checks used Node.js 24.22.1. Run the commands from the project root.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 4175 --strictPort
```

Vite serves the same four API handlers in development and preview. Rebuild the production bundle in a second terminal. Use the production preview for browser QA.

```sh
npx tsc --noEmit
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

Development and build generate the local place and airport lookup index from the checked-in PMTiles archive. The generated files are ignored in Git. No external download is required for indexing or unit tests. Browser tests and public data require internet access. WebGL2 is needed for the 3D globe.

## Explore the world

| Workspace | Controls and coverage |
| --- | --- |
| 3D | CesiumJS globe, Esri imagery and terrain, dated NASA imagery and split comparisons. Choose Adaptive, Speed, Detail or 4K. Share the current viewpoint with the scan location, or share a catalogue camera. |
| Flights | Pick a scan region, search by callsign or registration, locate a reference airfield, or scan where you pan. Use Planes in view for reports hidden by a panel or by icon spacing. Select an aircraft for Free view, Follow and Cockpit when its telemetry allows. |
| Space and weather | Track the ISS and its next 45 minutes of predicted ground track. Check local weather and forecasts, modelled air quality, NOAA space weather, USGS earthquakes, storms and past RainViewer radar scans. |
| Director | Save up to 30 camera views, rename, replace, reorder and time them at 3–30 seconds each. Play a sequence, transfer it as JSON or record a globe video with a supported browser. |
| Atlas | Switch between flat and globe projection, measure distance, choose a basemap, search, inspect countries and reports, and toggle layers. Regional trails use deck.gl on demand in 2D with a native MapLibre fallback. |
| Analyst Desk | Pin, add, remove, resize and reorder panels. Filter, sort, change layouts, inspect news and Coinbase quotes, explore AQI and Kp charts, and export data. |
| Cameras | Browse all, sort nearby, filter by media type and save favourites. The wall has grid, featured and rotating layouts for up to 16 sources. Record supported direct media locally. |
| Tools | Manage alerts, zones, a watchlist, imported points and a notebook. The local assistant searches loaded observations. It uses no remote model. |

On a phone, use the bottom tools on the globe. In Atlas, use **Layers** and **Activity** to open drawers. The aircraft summary can fold to give the selected marker more room. In desktop Atlas, use **Ctrl / Cmd + K** for search, **/** for layer search, the arrow keys and **Enter** to choose results, and **Escape** to close the active panel.

## Understand the data

- **Aircraft** come from real community ADS-B reports in a 250 nautical mile scan. A marker uses reported true heading when available, otherwise ground track. A position without a direction uses a nondirectional mark. Movement between reports is display-only. Forward estimates require valid speed, track and time, and stop after 15 seconds of source age. Saved paths and alerts use received positions. Wide views deliberately show a spaced subset. The searchable list retains the reports.
- **Cameras** include public HLS streams, approved operator players, [official YouTube embeds](docs/youtube-player.md), periodically updated stills and recent traffic clips. A catalogue listing or a previous successful test cannot guarantee current playback. Source availability, CORS, codecs, location restrictions and device capacity affect video and recording. TV broadcasts are identified separately.
- **Environment** uses Open-Meteo forecasts and CAMS air-quality models. US and European AQI have different scales. The chart includes an hourly forecast, particles, gases and UV where available. NOAA SWPC data separates observations, estimates and predictions. Radar times refer to actual scans. Historical storm examples remain labelled as archives.
- **Space** uses the public ISS tracker with a labelled orbital estimate when needed. Ground-track predictions use dated CelesTrak elements and satellite.js. When the standard elements are stale, the ground track can use supplemental ISS ephemeris segments that cover the full prediction. Predictions are excluded from observation history.
- **Countries** combine Natural Earth boundaries with World Bank metadata and six national indicators. Each value retains its own year. Partial results and dated Natural Earth population or GDP estimates are identified in the card.
- **Reference data** includes 237,174 GeoNames places and 86,366 OurAirports records. The 323,540 locations include closed airfields and heliports. Other optional layers comprise regional Fintraffic AIS reports, annual conflict statistics by country and generalized European cable routes. [Read their coverage and licensing](docs/catalog-sources.md).
- **Freshness** depends on the source. When a refresh fails, the UI can show the last successful response for the same selection with a warning. A different location starts a separate request. Updates pause when hidden. The Sources panel distinguishes a catalogue, a model and a live observation.

Data can be missing, delayed or approximate. Use official services for aviation, marine navigation and emergency decisions.

## Protect local work

Workspace data belongs to this browser profile and origin. Closing the app stops collection and watch-zone evaluation. Browser storage and the operating system can limit retention, notifications and recording.

| Content | Local bounds |
| --- | --- |
| Research notebook | 50,000 characters. Use Save notebook to persist edits. |
| Imported GeoJSON | Up to 5,000 points, 10,000,000 bytes per file. Imports remain personal markers. |
| Watch zones | Up to 500 circular zones with optional category filters. Vessel alerts require the AIS layer and explicit opt-in. |
| Alert history | The latest 250 entries. Seen identifiers suppress repeats even after an alert is deleted. |
| Observation history | Up to 5,000 actual aircraft and ISS records over 24 hours. |
| Camera wall | Up to 16 selected sources and 16 custom HTTPS entries. Recording support varies by browser and source. |

Use **Tools → History, geofences & exports → Import & export → Download backup** before clearing browser data. The versioned JSON includes settings, Director scenes, the notebook, saved items, custom camera URLs and other local data. Keep it private. Restore accepts up to 10,000,000 bytes, validates the file, previews its contents, and replaces the known workspace keys only after confirmation. Storage quota may be lower than the file limit. Failed writes attempt rollback and report any failure. Downloaded recordings are independent files. CSV and GeoJSON exports are for analysis.

## API and providers

| Read-only route | Inputs and sources |
| --- | --- |
| `/api/feed?kind=flights` | `lat` and `lon` for a regional scan via adsb.fi or adsb.lol |
| `/api/feed?kind=flightLookup` | Exact callsign in `q`, 2–8 letters or digits |
| `/api/feed?kind=weather`, `airQuality`, `search` | Open-Meteo. Use coordinates for weather and air quality, or `q` for geocoding. |
| `/api/feed?kind=iss`, `issOrbit`, `spaceWeather` | Where the ISS at?, CelesTrak and NOAA SWPC |
| `/api/feed?kind=earthquakes`, `events`, `news`, `ships` | USGS, NASA EONET, BBC World and Fintraffic |
| `/api/feed?kind=cameras` | `region=london` or `region=california` for TfL or Caltrans. Additional sources are curated in the client. |
| `/api/country?code=USA` | World Bank indicators and country metadata |
| `/api/markets` | Coinbase Exchange BTC, ETH and SOL quotes |
| `/api/storms?mode=active` or `mode=archive` | Current advisories or a separately labelled historical case |

Public providers receive requests for relevant locations or media. Browser-local notes and zones have no hosted storage API. A static preview can fall back to the canonical site's fixed read-only routes when local functions are missing. The fallback omits credentials and respects access denials and rate limits. The canonical deployment is checked separately from source; see [deployment status](docs/deployment.md).

## Verify the application

```sh
node scripts/verify_catalog.js --lookup public
python3 scripts/verify_live.py
python3 scripts/browser_suite.py --list
python3 scripts/browser_suite.py core compat
python3 scripts/browser_suite.py all --endurance
python3 scripts/browser_suite.py youtube
```

The December 21 release checks passed `npm ci`, TypeScript, 290 of 290 Node tests, the production build, catalogue validation (323,540 records, 486,321 aliases, 2,039 buckets), 23 of 23 live endpoint checks, and recording playback in Chromium and WebKit. Browser coverage, environment limits and evidence are in the [audit record](docs/qa/2026-12-21-audit/README.md).

Use Python 3.11 or newer with Playwright, Pillow, Chromium and Playwright WebKit. Install FFmpeg for recorded-file inspection. The browser runner accepts `--preview`, `--dev` and `--out`. Keep both local servers running. Screenshots, logs and structured results go in dedicated directories under `playwright-results`. See the [QA notes](design-qa.md) for browser setup, failure injection, live-provider checks and the separate 16-player YouTube audit. [WebM recording compatibility](docs/recording-compatibility.md) explains how downloads are repaired for WebKit/GStreamer and which tests verify playback.

Respect the terms and attribution of all providers. Basemaps credit Esri and contributors, dated imagery credits NASA, and radar credits RainViewer. Inter, IBM Plex Mono and Michroma are bundled locally. The project takes functional inspiration from public Argos Atlas descriptions and uses an independent implementation.
