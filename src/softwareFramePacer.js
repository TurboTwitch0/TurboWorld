/**
 * A CPU-backed WebGL queue can get several frames behind. The next texture
 * upload or shader query then blocks input until every old frame is drawn.
 * Keep Cesium in charge of resizing, clock ticks and request-render. Yield
 * when a draw is still pending or the compositor has just stalled.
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
  let yieldUntil = -Infinity;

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
    const now = host.performance.now();
    const elapsed = now - started;
    // Never wait synchronously. A broken fence must not freeze navigation.
    const maxWait = started <= interactiveUntil ? 200 : 2500;
    // On software GL, presenting the canvas can synchronously block the
    // main thread long after the fence signals. Leave a browser frame for
    // input, timers and fetch callbacks between slow draws, then return to
    // normal throughput. A new gesture still takes priority immediately.
    const idleDraw = !paused && started > interactiveUntil;
    if (idleDraw && elapsed >= 120 && elapsed < maxWait) yieldUntil = now + 1150;
    if (elapsed < maxWait && ((idleDraw && started < yieldUntil) ||
        gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED ||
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
