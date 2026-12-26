import test from "node:test";
import assert from "node:assert/strict";
import { createMotionTracks, sampleAircraft, supportsEstimate } from "../src/motion.js";

const epoch = Date.parse("2026-11-16T02:00:00Z");
const report = (changes = {}) => ({
  id: "abc123",
  kind: "flights",
  lon: 0,
  lat: 0,
  time: new Date(epoch).toISOString(),
  details: { speed: 360, heading: 90 },
  ...changes,
});
const trackFor = (item = report(), now = epoch) =>
  createMotionTracks(new Map(), [item], now).get(item.id);
function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const phi1 = a.lat * rad,
    phi2 = b.lat * rad;
  const h =
    Math.sin((phi2 - phi1) / 2) ** 2 +
    Math.cos(phi1) *
      Math.cos(phi2) *
      Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return (
    6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
  );
}

test("knots are converted to geodesic distance using actual source age", () => {
  const track = trackFor(report(), epoch + 10000);
  const position = sampleAircraft(track, epoch + 10000, {
    interpolationDelayMs: 0,
  });
  assert.equal(position.mode, "estimated");
  assert.equal(position.ageMs, 10000);
  assert.ok(Math.abs(distanceKm(track.current, position) - 1.852) < 1e-8);
  assert.ok(position.lon > 0);
  assert.ok(Math.abs(position.lat) < 1e-8);
});

test("old reports freeze at the horizon measured from source time, not arrival", () => {
  const track = trackFor(report(), epoch + 60000);
  const stale = sampleAircraft(track, epoch + 60000, {
    interpolationDelayMs: 0,
  });
  const later = sampleAircraft(track, epoch + 120000, {
    interpolationDelayMs: 0,
  });
  assert.equal(stale.mode, "stale");
  assert.equal(stale.ageMs, 60000);
  assert.equal(later.lon, stale.lon);
  assert.equal(later.lat, stale.lat);
  assert.ok(Math.abs(distanceKm(track.current, stale) - 2.778) < 1e-8);
  assert.equal(
    sampleAircraft(track, epoch + 15000, { interpolationDelayMs: 0 }).mode,
    "stale",
  );
});

test("custom horizons can shorten estimation but never extend beyond fifteen seconds", () => {
  const track = trackFor();
  const shorter = sampleAircraft(track, epoch + 10000, {
    maxEstimateMs: 5000,
    interpolationDelayMs: 0,
  });
  assert.equal(shorter.mode, "stale");
  assert.ok(Math.abs(distanceKm(track.current, shorter) - 0.926) < 1e-8);
  const bounded = sampleAircraft(track, epoch + 60000, {
    maxEstimateMs: 120000,
    interpolationDelayMs: 0,
  });
  assert.ok(Math.abs(distanceKm(track.current, bounded) - 2.778) < 1e-8);
  const disabled = sampleAircraft(track, epoch + 1000, {
    maxEstimateMs: 0,
    interpolationDelayMs: 0,
  });
  assert.equal(disabled.lon, track.current.lon);
  assert.equal(disabled.lat, track.current.lat);
  assert.equal(disabled.mode, "stale");
});

test("stale transition freezes the delayed display without a forward jump", () => {
  const track = trackFor();
  const before = sampleAircraft(track, epoch + 14999);
  const stale = sampleAircraft(track, epoch + 15000);
  const later = sampleAircraft(track, epoch + 120000);
  assert.equal(before.mode, "estimated");
  assert.equal(stale.mode, "stale");
  assert.ok(
    distanceKm(before, stale) < 0.001,
    "One millisecond must not jump another1.5seconds of travel",
  );
  assert.ok(Math.abs(distanceKm(track.current, stale) - 2.5002) < 1e-8);
  assert.equal(later.lon, stale.lon);
  assert.equal(later.lat, stale.lat);
});

test("a delay longer than the forecast horizon cannot create motion when becoming stale", () => {
  const track = trackFor();
  const options = { interpolationDelayMs: 30000 };
  const before = sampleAircraft(track, epoch + 14999, options);
  const stale = sampleAircraft(track, epoch + 15000, options);
  assert.equal(before.lon, track.current.lon);
  assert.equal(stale.lon, before.lon);
  assert.equal(stale.lat, before.lat);
  assert.equal(stale.mode, "stale");
});

test("longitude interpolation takes the shortest path across the antimeridian", () => {
  const first = report({
    lon: 179,
    lat: 10,
    details: { speed: 100, heading: 350 },
  });
  const previous = createMotionTracks(new Map(), [first], epoch);
  const second = report({
    lon: -179,
    lat: 12,
    time: epoch + 10000,
    details: { speed: 100, heading: 10 },
  });
  const track = createMotionTracks(previous, [second], epoch + 10000).get(
    first.id,
  );
  const midpoint = sampleAircraft(track, epoch + 10000, {
    interpolationDelayMs: 5000,
  });
  assert.equal(midpoint.mode, "interpolated");
  assert.equal(midpoint.lon, -180);
  assert.equal(midpoint.lat, 11);
  assert.equal(midpoint.heading, 0);
  assert.equal(midpoint.ageMs, 0);
});

test("reverse longitude and heading crossings also use their short arcs", () => {
  const first = report({ lon: -179, details: { speed: 100, heading: 10 } });
  const previous = createMotionTracks(new Map(), [first], epoch);
  const second = report({
    lon: 179,
    time: epoch + 10000,
    details: { speed: 100, heading: 350 },
  });
  const track = createMotionTracks(previous, [second], epoch + 10000).get(
    first.id,
  );
  const midpoint = sampleAircraft(track, epoch + 10000, {
    interpolationDelayMs: 5000,
  });
  assert.equal(midpoint.lon, -180);
  assert.equal(midpoint.heading, 0);
});

test("new reports retain two actual samples without mutating feed or previous map", () => {
  const first = report();
  const initial = createMotionTracks(new Map(), [first], epoch);
  const second = report({ lon: 0.01, time: epoch + 2000 });
  const firstSnapshot = structuredClone(first),
    secondSnapshot = structuredClone(second);
  const updated = createMotionTracks(initial, [second], epoch + 2000);
  assert.equal(initial.get(first.id).previous, null);
  assert.equal(initial.get(first.id).current.lon, 0);
  assert.equal(updated.get(first.id).previous.lon, 0);
  assert.equal(updated.get(first.id).current.lon, 0.01);
  sampleAircraft(updated.get(first.id), epoch + 4000, {
    interpolationDelayMs: 0,
  });
  assert.deepEqual(first, firstSnapshot);
  assert.deepEqual(second, secondSnapshot);
  assert.equal(updated.get(first.id).current.lon, 0.01);
});

test("backward, duplicate, and unknown source times cannot replace valid reports", () => {
  const initial = createMotionTracks(new Map(), [report()], epoch);
  for (const time of [
    epoch - 1000,
    epoch,
    undefined,
    "not-a-timestamp",
    epoch + 5001,
  ]) {
    const next = createMotionTracks(
      initial,
      [report({ lon: 10, time })],
      epoch,
    );
    assert.equal(next.get("abc123"), initial.get("abc123"));
  }
  const next = createMotionTracks(
    initial,
    [report({ lon: 1, time: epoch + 1000 })],
    epoch + 1000,
  );
  assert.equal(next.get("abc123").current.lon, 1);
  assert.equal(next.get("abc123").previous.lon, 0);
});

test("missing/invalid timestamps and excessive future timestamps do not invent motion", () => {
  for (const time of [undefined, "invalid", Infinity, epoch + 5001]) {
    const track = trackFor(report({ time }));
    const position = sampleAircraft(track, epoch + 10000, {
      interpolationDelayMs: 0,
    });
    assert.equal(position.lon, 0);
    assert.equal(position.lat, 0);
    assert.equal(position.mode, "observed");
    assert.equal(position.ageMs, null);
  }
  const tolerated = trackFor(report({ time: epoch + 5000 }));
  const future = sampleAircraft(tolerated, epoch, { interpolationDelayMs: 0 });
  assert.equal(future.mode, "observed");
  assert.equal(future.lon, 0);
  assert.equal(future.ageMs, 0);
});

test("missing, negative, nonfinite, or absurd speed and missing heading prevent dead reckoning", () => {
  for (const details of [
    { heading: 90 },
    { speed: -1, heading: 90 },
    { speed: Infinity, heading: 90 },
    { speed: 90000, heading: 90 },
    { speed: "360", heading: 90 },
    { speed: 360 },
    { speed: 360, heading: NaN },
    { speed: 0, heading: 90 },
  ]) {
    const track = trackFor(report({ details }));
    const position = sampleAircraft(track, epoch + 10000, {
      interpolationDelayMs: 0,
    });
    assert.equal(position.lon, 0);
    assert.equal(position.lat, 0);
    assert.equal(position.mode, "observed");
    const stale = sampleAircraft(track, epoch + 60000, {
      interpolationDelayMs: 0,
    });
    assert.equal(stale.mode, "stale");
    assert.equal(stale.lon, 0);
  }
});

test("geodesic predictions stay within latitude/longitude bounds near poles and date line", () => {
  for (const item of [
    report({ lon: 179.999, lat: 0 }),
    report({ lon: -179.999, lat: 0, details: { speed: 600, heading: 270 } }),
    report({ lon: 70, lat: 90, details: { speed: 600, heading: 0 } }),
    report({ lon: -40, lat: -89.999, details: { speed: 600, heading: 180 } }),
  ]) {
    const position = sampleAircraft(trackFor(item), epoch + 14999, {
      interpolationDelayMs: 0,
    });
    assert.ok(
      Number.isFinite(position.lon) &&
        position.lon >= -180 &&
        position.lon <= 180,
    );
    assert.ok(
      Number.isFinite(position.lat) &&
        position.lat >= -90 &&
        position.lat <= 90,
    );
  }
  assert.ok(
    sampleAircraft(trackFor(report({ lon: 179.999 })), epoch + 14999, {
      interpolationDelayMs: 0,
    }).lon < 0,
  );
});

test("invalid positions are rejected, absent aircraft drop, and duplicate batch reports stay monotonic", () => {
  const initial = createMotionTracks(new Map(), [report()], epoch);
  const invalid = createMotionTracks(
    initial,
    [report({ lat: 91 })],
    epoch + 1000,
  );
  assert.equal(invalid.get("abc123"), initial.get("abc123"));
  assert.equal(
    createMotionTracks(new Map(), [report({ lat: 91 })], epoch).size,
    0,
  );
  assert.equal(createMotionTracks(initial, [], epoch).size, 0);
  const next = createMotionTracks(
    initial,
    [
      report({ lon: 2, time: epoch + 2000 }),
      report({ lon: 1, time: epoch + 1000 }),
    ],
    epoch + 2000,
  );
  assert.equal(next.get("abc123").current.lon, 2);
  assert.throws(() => createMotionTracks(initial, [], NaN), TypeError);
  assert.throws(
    () => sampleAircraft(initial.get("abc123"), Infinity),
    TypeError,
  );
});

test("frozen frame times yield identical positions and interpolation delay never predicts future source data", () => {
  const track = trackFor();
  const first = sampleAircraft(track, epoch + 3000);
  const second = sampleAircraft(track, epoch + 3000);
  assert.deepEqual(first, second);
  const delayed = sampleAircraft(track, epoch + 1000, {
    interpolationDelayMs: 1500,
  });
  assert.equal(delayed.mode, "observed");
  assert.equal(delayed.lon, 0);
});

test("crosswind motion advances along ground track while the silhouette retains true heading", () => {
  const flight = report({ details:{ speed:360, heading:80, headingSource:"true", track:90 } });
  const point = sampleAircraft(trackFor(flight),epoch+10_000,{interpolationDelayMs:0});
  assert.equal(point.mode,"estimated");
  assert.equal(point.heading,80);
  assert.ok(point.lon>0 && Math.abs(point.lat)<1e-15);
});

test("a true nose heading alone does not imply ground course", () => {
  const flight = report({ details:{speed:360, heading:270, headingSource:"true", track:null} });
  const point = sampleAircraft(trackFor(flight),epoch+8_000);
  assert.equal(point.mode,"observed");
  assert.equal(point.heading,270);
  assert.equal(point.lon,0);
});

test("motion labels and dead reckoning require the same groundspeed and course", () => {
  for (const details of [
    {headingSource:"true", heading:85, speed:420},
    {heading:90, speed:420, track:null},
    {heading:90, speed:420, track:361},
    {heading:-1, speed:420},
    {heading:90, speed:0},
    {heading:90, speed:6000},
    {track:90},
    {speed:420},
  ]) {
    assert.equal(supportsEstimate(details), false);
    const sample = sampleAircraft(trackFor(report({ details })), epoch + 8000);
    assert.equal(sample.mode, "observed");
    assert.equal(sample.lon, 0);
    assert.equal(sample.lat, 0);
  }
  assert.equal(supportsEstimate({track:0, speed:1}), true);
  assert.equal(supportsEstimate({heading:90, speed:1}), true);
  const invalid = trackFor(report({details:{heading:999, track:-1}}));
  assert.equal(invalid.current.heading, null);
  assert.equal(invalid.current.course, null);
  assert.equal(trackFor(report({details:{heading:999, track:360}})).current.heading, 0);
});

test("an interrupted feed returns to the source point even within the motion window", () => {
  const track = trackFor();
  assert.ok(sampleAircraft(track, epoch + 8000).lon > 0);
  for (const [policy,mode] of [["held","stale"],["reported","observed"]]) {
    const sample = sampleAircraft(track, epoch + 8000, { policy });
    assert.deepEqual(sample, { lon:0, lat:0, heading:90, ageMs:8000, mode });
    assert.equal(sampleAircraft(track, epoch + 15000, { policy }).mode, "stale");
  }
  assert.ok(sampleAircraft(track, epoch + 8000).lon > 0);
});
