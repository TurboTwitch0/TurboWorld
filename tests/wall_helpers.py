"""Measurements shared by the fitted wall checks."""
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import Error


def log_stream_errors(page, base, report):
    """Record HTTP status by known camera without saving stream paths or query strings."""
    sources = {}
    root = urlsplit(base)
    records = report["streamErrors"] = []

    def register(key, url):
        parts = urlsplit(url)
        if parts.scheme == "https" and parts.path.endswith(".m3u8"):
            directory = (parts.netloc, parts.path.rsplit("/", 1)[0])
            sources.setdefault(directory, set()).add(key)

    checks = Path(__file__).resolve().parents[1] / "src/camera-data/stream-checks.json"
    for key, entry in json.loads(checks.read_text()).items():
        register(key, entry["url"])

    def catalogue(req):
        parts = urlsplit(req.url)
        if parts.netloc != root.netloc or parts.path != "/api/feed" or \
                parse_qs(parts.query).get("region") != ["california"]:
            return
        # Reuse a response already downloaded by the app. A provider
        # outage or a static host serving HTML has no ID mapping.
        res = req.response()
        if not res or not res.ok or "json" not in res.headers.get("content-type", ""):
            return
        try:
            data = res.json()
        except (ValueError, Error):
            return
        if not isinstance(data, dict):
            return
        for camera in data.get("items") or []:
            stream = (camera.get("details") or {}).get("streamUrl") or ""
            if re.fullmatch(r"caltrans-[347]-\d+", camera.get("id", "")) and \
                    urlsplit(stream).hostname == "wzmedia.dot.ca.gov":
                register(camera["id"], stream)

    def status(res):
        if res.status < 400:
            return
        parts = urlsplit(res.url)
        report["failures"].append([parts.hostname, res.status])
        keys = sources.get((parts.netloc, parts.path.rsplit("/", 1)[0]))
        if keys and len(keys) == 1:
            kind = "playlist" if parts.path.endswith(".m3u8") else "media"
            records.append([next(iter(keys)), kind, res.status])

    page.on("requestfinished", catalogue)
    page.on("response", status)


def youtube_ids():
    source = (Path(__file__).resolve().parents[1] / "src/featuredCameras.ts").read_text()
    section = source.split("const youtubeLiveSources")[1].split("function publicYouTubeCamera")[0]
    ids = re.findall(r'id: "(live-[^"]+)"', section)
    assert len(ids) == len(set(ids)) == 16
    return ids


def assert_fitted(elements):
    """Every player fits, is visible and has unobstructed corners."""
    boxes = elements.evaluate_all("""nodes => nodes.map(el => {
      const {left:x, top:y, width:w, height:h} = el.getBoundingClientRect();
      const clear = [[x+2,y+2],[x+w-2,y+2],[x+2,y+h-2],[x+w-2,y+h-2]].every(
        ([a,b]) => el.contains(document.elementFromPoint(a,b)));
      return {x,y,w,h,clear};
    })""")
    assert len(boxes) == 16, boxes
    assert all(r["clear"] and min(r["w"], r["h"]) >= 200 for r in boxes), boxes
    return boxes


def advanced(first, last):
    return (last["time"] > first["time"] + 1 and
            last["frames"] > first["frames"] + 5)
