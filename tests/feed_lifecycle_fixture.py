"""Controlled feed-lifecycle fixture shared by the Atlas and 3D tests.

The browser's /api/ fetch is replaced with a labelled fixture that never
leaves the page. Sources are synthesized for the tests only and are not real
traffic. Times are attached in the page from the browser clock.
"""
import json
import math

SOURCE = "Controlled feed-lifecycle fixture"
NY = {"lat": 40.7, "lon": -74.0}
LONDON = {"lat": 51.5, "lon": -0.12}
NOWHERE = "https://example.invalid/controlled"


def iso(ms):
    from datetime import datetime, timezone
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def aircraft(id_, title, lat, lon, speed, track, heading, heading_source, ground=False):
    return {
        "kind": "flights", "id": id_, "title": title, "lat": lat, "lon": lon,
        "description": title, "url": NOWHERE, "source": SOURCE,
        "details": {
            "registration": title, "callsign": title, "aircraftType": "B738",
            "altitude": "ground" if ground else 31000,
            "altitudeSource": None if ground else "barometric",
            "speed": speed, "heading": heading, "headingSource": heading_source,
            "track": track, "magneticHeading": None, "verticalRate": 0,
            "verticalRateSource": "barometric", "squawk": None, "emergency": None,
            "category": "A3", "military": False, "seenSeconds": 1, "hex": id_,
            "provider": "controlled", "attribution": "Controlled fixture, not real traffic",
        },
    }


# Fixed positions only. Times are attached in the page from the browser clock.
PLANES = {
    "ny": [
        [aircraft("a101", "CTL101", 40.74, -73.98, 420, 90, 90, "track"), 1000],
        [aircraft("a102", "CTL102", 40.66, -74.06, 300, 180, 180, "track"), 1200],
    ],
    "london": [
        [aircraft("b201", "CTL201", 51.54, -0.10, 420, 90, 90, "track"), 1000],
        [aircraft("b202", "CTL202", 51.46, -0.16, 300, 180, 180, "track"), 1200],
    ],
    "stationary": [
        [aircraft("c301", "CTL301", 40.72, -73.97, 0, None, 39.38, "true", ground=True), 1000],
        [aircraft("c302", "CTL302", 40.68, -74.03, 0, None, None, None, ground=True), 800],
    ],
}
PLANE = {row[0]["id"]: row[0] for rows in PLANES.values() for row in rows}

PAGE_SCRIPT = """(payload) => {
  const data = payload;
  const cfg = window.__feedConfig || {};
  const ctl = window.feedCtl = {
    log: [], aborted: [], slowNY: !!cfg.slowNY, nyHeld: false, outage: false,
    groundMode: !!cfg.groundMode, pinLondon: !!cfg.pinLondon, hidden: false,
    snapshots: {}, revision: 0,
  };
  let releaseNY;
  ctl.nyPromise = new Promise(resolve => { releaseNY = resolve; });
  ctl.releaseNY = () => { ctl.nyHeld = false; releaseNY(); };
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => ctl.hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ctl.hidden ? 'hidden' : 'visible' });
  ctl.change = value => { ctl.hidden = value; document.dispatchEvent(new Event('visibilitychange')); };

  function make(region, snapshotAt, fresh) {
    const rows = data.planes[region];
    const at = snapshotAt ?? (Date.now() - 1000);
    // A pinned snapshot keeps the original source timestamps.
    const items = rows.map(([item, offset]) => ({
      ...item,
      time: new Date(at - offset).toISOString(),
      details: { ...item.details },
    }));
    return { at, items };
  }
  function response(entry, region, center, snapshotAt, fresh) {
    const snap = make(region, snapshotAt, fresh);
    // A deliberately late reply belongs to the request that started it.
    entry.snapshotAt = snap.at;
    return Response.json({
      items: snap.items, source: data.source, sourceUrl: data.sourceUrl,
      updatedAt: new Date().toISOString(), status: 'live', center,
      providerUpdatedAt: new Date().toISOString(),
      coverage: 'Controlled test, no provider requests', note: 'Controlled fixture',
    });
  }

  const native = window.fetch.bind(window);
  window.fetch = async function(input, init) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return native(input, init);
    const kind = url.searchParams.get('kind');
    if (kind !== 'flights') {
      return Response.json({ items: [], status: 'available', source: data.source,
        updatedAt: new Date().toISOString() });
    }
    const lat = Number(url.searchParams.get('lat')), lon = Number(url.searchParams.get('lon'));
    const entry = { id: ctl.log.length + 1, lat, lon, at: Date.now() };
    ctl.log.push(entry);
    const signal = init && init.signal;
    const isNY = Math.abs(lat - 40.7) < 0.01 && Math.abs(lon + 74) < 0.01;
    const isLondon = Math.abs(lat - 51.5) < 0.01 && Math.abs(lon + 0.12) < 0.01;
    if (isNY && ctl.slowNY && !ctl.nyHeld) {
      ctl.nyHeld = true;
      signal?.addEventListener('abort', () => ctl.aborted.push(entry.id));
      await ctl.nyPromise;
      entry.releasedAt = Date.now();
      return response(entry, 'ny', { lat, lon }, null, true);
    }
    if (ctl.outage) {
      return Response.json({ status: 'unavailable', items: [], source: data.source,
        updatedAt: new Date().toISOString(), center: { lat, lon },
        error: 'Controlled refresh failure' }, { status: 503 });
    }
    if (isLondon) {
      const prior = ctl.snapshots.london;
      const snapshotAt = ctl.pinLondon && prior ? prior : null;
      const snap = make('london', snapshotAt, true);
      ctl.snapshots.london = snap.at;
      return response(entry, 'london', { lat, lon }, snap.at, true);
    }
    if (ctl.groundMode) {
      const snap = make('stationary', null, true);
      return response(entry, 'stationary', { lat, lon }, snap.at, true);
    }
    const snap = make('ny', null, true);
    return response(entry, 'ny', { lat, lon }, snap.at, true);
  };
}"""

payload = {"planes": PLANES, "source": SOURCE, "sourceUrl": NOWHERE}


def init_script(config=None):
    prefix = "window.__feedConfig = " + json.dumps(config or {}) + ";"
    return prefix + "(" + PAGE_SCRIPT + ")(" + json.dumps(payload) + ");"


def expected_destination(lat, lon, speed_knots, course, duration_ms):
    """Match src/motion.js destination() for a frozen estimate horizon."""
    radius = 6371.0088
    distance_km = speed_knots * (duration_ms / 3600000) * 1.852
    delta = distance_km / radius
    phi, lam = math.radians(lat), math.radians(lon)
    bearing = math.radians(course)
    phi2 = math.asin(max(-1, min(1, math.sin(phi) * math.cos(delta) +
                                   math.cos(phi) * math.sin(delta) * math.cos(bearing))))
    lam2 = lam + math.atan2(math.sin(bearing) * math.sin(delta) * math.cos(phi),
                            math.cos(delta) - math.sin(phi) * math.sin(phi2))
    lon2 = ((((math.degrees(lam2) + 180) % 360) + 360) % 360) - 180
    return math.degrees(phi2), lon2
