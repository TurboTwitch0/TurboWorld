"""Regenerate the two optional CC BY 4.0 Atlas reference layers.

Python 3.11+, standard library. Source definitions and attribution are in
docs/catalog-sources.md. Only coarse, regional cable overviews are stored.
"""
from datetime import date
from pathlib import Path
import gzip
import json
import math
import re
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1] / "public"
OUTPUT = ROOT / "reference"
WORLD_BANK = "https://api.worldbank.org/v2/country/all/indicator/VC.BTL.DETH?format=json&mrv=3&per_page=1000"
WFS = "https://ows.emodnet-humanactivities.eu/wfs"
RECORD = "39ebe289-410b-4a5d-88a4-51bfcde538de"
METADATA = ("https://ows.emodnet-humanactivities.eu/geonetwork/srv/eng/csw?service=CSW"
            "&version=2.0.2&request=GetRecordById&elementsetname=full&id="+RECORD+
            "&outputschema=http://www.isotc211.org/2005/gmd")
COLLECTIONS = {
    "bshcontiscables": "Germany · BSH",
    "cicacables": "Spain · CICA",
    "shomcables": "France · SHOM",
    "sigcables": "France · SIGCables",
    "maltacables": "Malta · IOI-MOC",
    "ukfibrecables": "United Kingdom · OGA",
}
LICENSE = "https://creativecommons.org/licenses/by/4.0/"


def retrieve(url):
    request = urllib.request.Request(url, headers={
        "Accept-Encoding": "gzip",
        "User-Agent": "TurboWorld/1.0 (open geographic reference update)",
    })
    with urllib.request.urlopen(request, timeout=45) as reply:
        data = reply.read()
        if reply.headers.get("Content-Encoding") == "gzip":
            data = gzip.decompress(data)
        return data.decode("utf-8-sig")


def conflict():
    areas = json.loads((ROOT/"countries.geojson").read_bytes())["features"]
    codes = {area["properties"]["iso3"] for area in areas
             if area["properties"].get("codeType") != "natural-earth"}
    info, values = json.loads(retrieve(WORLD_BANK))
    if info["pages"] != 1 or info["total"] != len(values):
        raise ValueError("Incomplete World Bank response")
    counts = {}
    for row in values:
        code, value = row["countryiso3code"], row["value"]
        if code not in codes or value is None:
            continue  # Includes regional aggregates. A missing value is not zero.
        if row["indicator"]["id"] != "VC.BTL.DETH" or type(value) != int or value < 0:
            raise ValueError("Unexpected battle-related deaths series")
        counts.setdefault(int(row["date"]), {})[code] = value
    year = max(counts)
    if len(counts[year]) < 10:
        raise ValueError("Review the coverage of the newest year before publishing")
    return {
        "source": "UCDP Battle-related Deaths Dataset via World Bank WDI",
        "url": "https://data.worldbank.org/indicator/VC.BTL.DETH",
        "license": LICENSE, "updated": info["lastupdated"], "year": year,
        "counts": dict(sorted(counts[year].items())),
    }


def simplify(line):
    """Remove grid staircases within a 0.2° tolerance (Douglas–Peucker).

    Only retain original grid points. Scale longitude approximately for each
    segment to avoid sharp east–west kinks at northern latitudes.
    """
    keep = {0, len(line) - 1}
    pending = [(0, len(line) - 1)]
    while pending:
        first, last = pending.pop()
        x, y = line[first]
        far_x, far_y = line[last]
        scale = math.cos(math.radians((far_y + y)/2))
        dx, dy = (far_x-x)*scale, far_y-y
        denominator = dx*dx + dy*dy
        best, split = .20, None
        for index in range(first+1, last):
            a, b = line[index]
            u, v = (a-x)*scale, b-y
            t = max(0., min(1., (u*dx+v*dy)/denominator)) if denominator else 0.
            distance = math.hypot(u-t*dx, v-t*dy)
            if distance > best:
                best, split = distance, index
        if split is not None:
            keep.add(split)
            pending.extend([(first, split), (split, last)])
    result = []
    for index in sorted(keep):
        if not result or result[-1] != line[index]:
            result.append(line[index])
    return result if len(result) > 1 else []


def overview(points):
    # Display only large-scale corridors. Collapse nearby vertices and remove
    # consecutive duplicates. Do not store original paths or endpoint metadata.
    line = []
    for point in points:
        x, y = point[:2]
        if not (math.isfinite(x) and math.isfinite(y) and -180 <= x <= 180 and -90 <= y <= 90):
            raise ValueError("Bad WFS geometry")
        snapped = [round(x*4)/4, round(y*4)/4]
        if not line or line[-1] != snapped:
            line.append(snapped)
    return simplify(line) if len(line) >= 2 else []


def corridors():
    metadata = retrieve(METADATA)
    if LICENSE not in metadata:
        raise ValueError("Review current EMODnet reuse terms")
    release = re.search(r"EMODnet_HA_Cables_Telecommunication_(\d{8})", metadata)[1]
    features = []
    for layer, name in COLLECTIONS.items():
        params = urllib.parse.urlencode({
            "service": "WFS", "request": "GetFeature", "version": "2.0.0",
            "typeNames": "emodnet:"+layer, "outputFormat": "application/json",
            "srsName": "EPSG:4326",
        })
        value = json.loads(retrieve(WFS+"?"+params))
        if not value["features"] or len(value["features"]) != int(value["totalFeatures"]):
            raise ValueError("Incomplete EMODnet response for "+layer)
        paths = {}
        for feature in value["features"]:
            g = feature["geometry"]
            if not g or g["type"] != "MultiLineString":
                raise ValueError("Review the WFS geometry schema")
            for pts in g["coordinates"]:
                line = overview(pts)
                if line:
                    key = min(str(line), str(line[::-1]))
                    paths.setdefault(key, line)
        if not paths:
            raise ValueError("No regional paths in "+layer)
        print(name, "source records", len(value["features"]), "overview paths", len(paths), flush=True)
        features.append({
            "type": "Feature", "properties": {"id": "cables-"+layer, "area": name},
            "geometry": {"type": "MultiLineString", "coordinates": list(paths.values())},
        })
    return {
        "type": "FeatureCollection", "features": features,
        "source": "This data was downloaded from the EMODnet Portal (https://emodnet.ec.europa.eu/en/). The data originator is Cogea Srl.",
        "url": "https://emodnet.ec.europa.eu/en/human-activities",
        "license": LICENSE, "release": date.fromisoformat(release).isoformat(),
        "modifications": "Generalized on a 0.25 degree grid and simplified at 0.2 degrees. Short paths and duplicates omitted.",
    }


if __name__ == "__main__":
    # Complete both checks before replacing either file.
    output = {"conflict": conflict(), "cables": corridors()}
    OUTPUT.mkdir(exist_ok=True)
    for key, data in output.items():
        file = OUTPUT/(key+".json")
        file.write_text(json.dumps(data, separators=(",",":"), ensure_ascii=False)+"\n", encoding="utf-8")
        print(key, file.stat().st_size, "bytes")
