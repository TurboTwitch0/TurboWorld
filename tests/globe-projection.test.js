import assert from "node:assert/strict";
import test from "node:test";
import { projectMarker, inFrontOfCamera } from "../src/globeVisibility.js";

test("batched markers agree with Cesium for oblique, shifted, polar and date-line views", async () => {
  const { Cartesian2, Cartesian3: V, Matrix4: M, PerspectiveFrustum, SceneMode, SceneTransforms } =
    await import("cesium");
  const out = new Cartesian2();
  const expected = new Cartesian2();
  const unit = v => V.normalize(v, v);
  for (const [width, height, lon, lat, altitude, tilt, offset] of [
    [390, 844, -74, 40.7, 2400000, 0, 0],
    [3840, 2160, 179.98, -17.3, 60000, 0.85, 0.2],
    [320, 568, 12, 89.999, 950000, 0.7, -0.1],
    [844, 390, -21.9, 64.14, 410, 1.2, 0.12],
    [1280, 860, 0, -89.999, 21500000, 0, 0],
  ]) {
    const eye = V.fromDegrees(lon, lat, altitude);
    const down = unit(V.subtract(V.fromDegrees(lon, lat), eye, new V()));
    const east = unit(V.cross(down, V.UNIT_Z, new V()));
    const north = unit(V.cross(east, down, new V()));
    const direction = V.add(V.multiplyByScalar(north, Math.sin(tilt), new V()),
      V.multiplyByScalar(down, Math.cos(tilt), new V()), new V());
    const up = unit(V.cross(east, direction, new V()));
    const camera = {
      viewMatrix: M.computeView(eye, direction, up, east, new M()),
      frustum: new PerspectiveFrustum({ fov: 1.04, aspectRatio: width / height, yOffset: offset }),
    };
    const matrix = M.multiply(camera.frustum.projectionMatrix, camera.viewMatrix, new M());
    const canvas = { clientWidth: width, clientHeight: height };
    const scene = { frameState: { mode: SceneMode.SCENE3D }, canvas, camera };
    for (const distance of [-1, 0, 0.5, 1.25, 20, 450, altitude, altitude * 2]) {
      for (const side of [-1.1, -0.18, 0, 0.22, 0.9]) {
        const p = V.add(eye, V.multiplyByScalar(direction, distance, new V()), new V());
        V.add(p, V.multiplyByScalar(east, side * distance, new V()), p);
        V.add(p, V.multiplyByScalar(up, -side * distance * 0.6, new V()), p);
        const reference = inFrontOfCamera(p, eye, direction)
          ? SceneTransforms.worldToWindowCoordinates(scene, p, expected) : undefined;
        const actual = projectMarker(matrix, p, width, height, out);
        if (!reference) assert.equal(actual, undefined);
        else {
          assert.equal(actual, out);
          assert.ok(Cartesian2.distance(reference, actual) < 0.00001, String(reference) + " vs " + actual);
        }
      }
    }
    assert.equal(projectMarker(matrix, new V(Infinity, 0, NaN), width, height, out), undefined);
  }
});
