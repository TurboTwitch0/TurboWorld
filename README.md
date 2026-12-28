# TurboWorld

[Open TurboWorld](https://turboworld.vercel.app/) · [Flight map checks](docs/qa/2026-12-26-flight-map/README.md) · [Release status](docs/deployment.md) · [Browser captures](docs/qa-2026-12-21/screens/) · [Design QA](design-qa.md) · [Data sources](docs/catalog-sources.md) · [Map performance](docs/map-performance.md)

TurboWorld is a free global observation workspace. Follow a reported aircraft, explore a region in 3D, compare satellite images, watch public cameras, or use Atlas to investigate a place. The application has no sign-in, premium tiers, paid API keys or hosted account storage. This README describes the working tree. See [deployment status](docs/deployment.md) for what has reached the public site.

## Run locally

Use Node.js 22.17 or newer. The December verification runs used Node.js 24.22.1. Run the commands from the project root.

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
| Cameras | Browse nearby or filter by media type. Save up to 16 wall sources. Start YouTube tiles individually, try other direct streams without replacing the saved wall, and record supported direct media locally. |
| Tools | Manage alerts, zones, a watchlist, imported points and a notebook. The local assistant searches loaded observations. It uses no remote model. |

On a phone, use the bottom tools on the globe. In Atlas, use **Layers** and **Activity** to open drawers. The aircraft summary can fold to give the selected marker more room. In desktop Atlas, use **Ctrl / Cmd + K** for search, **/** for layer search, the arrow keys and **Enter** to choose results, and **Escape** to close the active panel.

## Track a flight

Choose **Flights** and a scan region. Select a plane or use the searchable aircraft list. In Atlas, hover for a quick reading or open **Details** for the original fields, units, source and timestamp. The climb or descent arrow reflects reported vertical speed. A missing bearing appears as a dot. Aircraft that report the ADS-B rotorcraft category (A7) use a helicopter symbol and a matching model in 3D Follow. The models are generic. The reported aircraft type appears separately. 3D Follow uses a rear-quarter view to reveal the wing shape. Cockpit looks forward along the displayed bearing. Hide the list to widen the map or collapse the card to keep the selection.

The default **Moving aircraft** filter skips slow and parked aircraft. When it hides every matching result, choose **Show matching aircraft** to keep the current Atlas search, or **Show all aircraft** in an empty list. A ground report opens in 3D Free view. Zoom buttons keep that marker visible above the report, including after a screen rotation.

**Follow** keeps the displayed aircraft in the clear part of the map. Zoom buttons and the **+** and **−** keys on the focused map preserve that position. Dragging or panning with the arrow keys releases Follow. **Recenter aircraft** brings the selection back without starting Follow. On short screens, tap the magnifier for search. The compact card keeps altitude, speed, direction and Follow visible. Open **Details** for the full report.

**Route** appears when the selected callsign has a plausible airport pair in [VRS standing data](https://github.com/adsblol/vrs-standing-data). Purple dashes trace the shortest great circle between the airports. The distance is in nautical miles. This is an **unconfirmed reference**. Callsigns are reusable, and a real flight can take a different path. Teal trails connect received observations. In the expanded report, compare the measured ground track with the bearing from the report to the reference destination. A track pointing away can reflect a turn or a different itinerary. Registration-only reports and military flights do not trigger route queries. TurboWorld never adds the reference arc to the aircraft history.

In 3D Free view, focus the globe and use the arrow keys to pan. **+** and **−** zoom. Mouse, wheel and touch input take over immediately. Open **Reports & aircraft info** to see the reference. Atlas temporarily displays a flat overview to keep both airports visible. Choose **Aircraft** or press **Escape** to return to the aircraft and the previous view. Follow can resume if the report is still usable. [Virtual Radar Server contributors](https://www.virtualradarserver.co.uk/Credits.aspx) provide the [CC0 standing data](https://github.com/vradarserver/standing-data/blob/master/LICENSE) via adsb.lol.

## Understand the data

- **Aircraft** come from real community ADS-B reports in a 250 nautical mile scan. A marker uses reported true heading when available, otherwise ground track. A position without a direction uses a nondirectional mark. Movement between reports is display-only. Forward estimates require valid speed, track and time, and stop after 15 seconds of source age. A failed refresh keeps the last known reports for that region and stops the estimate. With reduced motion enabled, the map shows received positions directly. The moving count covers reports above 80 kt in the last 15 seconds. A fresh ground report still counts as a connected feed. Saved paths and alerts use received positions. Wide views deliberately show a spaced subset. The searchable list retains the reports.
- **Cameras** include public HLS streams, approved operator players, [official YouTube embeds](docs/youtube-player.md), periodically updated stills and recent traffic clips. A catalogue listing or a previous successful test cannot guarantee current playback. Source availability, CORS, codecs, location restrictions and device capacity affect video and recording. TV broadcasts are identified separately.
- **Environment** uses Open-Meteo forecasts and CAMS air-quality models. US and European AQI have different scales. The chart includes an hourly forecast, particles, gases and UV where available. NOAA SWPC data separates observations, estimates and predictions. Radar times refer to actual scans. Historical storm examples remain labelled as archives.
- **Space** uses the public ISS tracker with a labelled orbital estimate when needed. Predictions use dated CelesTrak elements and satellite.js. They are excluded from observation history.
- **Countries** combine Natural Earth boundaries with World Bank metadata and six national indicators. Each value retains its own year. Partial results and dated Natural Earth population or GDP estimates are identified in the card.
- **Reference data** includes 237,174 GeoNames places and 86,366 OurAirports records. The 323,540 locations include closed airfields and heliports. Other optional layers comprise regional Fintraffic AIS reports, annual conflict statistics by country and generalized European cable routes. [Read their coverage and licensing](docs/catalog-sources.md).
- **Freshness** depends on the source. When a refresh fails, the UI can show the last successful response for the same selection with a warning. A different location starts a separate request. Updates pause when hidden. The Sources panel distinguishes a catalogue, a model and a live observation.

Data can be missing, delayed or approximate. Use official services for aviation, marine navigation and emergency decisions.

## Check a browser or device

Open **Sources** on the globe or **Data sources** in Atlas and follow **Check map performance and video on this device**. You can also open `/?check=device`. For iPhone Safari results, open the page directly in Safari. Press **Start checks** and keep the tab visible. Each map moves for five seconds, then a public camera plays. Inspect the build, browser, WebGL and displayed-frame measurements before using **Copy results** or **Share results** where supported. The app sends no report automatically.

**Try YouTube on this network** opens an optional single-camera test. Select a public source and press **Play stream**. In the camera wall, choose **Grid** and **Fit grid** to give the players the full window. Open a camera's title for its controls. **Edit wall** or Escape restores the editor without restarting the players.

For different locations streamed by their operators, choose **Try direct cameras**. This keeps your saved wall intact. The preview starts with one feed on a phone or two on larger screens. Above 900 pixels wide, **Open all 16 feeds** shows the available set together. The count depends on the regional catalogue. This can use significant bandwidth. **View in pairs** or Escape returns to the previous pair. See [the playback and flight checks](docs/qa/2026-12-28/README.md).

If a Caltrans video in the direct preview falls back to a snapshot, **Try video stream** retries the same location. **Try another camera** shows the name and distance of the closest unused stream in the current operator feed. Selecting it changes only that preview tile. You can also choose another location if the snapshot fails. Returning to your saved wall clears these temporary choices.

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
| `/api/feed?kind=flightRoute` | Selected airline callsign in `q`. [Virtual Radar Server](https://www.virtualradarserver.co.uk/Credits.aspx) standing data via adsb.lol. An available response with `route: null` means there is no single airport pair. |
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
python3 scripts/browser_suite.py --webkit
python3 scripts/browser_suite.py youtube
python3 scripts/browser_suite.py direct
python3 scripts/browser_suite.py wall
```

The [flight map verification](docs/qa/2026-12-26-flight-map/README.md) includes paired layout measurements, WebKit checks and screenshots. Use `--webkit --list` for the focused cases. That selection includes exports created in Chromium and played in WebKit. The provider-dependent groups `youtube` (YouTube grid), `direct` (direct cameras in pairs) and `wall` (simultaneous HLS feeds) run separately from `all`. Each accepts `--webkit`. The `cameras` group includes controlled outage and layout checks. See [the recovery checks](docs/qa/2026-12-27/camera-recovery.md) for the distinction between a fallback and a verified stream.

The [22 December checks](docs/qa/2026-12-22/README.md) cover the public release and an earlier local build. Catalogue validation found 323,540 records, 486,321 aliases and 2,039 buckets. The [21 December audit](docs/qa/2026-12-21-audit/README.md) preserves the earlier results.

Use Python 3.11 or newer with Playwright, Pillow, Chromium and Playwright WebKit. Install FFmpeg for recorded-file inspection. The browser runner accepts `--preview`, `--dev` and `--out`. Keep both local servers running. Screenshots, logs and structured results go in dedicated directories under `playwright-results`. See the [QA notes](design-qa.md) for browser setup, failure injection, live-provider checks and the separate 16-player YouTube audit. [WebM recording compatibility](docs/recording-compatibility.md) explains how downloads are repaired for WebKit/GStreamer and which tests verify playback.

Respect the terms and attribution of all providers. Basemaps credit Esri and contributors, dated imagery credits NASA, and radar credits RainViewer. Inter, IBM Plex Mono and Michroma are bundled locally. The project takes functional inspiration from public Argos Atlas descriptions and uses an independent implementation.
