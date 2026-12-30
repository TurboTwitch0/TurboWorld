# Public camera directory

The 30 December 2026 index adds **5,871 distinct primary media URLs at 3,549 sites**. A site can have multiple viewing angles. The site count groups matching operator and coordinates within this index. Some Finnish stations also have a view in the original directory. A video with a backup still counts as one view.

On the globe, open **Cameras**, choose **Browse all**, then select **Snapshots** or **Streaming video**. In Atlas use **Cameras → Images** for stills. Search for a name or ID, such as `H429F`, `C01503`, `drivebc-426` or `sdot-0261`. On a shared marker, **views here** switches the angle in place. Every angle has its own share link and can be saved separately.

**Live** in Atlas and **Verified live** on the globe list previously playback-verified sources. **HLS** in Atlas and **Streaming video** on the globe include additional operator-listed streams whose availability can change. The player checks the current stream before showing Live HLS. A snapshot remains a still image even if the operator publishes a new one every minute.

On desktop, Atlas shows the camera switcher above the player. Phones keep the picture first. If an operator video fails, expand **Try cameras at other locations** to see the distance to previously checked streams. The suggestions never open automatically. On a saved wall the swap is temporary. Use **Return to** to restore that tile. While a recording is in progress the source is locked.

## Discovery and attribution

GitHub projects provided discovery leads. The table links to the files reviewed. TurboWorld reads the publishers' own directories where available. Norway uses a pinned open directory. No third-party application code, player credentials, saved frames or stream recordings are bundled.

| Publisher | Views | Sites | GitHub lead |
| --- | ---: | ---: | --- |
| [US National Park Service](https://www.nps.gov/yell/learn/photosmultimedia/webcams.htm) | 17 still | 11 | [Shadojus/open-world-cams](https://github.com/Shadojus/open-world-cams/blob/main/data/curated.json) (`d490eed187ed`) |
| [Seattle Department of Transportation](https://web.seattle.gov/travelers/) | 390 HLS | 350 | [dewitt/seattle-cameras](https://github.com/dewitt/seattle-cameras/blob/main/scripts/fetch_cameras.py) (`27802d4b647d`) |
| [Statens vegvesen](https://dataut.vegvesen.no/en/dataset/webkamera) | 106 HLS | 95 | [Live Environment Streams v4.1.0, Norway](https://github.com/william-ricchiuti/Live-Environment-Streams/blob/v4.1.0/data/NO.json) (`309577910ae1`) |
| [Iowa Department of Transportation](https://data.iowadot.gov/datasets/c4063f200a7b4da5826e2ac86c677cf5_0/explore) | 559 HLS | 559 | [Live Environment Streams source review](https://github.com/william-ricchiuti/Live-Environment-Streams/blob/v4.1.0/SOURCES-REVIEW.md) |
| [DriveBC](https://www.drivebc.ca/) | 956 still | 430 | [canada-cams/canada-cams](https://github.com/canada-cams/canada-cams/blob/main/scripts/collect.mjs) (`ceb765296915`) |
| [Hong Kong Transport Department](https://data.gov.hk/en-data/dataset/hk-td-tis_2-traffic-snapshot-images) | 1,013 still | 1,013 | [achiralz/hk-smart-city-map](https://github.com/achiralz/hk-smart-city-map/blob/main/scripts/build_data.py) (`966fb43ec183`) |
| [Queensland Transport and Main Roads](https://qldtraffic.qld.gov.au/more/Developers-and-Data/) | 137 still | 136 | [pfeerick/traffic-camera-viewer](https://github.com/pfeerick/traffic-camera-viewer/blob/main/README.md) (`11b1a660e6a1`) |
| [Fintraffic / Digitraffic](https://www.digitraffic.fi/en/road-traffic/#weather-cameras) | 2,200 still | 789 | [MilanFIN/kelikamerat-kartalla](https://github.com/MilanFIN/kelikamerat-kartalla/blob/main/README.md) (`d3ca0cb1a449`) |
| [Icelandic Road and Coastal Administration (IRCA)](https://umferdin.is/en) | 493 still | 166 | [hakong/vegagerdin-home-assistant](https://github.com/hakong/vegagerdin-home-assistant/blob/main/custom_components/vegagerdin/api.py) (`6f9fe0c46d0f`) |

- **National Park Service** images come from [Yellowstone](https://www.nps.gov/yell/learn/photosmultimedia/webcams.htm), [Glacier](https://www.nps.gov/glac/learn/photosmultimedia/webcams.htm), [Mount Rainier](https://www.nps.gov/mora/learn/photosmultimedia/webcams.htm), [Lassen Volcanic](https://www.nps.gov/lavo/learn/photosmultimedia/webcams.htm), [Grand Canyon](https://www.nps.gov/grca/learn/photosmultimedia/webcams.htm) and [Zion](https://www.nps.gov/zion/learn/photosmultimedia/webcams.htm). Locations in `src/nationalParkCameras.js` are approximate. The player requests new images every two minutes, or every fifteen minutes for the two air quality stations. A dark or snowy image can be current. [NPS use and copyright information](https://www.nps.gov/aboutus/disclaimer.htm) applies. The list is curated from individual park pages. Review changes by hand and check daylight images before adding more viewpoints.
- **Seattle** uses the fixed municipal cameras and the [city's published stream template](https://web.seattle.gov/Travelers/api/Map/WowsaUrl). The [city GIS data](https://data.seattle.gov/Transportation/SDOT-GIS-Datasets/jyjy-n3ap) describe locations. The operator serves video directly. TurboWorld offers viewing only for these streams. No rights to redistribute video are implied.
- **Norway** contains data under the [Norwegian licence for Open Government data (NLOD)](https://data.norge.no/nlod/en/2.0) distributed by [Statens vegvesen (Norwegian Public Roads Administration)](https://dataut.vegvesen.no/en/dataset/webkamera). The selected listings adapt [Live Environment Streams (William Ricchiuti)](https://github.com/william-ricchiuti/Live-Environment-Streams/tree/v4.1.0), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). TurboWorld filters to direct HLS with published coordinates, reformats labels, rounds locations and supplies its own playback evidence. The data licences cover the directory. Videos play directly from the operator.
- **Iowa** uses the [current Iowa DOT Traffic Cameras layer](https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5), listed under [CC0](https://creativecommons.org/publicdomain/zero/1.0/) with additional [GIS terms](https://iowadot.gov/policies-statements/terms-use#use-of-geographic-information-systems-gis-data). TurboWorld keeps only general-purpose Iowa DOT entries with matching station IDs in the video and still paths. The six original featured cameras keep their existing IDs. A failed video may show that station's snapshot. It remains labelled as a snapshot.
- **DriveBC** contains information licensed under the [Open Government Licence – British Columbia](https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc). The index excludes disabled, delayed, stale, on-demand and separately credited cameras at retrieval. The list can change between builds.
- **Hong Kong traffic snapshots** © Government of the Hong Kong SAR, Transport Department, via [DATA.GOV.HK](https://data.gov.hk/en/terms-and-conditions). The operator normally updates images every two minutes. Two entries pointing at each other's opposing directions were omitted.
- **QLDTraffic** © State of Queensland, Department of Transport and Main Roads. Images are displayed unaltered for personal or non-commercial use under the [site terms](https://qldtraffic.qld.gov.au/more/Copyright/index.html). Review these terms before reusing media.
- **Finnish road weather station data and pictures** © Fintraffic / Digitraffic, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and [source terms](https://www.digitraffic.fi/en/terms-of-service/). The import checks station state, preset collection and recent measurements. Existing hand-labelled views keep their IDs. A numbered preset is the operator's identifier. No direction is inferred from it.
- **IRCA road cameras** were indexed on 30 December 2026 under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [IRCA terms of use](https://www.vegagerdin.is/vegagerdin/gagnasafn/vefthjonustur/terms-and-conditions). The player shows the image retrieval time when opened. Images come directly from IRCA.

TurboWorld selects records, rounds station coordinates to six decimals, formats labels and groups angles. Images are unchanged. Data is supplied as available without warranties, endorsement, a guarantee of coverage or a guarantee of timeliness. Consult official services before travelling.

## Refresh and verification

The build includes a separate directory chunk. Viewing a flight on the globe does not load it. Browsing the new records never requests thousands of media URLs. Selecting a camera or showing it on a wall opens the direct operator URL. For snapshots, the player distinguishes file modification time, when supplied, from device load time. A file may predate the depicted conditions or lack a timestamp. After a failure the last good image stays marked as such.

To refresh the transport networks, run `python3 scripts/build_camera_directory.py` and review the changes under `src/camera-data`. To work on one or two regions, add e.g. `--regions norway iowa`. The script uses the Python standard library. It downloads directory metadata without requesting images or video. A provider outage leaves the committed data usable. This command is independent of the production build.

For regression checks, run `node --test tests/public-cameras.test.js` and the `cameras` browser group. The regional browser check uses controlled responses. To check the real, bounded sample separately, run the following against a local Vite development server.

```sh
TW_REGIONAL_CAMERAS=1 TW_CAMERA_ENGINE=chromium TURBOWORLD_TEST_URL=http://127.0.0.1:5173 python3 tests/camera-provider-audit.py
TW_REGIONAL_CAMERAS=1 TW_CAMERA_ENGINE=webkit TURBOWORLD_TEST_URL=http://127.0.0.1:5173 python3 tests/camera-provider-audit.py
```

This requests twenty-two stills and eighteen HLS sources per browser. Video requires both an advancing clock and displayed-frame counter, together with a Live HLS player state. Keep a source out of the verified subset until there is decoded evidence for that exact media path. Set `TW_CAMERA_MATCH=vegvesen` to check just the Norwegian sample. A playlist response by itself cannot establish playback.
