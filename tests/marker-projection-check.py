"""Measure CPU time to project and cluster the real catalogue, with no external requests.

Use a local Vite dev server. The check compares IDs, grouping and subpixel
coordinates. Timings use paired blocks and stay informational on shared CPUs.
"""
import json
import os
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from browser_helpers import BASE, OUTPUT, launch

if urlsplit(BASE).hostname not in {"127.0.0.1", "localhost", "terminal.local"}:
    raise ValueError("Use the local Vite dev server")
engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("projection-" + engine)
out.mkdir(parents=True, exist_ok=True)
locations = [
    (-73.9, 40.7, 15000000), (-76.6, 39.2, 95000), (16, 62, 2850000),
    (121.5, 25.1, 1500000), (9.94, 59.8, 60000), (-105, 40, 2550000),
]
results = []
setup = """async () => {
  const C = Cesium, V = C.Cartesian3, M = C.Matrix4;
  const [{projectMarker, inFrontOfCamera, clusterCameras}, {publicCameras}, {cameraMarkers}] =
    await Promise.all([import('/src/globeVisibility.js'), import('/src/publicCameraDirectory.js'),
      import('/src/cameraSites.js')]);
  const sites = cameraMarkers(publicCameras).map(({lon, lat, id}) =>
    ({position: V.fromDegrees(lon, lat, 15), id}));
  const canvas = document.querySelector('canvas'), out = new C.Cartesian2();
  const unit = v => V.normalize(v, v);
  window.measure = ([lon, lat, altitude]) => {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const eye = V.fromDegrees(lon, lat, altitude);
    const direction = unit(V.subtract(V.fromDegrees(lon, lat), eye, new V()));
    const east = unit(V.cross(direction, V.UNIT_Z, new V()));
    const up = unit(V.cross(east, direction, new V()));
    const camera = {
      viewMatrix: M.computeView(eye, direction, up, east, new M()),
      frustum: new C.PerspectiveFrustum({fov: 1.04, aspectRatio: width/height}),
    };
    const scene = {canvas, frameState: {mode: C.SceneMode.SCENE3D}, camera};
    const occluder = new C.EllipsoidalOccluder(C.Ellipsoid.WGS84, eye);
    const matrix = new M();

    function pass(batch) {
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (batch) M.multiply(camera.frustum.projectionMatrix, camera.viewMatrix, matrix);
      const points = [];
      for (const {position, id} of sites) {
        if (!occluder.isPointVisible(position)) continue;
        let point;
        if (batch) point = projectMarker(matrix, position, width, height, out);
        else {
          if (!canvas.clientWidth || !canvas.clientHeight || !inFrontOfCamera(position, eye, direction)) continue;
          point = C.SceneTransforms.worldToWindowCoordinates(scene, position, out);
        }
        if (point && point.x >= -20 && point.x < width + 20 && point.y >= -20 && point.y < height + 20)
          points.push({id, x: point.x, y: point.y});
      }
      return {points, groups: Array.from(clusterCameras(points, width <= 700 ? 48 : 40))};
    }

    const before = pass(false), after = pass(true);
    if (!before.points.length || before.points.length !== after.points.length ||
        JSON.stringify(before.groups) !== JSON.stringify(after.groups)) throw Error("Cluster mismatch");
    let maxDelta = 0;
    before.points.forEach(({id, x, y}, i) => {
      const actual = after.points[i];
      const delta = Math.hypot(x - actual.x, y - actual.y);
      if (id !== actual.id || !(delta < 1e-5)) throw Error("Location mismatch for " + id);
      maxDelta = Math.max(maxDelta, delta);
    });
    const samples = [[], []];
    for (let block = 0; block < 16; block++) {
      for (const method of (block % 2 ? [0, 1] : [1, 0])) {
        const start = performance.now();
        for (let i = 0; i < 10; i++) {
          if (pass(method).groups.length !== before.groups.length) throw Error("Unstable clusters");
        }
        if (block >= 3) samples[method].push((performance.now() - start) / 10);
      }
    }
    const [cesiumMs, batchMs] = samples.map(list => list.slice().sort((a, b) => a - b)[6]);
    return {width, height, lon, lat, altitude, total: sites.length, visible: before.points.length,
            groups: before.groups.length, maxDelta, cesiumMs, batchMs, samples};
  };
}"""

with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        page = browser.new_page()
        harness = BASE + "/__projection"
        page.route(harness, lambda route: route.fulfill(content_type="text/html",
                   body='<!doctype html><body style="margin:0"><canvas></canvas></body>'))
        page.goto(harness)
        page.add_script_tag(url=BASE + "/cesium/Cesium.js")
        page.evaluate(setup)
        for width, height in [(1280, 860), (390, 844)]:
            page.set_viewport_size({"width": width, "height": height})
            page.evaluate("([w,h])=>{const el=document.querySelector('canvas'); el.width=w; el.height=h;}",
                          [width, height])
            for location in locations:
                row = page.evaluate("loc => measure(loc)", location)
                results.append(row)
                assert row["total"] > 4000 and row["groups"] > 0, row
                print(engine, width, location, row["visible"], "sites", row["groups"], "markers",
                      f"Cesium {row['cesiumMs']:.2f} ms, batched {row['batchMs']:.2f} ms")
    finally:
        browser.close()
        (out / "measurements.json").write_text(json.dumps(results, indent=2))
