# TurboWorld reference catalogue

The PMTiles catalogue contains genuine **reference places and airfields**, not live cameras, aircraft positions, vessel positions or telemetry. Its record count is separate from the application's live-feed counts. Source snapshots are downloaded from their publishers; no points or duplicate records are generated to inflate the count.

## Sources and licensing

| Dataset | Publisher / download | Licence | Contents |
| --- | --- | --- | --- |
| GeoNames `cities500` | [GeoNames](https://www.geonames.org/) · [daily ZIP](https://download.geonames.org/export/dump/cities500.zip) · [schema](https://download.geonames.org/export/dump/readme.txt) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Populated places with more than 500 residents **or** administrative seats through PPLA4. Population can be zero or absent. |
| OurAirports `airports.csv` | [OurAirports](https://ourairports.com/data/) · [daily CSV](https://davidmegginson.github.io/ourairports-data/airports.csv) · [documentation](https://github.com/davidmegginson/ourairports-data/blob/main/README.md) | [The Unlicense / public domain](https://github.com/davidmegginson/ourairports-data/blob/main/LICENSE) | Airports, heliports, seaplane bases, balloonports and closed facilities. Source facility type remains attached to each point. |

Required GeoNames attribution is retained in archive metadata: **GeoNames**, linked to its website, with the CC BY 4.0 licence link. TurboWorld modifies the source packaging by selecting fields, normalising units, creating vector tiles and generating representative spatial aggregates. The source positions are not invented or randomly scattered.

Both publishers update their exports daily. This build is a **downloaded reference snapshot**, not an automatically refreshed live service. `public/catalog-metadata.json` records the actual downloaded and accepted counts, source download timestamps, SHA-256 checksums, excluded records, archive checksum and complete readback validation. A GeoNames record modification date is not its population estimate date.

## Map format and performance

- `public/catalog.pmtiles` is a PMTiles v3 archive with gzip-compressed Mapbox Vector Tiles.
- The source layer is `catalog`. `kind` is `places` or `airports`.
- At zooms 0–5, spatial bins contain representative centroids and accurate underlying record counts. Place and airfield aggregates remain separate so layer filtering preserves their meaning.
- At zoom 6, every accepted source record appears exactly once. Higher zooms overzoom those tiles.
- The browser requests only the visible tile ranges rather than downloading a giant GeoJSON collection or creating hundreds of thousands of DOM elements.
- MVT geometry is quantised to a 4,096-unit tile grid. The exact original WGS84 `lat` and `lon` values remain in point properties for observation cards. Quantised geometry is not a surveyed position.
- Records outside Web Mercator latitude coverage, invalid coordinates and duplicate identifiers are checked explicitly. Duplicate source identifiers cause the build to fail.
- Airport type is preserved, including `closed`; a point does not imply that a facility is operating. OurAirports `ident` is its internal identifier and is not necessarily an ICAO code.
- Elevation is normalised to metres. GeoNames measured elevation and its DEM fallback are distinguished by `elevationSource`.

## Rebuilding

Use an isolated Python environment outside the checkout:

```sh
python3 -m venv /tmp/turboworld-catalog-venv
/tmp/turboworld-catalog-venv/bin/pip install pmtiles==3.8.1 mapbox-vector-tile==2.2.0
/tmp/turboworld-catalog-venv/bin/python scripts/build_catalog.py
```

Add `--refresh` to download the publishers' current snapshots. Raw ZIP and CSV files are cached under `/workspace/scratch/catalog-sources`, outside this repository. TLS certificate validation stays enabled. The script validates the ZIP CRC, source IDs, latitude/longitude bounds and record minimum. It then reads every tile back from the PMTiles archive, checks all detail points and their y-axis orientation, verifies unique IDs, and confirms that every zoom's aggregate counts sum to the underlying record count. Outputs are atomically installed only after validation passes.

The output directory and source cache can be changed with `--output-dir` and `--cache-dir`. The committed archive is ready to serve; Python build dependencies are not required for application startup.

## Verifying the shipped archive

Run `node scripts/verify_catalog.js` after installing JavaScript dependencies. This is an offline read of the PMTiles data. The check decodes every populated tile, counts aggregates independently at each zoom, checks the detail coordinates, rejects duplicate source identifiers and compares each sum with the manifest. The December 2026 verification found 237,174 populated places and 86,366 airfields, **323,540 distinct IDs** in 19,314,481 bytes. A single browser view requests only a few byte ranges. The search box searches loaded observations and the online place provider. The PMTiles archive is a spatial map layer, not a global full-text index.

## Optional Atlas layers

Enable these under **Layers → Regional & historical**. None of these observations enter the PMTiles count. The browser requests the regional resources only after a layer is enabled. Each layer has a button for moving to its coverage area, and maps and cards include source credits. All three use [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

### AIS vessels

[Fintraffic / Digitraffic](https://www.digitraffic.fi/en/marine-traffic/) publishes regional AIS broadcasts in the Baltic around Finland. The function uses the [Digitraffic marine API](https://meri.digitraffic.fi/swagger/) with an identifying client header and gzip compression. It caches responses for one minute and joins public vessel metadata to positions by MMSI. It filters stale and out-of-region reports, invalid coordinates, non-vessel identifiers, duplicate messages and AIS missing-value codes. The map shows the newest qualifying position received within 15 minutes at retrieval. The card shows the original reception time in UTC. A triangle-ended vessel uses reported heading when available, otherwise course. A dot has no reported direction. Missing metadata leaves MMSI identifiers usable.

Updates pause when the tab is hidden, Atlas is closed, the layer is disabled or automatic updates are paused. Watch zones must explicitly include vessels and the layer must be enabled for them to receive reports. This is regional, delayed, incomplete observation data. **Never use it for navigation.**

### Country conflict statistics

[Uppsala Conflict Data Program](https://ucdp.uu.se/downloads/) via [World Bank World Development Indicators, VC.BTL.DETH](https://data.worldbank.org/indicator/VC.BTL.DETH) supplies annual battle-related death estimates. TurboWorld joins a single published year to [Natural Earth](https://www.naturalearthdata.com/) country label points. Only countries with an actual number and a matched ISO code appear. Missing values stay absent and aggregate regions are removed. The shipped 2024 series contains 41 matched countries. The marker locates the country and conveys no incident position, current battle area, risk level or live event.

### Submarine cable overview

This data was downloaded from the EMODnet Portal (https://emodnet.ec.europa.eu/en/). The data originator is Cogea Srl.

The [EMODnet Human Activities](https://emodnet.ec.europa.eu/en/human-activities) telecommunications cable publication dated 2026-11-02 includes records from BSH, CICA, SHOM, SIGCables, IOI-MOC and OGA. TurboWorld rounds coordinates to a quarter degree and simplifies paths with an approximate 0.2-degree tolerance. Very short paths and duplicates within a collection are omitted. The 756 input records yield 391 generalized paths in six regional collections. Paths can cross land or represent historical records and fade away by zoom 9. They cannot establish exact locations, end points, operating status or connectivity. A search result represents a collection, so selecting one centres its overview.

### Refreshing the two local snapshots

Run `python3 scripts/build_regional_references.py` with Python 3.11 or newer. It reads World Bank figures and the EMODnet licence metadata and six WFS collections over HTTPS. Check publication dates, attribution, coverage and counts in the console and in `public/reference/`, update this document and then run `node --test tests/regional-data.test.js tests/marine.test.js`. The compiled preview can also be checked with `python3 tests/regional-layers-check.py`. The app fetches AIS separately at runtime.
