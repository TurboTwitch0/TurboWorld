import test from "node:test";
import assert from "node:assert/strict";
import { softwareFramePacer } from "../src/softwareFramePacer.js";

function harness() {
  let time = 0, pending, id = 0;
  const viewer = { useDefaultRenderLoop: true, targetFrameRate: 15, isDestroyed: () => false };
  const host = {
    document: { hidden: false },
    performance: { now: () => time },
    requestAnimationFrame(fn) {
      assert.equal(pending, undefined);
      pending = fn;
      return ++id;
    },
    cancelAnimationFrame(handle) {
      assert.equal(handle, id);
      pending = undefined;
    },
  };
  const token = {};
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, TIMEOUT_EXPIRED: 2,
    status: 2, created: 0, deleted: 0, flushed: 0,
    isContextLost: () => false,
    fenceSync(condition, flags) {
      assert.deepEqual([condition, flags], [1, 0]);
      this.created++;
      return token;
    },
    deleteSync(sync) { assert.equal(sync, token); this.deleted++; },
    flush() { this.flushed++; },
    clientWaitSync(sync, flags, timeout) {
      assert.equal(sync, token);
      assert.deepEqual([flags, timeout], [0, 0]);
      return this.status;
    },
  };
  function tick(ms) {
    time += ms;
    const check = pending;
    pending = undefined;
    check?.();
  }
  return { viewer, host, gl, tick, pacer: softwareFramePacer(viewer, gl, host) };
}

test("software draws keep at most one fence and resume at the target cadence", () => {
  const { viewer, gl, tick, pacer } = harness();
  pacer.submitted();
  pacer.submitted();
  assert.deepEqual([gl.created, gl.flushed], [1, 1]);
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, false);
  gl.status = 3;
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, false);
  tick(36);
  assert.equal(viewer.useDefaultRenderLoop, true);
  assert.equal(gl.deleted, 1);
  // An immediately finished draw leaves Cesium's normal loop running.
  pacer.submitted();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  assert.equal(gl.deleted, 2);
});

test("a slow presentation makes room for browser work even when its fence already signaled", () => {
  const { viewer, gl, tick, pacer } = harness();
  gl.status = 3;
  pacer.submitted();
  tick(155);
  assert.equal(viewer.useDefaultRenderLoop, false);
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  pacer.submitted();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, false);
  tick(54);
  assert.equal(viewer.useDefaultRenderLoop, true);
  tick(1200);
  pacer.submitted();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  assert.equal(gl.deleted, 3);
});

test("a new interaction interrupts the software presentation delay", () => {
  const { viewer, gl, tick, pacer } = harness();
  gl.status = 3;
  pacer.submitted();
  tick(200);
  assert.equal(viewer.useDefaultRenderLoop, false);
  pacer.interact();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  pacer.submitted();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  assert.equal(gl.deleted, 2);
});

test("software frame checks cannot wake a hidden, destroyed or stopped globe", () => {
  for (const reason of ["hidden", "destroyed", "stopped", "lost"]) {
    const { viewer, gl, host, tick, pacer } = harness();
    pacer.submitted();
    tick(80);
    if (reason === "hidden") host.document.hidden = true;
    if (reason === "destroyed") viewer.isDestroyed = () => true;
    if (reason === "stopped") pacer.cancel();
    if (reason === "lost") gl.isContextLost = () => true;
    gl.status = 3;
    tick(80);
    pacer.cancel();
    assert.equal(viewer.useDefaultRenderLoop, false, reason);
    assert.equal(gl.deleted, reason === "lost" ? 0 : 1, reason);
  }
});

test("missing, failed or unresponsive driver fences cannot stop navigation", () => {
  const { viewer, gl, tick, pacer } = harness();
  pacer.submitted();
  tick(82);
  tick(2500);
  assert.equal(viewer.useDefaultRenderLoop, true);
  gl.status = 4;
  pacer.submitted();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  gl.fenceSync = () => null;
  pacer.submitted();
  assert.equal(gl.flushed, 2);
  assert.equal(gl.deleted, 2);
  assert.equal(viewer.useDefaultRenderLoop, true);
});

test("a new gesture bounds even an already pending frame, continuous input cannot defeat pacing", () => {
  const { viewer, gl, tick, pacer } = harness();
  pacer.submitted();
  tick(300);
  assert.equal(viewer.useDefaultRenderLoop, false);
  pacer.interact();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  assert.equal(gl.deleted, 1);
  // The input's next draw normally finishes, but a stalled one must also
  // let the 260 ms zoom animation advance.
  pacer.submitted();
  tick(100);
  assert.equal(viewer.useDefaultRenderLoop, false);
  pacer.interact();
  tick(100);
  assert.equal(viewer.useDefaultRenderLoop, true);
  tick(200);
  pacer.submitted();
  for (let i = 0; i < 12; i++) {
    pacer.interact();
    tick(100);
    assert.equal(viewer.useDefaultRenderLoop, false);
  }
  tick(800);
  pacer.interact();
  tick(16);
  assert.equal(viewer.useDefaultRenderLoop, true);
  assert.equal(gl.deleted, 3);
});
