# Public camera directory

The 30 December 2026 index adds **5,189 distinct media URLs at 2,884 sites**. A site can have multiple viewing angles. The site count groups matching operator and coordinates within this index. Some Finnish stations also have a view in the original directory.

On the globe, open **Cameras**, choose **Browse all**, then select **Snapshots** or **Streaming video**. In Atlas use **Cameras → Images** for stills. Search for a name or ID, such as `H429F`, `C01503`, `drivebc-426` or `sdot-0261`. On a shared marker, **views here** switches the angle in place. Every angle has its own share link and can be saved separately.

**Live** in Atlas and **Verified live** on the globe list previously playback-verified sources. **HLS** in Atlas and **Streaming video** on the globe include additional operator-listed streams whose availability can change. The player checks the current stream before showing Live HLS. A snapshot remains a still image even if the operator publishes a new one every minute.

## Discovery and attribution

GitHub projects provided discovery leads. Each link points to the relevant file, with its Git blob identifier at review. TurboWorld reads the publishers' own directories. No third-party application code, player credentials, saved frames or stream recordings are bundled.

| Publisher | Views | Sites | GitHub lead |
| --- | ---: | ---: | --- |
| [Seattle Department of Transportation](https://web.seattle.gov/travelers/) | 390 HLS | 350 | [dewitt/seattle-cameras](https://github.com/dewitt/seattle-cameras/blob/main/scripts/fetch_cameras.py) (`27802d4b647d`) |
| [DriveBC](https://www.drivebc.ca/) | 956 still | 430 | [canada-cams/canada-cams](https://github.com/canada-cams/canada-cams/blob/main/scripts/collect.mjs) (`ceb765296915`) |
| [Hong Kong Transport Department](https://data.gov.hk/en-data/dataset/hk-td-tis_2-traffic-snapshot-images) | 1,013 still | 1,013 | [achiralz/hk-smart-city-map](https://github.com/achiralz/hk-smart-city-map/blob/main/scripts/build_data.py) (`966fb43ec183`) |
| [Queensland Transport and Main Roads](https://qldtraffic.qld.gov.au/more/Developers-and-Data/) | 137 still | 136 | [pfeerick/traffic-camera-viewer](https://github.com/pfeerick/traffic-camera-viewer/blob/main/README.md) (`11b1a660e6a1`) |
| [Fintraffic / Digitraffic](https://www.digitraffic.fi/en/road-traffic/#weather-cameras) | 2,200 still | 789 | [MilanFIN/kelikamerat-kartalla](https://github.com/MilanFIN/kelikamerat-kartalla/blob/main/README.md) (`d3ca0cb1a449`) |
| [Icelandic Road and Coastal Administration (IRCA)](https://umferdin.is/en) | 493 still | 166 | [hakong/vegagerdin-home-assistant](https://github.com/hakong/vegagerdin-home-assistant/blob/main/custom_components/vegagerdin/api.py) (`6f9fe0c46d0f`) |

- **Seattle** uses the fixed municipal cameras and the [city's published stream template](https://web.seattle.gov/Travelers/api/Map/WowsaUrl). The [city GIS data](https://data.seattle.gov/Transportation/SDOT-GIS-Datasets/jyjy-n3ap) describe locations. The operator serves video directly. TurboWorld offers viewing only for these streams. No rights to redistribute video are implied.
- **DriveBC** contains information licensed under the [Open Government Licence – British Columbia](https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc). The index excludes disabled, delayed, stale, on-demand and separately credited cameras at retrieval. The list can change between builds.
- **Hong Kong traffic snapshots** © Government of the Hong Kong SAR, Transport Department, via [DATA.GOV.HK](https://data.gov.hk/en/terms-and-conditions). The operator normally updates images every two minutes. Two entries pointing at each other's opposing directions were omitted.
- **QLDTraffic** © State of Queensland, Department of Transport and Main Roads. Images are displayed unaltered for personal or non-commercial use under the [site terms](https://qldtraffic.qld.gov.au/more/Copyright/index.html). Review these terms before reusing media.
- **Finnish road weather station data and pictures** © Fintraffic / Digitraffic, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and [source terms](https://www.digitraffic.fi/en/terms-of-service/). The import checks station state, preset collection and recent measurements. Existing hand-labelled views keep their IDs. A numbered preset is the operator's identifier. No direction is inferred from it.
- **IRCA road cameras** were indexed on 30 December 2026 under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [IRCA terms of use](https://www.vegagerdin.is/vegagerdin/gagnasafn/vefthjonustur/terms-and-conditions). The player shows the image retrieval time when opened. Images come directly from IRCA.

TurboWorld selects records, rounds station coordinates to six decimals, formats labels and groups angles. Images are unchanged. Data is supplied as available without warranties, endorsement, a guarantee of coverage or a guarantee of timeliness. Consult official services before travelling.

## Refresh and verification

The build includes a separate directory chunk. Viewing a flight on the globe does not load it. Browsing the new records never requests thousands of media URLs. Selecting a camera or showing it on a wall opens the direct operator URL. For snapshots, the player distinguishes file modification time, when supplied, from device load time. A file may predate the depicted conditions or lack a timestamp. After a failure the last good image stays marked as such.

To refresh this list, run `python3 scripts/build_camera_directory.py` and review the changes under `src/camera-data`. The script uses the Python standard library. It downloads the six operators' metadata without requesting images or video. A provider outage leaves the committed data usable. This command is independent of the production build.

For regression checks, run `node --test tests/public-cameras.test.js` and the `cameras` browser group. The regional browser check uses controlled responses. To check the real, bounded sample separately, run the following against a local Vite development server.

```sh
TW_REGIONAL_CAMERAS=1 TW_CAMERA_ENGINE=chromium TURBOWORLD_TEST_URL=http://127.0.0.1:5173 python3 tests/camera-provider-audit.py
TW_REGIONAL_CAMERAS=1 TW_CAMERA_ENGINE=webkit TURBOWORLD_TEST_URL=http://127.0.0.1:5173 python3 tests/camera-provider-audit.py
```

This requests five stills and six HLS sources per browser. Video requires both an advancing clock and displayed-frame counter, together with a Live HLS player state. Keep a source out of the verified subset until there is decoded evidence for that exact media path.
