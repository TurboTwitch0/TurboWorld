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
