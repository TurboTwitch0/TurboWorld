import test from "node:test";
import assert from "node:assert/strict";
import scanReplay from "./fixtures/scan-continuity.json" with { type: "json" };
import { trackHistory } from "../src/workspace.js";
import { parseWorkspace, exportWorkspace, openHistoryStore, restoreWorkspace, WorkspaceChanged } from "../src/workspaceBackup.js";
import { aircraftInScan, flightReview, historyCSV, historyClock, historyRows, reviewPositions } from "../src/observationHistory.js";
import { encodeHistory, decodeHistory, encodeHistoryOffThread } from "../src/historyStorage.js";
import { inflateSync } from "node:zlib";

const now = Date.UTC(2026, 11, 28, 2);
const report = { id: "track", kind: "flights", title: "TEST", lat: 1, lon: 2, source: "Fixture", time: now };

test("history keeps legacy recordedAt during a live update and avoids duplicate writes", () => {
  const legacy = { ...report, recordedAt: now - 100 };
  const before = [legacy];
  assert.strictEqual(trackHistory(before, [report], now), before);
  const after = trackHistory(before, [{ ...report, time: now + 8000, lon: 2.12 }], now + 8000);
  assert.equal(after.length, 2);
  assert.strictEqual(after[0], legacy);
  assert.deepEqual(parseWorkspace(exportWorkspace({getItem: () => null}, {history:after})).data.history, after);
  assert.equal(trackHistory(after, [], now + 86400000).length, 1);
});

test("prioritize selected, saved and ISS reports under dense traffic without raising the storage cap", () => {
  const start = now - 20 * 60000;
  let history = [];
  const aircraft = Array.from({length:620}, (_, n) => ({ ...report, id: String(n) }));
  const focus = { selectedId: "0", watchIds: ["2"] };
  for (let index = 0; index <= 150; index++) {
    const time = start + index * 8000;
    const reports = aircraft.map(r => ({...r, time}));
    reports.push({ ...report, id: "iss", kind: "iss", time });
    history = trackHistory(history, reports, time, focus);
    assert.ok(history.length <= 5000);
  }
  const samples = id => history.filter(r => r.id === id);
  assert.equal(history.length, 5000);
  assert.equal(samples("0").length, 151);
  assert.equal(samples("iss").length, 151);
  assert.ok(samples("2").length >= 75);
  assert.equal(new Set(history.filter(row => row.time === now).map(r => r.id)).size, 621);
  assert.ok(samples("3").length >= 5);
  assert.ok(history.every((row, i) => row.positionStatus === "observed" &&
    (!i || row.observedAt >= history[i-1].observedAt)));
  assert.ok(history.every(r => (r.time - start) % 8000 === 0 && r.time === r.observedAt));
});

test("dense scans keep exact, more widely spaced reports from long selected, saved and ISS tracks", () => {
  const incoming = Array.from({length:5000}, (_, i) => ({...report, id:'other'+i}));
  const series = [report, {...report, id:'pinned'}, {...report, id:'station', kind:'iss'}];
  const focus = {selectedId:report.id, watchIds:['pinned']};
  const prior = [];
  for (let time=now-12*3600_000; time<=now; time+=8000) {
    for (const item of series) {
      prior.push({...item, time, observedAt:time, positionStatus:'observed'});
    }
  }
  const original = new Set(prior);
  const retained = trackHistory(prior, incoming, now, focus);
  assert.equal(retained.length,5000);
  assert.ok(retained.filter(row => row.id.startsWith("other")).length >= 4000);
  for (const {id} of series) {
    const samples = retained.filter(r=>r.id===id);
    assert.equal(samples.filter(r=>r.time >= now-1200_000).length,151);
    assert.ok(samples.length<=240 && samples.every(r=>original.has(r)));
    assert.ok(samples[0].time <= now-12*3600_000+600_000);
    assert.ok(samples.every((r,i)=>!i || r.time-samples[i-1].time<=600_000));
  }
  // The source stops, while traffic in the rest of the region continues.
  const later = trackHistory(retained, incoming.map(r=>({...r,time:now+3600_000})), now+3600_000, focus);
  const kept = later.filter(r=>r.id===report.id);
  assert.ok(kept.length>=72 && kept.every(r=>original.has(r)));
  assert.equal(kept.at(-1).time,now);
  assert.equal(trackHistory(later, [], now+86400_001, focus).filter(r=>r.id===report.id).length,0);
});

test("a short observed run retains both ends through repeated archive compaction", () => {
  const flights = scanReplay.flights.map(f => ({...f.items[0], observedAt:Date.parse(f.updatedAt)}));
  const station = scanReplay.station.map(f => ({...f.items[0], observedAt:Date.parse(f.updatedAt)}));
  const start = flights[0].observedAt;
  const background = Array.from({length:5000}, (_,i) => ({...report, id:"background"+i}));
  for (const focus of [{selectedId: flights[0].id}, {watchIds: [flights[0].id]}]) {
    let rows = [...station, ...flights];
    for (const age of [21, 35, 61, 110, 215]) {
      const time = start + age*60_000;
      rows = trackHistory(rows, background.map(row => ({...row,time})), time, focus);
      assert.equal(rows.length, 5000);
      for (const run of [flights,station]) {
        const saved = rows.filter(row => row.id === run[0].id);
        assert.equal(saved[0], run[0], "the first actual observation was dropped");
        assert.equal(saved.at(-1), run.at(-1));
        assert.ok(saved.every(r => run.includes(r)));
      }
    }
    rows = trackHistory(rows, [], start + 86_400_001, focus);
    assert.ok(rows.every(row => row.observedAt > start));
  }
});

test("a large watchlist cannot starve the rest of the scan", () => {
  const watchIds = Array.from({length:700}, (_, i) => String(i));
  let history = [];
  for (let i=0; i<14; i++) {
    const time = now + i*8000;
    const batch = [...watchIds, "extra"].map(id => ({...report, id, time}));
    history = trackHistory(history, batch, time, {watchIds});
  }
  assert.equal(history.length, 5000);
  assert.ok(history.filter(r => r.id === "extra").length >= 5);
});

test("observed history rejects interpolated positions and unrelated records with the same id do not erase each other", () => {
  const mixed = [report, {...report, kind: "iss"}, {...report, id:"est", positionStatus:"estimated"},
    {...report, id:"import", details:{imported:true}}, {...report, id:"model", details:{modelBased:true}}];
  const rows = trackHistory([], mixed, now);
  assert.deepEqual(rows.map(r => r.kind), ["flights","iss"]);
  assert.strictEqual(trackHistory(rows, mixed, now+500), rows);
});

test("expired, corrected and out-of-order buffers are normalized without changing the original array", () => {
  const a = {...report, observedAt: now - 100}, b = {...report, observedAt:now-200};
  const input = Object.freeze([a, b, {...report, observedAt:now-86400001}]);
  assert.deepEqual(trackHistory(input, [], now),[b,a]);
});

test("a stale tab cannot clear another tab's observations, including a repaired damaged log", () => {
  let data = null;
  const storage = { getItem: () => data, setItem: (_, next) => { data = next; }, removeItem: () => { data = null; } };
  for (const before of [null, "[", "[]"]) {
    data = before;
    const tab = openHistoryStore(() => storage);
    tab.load();
    const after = JSON.stringify([{ ...report, observedAt: now }]);
    data = after;
    assert.equal(tab.check(), before === "[" ? "damaged" : "changed");
    assert.throws(() => tab.clear(), WorkspaceChanged);
    assert.equal(data, after);
    tab.load();
    assert.equal(tab.check(), "current");
    tab.clear();
    assert.equal(data, null);
  }
});

test("filter reports by receipt time, transponder, callsign, type and aircraft registration", () => {
  const station = { ...report, title: "ISS", kind: "iss", recordedAt: now - 3600_001 };
  const flight = { ...report, time: now - 48_000, observedAt: now - 20_000,
    details: { registration: "X-YZ", callsign: "TST", hex: "AB0345", aircraftType: "A321" } };
  const newer = { ...report, recordedAt: now };
  const records = [flight, station, newer, { ...flight, observedAt: now + 2000 }];
  assert.deepEqual(historyRows(records, "", "", 24, now), [newer, flight, station]);
  assert.deepEqual(historyRows(records, "  aB03  X-yZ   TsT a321 ", "flights", 24, now), [flight]);
  assert.deepEqual(historyRows(records, "", "iss", 1, now), []);
  assert.deepEqual(historyRows(records, "iss", "iss", 24, now), [station]);
  assert.equal(records[0], flight);
  assert.equal(historyClock(now), "02:00:00");
});

test("track review starts with a stored report and returns only to the same flight in a current scan", () => {
  const next = {...report, time:now+8000};
  const prior = {...report, time:now-8000};
  const saved = [prior, report];
  const review = flightReview(saved, {...report});
  assert.deepEqual(review, { reports:saved, index:1 });
  assert.equal(flightReview(saved, next), undefined);
  assert.equal(flightReview(saved, {...report, title:"Different"}), undefined);
  const feed = {status:"live", items:[next]};
  assert.equal(aircraftInScan(review,feed), next);
  assert.equal(aircraftInScan(review,{...feed,stale:true}), undefined);
  assert.equal(aircraftInScan(review,{...feed,status:"unavailable"}), undefined);
  for (const item of [prior, {...next,title:"Changed"}, {...next,id:"other"}, {...next,time:now+1210000}])
    assert.equal(aircraftInScan(review,{...feed,items:[item]}), undefined);
});

test("review sorts actual reports without mixing callsign changes, aircraft or separate trips", () => {
  const points = [-2_000_000, -44_000, -36_000, -26_000, -16_000, -8_000, 0].map((delta, i) =>
    ({ ...report, time: now + delta, observedAt: now, lon: i, title: i === 4 ? "OTHER" : "TEST" }));
  const mixed = [points[3], { ...points[2], id: "different" }, ...points.slice(0, 3), ...points.slice(4)];
  const review = reviewPositions(mixed, points[2]);
  assert.deepEqual(review, { reports: points.slice(1, 4), index: 1 });
  assert.strictEqual(review.reports[1], points[2]);
  assert.deepEqual(reviewPositions(mixed, points[5]), { reports: points.slice(5), index: 0 });
  assert.deepEqual(reviewPositions([], points[5]), { reports: [points[5]], index: 0 });
});

test("history CSV keeps source time separate from receipt time, numeric zeros and safe cells", () => {
  const row = { ...report, title: " =1+2", recordedAt: now + 8_000, lon: -70,
    details: { altitude: "ground", speed: 0, track: 0 } };
  const csv = historyCSV([row, { ...row, kind: "iss", time: undefined }]).split("\r\n");
  assert.equal(csv.length, 3);
  assert.ok(csv[1].includes("\"' =1+2\""));
  assert.ok(csv[1].includes('"2026-12-28T02:00:08.000Z","2026-12-28T02:00:00.000Z"'));
  assert.ok(csv[1].includes('"-70","ground","0","0"'));
  assert.ok(csv[2].includes('"-70","","",""'));
});

function largeBatch() {
  return Array.from({ length: 2500 }, (_, i) => ({
    ...report, time: now + i * 1000, observedAt: now + i * 1000 + 800,
    title: "测试 · Δουβλίνο ✈", description: "Aircraft observation · ".repeat(16),
    details: { altitude: 21_000 + i, speed: i, heading: null, emergency: false },
  }));
}

test("compressed history is lossless, externally readable and only used for large local logs", () => {
  const data = largeBatch(), original = JSON.stringify(data);
  const compact = encodeHistory(data);
  const value = JSON.parse(compact);
  assert.equal(value.format, "TurboWorld positions v1");
  assert.ok(compact.length < original.length / 2);
  assert.equal(inflateSync(Buffer.from(value.deflate,"base64")).toString(), original);
  assert.equal(JSON.stringify(decodeHistory(value)), original);
  assert.deepEqual(decodeHistory(data), data);
  assert.equal(encodeHistory([data[0]]), JSON.stringify([data[0]]));
  const backing = new Map();
  const store = {
    getItem: key => backing.get(key) ?? null,
    setItem: (key, value) => backing.set(key, value),
    removeItem: key => backing.delete(key),
  };
  const log = openHistoryStore(() => store);
  assert.deepEqual(log.load(), []);
  assert.equal(log.flush(data, compact), "saved");
  assert.deepEqual(log.load(), data);
  const file = exportWorkspace(store);
  assert.equal(JSON.stringify(parseWorkspace(file).data.history), original);
  assert.ok(!file.includes(value.format));
  backing.clear();
  restoreWorkspace(store, file);
  assert.equal(store.getItem("turboworld.history"), compact);
  assert.deepEqual(log.load(), data);
});

test("worker compression preserves the v1 log, old exports and an exact sync fallback", async () => {
  const batch = largeBatch(), raw = JSON.stringify(batch);
  const used = [];
  class Probe {
    constructor(mode) {
      used.push(mode);
      return new CompressionStream(mode);
    }
  }
  const compact = await encodeHistoryOffThread(raw, batch.length, Probe);
  const value = JSON.parse(compact);
  assert.deepEqual(used, ["deflate"]);
  assert.equal(value.format, "TurboWorld positions v1");
  assert.equal(inflateSync(Buffer.from(value.deflate, "base64")).toString(), raw);
  assert.deepEqual(decodeHistory(value), batch);
  const store = { getItem: name => name === "turboworld.history" ? compact : null };
  assert.deepEqual(openHistoryStore(() => store).load(), batch);
  assert.deepEqual(parseWorkspace(exportWorkspace(store)).data.history, batch);

  const sync = encodeHistory(batch);
  const blocked = class { constructor() { throw new Error("Unavailable"); } };
  const broken = class { constructor() { return new TransformStream({
    transform() { throw new Error("Interrupted"); },
  }); } };
  for (const compressor of [null, blocked, broken])
    assert.equal(await encodeHistoryOffThread(raw, batch.length, compressor), sync);
  assert.equal(await encodeHistoryOffThread("[]", 0, Probe), "[]");
  assert.equal(await encodeHistoryOffThread(raw, 1, Probe), raw);
  assert.deepEqual(used, ["deflate"]);
});

test("corrupt, oversized and forged compressed logs survive without being replaced", () => {
  const encoded = JSON.parse(encodeHistory(largeBatch()));
  const corrupted = Buffer.from(encoded.deflate, "base64");
  corrupted[corrupted.length - 1] ^= 4;
  for (const diff of [
    {deflate:corrupted.toString("base64")}, {deflate:"!"},
    {bytes:encoded.bytes+1}, {bytes:encoded.bytes-1}, {bytes:10_000_001}, {bytes:-4},
    {format:"unknown"}, {other:"value"},
  ]) {
    const raw = JSON.stringify({...encoded,...diff});
    let writes = 0;
    const store = { getItem: key => key === "turboworld.history" ? raw : null, setItem: () => writes++, removeItem: () => writes++ };
    const log = openHistoryStore(() => store);
    assert.deepEqual(log.load(), []);
    assert.equal(log.flush([report]), "damaged");
    assert.equal(writes, 0);
    assert.throws(() => exportWorkspace(store), /stored history/);
  }
});
