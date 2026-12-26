"""Check a locally served build against actual providers. No browser fixtures.

Run with Vite preview after npm run build. Low request volume, no upstream
credentials. Only aggregate results are written (no callsigns or media URLs).
"""
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
import argparse
import json
import math
import os
import re
import time

AIR = "us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide,uv_index"
KBASE = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index"
WDI = "https://api.worldbank.org/v2/country/USA"
INDICATORS = ["SP.POP.TOTL", "NY.GDP.MKTP.CD", "NY.GDP.PCAP.CD", "SP.DYN.LE00.IN", "IT.NET.USER.ZS", "FP.CPI.TOTL.ZG"]


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def get(url, png=False):
    with urlopen(Request(url, headers={"User-Agent": "TurboWorld/1.0 public data verification"}), timeout=35) as response:
        require(response.status == 200, f"HTTP {response.status}")
        data = response.read(8_000_001)
        require(len(data) <= 8_000_000, "Unexpectedly large response")
        if png:
            require(data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) > 100, "Unreadable radar tile")
            return len(data)
        return json.loads(data)


def epoch(iso):
    stamp = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return stamp.replace(tzinfo=stamp.tzinfo or timezone.utc).timestamp()


def numeric(value):
    return type(value) in (int, float) and math.isfinite(value)


def position(item):
    return all(numeric(item.get(k)) and abs(item[k]) <= maximum for k, maximum in (("lat", 90), ("lon", 180)))


def validate(name, data):
    require(data.get("status") in ("available", "live"), "Unavailable or stale response")
    report = {k: data[k] for k in ("source", "status", "updatedAt", "providerUpdatedAt", "partial", "cached", "fallbackUsed") if k in data}
    if name in ("storms", "archive"):
        require(data["archived"] == (name == "archive"), "Archive/live mode mismatch")
        require(data["geojson"]["type"] == "FeatureCollection", "Missing advisory geometry")
        require(name != "archive" or data["storms"], "Missing storm archive")
        report.update(storms=len(data["storms"]), features=len(data["geojson"]["features"]))
        return report
    if name == "country":
        country = data["country"]
        require(country["code"] == "USA" and all(country[k] for k in ("capital", "incomeLevel", "region")), "Incomplete profile")
        report["years"] = {i["id"]: i["year"] for i in data["indicators"] if numeric(i["value"])}
        report["partial"] = len(report["years"]) < len(INDICATORS)
        return report

    rows = data["items"]
    require(len(rows) > 0, "No records to verify")
    report["count"] = len(rows)
    if name not in ("news", "markets", "spaceWeather"):
        require(all(map(position, rows)), "Invalid position")
    info = rows[0]["details"]
    if name in ("flights", "lookup", "ships"):
        require(len({i["id"] for i in rows}) == len(rows), "Duplicate identifiers")
        age = time.time() - epoch(data["providerUpdatedAt"])
        require(-15 <= age <= (960 if name == "ships" else 90), "Old or future publication")
        require(all(i["time"] and epoch(i["time"]) > 0 for i in rows), "Missing report times")
        if name != "ships":
            counts = Counter(i["details"].get("headingSource") or "missing" for i in rows)
            require(all(i["details"]["heading"] is None or 0 <= i["details"]["heading"] < 360 for i in rows), "Invalid heading")
            report["headings"] = dict(counts)
            if name == "lookup":
                require(all(i["details"]["callsign"] == data["callsign"] for i in rows), "Inexact match")
    elif name in ("weather", "airQuality"):
        require(data["center"] == {"lat": 40.7, "lon": -74} and info["modelBased"], "Incorrect location or model label")
        report["forecastHours"] = len(info["hourlyForecast"])
        require(report["forecastHours"] == (6 if name == "weather" else 24) or data["partial"], "Short forecast not flagged")
        if name == "weather":
            report["days"] = len(info.get("daily", {}).get("time", []))
            require(numeric(info.get("temperature_2m")), "Missing temperature")
        else:
            report["categories"] = [info["usCategory"], info["europeanCategory"]]
    elif name == "spaceWeather":
        report.update(current=info["current"], predictedIntervals=len(info["forecast"]), peak=info["peak"])
        if info["forecast"]:
            require(max(info["forecast"], key=lambda p: p["kp"]) == info["peak"], "Incorrect Kp peak")
    elif name == "iss":
        require(info["altitude"] > 200 and info["velocity"] > 0, "Invalid ISS altitude/speed")
        report["modelBased"] = bool(info.get("modelBased"))
    elif name == "issOrbit":
        path = info["orbitPath"]
        require(info["modelBased"] and len(path) == 46 and all(map(position, path)), "Incorrect orbit")
        require(all(epoch(b["time"]) - epoch(a["time"]) == 60 for a, b in zip(path, path[1:])), "Invalid orbit timing")
        report.update(points=len(path), epoch=info["elementsEpoch"])
    elif name in ("london", "california"):
        report["types"] = dict(Counter(i["details"]["mediaType"] for i in rows))
        require(all(i["details"].get("streamUrl") or i["details"].get("snapshotUrl") for i in rows), "No media")
    elif name == "markets":
        require(all(i["details"]["price"] > 0 and i["time"] for i in rows), "Missing price or time")
        report["symbols"] = [i["details"]["symbol"] for i in rows]
    elif name == "search":
        require(rows[0]["title"] == "London" and info["countryCode"] == "GB", "Unexpected geocoding result")
    elif name == "news":
        require(all(i["url"].startswith("https://") and i["title"] for i in rows), "Missing article URL or title")
    elif name == "earthquakes":
        require(all(numeric(i["details"]["magnitude"]) for i in rows), "Invalid magnitude")
    elif name == "events":
        require(all(i["details"]["category"] for i in rows), "Missing event type")
    return report


def compare_weather(item):
    current = ("temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,"
               "weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m")
    daily = "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max"
    query = urlencode(dict(latitude=40.7, longitude=-74, timezone="auto", current=current,
                           hourly="temperature_2m,precipitation_probability,weather_code", forecast_hours=8,
                           daily=daily, forecast_days=5))
    model = get("https://api.open-meteo.com/v1/forecast?" + query)
    expected = epoch(model["current"]["time"]) - model["utc_offset_seconds"]
    info = item["details"]
    require(epoch(item["time"]) == expected, "Weather cycle or UTC offset changed, rerun")
    for key in current.split(","):
        require(info[key] == model["current"][key], f"Current {key} differs")
    hours = info["hourlyForecast"]
    require(len(hours) == 6 and len(info["daily"]["time"]) == 5, "Incomplete forecast")
    for row in hours:
        i = model["hourly"]["time"].index(row["time"])
        require(row["time"] > model["current"]["time"] and row["conditions"], "Unexpected forecast time or conditions")
        require(row["temperature"] == model["hourly"]["temperature_2m"][i], "Hourly temperature differs")
        require(row["precipitationProbability"] == model["hourly"]["precipitation_probability"][i],
                "Hourly precipitation chance differs")
    for key in ["time", *daily.split(",")]:
        require(info["daily"][key] == model["daily"][key], f"Daily {key} differs")
    return {"fields":len(current.split(",")), "hours":len(hours), "days":len(info["daily"]["time"])}


def compare_air(item):
    query = urlencode(dict(latitude=40.7, longitude=-74, current=AIR, hourly=AIR, forecast_hours=25, timezone="auto", timeformat="unixtime"))
    model = get("https://air-quality-api.open-meteo.com/v1/air-quality?" + query)
    fields = AIR.split(",")
    require(epoch(item["time"]) == model["current"]["time"], "Model cycle changed, rerun")
    hourly = model["hourly"]
    for key in fields:
        require(item["details"][key] == model["current"][key], f"Current {key} differs")
        for row in item["details"]["hourlyForecast"]:
            index = hourly["time"].index(epoch(row["time"]))
            require(row[key] == hourly[key][index], f"Hourly {key} differs")
    return {"fields": len(fields), "hours": len(item["details"]["hourlyForecast"])}


def compare_kp(info):
    observations = {epoch(row["time_tag"]): row["Kp"] for row in get(KBASE + ".json")}
    forecasts = {epoch(row["time_tag"]): row for row in get(KBASE + "-forecast.json")}
    for row in info["history"]:
        require(observations[epoch(row["time"])] == row["kp"], "Kp observation differs")
    for row in info["forecast"]:
        match = forecasts[epoch(row["time"])]
        require(match["observed"] == "predicted" and match["kp"] == row["kp"], "Kp forecast differs")
        if match.get("noaa_scale"):
            require(row["scale"] == match["noaa_scale"], "Storm scale differs")
    require(info["history"] and info["forecast"], "Unable to verify both Kp products")
    return {"observations": len(info["history"]), "forecasts": len(info["forecast"])}


def compare_country(profile):
    meta = get(WDI + "?format=json")[1][0]
    country = profile["country"]
    require(country["capital"] == meta["capitalCity"] and country["region"] == meta["region"]["value"]
            and country["incomeLevel"] == meta["incomeLevel"]["value"], "Profile differs")
    for code in INDICATORS:
        series = get(WDI + "/indicator/" + code + "?format=json")[1]
        latest = max((r for r in series if numeric(r["value"])), key=lambda r: int(r["date"]))
        require(any(x["id"] == code and x["year"] == int(latest["date"]) and x["value"] == latest["value"]
                    for x in profile["indicators"]), f"Missing or mismatched {code}")
    return {"series": len(INDICATORS)}


def radar():
    frame = get("https://api.rainviewer.com/public/weather-maps.json")["radar"]["past"][-1]
    require(re.fullmatch(r"/v2/radar/[A-Za-z0-9_-]+", frame["path"]), "Unexpected tile path")
    size = get("https://tilecache.rainviewer.com" + frame["path"] + "/256/5/9/12/2/1_1.png", True)
    return {"time": datetime.fromtimestamp(frame["time"], timezone.utc).isoformat(), "pngBytes": size}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default=os.getenv("TURBOWORLD_TEST_URL", "http://127.0.0.1:4173"))
    parser.add_argument("--out", type=Path, default=Path("playwright-results/live.json"))
    args = parser.parse_args()
    parsed = urlsplit(args.base)
    require(parsed.hostname in ("localhost", "127.0.0.1", "terminal.local", "::1") and parsed.scheme in ("http", "https"),
            "Run against a local server with API routes enabled")
    base = args.base.rstrip("/") + "/api/"
    data, results = {}, {}

    def check(name, operation):
        start = time.perf_counter()
        try:
            report = {"ok": True, **operation()}
        except Exception as error:
            report = {"ok": False, "error": f"{type(error).__name__}: {str(error)[:180]}"}
        report["durationMs"] = round((time.perf_counter() - start) * 1000)
        results[name] = report
        print(name, report, flush=True)

    def endpoint(name, path):
        data[name] = get(base + path)
        return validate(name, data[name])

    def lookup():
        signs = (i["details"].get("callsign") or "" for i in data["flights"]["items"])
        sign = next((s for s in signs if re.fullmatch("[A-Z]{3}[0-9]{1,4}", s)), None)
        require(sign, "No callsign to verify")
        return endpoint("lookup", "feed?kind=flightLookup&q=" + sign)

    def compare_route():
        # A standing-data lookup is independent of which flights are airborne.
        # Compare the reference to its publisher, never to a presumed itinerary.
        sign = "CPA840"
        response = get(base + "feed?kind=flightRoute&q=" + sign)
        published = get(f"https://vrs-standing-data.adsb.lol/routes/{sign[:2]}/{sign}.json")
        route = response["route"]
        require(response["status"] == "available" and response["items"] == [], "Expected reference data only")
        require(route and response["callsign"] == route["callsign"] == published["callsign"] == sign,
                "Missing or unrelated route reference")
        airports = published["_airports"]
        require(len(airports) == 2, "Publisher no longer lists a single leg")
        for key, airport in zip(("origin", "destination"), airports):
            point = route[key]
            require(position(point) and all(point[k] == airport[k] for k in ("icao", "lat", "lon", "name"))
                    and point["code"] == (airport["iata"] or airport["icao"]), f"Incorrect {key} airport")
        return {"source": response["source"], "callsign": sign, "airports": published["airport_codes"]}

    location = "&lat=40.7&lon=-74"
    endpoints = {
        "flights": "feed?kind=flights" + location, "iss": "feed?kind=iss", "issOrbit": "feed?kind=issOrbit",
        "ships": "feed?kind=ships", "weather": "feed?kind=weather" + location,
        "airQuality": "feed?kind=airQuality" + location, "spaceWeather": "feed?kind=spaceWeather",
        "earthquakes": "feed?kind=earthquakes", "events": "feed?kind=events", "news": "feed?kind=news",
        "markets": "markets", "search": "feed?kind=search&q=London", "country": "country?code=USA",
        "london": "feed?kind=cameras&region=london", "california": "feed?kind=cameras&region=california",
        "storms": "storms?mode=active", "archive": "storms?mode=archive",
    }
    for name, path in endpoints.items():
        check(name, lambda: endpoint(name, path))
        if name == "flights":
            sampled = time.monotonic()
        if name == "weather":
            check("openMeteoForecast", lambda: compare_weather(data["weather"]["items"][0]))
        if name == "ships":
            # The upstream ADS-B allowance is one request per second.
            time.sleep(max(0, sampled + 1.1 - time.monotonic()))
            check("lookup", lookup)
    check("flightRoute", compare_route)
    check("radar", radar)
    check("openMeteo", lambda: compare_air(data["airQuality"]["items"][0]))
    check("noaa", lambda: compare_kp(data["spaceWeather"]["items"][0]["details"]))
    check("worldBank", lambda: compare_country(data["country"]))
    args.out.parent.mkdir(exist_ok=True, parents=True)
    args.out.write_text(json.dumps({"testedAt": datetime.now(timezone.utc).isoformat(), "checks": results}, indent=2) + "\n")
    failures = [name for name, result in results.items() if not result["ok"]]
    if failures:
        raise SystemExit("Checks failed: " + ", ".join(failures))


if __name__ == "__main__":
    main()
