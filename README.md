# TurboWorld

[Open TurboWorld](https://turboworld.vercel.app/) · [January verification](docs/qa/2027-01-01/README.md) · [December checks and screenshots](docs/qa/2026-12-29-reliability/README.md) · [Release status](docs/deployment.md) · [Design QA](design-qa.md) · [Data sources](docs/catalog-sources.md) · [Map performance](docs/map-performance.md)

TurboWorld is a free global observation workspace. Follow a reported aircraft, explore a region in 3D, compare satellite images, watch public cameras, or use Atlas to investigate a place. The application has no sign-in, premium tiers, paid API keys or hosted account storage. This README describes the working tree. See [deployment status](docs/deployment.md) for what has reached the public site.

## Run locally

Use Node.js 22.17 or newer. The December verification runs used Node.js 24.22.1. Run the commands from the project root.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 4175 --strictPort
```

Vite serves the same twelve API handlers in development and preview. Rebuild the production bundle in a second terminal. Use the production preview for browser QA.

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

### Compare imagery on the globe

Open **Imagery → NASA archive**, choose the left date and enable **Compare dates**. Set the right date. With the globe free of a selected flight, choose **View on map** to hide the panel. Drag the circular handle to move the divider. Drag beside the handle to pan the globe. The arrow keys adjust the focused divider and Escape returns focus to Imagery.

**Archive gaps** means NASA could not serve some tiles. Gaps stay dark to prevent the ordinary basemap from appearing under an archive date. Open **Imagery → Retry archive** to reload the affected side. Swapping the two dates reuses their loaded imagery.

### Find a point

In Atlas search or **3D → Flights → Places**, paste decimal latitude and longitude, such as `40.7128, -74.006` or `33.86882° S / 151.2093° E`. You can also paste the Atlas centre readout. The pair is parsed on the device, including offline. Press Enter or tap the result to move. Selection can request imagery and local data for the destination. Use 3D for the polar caps beyond the Atlas projection.

When multiple places have the same name and subtitle, their search results show coordinates from the source. Only the labels are rounded. With the geocoder unavailable, the local catalogue still works if the required index files are reachable or already loaded.

## Track a flight

Zooming into a quiet area can leave the map empty even when the region has traffic. **Show nearest flight** displays the distance from the map centre in nautical miles. It uses a recent airborne report that matches the filter. Tap to move to that aircraft within the same regional scan, then choose **Follow** if needed. The button disappears when the data expires or the browser goes offline.

Choose **Flights** and a scan region. Select a plane or use the searchable aircraft list. In Atlas, hover for a quick reading or open **Details** for the original fields, units, source and timestamp. The climb or descent arrow reflects reported vertical speed. A missing bearing appears as a dot. Hide the list to widen the map or collapse the card to keep the selection.

Tap the callsign on the globe to fold the flight card. Follow, Cockpit, the callsign and report age stay visible. Tap again to restore the readings. In Atlas use the chevron on the card or swipe its title down. A held aircraft keeps its last reported orientation and a muted symbol.

3D Follow uses a rear-quarter view. Cockpit looks along the displayed bearing. Both maps use representative aircraft shapes. Recognized ICAO types can show rear-mounted engines, four jets, twin turboprops, a high wing or a single propeller. The ADS-B rotorcraft category A7 selects the helicopter. Other reports use a generic jet. The aircraft type field always comes from the provider.

When available, the report separates ground speed, true and indicated airspeed, Mach number, heading, track and bank. The 3D aircraft banks with the reported roll angle. A negative roll means a left bank under the [readsb JSON convention](https://github.com/wiedehopf/readsb/blob/dev/README-json.md). Missing roll keeps the model level and leaves the reading unreported.

The default **Moving aircraft** filter skips slow and parked aircraft. When it hides every matching result, choose **Show matching aircraft** to keep the current Atlas search, or **Show all aircraft** in an empty list. A ground report opens in 3D Free view. Zoom buttons keep that marker visible above the report, including after a screen rotation.

**Follow** keeps the displayed aircraft in the clear part of the map. Zoom buttons and the **+** and **−** keys on the focused map preserve that position. Dragging or panning with the arrow keys releases Follow. **Recenter aircraft** brings the selection back without starting Follow. On short screens, tap the magnifier for search. The compact card keeps altitude, speed, direction and Follow visible. Open **Details** for the full report.

**Route** appears when the selected callsign has a plausible airport pair in [VRS standing data](https://github.com/adsblol/vrs-standing-data). Purple dashes trace the shortest great circle between the airports. The distance is in nautical miles. This is an **unconfirmed reference**. Callsigns are reusable, and a real flight can take a different path. Teal trails connect received observations. In the expanded report, compare the measured ground track with the bearing from the report to the reference destination. A track pointing away can reflect a turn or a different itinerary. Registration-only reports and military flights do not trigger route queries. TurboWorld never adds the reference arc to the aircraft history.

In 3D Free view, focus the globe and use the arrow keys to pan. **+** and **−** zoom. Mouse, wheel and touch input take over immediately. Open **Reports & aircraft info** to see the reference. Atlas temporarily displays a flat overview to keep both airports visible. Choose **Aircraft** or press **Escape** to return to the aircraft and the previous view. Follow can resume if the report is still usable. [Virtual Radar Server contributors](https://www.virtualradarserver.co.uk/Credits.aspx) provide the [CC0 standing data](https://github.com/vradarserver/standing-data/blob/master/LICENSE) via adsb.lol.

When you follow a plane near the edge of a scan, the next scheduled request checks the area around its last reported position. The scan moves only if it confirms the same aircraft and callsign. This works in Atlas **Follow** and 3D **Follow** and **Cockpit**. Moving the map yourself, switching regions or stopping Follow can cancel a handoff. Sharp turns, missing callsigns and gaps in coverage can still interrupt tracking.

Atlas remembers **Follow** through a brief gap. It waits up to one minute from the last report, even if several refreshes fail. During the wait, the map holds the last known point. Panning or turning off Follow cancels the wait. A different callsign or an implausible jump releases Follow.

After a coverage gap, **Find aircraft** can check for a held selection outside the scan. It sends the reported callsign on request. **View aircraft** appears only for a newer, recent report matching the transponder and callsign. Conflicting registrations disqualify the result. A search alone leaves the map and recorded history unchanged.

### Review a track

After a flight has at least two stored positions, open its Atlas **Details**. **Review track** freezes those reports on the map. Altitude and ground speed charts use the last ten minutes of source readings. A blank interval means the source skipped a reading or more than a minute separated reports.

In a busy scan, TurboWorld protects recent reports for your selection, saved aircraft and the ISS. After 20 minutes, it can keep one actual report per two-minute interval in the remaining reserved space. After an hour it uses ten-minute intervals. When the reserved space allows, it also protects the earliest recorded position. These older points are for reviewing a trip. The map leaves gaps in the observed trail, and no intermediate positions are saved. Switching selections can change which reports are retained.

Use the arrows or drag the time slider to inspect individual positions. The purple pin stays on the chosen report as new scans arrive. Other aircraft keep moving. **Return to aircraft** is available when the same flight is still in the current scan. Following resumes only when you choose **Follow**.

Open **Tools → History, geofences & exports → Observed history** for the complete local log. Filter by time or source, then search by callsign, registration, type or transponder. Moving to another page, scrolling the table or focusing a row freezes both the list and its time window. **Show latest** catches up. **Filtered CSV** uses all matching pages. **Export history** includes the whole log. Source time and time received by this browser are separate fields.

Open **Space** in 3D to start receiving station reports. Both views share the ISS feed. Choose **ISS** in the history filter to review recorded ground positions, altitude in kilometres and speed in km/h. The purple line breaks across gaps longer than 30 seconds. Orbital predictions and model estimates stay separate from the archive.

## Understand the data

- **Aircraft** come from real community ADS-B reports in a 250 nautical mile scan. A marker uses reported true heading when available, otherwise ground track. A position without a direction uses a nondirectional mark. Movement between reports is display-only. Forward estimates require valid speed, track and time, and stop after 15 seconds of source age. A failed refresh keeps the last known reports for that region and stops the estimate. With reduced motion enabled, the map shows received positions directly. The moving count covers reports above 80 kt in the last 15 seconds. A fresh ground report still counts as a connected feed. Saved paths and alerts use received positions. Wide views deliberately show a spaced subset. The searchable list retains the reports.
- **Cameras** include public HLS streams, approved operator players, [official YouTube embeds](docs/youtube-player.md), periodically updated stills and recent traffic clips. A catalogue listing or a previous successful test cannot guarantee current playback. Source availability, CORS, codecs, location restrictions and device capacity affect video and recording. TV broadcasts are identified separately.
- **Environment** uses Open-Meteo forecasts and CAMS air-quality models. US and European AQI have different scales. The chart includes an hourly forecast, particles, gases and UV where available. NOAA SWPC data separates observations, estimates and predictions. Radar times refer to actual scans. Historical storm examples remain labelled as archives.
- **Space** shows the ISS position with its source and observation time. If the tracker is unavailable, an **Orbit estimate** uses published orbital elements and satellite.js. **Predicted track** shows the next 45 minutes. The panel links to the source and shows the orbit epoch. Predictions stay out of observation history.
  - CelesTrak supplies the primary orbital elements. The prediction can also use supplemental ISS ephemeris segments. Each predicted point must fall within six hours of its own segment's epoch.
  - If CelesTrak cannot supply a usable solution, [SatNOGS DB](https://db.satnogs.org/satellite/XSKZ-5603-1870-9019-3066/) supplies a second source of orbital elements for the ISS. The server checks the catalogue number and both TLE checksums. Standard elements from either service expire after 24 hours. After a failed refresh the server can recalculate from still-valid elements, with a warning in the panel.
- **Countries** combine Natural Earth boundaries with World Bank metadata and six national indicators. Each value retains its own year. Partial results and dated Natural Earth population or GDP estimates are identified in the card.
- **Reference data** includes 237,174 GeoNames places and 86,366 OurAirports records. The 323,540 locations include closed airfields and heliports. Other optional layers comprise regional Fintraffic AIS reports, annual conflict statistics by country and generalized European cable routes. [Read their coverage and licensing](docs/catalog-sources.md).
- **Freshness** depends on the source. When a refresh fails, the UI can show the last successful response for the same selection with a warning. A different location starts a separate request. Updates pause when hidden. The Sources panel distinguishes a catalogue, a model and a live observation.

Data can be missing, delayed or approximate. Use official services for aviation, marine navigation and emergency decisions.

## Find public cameras

Open **Cameras** and choose **Browse all** on the globe. Search by place, operator or camera ID. Try `Seattle` for traffic video, `C01503` for Finnish road conditions or `H429F` for Hong Kong. At a shared location, **views here** changes the angle without moving the map. In Atlas, choose **HLS** for streams, **Images** for snapshots or **Live** for sources with previous playback checks.

The [regional camera directory](docs/camera-sources.md) lists coverage by operator, the number of streams with verified playback, image credits and how to check for updates. Try `Yellowstone`, `Mt. Fuji`, `Kushimoto`, `Fox Glacier`, `Torgersen` or `Zeppelin` in **Images**. Search **Roads** for `Woodlands` to see timed traffic photos from Singapore. At `La Montagnola` you can switch between two Etna snapshots and the live volcano channel. The globe loads the London and California traffic feeds only when a filter, a shared link or a source check calls for them. Current availability depends on the camera and network.

Search **Airfields** in Flights on the globe, or search Atlas for `K4S9`. On a supported airfield, expand **Airport photos** and choose a direction. The player requests the selected photo only. For wider views use **Enlarge** to pan and **Fit image** to see the full frame. Use official weather reports for flight planning.

Use **Nature** for weather and outdoor views. Try `MeteoSwiss`, `USGS` or `MeteoGalicia`. You can type an unaccented name. **Snapshot** identifies a photo. It may refresh minutes apart, and a time printed on it can be much earlier than the time it loaded in your browser.

## Check a browser or device

Open **Sources** on the globe or **Data sources** in Atlas and follow **Check map performance and video on this device**. You can also open `/?check=device`. For iPhone Safari results, open the page directly in Safari. Press **Start checks** and keep the tab visible. Each map moves for five seconds, then a public camera plays. Inspect the build, browser, WebGL and displayed-frame measurements before using **Copy results** or **Share results** where supported. The app sends no report automatically.

**Try YouTube on this network** tests the 16 public embeds individually. Select a source, press **Play stream** and wait for a result. **Next unchecked** selects the next camera and waits for your tap. **Review results** shows the latest completed check per camera. The report distinguishes player time moving, confirmed live metadata and errors. It cannot inspect pixels inside an embed or confirm all 16 can play at once. Checking cameras leaves your saved wall intact.

In the camera wall, choose **Grid** and **Fit grid** to give the players the full window. Open a camera's title for its controls. **Edit wall** or Escape restores the editor without restarting the players.

If a YouTube tile fails, open its controls and choose **Try cameras at other locations**. Each choice shows the location and distance. Picking a direct stream changes only this tile and marks it **Temporary**. The original stays in your saved wall. Finish any recording, then use **Return to** and press **Play stream** to restart the original.

When multiple YouTube players are open and one fails, **Stop other YouTube players and retry** closes the other embeds and retries the selected one once. Your saved cameras stay in place. This can reduce load on the device. Availability still depends on the operator, YouTube and your network.

For different locations streamed by their operators, choose **Try direct cameras**. This keeps your saved wall intact. The preview starts with one feed on a phone or two on larger screens. All 16 choices are built in. When a current regional list is available, **Include California traffic cameras** replaces up to three of the last cameras with Caltrans feeds. Clear it to return to the built-in list. Above 900 pixels wide, **Open all 16 feeds** shows the set together. This can use significant bandwidth. **View in pairs** or Escape returns to the previous pair. The live count depends on actual playback.

For a lighter grid, select **Lower-resolution traffic** in the preview. This switches to 16 different views in Iowa, Maryland and Norway. It starts on the first page and clears the California option. Clear the traffic option to return to the built-in list. It appears when the regional directory has all 16 checked streams. The operators control resolution and availability.

If an entire YouTube grid is unavailable, **Try direct cameras** also appears beside **Edit wall**. It opens the same preview of other locations. **Back to my wall** restores the grid with its original cameras ready for manual playback. On phones, rotating the device moves the controls beside the active picture without replacing the player.

The built-in directory includes six [Iowa DOT](https://iowadot.gov/travel-tools/iowa-511/511-data-feeds) traffic views. Search for **Council Bluffs**, **Quad Cities**, **Polk Boulevard**, **Clear Lake**, **US 30** or **Iowa River**. The [open dataset](https://data.iowadot.gov/datasets/c4063f200a7b4da5826e2ac86c677cf5_0/explore) lists their coordinates and media links. A failed video can display a still from the same camera. Only advancing video with evidence of a live stream contributes to the wall’s live count.

If a Caltrans video in the direct preview falls back to a snapshot, **Try video stream** retries the same location. **Try another camera** offers the closest unused camera in that feed. When a different operator is available, a separate button shows its name, location and distance. Choose a different location to change just that tile. No alternative starts automatically. Returning to your saved wall clears these temporary choices.

Unverified Caltrans streams in a saved wall can open as snapshots to limit bandwidth. Choose **Try video stream** to play one. **Use snapshot instead** switches back to the same location. **Snapshot fallback** means an attempted stream failed.

### Longer viewing sessions

Record an operator video with **Start recording**, then **Stop & download**. The clip stays on your device. Give the browser a few seconds to finish encoding before closing the tab. When the device has limited processing power or is dropping frames, TurboWorld can limit the captured copy of an HD stream to 20 or 24 frames per second. This keeps the original dimensions and available audio on direct captures. The canvas fallback records video only.

If the saved video is materially shorter than the time you recorded, look for **Partial clip downloaded** above the controls. TurboWorld can check the video duration when it adds timing to a WebM file. The warning only applies to formats it can measure. Closing other active videos may help. YouTube embeds do not offer recording.

For an extended watch, open **Sources** on the globe or **Preferences** in Atlas and turn on **Keep screen awake**. The setting follows you between views in that tab. It uses the browser’s screen wake lock, releases it in the background and resets on reload. If your device releases or refuses the lock, the control shows what happened and lets you try again. Keeping the display on uses more battery.

On a scrolling camera wall, muted videos that stay out of view for eight seconds can rest. Scroll back to resume a previously playing camera. A manual pause stays in effect. Active recordings, picture-in-picture and remote playback are exempt. Periodic images retain the last picture and catch up once if their refresh was due while they were out of view.

### Interrupted connections

An offline browser pauses automatic requests and treats displayed readings as last known. After reconnection, sources confirm their own status. A provider’s retry delay still applies. Changing location clears unrelated readings.

When connectivity returns, the globe retries interrupted Esri imagery and elevation separately. Your view stays in place. Imagery waits until the basemap is visible if you are comparing NASA dates. Healthy layers stay loaded.

If native playback of a previously live Caltrans or built-in Iowa DOT camera stalls, the player tries to reconnect. After the available playback methods fail, a recoverable interruption can show the same operator’s **Snapshot** while waiting for up to two retries. Select **Cancel retry** to stay on the still. A camera that has never shown live frames does not qualify for these retries.

If a stream falls behind, **Video playback** means you may be watching older footage. The HLS.js player checks the latest playlist before restoring the live label. It can catch up using video already in the buffer when the operator’s available window has moved past the playhead. If you rewind, use **Go live** when you want to catch up. The browser controls native HLS timing.

Some browsers stop updating their video frame count while the picture continues to move. Where supported, the player asks the compositor for fresh frame counts. A moving clock alone cannot establish that a camera is live.

If a snapshot refresh fails, the last complete image keeps its original timestamp. The wall marks the tile **Last image** and counts it separately from successfully refreshed snapshots. A camera can retry a transient failure before the first image arrives. A paused stream stays paused through a network interruption. Automatic wall rotation waits while the browser is offline or the page is hidden. Returning to the wall or choosing a different camera starts a full viewing interval.

If the HLS.js player receives a rate limit or an operator asks it to wait, the camera shows the next retry time in UTC. **Cancel retry** stops automatic playback. You can retry manually once the wait ends. A previously live stream can also recover from a temporary network error after 15 seconds and again after a minute. The tile must be visible and online. Native players and YouTube handle their own network requests.

When a live HLS.js stream runs out of playable video, the player gives the operator time to send another segment before trying a fresh connection. If it receives footage it just played, the label reads **Video playback** until a new segment advances. A manual pause stops live playlist requests after eight seconds. On Play, the player checks the refreshed playlist. If the paused footage has expired, playback rejoins the available stream. This automatic seek is disabled during recording. Apple devices use the browser’s own HLS player first.

If an optional tool or video player fails to download, retry it in place or return to the map. The map stays mounted, so a failed attempt to open the workspace during a recording leaves the camera running.

## Protect local work

Workspace data belongs to this browser profile and origin. Closing the app stops collection and watch-zone evaluation. Browser storage and the operating system can limit retention, notifications and recording.

| Content | Local bounds |
| --- | --- |
| Research notebook | 50,000 characters. Use Save notebook to persist edits. |
| Imported GeoJSON | Up to 5,000 points, 10,000,000 bytes per file. Imports remain personal markers. |
| Watch zones | Up to 500 circular zones with optional category filters. Vessel alerts require the AIS layer and explicit opt-in. |
| Alert history | The latest 250 entries. Seen identifiers suppress repeats even after an alert is deleted. |
| Observation history | Up to 5,000 received aircraft and ISS reports from the past 24 hours. Busy areas fill that limit sooner. Recent selected, saved and ISS tracks get priority. |
| Camera wall | Up to 16 selected sources and 16 custom HTTPS entries. Recording support varies by browser and source. |

Use **Tools → History, geofences & exports → Import & export → Download backup** before clearing browser data. The versioned JSON includes settings, Director scenes, the notebook, saved items, custom camera URLs and other local data. Keep it private. Restore accepts up to 10,000,000 bytes, validates the file, previews its contents, and replaces the known workspace keys only after confirmation. Storage quota may be lower than the file limit. Failed writes attempt rollback and report any failure. Downloaded recordings are independent files. CSV and GeoJSON exports are for analysis.

Large logs use compressed local storage. Existing history arrays still load. Version 1 workspace files still contain ordinary arrays, so use a backup to transfer reports to an older version. If another tab replaces or clears history, the older tab keeps its own reports in memory and warns before it can overwrite the change. Export those reports before reloading.

## API and providers

| Read-only route | Inputs and sources |
| --- | --- |
| `/api/feed?kind=flights` | `lat` and `lon` for a regional scan via adsb.fi or adsb.lol |
| `/api/feed?kind=flightLookup` | Exact callsign in `q`, 2–8 letters or digits |
| `/api/feed?kind=flightRoute` | Selected airline callsign in `q`. [Virtual Radar Server](https://www.virtualradarserver.co.uk/Credits.aspx) standing data via adsb.lol. An available response with `route: null` means there is no single airport pair. |
| `/api/feed?kind=weather`, `airQuality`, `search` | Open-Meteo. Use coordinates for weather and air quality, or `q` for geocoding. |
| `/api/feed?kind=iss`, `issOrbit`, `spaceWeather` | Where the ISS at?, CelesTrak, SatNOGS DB and NOAA SWPC |
| `/api/feed?kind=earthquakes`, `events`, `news`, `ships` | USGS, NASA EONET, BBC World and Fintraffic |
| `/api/feed?kind=cameras` | `region=london` or `region=california` for TfL or Caltrans. Additional cameras use the [regional index](docs/camera-sources.md) and built-in directory. |
| `/api/japan`, `/api/arso`, `/api/ingv`, `/api/usap` | `station` is a listed camera ID such as `jma-10401`, `arso-1402-n`, `ingv-emov` or `usap-torgersen`. The response identifies a dated operator photo. |
| `/api/keelung`, `/api/sct` | `station` is a listed camera code such as `T000002` for Keelung or the camera ID `sct-nc85` for Catalonia. These routes return one photo. |
| `/api/galicia` | `station=galicia-13` returns the original JPEG and file date. Use `galicia-13-wall` for the smaller file. |
| `/api/nps` | `station=nps-grca-air` provides the park's observation time for the corresponding public photo. |
| `/api/country?code=USA` | World Bank indicators and country metadata |
| `/api/markets` | Coinbase Exchange BTC, ETH and SOL quotes |
| `/api/storms?mode=active` or `mode=archive` | Current advisories or a separately labelled historical case |

Public providers receive requests for relevant locations or media. Browser-local notes and zones have no hosted storage API. A static preview can fall back to the canonical site's fixed read-only routes when local functions are missing. The fallback omits credentials and respects access denials and rate limits. The canonical deployment is checked separately from source; see [deployment status](docs/deployment.md).

## Verify the application

Use Python 3.11 or newer. Install FFmpeg with ffprobe and libx264, then run these commands from a test environment. The [Linux setup](design-qa.md#reproduce) covers system dependencies and a headless WebKit option for runners without root access.

```sh
python3 -m pip install -r tests/requirements.txt
python3 -m playwright install chromium webkit
python3 scripts/check_browser_runtime.py --https
python3 tests/test_camera_directory.py
node scripts/verify_catalog.js --lookup public
python3 scripts/verify_live.py
python3 scripts/browser_suite.py --list
python3 scripts/browser_suite.py core compat
python3 scripts/browser_suite.py all --endurance
python3 scripts/browser_suite.py --webkit
python3 scripts/browser_suite.py youtube
python3 scripts/browser_suite.py direct
python3 scripts/browser_suite.py wall
python3 tests/track-endurance-check.py --minutes 25
python3 tests/track-endurance-check.py --westbound --minutes 75
python3 tests/wall-endurance-check.py --minutes 65
python3 tests/wall-video-endurance.py --tiles 4 --minutes 6
python3 tests/wall-video-endurance.py --engine webkit --segments 3 --tiles 3 --minutes 4
python3 tests/stream-endurance-check.py --minutes 10
```

The [flight map verification](docs/qa/2026-12-26-flight-map/README.md) includes paired layout measurements, WebKit checks and screenshots. Use `--webkit --list` for the focused cases. That selection includes exports created in Chromium and played in WebKit. The provider-dependent groups `youtube` (YouTube grid), `direct` (direct cameras in pairs) and `wall` (simultaneous HLS feeds) run separately from `all`. Each accepts `--webkit`. The `cameras` group includes controlled outage and layout checks. See [the recovery checks](docs/qa/2026-12-27/camera-recovery.md) for the distinction between a fallback and a verified stream.

The optional Chromium track test follows one actual aircraft without changing the feed. It checks saved points against the responses, samples heap and worker counts, and verifies the storage limit. `--westbound` selects a high-altitude westbound aircraft at the start. A flight can land or leave coverage. The separate `--endurance` switch lengthens the 3D and Atlas switching test to twelve round trips.

The stream check consumes live video bandwidth. It opens one saved road camera, selects video and checks the advancing frame count and clock every 30 seconds. A missing interval or fallback still fails this check. The default is `caltrans-3-209`. A second operator can be checked with `--camera live-wlng-studio`. Use `TW_ENGINE=webkit` for WebKit. With `--native`, the test disables MediaSource in the test page, requires native playback throughout and checks that HLS.js stays unloaded.

The optional Chromium wall test opens actual Fintraffic images at the operator’s ten-minute cadence. It disables unrelated feeds in the test page, compares the loaded image bytes, and checks that replaced images are released. Runs of at least 25 minutes take the browser offline across one refresh.

Use `wall-video-endurance.py` for a longer run without provider traffic. It creates numbered H.264 test cards with FFmpeg, pauses one tile across a network interruption and reads the segment number from the decoded pixels. It checks the active playlist window, buffered seconds, media requests and cleanup. Use `--engine webkit` for WebKit. The standalone checks read `TURBOWORLD_TEST_URL` (default `http://127.0.0.1:4173`) and `TURBOWORLD_TEST_OUTPUT`.

The three-segment option checks whether a player starts on the segment about to expire. It also covers recovery when several tiles restart together. Use both browser engines for this check.

The [22 December checks](docs/qa/2026-12-22/README.md) cover the public release and an earlier local build. Catalogue validation found 323,540 records, 486,321 aliases and 2,039 buckets. The [21 December audit](docs/qa/2026-12-21-audit/README.md) preserves the earlier results.

The browser runner accepts `--preview`, `--dev` and `--out`. Keep both local servers running. Screenshots, logs and structured results go in dedicated directories under `playwright-results`. See the [QA notes](design-qa.md) for failure injection, live-provider checks and the separate 16-player YouTube audit. [WebM recording compatibility](docs/recording-compatibility.md) explains how downloads are repaired for WebKit/GStreamer and which tests verify playback.

Respect the terms and attribution of all providers. Basemaps credit Esri and contributors, dated imagery credits NASA, and radar credits RainViewer. Inter, IBM Plex Mono and Michroma are bundled locally. The project takes functional inspiration from public Argos Atlas descriptions and uses an independent implementation.
