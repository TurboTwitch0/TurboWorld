"""Rebuild the on-demand public camera index from documented public sources.

Run manually, review the diff, then run the catalogue and playback checks.
Only requests directory metadata. Never downloads camera images or playlists.
See docs/camera-sources.md for attribution, discovery and reuse conditions.
"""
import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import gzip
import html
import io
import json
from pathlib import Path
import re
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "src" / "camera-data"
SOURCES = {
    "avwx": "https://api.aviationwx.org/v1/weathercam/bulk?operator=aviationwx",
    "meteoswiss": ("https://www.meteoswiss.admin.ch/product/output/measured-values/"
                   "stationsTable/messnetz-webcams/stationsTable.messnetz-webcams.en.json"),
    "fweu": "https://www.foto-webcam.eu/webcam/tmp/daten/kameraliste.js",
    "metno": "https://obs-view.met.no/obswebcam/",
    "chmi": "https://produkty.chmi.cz/webkamery/input_data/webcams.json",
    "galicia": "https://servizos.meteogalicia.gal/mgrss/observacion/jsonCamaras.action",
    "calgary": "https://data.calgary.ca/resource/k7p9-kppz.json?$limit=1000",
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
    "dgt": "https://nap.dgt.es/datex2/v3/dgt/DevicePublication/camaras_datex2_v37.xml",
    "cita": "https://www.cita.lu/kml/cameras.kml",
    "sct": "https://www.gencat.cat/transit/opendata/cameres.xml",
    "lyon": ("https://data.grandlyon.com/geoserver/metropole-de-lyon/ows?SERVICE=WFS&VERSION=2.0.0"
             "&request=GetFeature&typename=metropole-de-lyon:pvo_patrimoine_voirie.pvocameracriter"
             "&outputFormat=application/json&SRSNAME=EPSG:4326"),
    "communes": ("https://download.data.public.lu/resources/limites-administratives-du-grand-duche-de-luxembourg/"
                 "20261205-040014/limadmin.geojson"),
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


def xml_root(xml):
    # Only ordinary UTF-8 catalogues, without DTDs or entity declarations.
    if b"\x00" in xml or b"<!DOCTYPE" in xml.upper() or b"<!ENTITY" in xml.upper():
        raise ValueError("Unexpected XML declaration")
    return ET.fromstring(xml.decode("utf-8-sig"))


def hong_kong(xml):
    for entry in xml_root(xml).findall("image"):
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
    candidates = []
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
        row = [code, *location(c["lat"], c["lon"], (37.8, 40, -79.5, -75)),
               title(area + " · " + caption), int(server[1])]
        candidates.append((row, c.get("name") or ""))

    # Several paired cameras have identical public descriptions. Prefer
    # the operator's short station number or direction to a 32-digit ID.
    counts = Counter(row[3] for row, _ in candidates)
    for row, name in candidates:
        if counts[row[3]] > 1:
            label = re.search(r"(?:^|\s)(C-?\d{3}[A-Z]?|\d{6}|North|East|South|West)$", name.strip())
            if label and label[1] not in row[3]:
                row[3] = title(row[3] + " · " + label[1])
        yield row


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


def spain(raw, reviewed):
    # Use the publisher's own motorway name and kilometre post. The province
    # may be large, so never imply that a roadside view is in its capital.
    provinces = {"CORUÑA, A": "A Coruña", "BALEARS, ILLES": "Illes Balears", "RIOJA, LA": "La Rioja"}
    for item in xml_root(raw).findall("{*}device"):
        code = item.get("id")
        if code not in reviewed:
            continue
        path = item.findtext("{*}deviceUrl")
        if (not re.fullmatch(r"[1-9][0-9]{0,6}", code) or item.findtext("{*}typeOfDevice") != "camera" or
                path != f"https://etraffic.dgt.es/camarasEtraffic/{code}.jpg"):
            raise ValueError(f"Review the new DGT address for {code}")
        position = item.find("{*}pointLocation")
        if position is None:
            raise ValueError(f"No DGT coordinates for {code}")
        lat = position.findtext(".//{*}pointCoordinates/{*}latitude")
        lon = position.findtext(".//{*}pointCoordinates/{*}longitude")
        road = position.findtext(".//{*}roadName")
        km = position.findtext(".//{*}kilometerPoint")
        province = position.findtext(".//{*}province")
        if (not lat or not lon or not re.fullmatch(r"[a-zA-Z0-9-]{2,16}", road or "") or
                not re.fullmatch(r"[0-9]{1,4}(?:\.[0-9]{1,3})?", km or "") or not province):
            raise ValueError(f"Review the new DGT road data for {code}")
        area = provinces.get(province, province.title())
        yield [code, *location(lat, lon, (35, 44, -10, 4)), title(f"{road} · km {km} · {area}")]


def contains_site(multipolygon, lon, lat):
    """Ray crossing in the government WGS84 commune polygons, with holes."""
    def inside(ring):
        odd = False
        if len(ring) < 4 or ring[0] != ring[-1]:
            raise ValueError("Unclosed administrative boundary")
        for (x, y), (xx, yy) in zip(ring, ring[1:]):
            if (y > lat) != (yy > lat) and lon < (xx - x) * (lat - y) / (yy - y) + x:
                odd = not odd
        return odd

    if multipolygon["type"] != "MultiPolygon":
        raise ValueError("Expected a Luxembourg administrative multipolygon")
    return any(inside(poly[0]) and not any(map(inside, poly[1:])) for poly in multipolygon["coordinates"])


def luxembourg(raw, boundaries, reviewed):
    # KML has station numbers and motorway names only. Locate the points in
    # the official commune boundaries offline, without a geocoding service.
    communes = boundaries["communes"]["features"]
    for point in xml_root(raw).findall(".//{*}Placemark"):
        match = re.fullmatch(r"camera_([1-9][0-9]{0,5})", point.get("id") or "")
        if not match or match[1] not in reviewed:
            continue
        code = match[1]
        name = re.fullmatch(r"(A[0-9]{1,2}) - Camera " + code, point.findtext("{*}name") or "")
        page = point.findtext("{*}description") or ""
        if not name or f'src="https://www.cita.lu/webcam/map/{code}"' not in page:
            raise ValueError(f"Review the new CITA location or address for {code}")
        x, y, _ = (point.findtext("{*}Point/{*}coordinates") or "").split(",")
        lat, lon = location(y, x, (49.43, 50.19, 5.7, 6.58))
        areas = [feature["properties"]["COMMUNE"] for feature in communes
                 if contains_site(feature["geometry"], lon, lat)]
        if len(areas) != 1:
            raise ValueError(f"Ambiguous CITA commune for {code}")
        yield [code, lat, lon, title(f"{name[1]} · {areas[0]} · Camera {code}")]


def catalonia(raw, reviewed):
    # The same camera can appear twice. Accept identical copies but never
    # infer an address from another municipality or a third party's entry.
    rows = {}
    for entry in xml_root(raw).findall(".//{*}cameres"):
        if entry.findtext("{*}font") != "SCT":
            continue
        match = re.fullmatch(r"https?://mct\.gencat\.cat/mct2bo/RenderService\?sctidcam=([ns]c[0-9]{1,3})\.gif",
                             entry.findtext("{*}link") or "")
        if not match or match[1] not in reviewed:
            continue
        code = match[1]
        coords = entry.find(".//{*}Point")
        if coords is None or not coords.get("srsName", "").endswith("#4326"):
            raise ValueError(f"Review SCT coordinates for {code}")
        lon, lat = (coords.findtext("{*}coordinates") or "").split(",")
        road, km = entry.findtext("{*}carretera"), entry.findtext("{*}pk")
        if not re.fullmatch(r"[A-Z]{1,2}-[0-9]{1,3}", road or "") or not re.fullmatch(r"\d{1,3}\.\d{2}", km or ""):
            raise ValueError(f"Review the SCT road name for {code}")
        area = title(entry.findtext("{*}municipi")).title().replace(" De ", " de ").replace(" I ", " i ")
        area = area.replace(" Del ", " del ").replace(" Dels ", " dels ")
        row = [code, *location(lat, lon, (40.51, 42.89, 0.12, 3.4)), f"{road} · {area} · km {km}"]
        if rows.setdefault(code, row) != row:
            raise ValueError(f"Conflicting SCT locations for {code}")
    yield from rows.values()


def lyon(data, reviewed):
    for feature in data["features"]:
        props = feature["properties"]
        code = props["numeromaintenance"]
        if code not in reviewed:
            continue
        geo = feature["geometry"]
        base = "https://download.data.grandlyon.com/files/rdata/pvo_patrimoine_voirie.pvocameracriter/"
        if (not re.fullmatch(r"CW[A-Z0-9]{5,6}", code) or props["fournisseur"] != "CRITER" or
                props["typecamera"] != "Web" or props["url"] != base + code + ".JPG" or
                geo["type"] != "Point" or not props["observation"].startswith("Direction : ")):
            raise ValueError(f"Review the new Métropole de Lyon camera record for {code}")
        lon, lat = geo["coordinates"]
        direction = title(props["observation"].removeprefix("Direction : "))
        yield [code, *location(lat, lon, (45.55, 45.95, 4.62, 5.12)), title(props["libellelong"]), direction]


def calgary(entries, reviewed):
    # The published URL contains the stable locator. "Camera 1" may be
    # loc0.jpg, so never derive the URL from the screen label or row order.
    for entry in entries:
        address = entry["camera_url"]["url"]
        match = re.fullmatch(r"https://trafficcam\.calgary\.ca/loc(0|[1-9][0-9]{0,3})\.jpg", address)
        if not match:
            raise ValueError("Unexpected Calgary image address")
        code = match[1]
        if code not in reviewed:
            continue
        if entry["point"]["type"] != "Point":
            raise ValueError("Expected Calgary point geometry")
        lon, lat = entry["point"]["coordinates"]
        lat, lon = location(lat, lon, (50.75, 51.30, -114.5, -113.6))
        yield [code, lat, lon, title(entry["camera_location"])]


def metno(raw, reviewed):
    # Third-party cameras share the page. Match only the operator's feeds.
    for block in raw.decode("utf-8").split("<tr>"):
        match = re.search(r"Site:webcam_([a-z0-9]{2,30}) \[MET OBS(?: RADAR)?\]", block)
        if not match or match[1] not in reviewed:
            continue
        code = match[1]
        name = re.search(r"Lokasjon:([^<]+)", block)
        point = re.search(r"Posisjon:([0-9.]+)\s+([-0-9.]+)\s*<", block)
        state = re.search(r"Status:(operativ|test)<", block)
        image = "last/site1_webcam_" + code + ".jpg"
        if not (name and point and state and "[OK]" in block and
                "href=" + image + ">" in block and "src=" + image + " " in block):
            raise ValueError(f"Review the availability of MET Norway webcam {code}")
        position = location(point[1], point[2], (57, 81, -10, 32))
        yield [code, *position, title(html.unescape(name[1])), state[1] == "test"]


def aviation_weather(data, reviewed):
    """Read the bulk public API. Do not use the operator's internal dashboard endpoints."""
    if (data.get("success") is not True or data["meta"]["coordinate_system"] != "WGS84"
            or data["meta"]["attribution"] != "Weather data from AviationWX.org"):
        raise ValueError("Review AviationWX terms and coordinates")
    for field in data["airports"]:
        airport = field["id"]
        for camera in field["webcams"]:
            index = camera["index"]
            code = f"{airport}-{index}"
            if code not in reviewed:
                continue
            if (not re.fullmatch(r"[a-z0-9]{2,7}", airport) or type(index) is not int or not 0 <= index < 100
                    or camera["operator"] != "aviationwx" or field["has_webcams"] is not True
                    or any(field[k] is not False for k in ("maintenance", "limited_availability", "unlisted"))
                    or field["url"] != f"https://{airport}.aviationwx.org/"
                    or field["country"] not in {"US", "CA"}):
                raise ValueError(f"Check AviationWX operator and public availability at {airport}")
            image = f"https://api.aviationwx.org/v1/airports/{airport}/webcams/{index}/image"
            if camera["image_url"] != image or not any(
                    i["url"] == image + "?size=720" and i.get("format") == "jpg" and i["height"] == 720
                    for i in camera["images"]):
                raise ValueError(f"Check AviationWX JPEG for {code}")
            icao = field["icao"] or ""
            faa = field["faa"] or ""
            if (icao and not re.fullmatch("[A-Z]{4}", icao)) or (faa and not re.fullmatch("[A-Z0-9]{3,5}", faa)):
                raise ValueError(f"Check AviationWX airport codes for {airport}")
            position = location(field["lat"], field["lon"], (24, 54, -127, -65))
            yield [code, *position, title(camera["name"]), title(field["name"]),
                   field["country"], title(field["region_name"]), icao, faa]


def meteoswiss(table, reviewed):
    # Only the photographs listed in the federal weather camera table.
    # Its latlong field is already WGS84, unlike the LV95 map layer.
    for station in table["stations"]:
        code = station["id"]
        if code not in reviewed:
            continue
        if (station["network"] != "messnetz-webcams" or station["station_type"] != "Weather cam"
                or not re.fullmatch("[A-Z]{3}", code)):
            raise ValueError("Unexpected MeteoSwiss camera")
        picture = re.fullmatch(r"https://backend\.roundshot\.com/cams/([0-9a-f]{32})/thumbnail",
                               station["roundshot"]["thumbnail"])
        if not picture:
            raise ValueError("Unexpected MeteoSwiss panorama URL")
        lat, lon = location(*station["latlong"], (45.8, 47.9, 5.9, 10.6))
        altitude = station["altitude"]
        if not re.fullmatch("[1-9][0-9]{2,3}", str(altitude)) or int(altitude) > 4640:
            raise ValueError("Unexpected Swiss station altitude")
        yield [code, lat, lon, title(station["station_name"]), picture.group(1), int(altitude)]


def foto_webcams(source, reviewed):
    """Read only the public directory as JSON. Never run the publisher's script."""
    wrapper = re.fullmatch(r'/\*\*/fwDatei\("kameraliste",(\{.*\})\);', source.decode("utf-8").strip(), re.S)
    if not wrapper:
        raise ValueError("Unexpected Foto-Webcam listing")
    data = json.loads(wrapper[1])
    countries = {"at":"Austria", "ch":"Switzerland", "it":"Italy", "de":"Germany"}
    for camera in data["cams"]:
        code = camera["id"]
        if code not in reviewed:
            continue
        base = f"https://www.foto-webcam.eu/webcam/{code}/"
        # Permission for this host does not cover syndication partners.
        if (not re.fullmatch(r"[a-z0-9][-a-z0-9]{1,51}", code) or
                any(camera.get(k) is not False for k in ("partner", "hidden", "offline")) or
                any(camera.get(k) for k in ("private", "disabled", "password", "internal",
                                              "restricted", "login", "livestream")) or
                camera.get("link") != base or camera.get("localLink") != "/webcam/" + code + "/" or
                camera.get("imgurl") != base + "current/400.jpg" or
                camera.get("country") not in countries):
            raise ValueError(f"Recheck the Foto-Webcam listing for {code}")
        altitude, seconds = camera["elevation"], camera["captureInterval"]
        if (type(altitude) is not int or not 0 < altitude <= 5000 or
                str(seconds) not in ("300", "600", "1800", "3600")):
            raise ValueError(f"Check the elevation and interval for {code}")
        yield [code, *location(camera["latitude"], camera["longitude"], (45, 55, 5, 18)),
               title(camera["name"]), countries[camera["country"]], altitude, max(600, int(seconds))]


def chmi(entries, reviewed):
    # The Czech abbreviation S is north (sever), not south.
    directions = {
        "S": "North", "SV": "Northeast", "V": "East", "JV": "Southeast",
        "J": "South", "JZ": "Southwest", "Z": "West", "SZ": "Northwest",
        "Z-JZ": "West-southwest", "J-JZ": "South-southwest", "Z-SZ": "West-northwest",
        "V-JV": "East-southeast", "J-JV": "South-southeast", "VSV": "East-northeast",
        "JJV": "South-southeast", "SSZ": "North-northwest", "otočný": "Rotating",
    }
    for entry in entries:
        code = entry["file"]
        if code not in reviewed:
            continue
        if not re.fullmatch(r"[a-z0-9_]{2,25}", code) or entry["smer"] not in directions:
            raise ValueError(f"Review the new ČHMÚ camera at {code}")
        position = location(entry["lat"], entry["lon"], (48.5, 51.1, 12.0, 18.9))
        yield [code, *position, title(entry["name"]), directions[entry["smer"]]]


def galicia(data, reviewed):
    # Only the paired images from MeteoGalicia's own stations are eligible.
    # Another directory in the same official list has a different publisher.
    # The service can return HTTP 200 with {"listaCamaras": null}.
    cameras = data.get("listaCamaras") if isinstance(data, dict) else None
    if not isinstance(cameras, list) or not cameras:
        raise ValueError("MeteoGalicia returned no camera list. Keep the previous catalogue.")
    for entry in cameras:
        code = str(entry["idCamara"])
        if code not in reviewed:
            continue
        base = "https://www.meteogalicia.gal/datosred/camaras/MeteoGalicia/"
        match = re.fullmatch(re.escape(base) + r"([a-zA-Z0-9]{2,40})/ultima\.jpg", entry["imaxeCamara"])
        if (not re.fullmatch(r"[1-9][0-9]{0,3}", code) or not match or
                entry["imaxeCamaraMini"] != base + match[1] + "/miniUltima.jpg"):
            raise ValueError(f"Review the image pair for MeteoGalicia station {code}")
        position = location(entry["lat"], entry["lon"], (41.7, 43.9, -9.4, -6.7))
        yield [code, *position, title(entry["nomeCamara"]), title(entry["concello"]), match[1]]


def reviewed_stations(network, builder, *sources):
    # An operator directory can also contain archived frames, duplicate
    # notice boards and withdrawn cameras. Recheck them before adding IDs.
    group = "weather" if network in {"chmi", "galicia", "metno", "fweu", "meteoswiss", "avwx"} else "road"
    path = ROOT / "scripts" / (group + "-stations.json")
    selected = json.loads(path.read_text(encoding="utf-8"))[network]
    reviewed = set(selected)
    if not reviewed or len(reviewed) != len(selected):
        raise ValueError(f"Missing or duplicate {network} review IDs")
    rows = list(builder(*sources, reviewed))
    if {row[0] for row in rows} != reviewed:
        raise ValueError(f"Missing reviewed {network} camera")
    return rows


def build(get, date, regions=None):
    def read(name):
        return json.loads(get(name))

    sources = {
        "fweu": lambda: reviewed_stations("fweu", foto_webcams, get("fweu")),
        "avwx": lambda: reviewed_stations("avwx", aviation_weather, read("avwx")),
        "meteoswiss": lambda: reviewed_stations("meteoswiss", meteoswiss, read("meteoswiss")),
        "metno": lambda: reviewed_stations("metno", metno, get("metno")),
        "chmi": lambda: reviewed_stations("chmi", chmi, read("chmi")),
        "galicia": lambda: reviewed_stations("galicia", galicia, read("galicia")),
        "calgary": lambda: reviewed_stations("calgary", calgary, read("calgary")),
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
        "catalonia": lambda: reviewed_stations("sct", catalonia, get("sct")),
        "lyon": lambda: reviewed_stations("lyon", lyon, read("lyon")),
        "spain": lambda: reviewed_stations("dgt", spain, get("dgt")),
        "luxembourg": lambda: reviewed_stations("cita", luxembourg, get("cita"), read("communes")),
    }
    if regions and not set(regions).issubset(sources):
        raise ValueError("Expected regions from " + ", ".join(sources))
    files = {}
    for name in dict.fromkeys(regions or sources):
        rows = sorted(sources[name]())
        minimum = {"keelung": 1, "norway": 800, "maryland": 350, "spain": 100, "luxembourg": 70, "lyon": 10,
                   "catalonia": 20, "galicia": 20, "chmi": 50, "metno": 3, "fweu": 12,
                   "meteoswiss": 18, "avwx": 30}.get(name, 100)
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
