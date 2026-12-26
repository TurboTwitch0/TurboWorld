import * as Cesium from "cesium";

export function pickMapCenter(viewer: Cesium.Viewer) {
  const { camera, scene } = viewer;
  if (!scene.canvas.clientWidth || !scene.canvas.clientHeight) return;
  const center = new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
  const ray = camera.getPickRay(center);
  return ray && (scene.globe.pick(ray, scene) ?? camera.pickEllipsoid(center, scene.globe.ellipsoid));
}

type Step = { started: number; from: number; last: number; to: number } & (
  { kind: "zoom" } |
  { kind: "pan"; horizontal: boolean; axis: Cesium.Cartesian3; height: number }
);

/** Button and keyboard steps share the viewer's existing clock. Cesium still
 * owns drag, wheel and pinch, any of which can take over immediately. */
export function globeNavigation(viewer: Cesium.Viewer, free: () => boolean, reduced: MediaQueryList) {
  const { camera, scene, canvas } = viewer;
  let step: Step | undefined;

  function range() {
    const target = pickMapCenter(viewer);
    return target ? Cesium.Cartesian3.distance(camera.positionWC, target)
      : Math.max(0, camera.positionCartographic.height);
  }

  function cancel() {
    step = undefined;
  }

  function tick() {
    if (!step) return;
    if (!free()) return cancel();
    const progress = reduced.matches ? 1 : Math.min(1, (performance.now() - step.started) / 260);
    const eased = 1 - (1 - progress) ** 3;
    if (step.kind === "zoom") {
      const distance = step.from * (step.to / step.from) ** eased;
      camera.moveForward(step.last - distance);
      step.last = distance;
    } else {
      const angle = step.to * eased;
      camera.rotate(step.axis, angle - step.last);
      step.last = angle;
      // A rigid rotation keeps geocentric radius constant. Correct for the
      // ellipsoid so north/south pans don't also change altitude.
      const { longitude, latitude } = camera.positionCartographic;
      Cesium.Cartesian3.fromRadians(longitude, latitude, step.height, scene.globe.ellipsoid, camera.position);
    }
    if (progress === 1) cancel();
    scene.requestRender();
  }

  function start(next: Step) {
    camera.cancelFlight();
    step = next;
    if (reduced.matches) tick();
    else scene.requestRender();
  }

  function zoomBy(factor: number) {
    if (!free() || !Number.isFinite(factor) || factor <= 0 || factor === 1) return;
    const from = range();
    if (!Number.isFinite(from) || from <= 0) return;
    const { minimumZoomDistance, maximumZoomDistance } = scene.screenSpaceCameraController;
    const to = Cesium.Math.clamp((step?.kind === "zoom" ? step.to : from) / factor,
      Math.min(from, minimumZoomDistance), Math.max(from, maximumZoomDistance));
    start({ kind: "zoom", from, last: from, to, started: performance.now() });
  }

  function pan(key: string) {
    const horizontal = key === "ArrowLeft" || key === "ArrowRight";
    const sign = key === "ArrowUp" || key === "ArrowLeft" ? 1 : -1;
    const V = Cesium.Cartesian3;
    // Use screen right even when north is rotated away from screen up.
    const axis = horizontal ? V.cross(camera.position, camera.right, new V()) : V.clone(camera.right);
    const height = camera.positionCartographic.height;
    const distance = range();
    if (!Number.isFinite(distance + height) || distance <= 0 || !(V.magnitudeSquared(axis) > 1e-8)) return;
    const pending = step?.kind === "pan" && horizontal === step.horizontal ? step.to - step.last : 0;
    // Scale pans down to street level and bound key repeat on slow frames.
    const angle = sign * Math.min(0.16, distance * 0.16 / scene.globe.ellipsoid.maximumRadius);
    const to = Cesium.Math.clamp(angle + pending, -3 * Math.abs(angle), 3 * Math.abs(angle));
    start({ kind: "pan", horizontal, axis: V.normalize(axis, axis), height,
      from: 0, last: 0, to, started: performance.now() });
  }

  function keydown(event: KeyboardEvent) {
    if (!free() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") zoomBy(1.5);
    else if (event.key === "-" || event.key === "_") zoomBy(1 / 1.5);
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) pan(event.key);
    else return;
    event.preventDefault();
  }

  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "3D globe. In Free view use arrow keys to pan and plus or minus to zoom.");
  canvas.addEventListener("keydown", keydown);
  canvas.addEventListener("wheel", cancel, { passive: true });
  canvas.addEventListener("pointerdown", cancel);
  return {
    cancel, tick, zoomBy,
    dispose() {
      cancel();
      canvas.removeEventListener("keydown", keydown);
      canvas.removeEventListener("wheel", cancel);
      canvas.removeEventListener("pointerdown", cancel);
    },
  };
}
