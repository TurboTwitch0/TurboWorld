import test from "node:test";
import assert from "node:assert/strict";
import { chartReader } from "../src/chartReader.js";
import { chartNotice, chartSignal } from "../src/chartSignal.js";

// Generated colour bars only. A scrolling logo must be detectable at the
// edge of the frame, without storing or matching a specific operator image.
function pattern(shift = 0, omit = "") {
  const pixels = new Uint8ClampedArray(64 * 40 * 4);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 64; x++) {
      const column = (x + shift) % 64;
      let rgb = [249, 250, 248];
      if (y >= 10 && y < 19 && column < 25 && omit !== "blue") rgb = [19, 37, 229];
      if (y >= 12 && y < 20 && column >= 27 && column < 48 && omit !== "orange") rgb = [222, 133, 28];
      if (y >= 26 && y < 28 && column < 40 && omit !== "text") rgb = [33, 33, 33];
      if (y >= 33 && omit === "band") rgb = [118, 122, 132];
      pixels.set([...rgb, 255], (y * 64 + x) * 4);
    }
  }
  return pixels;
}

test("Maryland outage detection follows a horizontally scrolling pattern", () => {
  for (let i = 0; i < 64; i++) assert.equal(chartNotice(pattern(i)), true);
});

test("blank, dark, incomplete and partial matches are not traffic outage notices", () => {
  for (const key of ["blue", "orange", "text", "band"]) assert.equal(chartNotice(pattern(27, key)), false);
  assert.equal(chartNotice(pattern().fill(255)), false);
  assert.equal(chartNotice(pattern().fill(0)), false);
  assert.equal(chartNotice(pattern().slice(0, -4)), false);
});

// Two tiles must never share a decision. Do not retain a frame when a
// tile closes, the transfer fails or the worker replies too late.
function fixture(t, options = {}) {
  const workers = [], video = {}, calls = [];
  class Worker {
    sent = [];
    stopped = 0;
    constructor() { workers.push(this); }
    terminate() { this.stopped++; }
    postMessage({ id, frame }, transfer) {
      if (options.failure) throw new DOMException("Skipped", options.failure);
      assert.deepEqual(transfer, [frame]);
      this.sent.push(id);
      frame.close(); // Emulate ownership transfer.
    }
    reply(id, result) { this.onmessage({ data: { id, result } }); }
  }
  const context = {
    drawImage(source) { assert.equal(source, video); calls.push("element"); },
    getImageData() {
      if (options.tainted) throw new DOMException("Denied", "SecurityError");
      return { data: options.pixels?.() ?? pattern() };
    },
    clearRect() { calls.push("clear"); },
  };
  const globals = {
    document: { createElement: () => ({ getContext: () => context }) },
    Worker, OffscreenCanvas: class {},
    VideoFrame: options.nativeOnly ? undefined : class {
      constructor(source) { assert.equal(source, video); calls.push("open"); }
      close() { calls.push("close"); }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  function tile() {
    const reader = chartReader();
    t.after(() => reader?.dispose());
    return { read: chartSignal(video, reader), dispose: () => reader?.dispose() };
  }
  return { workers, calls, tile };
}

test("empty canvas reads cannot confirm the picture or preserve an earlier verdict", t => {
  const dark = new Uint8ClampedArray(64 * 40 * 4);
  const blank = dark.slice();
  for (let i = 3; i < dark.length; i += 4) dark[i] = 255;
  const hole = dark.slice();
  hole[4 * 504 + 3] = 0;
  let pixels = blank;
  const { tile, calls } = fixture(t, { nativeOnly: true, pixels: () => pixels });
  const frame = tile();
  frame.read(0);
  assert.notEqual(frame.read(1000), "clear"); // A no-op draw is still transparent.
  pixels = dark;
  assert.equal(frame.read(2000), "checking");
  assert.equal(frame.read(3000), "clear"); // A genuine night scene can be black.
  pixels = hole;
  assert.notEqual(frame.read(7000), "clear");
  pixels = dark;
  assert.equal(frame.read(8000), "checking");
  pixels = dark.slice(0, -4);
  assert.notEqual(frame.read(9000), "clear");
  pixels = pattern();
  assert.equal(frame.read(10000), "checking");
  assert.equal(frame.read(11000), "notice");
  assert.deepEqual(calls, Array(9).fill(["element", "clear"]).flat());
});

test("a worker with no pixels discards the previous vote and can sample again", t => {
  const { tile, workers } = fixture(t);
  const a = tile(), [thread] = workers;
  for (const [i, verdict] of [false, "missing", false, false].entries()) {
    a.read(performance.now() + 1000);
    assert.equal(thread.sent.length, i + 1);
    thread.reply(thread.sent[i], verdict);
    assert.equal(a.read() === "clear", i === 3);
  }
  assert.equal(thread.stopped, 0);
  a.dispose();
  assert.equal(thread.stopped, 1);
});

test("one worker isolates traffic checks and accepts only two matching pictures per camera", t => {
  const { tile, workers, calls } = fixture(t);
  const a = tile(), b = tile();
  assert.equal(workers.length, 1);
  const [thread] = workers;
  assert.equal(a.read(), "checking");
  assert.equal(b.read(), "checking");
  assert.equal(a.read(), "checking");
  assert.equal(thread.sent.length, 2);
  thread.reply(thread.sent[1], true);
  thread.reply(thread.sent[0], false);
  assert.equal(a.read(), "checking");
  assert.equal(b.read(), "checking");
  const then = performance.now() + 600;
  a.read(then);
  b.read(then);
  thread.reply(thread.sent[2], false);
  thread.reply(thread.sent[3], true);
  assert.equal(a.read(), "clear");
  assert.equal(b.read(), "notice");
  assert.deepEqual(calls, Array(4).fill(["open", "close"]).flat());
  a.dispose();
  a.dispose();
  assert.equal(thread.stopped, 0);
  b.dispose();
  assert.equal(thread.stopped, 1);
});

test("a disconnected tile ignores late replies and cannot leave a worker behind", t => {
  const { tile, workers } = fixture(t);
  const a = tile(), b = tile(), [thread] = workers;
  a.read();
  b.read();
  a.dispose();
  thread.reply(thread.sent[0], false);
  assert.equal(b.read(), "checking");
  thread.onerror();
  assert.equal(b.read(), "checking");
  assert.equal(thread.stopped, 1);
  b.dispose();
  assert.equal(thread.stopped, 1);
});

test("busy traffic inspection cannot accumulate frames or extend a live verdict", t => {
  const { tile, workers } = fixture(t);
  const a = tile(), [thread] = workers;
  a.read();
  thread.reply(thread.sent[0], false);
  a.read(performance.now()+501);
  thread.reply(thread.sent[1], false);
  assert.equal(a.read(), "clear");
  const next = performance.now()+4001;
  a.read(next);
  assert.notEqual(a.read(next+2000), "clear");
  assert.equal(a.read(next+4100), "unchecked");
  assert.equal(thread.sent.length, 3);
  assert.equal(thread.stopped, 1);
  thread.reply(thread.sent[2], false);
  assert.equal(a.read(next+4200), "checking");
});

test("a browser without VideoFrame still checks both pictures", t => {
  const { tile, workers, calls } = fixture(t, { nativeOnly: true });
  const a = tile();
  assert.equal(a.read(0), "checking");
  assert.equal(a.read(500), "notice");
  assert.deepEqual(calls, ["element", "clear", "element", "clear"]);
  assert.equal(workers.length, 0);
});

test("an unsupported transfer closes its frame and falls back once", t => {
  const { tile, workers, calls } = fixture(t, { failure: "DataCloneError" });
  const a = tile();
  assert.equal(a.read(0), "checking");
  assert.equal(a.read(500), "notice");
  assert.deepEqual(calls, ["open", "close", "element", "clear", "element", "clear"]);
  assert.equal(workers[0].stopped, 1);
});

test("a blocked transfer never reads from the video element", t => {
  const { tile, calls } = fixture(t, { failure: "SecurityError" });
  const a = tile();
  assert.equal(a.read(0), "unchecked");
  assert.equal(a.read(60_000), "unchecked");
  assert.deepEqual(calls, ["open", "close"]);
});

test("a blocked canvas read clears once and stays unchecked", t => {
  const { tile, calls } = fixture(t, { nativeOnly: true, tainted: true });
  const a = tile();
  assert.equal(a.read(0), "unchecked");
  assert.equal(a.read(60_000), "unchecked");
  assert.deepEqual(calls, ["element", "clear"]);
});
