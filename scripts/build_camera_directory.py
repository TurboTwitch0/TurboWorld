"""Rebuild the on-demand public camera index from documented public sources.

Run manually, review the diff, then run the catalogue and playback checks.
Only requests directory metadata. Never downloads camera images or playlists.
See docs/camera-sources.md for attribution, discovery and reuse conditions.
"""
import argparse
import csv
from datetime import datetime, timezone
import gzip
import io
import json
from pathlib import Path
import re
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "src" / "camera-data"
SOURCES = {
    "bc": "https://www.drivebc.ca/api/webcams/",
    "hk": "https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml",
    "seattle": "https://web.seattle.gov/Travelers/api/Map/Data?zoomId=16&type=2",
    "video": "https://web.seattle.gov/Travelers/api/Map/WowsaUrl",
    "maryland": "https://chartexp1.sha.maryland.gov/CHARTExportClientService/getCameraMapDataJSON.do",
    "qld": "https://data.qldtraffic.qld.gov.au/webcameras.geojson",
    "finland": "https://tie.digitraffic.fi/api/weathercam/v1/stations",
    "presets": "https://tie.digitraffic.fi/api/weathercam/v1/stations/data",
    "iceland": "https://gagnaveita.vegagerdin.is/api/vefmyndavelar2014_1",
    "keelung": "https://www.klcg.gov.tw/wSite/public/Attachment/016/f1728008895657.csv",
    "norway": ("https://ogckart-sn1.atlas.vegvesen.no/ogc/features/v1/collections/"
               "datex_3_1:CctvSimple/items?limit=1000&startIndex=0&f=json"),
    "iowa": ("https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/"
             "Traffic_Cameras_View/FeatureServer/0/query?where=1%3D1&outFields=device_id%2CDesc_"
             "%2CImageURL%2CVideoURL%2Clatitude%2Clongitude%2CType%2CREGION%2CCOMMON_ID%2CFUNCTION"
             "&returnGeometry=false&f=json"),
}


def fetch(name):
    headers = {"Accept-Encoding": "gzip", "User-Agent": "TurboWorld-camera-catalogue/1.0"}
    if name in ("finland", "presets"):
        headers["Digitraffic-User"] = "turboworld.vercel.app/camera-catalogue"
    url = SOURCES[name]
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
        if response.geturl() != url:
            raise ValueError(f"Review the changed source URL for {name}")
        stream = gzip.GzipFile(fileobj=response) if response.headers.get("Content-Encoding") == "gzip" else response
        data = stream.read(8_000_001)
        if len(data) > 8_000_000:
            raise ValueError(f"{name} catalogue too large")
        return data


def location(lat, lon, bounds):
    lo, hi, west, east = bounds
    lat, lon = float(lat), float(lon)
    if not (lo <= lat <= hi and west <= lon <= east):
        raise ValueError(f"Outside expected region: {lat}, {lon}")
    return round(lat, 6), round(lon, 6)


def title(value):
    name = " ".join(value.split())
    if not name or len(name) > 200 or re.search(r"[<>]|https?://", name, re.I):
        raise ValueError("Unexpected camera title")
    return name


def drivebc(data):
    for c in data:
        if not (c["is_on"] and c["should_appear"]) or any(c[k] for k in (
                "marked_stale", "marked_delayed", "is_on_demand", "credit")):
            continue
        code = str(c["id"])
        if (c["dbc_mark"] != "DriveBC.ca" or not code.isdecimal() or
                c["links"]["imageDisplay"].split("?")[0] != f"/images/{code}.jpg"):
            continue
        lon, lat = c["location"]["coordinates"]
        seconds = max(300, 60 * round(c["update_period_mean"] / 60))
        yield [code, *location(lat, lon, (48, 61, -140, -113)), title(c["name"]),
               str(c["highway_display"] or ""), seconds]


def hong_kong(xml):
    if b"<!DOCTYPE" in xml.upper() or b"<!ENTITY" in xml.upper():
        raise ValueError("Unexpected XML declaration")
    for entry in ET.fromstring(xml).findall("image"):
        code = entry.findtext("key")
        if (not re.fullmatch(r"[A-Za-z0-9_-]+", code) or
                entry.findtext("url") != f"https://tdcctv.data.one.gov.hk/{code}.JPG"):
            # Two descriptions can point to each other's opposing direction.
            # Neither the key nor the URL can resolve that ambiguity alone.
            continue
        name = entry.findtext("description").strip().removesuffix(f"[{code}]")
        yield [code, *location(entry.findtext("latitude"), entry.findtext("longitude"),
                               (22.1, 22.7, 113.7, 114.6)), title(name), title(entry.findtext("district"))]


def seattle(data, template):
    if template.replace(":443/", "/") != "https://61e0c5d388c2e.streamlock.net/live/{stream}/playlist.m3u8":
        raise ValueError("Review Seattle's new streaming server before publishing")
    for feature in data["Features"]:
        for c in feature["Cameras"]:
            # Exclude mobile units and other agencies' images in the city feed.
            fixed = re.fullmatch(r"CMR-([0-9]{4})", c["Id"])
            media = re.fullmatch(r"([A-Za-z0-9_-]+)\.jpg", c["ImageUrl"] or "")
            if c["Type"] == "sdot" and fixed and media:
                yield [fixed[1], *location(*feature["PointCoordinate"], (47.4, 47.8, -122.5, -122.2)),
                       title(c["Description"]), media[1]]


def maryland(data):
    # CHART's public viewer uses the camera ID and its listed SHA server.
    # Do not turn arbitrary hosts or nonpublic entries into a media URL.
    # 30 Dec 2026. Three listings had missing playlists. A fourth had
    # repeated decode errors and a WebKit crash. Review the exact pairs
    # again if the publisher restores them.
    withheld = {
        (10, "ef00c25800a7005c0055fa36c4235c0a"),
        (10, "c5ff65d2008900a1004f823633235daa"),
        (10, "b300be2300a4005c0055fa36c4235c0a"),
        (5, "7a00a1dc01250075004d823633235daa"),
    }
    for c in data["data"]:
        if c["opStatus"] != "OK" or c["commMode"] != "ONLINE" or not c.get("publicVideoURL"):
            continue
        code = c["id"]
        server = re.fullmatch(r"strmr(3|5|10)\.sha\.maryland\.gov", c["cctvIp"])
        if not server or not re.fullmatch("[a-f0-9]{32}", code) or (
                c["publicVideoURL"] != "https://chart.maryland.gov/Video/GetVideo/" + code):
            raise ValueError(f"Review changed CHART media address for {code}")
        if (int(server[1]), code) in withheld:
            continue
        area = title(c["cameraCategories"][0])
        if area == "Wash. DC":
            area = "Washington area"
        caption = title(c["description"]).replace(")(", ") (")
        yield [code, *location(c["lat"], c["lon"], (37.8, 40, -79.5, -75)),
               title(area + " · " + caption), int(server[1])]


def queensland(data):
    for row in data["features"]:
        c = row["properties"]
        match = re.fullmatch(r"https://cameras\.qldtraffic\.qld\.gov\.au/([A-Za-z0-9_/-]+)\.jpg",
                             c["image_url"] or "")
        if not match or c["image_sourced_from"] or c["isCustom"] or not str(c["id"]).isdecimal():
            continue
        lon, lat = row["geometry"]["coordinates"]
        yield [str(c["id"]), *location(lat, lon, (-29, -10, 137, 154)), title(c["description"]), match[1]]


def from_iso(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def finland(data, times):
    # Preserve the hand-labelled scenic presets and their share links.
    existing = set(re.findall(r'preset: "(C\d+)"', (ROOT / "src/observationCameras.ts").read_text()))
    updated = from_iso(times["dataUpdatedTime"])
    fresh = {p["id"] for s in times["stations"] for p in s["presets"]
             if p.get("measuredTime") and -120 <= (updated - from_iso(p["measuredTime"])).total_seconds() <= 3600}
    fresh.difference_update(existing)
    for row in data["features"]:
        c = row["properties"]
        if (c["collectionStatus"] != "GATHERING" or
                c.get("state") not in (None, "OK", "OK_FAULT_DOUBT_CANCELLED", "REPAIR_MAINTENANCE_DONE") or
                re.search("test|demo", c["name"], re.I) or not re.fullmatch(r"C\d{5}", c["id"])):
            continue
        views = sorted(p["id"][-2:] for p in c["presets"]
                       if p["inCollection"] and p["id"] in fresh
                       and re.fullmatch(c["id"] + r"\d\d", p["id"]))
        if views:
            lon, lat = row["geometry"]["coordinates"][:2]
            yield [c["id"], *location(lat, lon, (59, 71, 19, 32)), title(c["name"].replace("_", " ")), views]


def iceland(data):
    for c in data:
        match = re.fullmatch(r"https://www\.vegagerdin\.is/vgdata/vefmyndavelar/([A-Za-z0-9_-]+)\.jpg",
                             c["Slod"] or "")
        if match:
            yield [match[1], *location(c["Breidd"], c["Lengd"], (63, 67, -25, -13)),
                   title(c["Skyring"]), str(c["NrVegur"] or "")]


def norway(data):
    # The public OGC feed distinguishes video from still-only cameras, and
    # flags equipment faults. Do not infer a video URL from a station ID.
    if data.get("numberMatched") != len(data["features"]) or data.get("numberReturned") != len(data["features"]):
        raise ValueError("Incomplete Norwegian camera collection. Review OGC paging before updating")
    counties = {
        3: "Oslo", 11: "Rogaland", 15: "Møre og Romsdal", 18: "Nordland",
        31: "Østfold", 32: "Akershus", 33: "Buskerud", 34: "Innlandet",
        39: "Vestfold", 40: "Telemark", 42: "Agder", 46: "Vestland",
        50: "Trøndelag", 55: "Troms", 56: "Finnmark",
    }
    for entry in data["features"]:
        c = entry["properties"]
        if c["status.stillImageAvailability"] != "videoOrImagesAvailable":
            continue
        code = c["cameraId"]
        still = "https://kamera.atlas.vegvesen.no/api/images/" + code
        video = "https://kamera.vegvesen.no/public/" + code + "/manifest.m3u8"
        if (not re.fullmatch(r"[0-9]+_[0-9]+", code) or entry["geometry"]["type"] != "Point" or
                c["stillImageFormat"] != "jpeg" or c["stillImageUrl"] != still or
                c.get("videoUrl") and c["videoUrl"] != video):
            raise ValueError(f"Review changed Norwegian camera record {code}")
        lon, lat = entry["geometry"]["coordinates"][:2]
        place = title(c["description"])
        direction = re.sub("^mot +", "", c["orientationDescription"].strip(), flags=re.I)
        if direction and direction.casefold() != place.casefold():
            place += " mot " + direction
        name = f"{counties[c['countyNumber']]} · {place} ({c['roadNumber']})"
        yield [code, *location(lat, lon, (57, 72, 4, 32)), title(name), bool(c.get("videoUrl"))]


def iowa(data):
    # Keep the featured set in its original order with the original IDs.
    existing = set(re.findall(r'code: "([a-z0-9]+)"', (ROOT / "src/iowaCameras.js").read_text()))
    if data.get("exceededTransferLimit"):
        raise ValueError("Incomplete Iowa DOT directory")
    for entry in data["features"]:
        c = entry["attributes"]
        if c["Type"] != "Iowa DOT" or c["FUNCTION"] != "General" or not c["REGION"]:
            continue
        match = re.fullmatch(r"https://video\.iowadot\.gov/hls/([a-z]+)/([a-z0-9]+)lb/playlist\.m3u8",
                             c["VideoURL"] or "")
        if not match:
            continue
        server, code = match.groups()
        if code != (c["COMMON_ID"] or "").lower() or code in existing:
            continue
        # Both its published playlist and still returned 404 on 30 December.
        if code == "d6tv06":
            continue
        image = re.fullmatch(r"https://atmsqf\.iowadot\.gov/SNAPSHOTS/PUBLIC/Metro/([a-z0-9]+)(hd|lb)\.jpeg",
                             c["ImageURL"] or "")
        if image and image[1] == code:
            area = title(c["REGION"])
            road = title(c["Desc_"])
            name = area + " · " + re.sub(r"^[A-Z0-9]{2} - ", "", road) if " - " in road[:6] else road
            yield [code, *location(c["latitude"], c["longitude"], (40, 44, -97, -89)), name, server, image[2]]


def keelung(raw):
    # The city's file also contains retired endpoints. Only retain a tested
    # operator ID + media key pair, and require review on any reassignment.
    approved = json.loads(Path(__file__).with_name("keelung-stations.json").read_text())
    records = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
    found = set()
    for station in records:
        code = station["CCTVID"]
        stream = re.fullmatch(r"https://cctv\.klcg\.gov\.tw(?::443)?/([a-f0-9]{8})",
                              station["VideoStreamURL"], re.I)
        if code not in approved:
            continue
        if (station["AuthorityCode"] != "KEE" or not re.fullmatch(r"T\d{6}", code) or
                not stream or approved[code] != stream[1]):
            raise ValueError(f"Review changed Keelung record {code}")
        pos = location(station["PositionLat"], station["PositionLon"], (25.0, 25.25, 121.6, 121.9))
        name = title(station["SurveillanceDescription"])
        road = title(station["RoadName"])
        if road not in name:
            name = road + " · " + name
        direction = station["RoadDirection"]
        if direction in ("N", "NE", "E", "SE", "S", "SW", "W", "NW"):
            name += " (" + direction + ")"
        found.add(code)
        yield [code, *pos, name, stream[1]]
    if not approved or found != set(approved) or len(set(approved.values())) != len(approved):
        raise ValueError("Review the approved station list against the current Keelung directory")


def build(get, date, regions=None):
    def read(name):
        return json.loads(get(name))

    sources = {
        "drivebc": lambda: drivebc(read("bc")),
        "hong-kong": lambda: hong_kong(get("hk")),
        "seattle": lambda: seattle(read("seattle"), read("video")),
        "queensland": lambda: queensland(read("qld")),
        "maryland": lambda: maryland(read("maryland")),
        "finland": lambda: finland(read("finland"), read("presets")),
        "iceland": lambda: iceland(read("iceland")),
        "keelung": lambda: keelung(get("keelung")),
        "norway": lambda: norway(read("norway")),
        "iowa": lambda: iowa(read("iowa")),
    }
    if regions and not set(regions).issubset(sources):
        raise ValueError("Expected regions from " + ", ".join(sources))
    files = {}
    for name in dict.fromkeys(regions or sources):
        rows = sorted(sources[name]())
        minimum = {"keelung": 1, "norway": 800, "maryland": 350}.get(name, 100)
        if len(rows) < minimum or len(set(r[0] for r in rows)) != len(rows):
            raise ValueError(f"Missing or duplicate records for {name}")
        lines = [json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows]
        files[name] = '{"retrieved":"' + date + '","rows":[\n' + ",\n".join(lines) + "\n]}\n"
    return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=DESTINATION)
    parser.add_argument("--regions", nargs="+", help="Update only these regions, e.g. norway iowa")
    options = parser.parse_args()
    result = build(fetch, datetime.now(timezone.utc).date().isoformat(), options.regions)
    options.out.mkdir(exist_ok=True, parents=True)
    for region, contents in result.items():
        (options.out / f"{region}.json").write_text(contents, encoding="utf-8")
        print(region, len(json.loads(contents)["rows"]), "records")
