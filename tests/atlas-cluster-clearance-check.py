"""Check aircraft clearance against the visible Atlas pins, including small camera filters.

Use a Vite development server, recorded ADS-B scans and public Maryland
camera locations. Blank raster fixtures keep label pixels and the network out
of the measurement. This test makes no requests to camera or data providers.
"""
import base64
import json
import os
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

from browser_helpers import BASE, OUTPUT, launch

if urlsplit(BASE).hostname not in {"localhost", "127.0.0.1", "terminal.local"}:
    raise ValueError("Use the local Vite development server")
engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("cluster-clearance-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
harness = BASE + "/_local_camera_spacing"
tile = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
# Camera pairs surround one plane, and leave the other well clear of the cluster.
# Switching the active filter does not change the aircraft data or map position.
scenarios = [
    ("flight-replay", "789214", 7.75, [], [1, 0, 1]),
    ("flight-replay", "789214", 3.25,
     ["mdsha-7d015d1d00e10039004606363d235daa", "mdsha-0001ba0e00fa006d0054fa36c4235c0a"],
     [1, 0, 1, 0, 1]),
    ("rotorcraft-replay", "ab2854", 6.915,
     ["mdsha-faff984a00a000ab0050fa36c4235c0a", "mdsha-28011e3f016f00a8005dd336c4235c0a"],
     [1, 1, 0, 1, 0]),
]
setup = """async ([report, zoom, ids]) => {
  const {default: Refresh} = await import('/@react-refresh');
  Refresh.injectIntoGlobalHook(window);
  window.$RefreshReg$ = () => {};
  window.$RefreshSig$ = () => type => type;
  window.__vite_plugin_react_preamble_installed__ = true;
  const [{default:React}, dom, {default:WorldMap}, {publicCameras}] = await Promise.all([
    import('/node_modules/.vite/deps/react.js'), import('/node_modules/.vite/deps/react-dom_client.js'),
    import('/src/WorldMap.tsx'), import('/src/publicCameraDirectory.js')
  ]);
  const root = (dom.createRoot || dom.default.createRoot)(document.querySelector('main'));
  const cameras = ids.map(id => publicCameras.find(c => c.id === id));
  if (!cameras.every(Boolean)) throw Error('Check fixture locations');
  // Observe the real map in the test page. Keep all source updates, worker
  // clustering, layer placement and feature picking under MapLibre's control.
  const moduleUrl = await window.observedLibreModule();
  const lib = (await import(moduleUrl)).default;
  const proto = (lib.default || lib).Map.prototype;
  const original = proto.addSource;
  proto.addSource = function(id, ...args) {
    if (id === 'cameras') window.atlas = this;
    return original.call(this, id, ...args);
  };
  window.measurePins = () => {
    const features = atlas.queryRenderedFeatures({ layers: ['camera-clusters', 'live-camera-points'] });
    return [features.map(f => f.properties.point_count ?? 1),
            atlas.queryRenderedFeatures([360,260], {layers:['aircraft']}).map(f => f.properties.id)];
  };
  const idle = () => {};
  window.renderFilter = (n, held) => root.render(React.createElement(WorldMap, {
    selectedId: held?.id, selectedLocation: held,
    items: [report, ...cameras.slice(0,n)], fences: [], globe: false, basemap: "dark",
    initialView: { lon: report.lon, lat: report.lat, zoom, pitch: 0, bearing: 0 },
    countries: false, radar: false, measure: false,
    onMeasurement: idle, onManualPan: idle, onMove: idle, onCountry: idle, onReady: idle,
    onMapError: message => {throw Error(message)}, onContextLost: () => { throw Error('context lost') },
    onContextRestored: idle, onSelect: selected => window.picked = selected.id, onLocation: idle
  }));
  renderFilter(0);
}"""


def held_clearance(page, surface, flight_id, missing):
    # A selected report can leave the new scan and still have a visible
    # last-known ring. Both positions are from the same real airport scan.
    page.wait_for_function("id => measurePins()[1].includes(id)", arg=flight_id)
    states = [int(surface.get_attribute("data-visible-aircraft"))]
    page.evaluate("p => renderFilter(0,p)", missing)
    page.wait_for_function("""id => {
        if (!atlas.isSourceLoaded('selected')) return false;
        return atlas.queryRenderedFeatures({layers:['held-aircraft']}).some(f=>f.properties.id===id);
    }""", arg=missing["id"])
    d = page.evaluate("""p => {
      const at = atlas.project([p.lon,p.lat]);
      return Math.hypot(at.x-360, at.y-260);
    }""", missing)
    assert 20 < d < 32, d
    expect(surface).to_have_attribute("data-tracked-aircraft", "1")
    expect(surface).to_have_attribute("data-visible-aircraft", "0")
    page.wait_for_function("() => atlas.isSourceLoaded('aircraft') && !measurePins()[1].length")
    states.append(int(surface.get_attribute("data-visible-aircraft")))
    page.screenshot(path=out/"held-clearance.png", scale="css")
    page.evaluate("renderFilter(0)")
    page.wait_for_function("""id => atlas.isSourceLoaded('aircraft') && atlas.isSourceLoaded('selected') &&
        !atlas.queryRenderedFeatures({layers:['held-aircraft']}).length && measurePins()[1].includes(id)""",
        arg=flight_id)
    states.append(int(surface.get_attribute("data-visible-aircraft")))
    print(engine, "held-aircraft separation", round(d, 1), states, flush=True)
    return states


def run(page, fixture, flight_id, zoom, cameras, expected):
    libre_modules = []
    page.expose_function("observedLibreModule", lambda: libre_modules[0])

    def serve(route):
        url = route.request.url
        if urlsplit(url).netloc == urlsplit(BASE).netloc and urlsplit(url).path.endswith("/maplibre-gl.js"):
            libre_modules.append(url)
        if url == harness:
            route.fulfill(content_type="text/html", body="""<!doctype html><style>
              body{margin:0;background:#08151e}.world-map{width:100vw;height:100vh}</style><main></main>""")
        elif urlsplit(url).hostname == "server.arcgisonline.com":
            route.fulfill(content_type="image/png", body=tile, headers={"Access-Control-Allow-Origin": "*"})
        elif urlsplit(url).scheme in ("blob", "data") or urlsplit(url).netloc == urlsplit(BASE).netloc:
            route.continue_()
        else:
            errors.append(urlsplit(url).hostname or urlsplit(url).scheme)
            route.abort()

    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", serve)
    path = Path(__file__).parent / "fixtures" / (fixture + ".json")
    flights = json.loads(path.read_text())["flights"]
    when = datetime.fromisoformat(flights["updatedAt"].replace("Z", "+00:00"))
    report = next(x for x in flights["items"] if x["id"] == flight_id)
    page.clock.set_fixed_time(when + timedelta(seconds=2))
    page.goto(harness)
    page.evaluate(setup, [report, zoom, cameras])
    surface = page.locator(".world-map")
    expect(surface).to_have_attribute("data-tracked-aircraft", "1", timeout=30000)
    if not cameras:
        missing = next(x for x in flights["items"] if x["id"] == "ac0048")
        return held_clearance(page, surface, flight_id, missing)
    states = []
    for step, count in enumerate([0, 1, 2, 1, 2]):
        if step:
            page.evaluate("n => renderFilter(n)", count)
        expect(surface).to_have_attribute("data-camera-count", str(count), timeout=15000)
        page.wait_for_function("""n => {
            if (!window.atlas?.getLayer("aircraft") || !atlas.isSourceLoaded("cameras")) return false;
            const [pins] = measurePins();
            return n ? pins.length === 1 && pins[0] === n : !pins.length;
        }""", arg=count, timeout=15000)
        page.wait_for_function("""([id, visible]) => {
          if (!atlas.isSourceLoaded("aircraft")) return false;
          const [,hits] = measurePins();
          return visible ? hits.length === 1 && hits[0] === id : hits.length === 0;
        }""", arg=[flight_id, expected[step]], timeout=10000)
        expect(surface).to_have_attribute("data-visible-aircraft", str(expected[step]))
        states.append(int(surface.get_attribute("data-visible-aircraft")))
        page.screenshot(path=out/f"{flight_id}-{step}-{count}.png", scale="css")
        print(engine, flight_id, count, states[-1], page.evaluate("measurePins()"), errors[:1], flush=True)
    page.mouse.click(360, 260)
    if expected[-1]:
        page.wait_for_function("id => window.picked === id", arg=flight_id, timeout=5000)
    else:
        page.wait_for_function("start => atlas.getZoom() > start && !atlas.isMoving()", arg=zoom, timeout=12000)
        assert not page.evaluate("window.picked || false")
    return states


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    try:
        actual = []
        for case in scenarios:
            page = browser.new_page(viewport={"width": 720, "height": 520})
            try:
                actual.append(run(page, *case))
            except Exception:
                print(engine, errors[:5], page.evaluate("""() => {
                    const a = window.atlas, camera = a?.getSource("cameras");
                    return [typeof a, !!camera, camera && a.isSourceLoaded("cameras"),
                      camera && a.getLayer('aircraft') && measurePins(),
                      document.querySelector('.world-map')?.dataset.visibleAircraft];
                }"""), flush=True)
                page.screenshot(path=out/"failure.png", scale="css")
                raise
            finally:
                page.close()
        assert actual == [case[-1] for case in scenarios], actual
        assert not errors, errors
    finally:
        browser.close()
