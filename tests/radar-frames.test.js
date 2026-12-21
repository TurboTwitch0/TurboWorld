import test from "node:test";
import assert from "node:assert/strict";
import { parseRadarFrames, radarFrameTime, radarScanLabel } from "../src/radarFrames.js";

const host = "https://tilecache.rainviewer.com";
const frame = (time, id) => ({ time, path: `/v2/radar/${id}` });

test("radar scans sort by observation time and exclude nowcasts", () => {
  const newest = frame(1796580600, "latest");
  const earlier = frame(1796580000, "earlier");
  const scans = parseRadarFrames({
    host,
    radar: {
      past: [newest, earlier, newest],
      nowcast: [frame(1796581200, "forecast")],
    },
  });
  assert.deepEqual(
    scans.map((item) => item.time),
    [earlier.time, newest.time],
  );
  assert.equal(
    scans[1].url,
    `${host}/v2/radar/latest/256/{z}/{x}/{y}/2/1_1.png`,
  );
  assert.equal(radarFrameTime(scans[1].time), "2026-12-06T18:10:00.000Z");
});

test("radar rejects unfamiliar hosts, unsafe paths, and invalid dates", () => {
  assert.throws(() =>
    parseRadarFrames({
      host: "https://other.invalid",
      radar: { past: [frame(100, "latest")] },
    }),
  );
  assert.throws(
    () =>
      parseRadarFrames({
        host,
        radar: {
          past: [
            frame(100, "../next"),
            frame(100, "?url=other"),
            frame(-1, "invalid"),
            frame(Infinity, "invalid"),
            frame(9e12, "out-of-range"),
          ],
        },
      }),
    /no radar frames/,
  );
});

test("ignore implausible future radar records and identify scans from another UTC day", () => {
  const listing = {host,radar:{past:[frame(1796580600,"valid"),frame(1796581200,"future")]}};
  assert.equal(parseRadarFrames(listing,1796580720).at(-1).path,"/v2/radar/valid");
  assert.equal(radarScanLabel(1796580600,Date.parse("2026-12-06T20:00Z")),"18:10 UTC");
  assert.equal(radarScanLabel(1796580600,Date.parse("2026-12-07T00:01Z")),"12-06 18:10 UTC");
});
