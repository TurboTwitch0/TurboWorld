/**
 * A CPU-backed WebGL queue can get several frames behind. The next texture
 * upload or shader query then blocks input until every old frame is drawn.
 * Only pause Cesium if the last draw is still pending on the next animation
 * frame. Keep Cesium in charge of resizing, clock ticks and request-render.
 *
 * @param {import("cesium").Viewer} viewer
 * @param {WebGL2RenderingContext} gl
 * @param {Window} host
 */
export function softwareFramePacer(viewer, gl, host = window) {
  let sync = null;
  let callback;
  let started = 0;
  let paused = false;
  let lastInput = -Infinity;
  let interactiveUntil = -Infinity;

  // Cesium consumes wheel/drag events and advances zoom steps on its render
  // loop. A pending map draw mustn't hold a new gesture for the entire
  // stalled-driver timeout. Only shorten waits at the start of an interaction.
  // Wheel bursts and key repeat cannot keep extending the priority window.
  function interact() {
    const now = host.performance.now();
    if (now - lastInput >= 750) interactiveUntil = now + 360;
    lastInput = now;
  }

  function cancel() {
    if (callback !== undefined) host.cancelAnimationFrame(callback);
    if (sync && !gl.isContextLost()) gl.deleteSync(sync);
    callback = undefined;
    sync = null;
    paused = false;
  }

  function check() {
    callback = undefined;
    if (!sync || host.document.hidden || viewer.isDestroyed() || gl.isContextLost()) {
      cancel();
      return;
    }
    const elapsed = host.performance.now() - started;
    // Never wait synchronously. A broken fence must not freeze navigation.
    const maxWait = started <= interactiveUntil ? 200 : 2500;
    if (elapsed < maxWait && (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED ||
        (paused && viewer.targetFrameRate && elapsed < 1000 / viewer.targetFrameRate))) {
      viewer.useDefaultRenderLoop = false;
      paused = true;
      callback = host.requestAnimationFrame(check);
      return;
    }
    const resume = paused;
    cancel();
    if (resume) viewer.useDefaultRenderLoop = true;
  }

  function submitted() {
    if (sync || !viewer.useDefaultRenderLoop || gl.isContextLost()) return;
    sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    started = host.performance.now();
    callback = host.requestAnimationFrame(check);
  }

  return { submitted, interact, cancel };
}
