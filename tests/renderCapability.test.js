import { test } from "node:test";
import assert from "node:assert/strict";
import { frameTiming, rendererKind, rendererInfo } from "../src/renderCapability.js";

test("masked or blocked graphics diagnostics do not imply a hardware GPU", () => {
  for (const name of ["", null, undefined, "Apple GPU", "WebKit WebGL", "Generic Renderer", "ANGLE (Apple, Apple GPU, Metal)"])
    assert.equal(rendererKind(name), "unidentified");
  assert.equal(rendererInfo(null).kind, "unidentified");
  const blocked = { getExtension() { throw new Error("Privacy restriction"); } };
  assert.equal(rendererInfo(blocked).kind, "unidentified");
});

test("software backends have priority over vendor text on both maps", () => {
  for (const name of ["Mesa llvmpipe", "ANGLE (SwiftShader Device)", "softpipe", "WARP",
    "Microsoft Basic Render Driver", "NVIDIA software rasterizer", "lavapipe", "swrast"])
    assert.equal(rendererKind(name), "software", name);
  for (const name of ["ANGLE Metal Renderer: Apple M2", "Adreno 630", "Mali-G78", "Intel Iris Xe Graphics", "NVIDIA RTX 4060", "AMD Radeon RX 7800"])
    assert.equal(rendererKind(name), "hardware", name);
  const gl = { RENDERER: 1, getExtension: () => null, getParameter: id => id === 1 ? "llvmpipe" : null };
  assert.deepEqual(rendererInfo(gl), { name: "llvmpipe", kind: "software" });
  gl.getExtension = () => ({ UNMASKED_RENDERER_WEBGL: 2 });
  gl.getParameter = id => id === 2 ? "Apple A17 Pro" : "WebKit WebGL";
  assert.equal(rendererInfo(gl).kind, "hardware");
});

test("motion checks use measured intervals and reject instant or invalid samples", () => {
  for (const times of [[], [10], [3, 1004], [0, 1, 1, 1100], [0, 1, NaN], [0, 33, 66]])
    assert.equal(frameTiming(times), null);
  assert.deepEqual(frameTiming([50, 150, 250, 450, 650, 1050]), {
    samples: 6, elapsedMs: 1000, fps: 5, p95Ms: 400, maxGapMs: 400,
  });
});

test("a single long stall stays visible even when normal frames dominate the percentile", () => {
  const timestamps = Array.from({ length: 61 }, (_, i) => i * 20);
  const result = frameTiming([...timestamps, 4900]);
  assert.equal(result.maxGapMs, 3700);
  assert.equal(result.p95Ms, 20);
  assert.equal(result.elapsedMs, 4900);
  assert.equal(result.fps, 12.4);
});
