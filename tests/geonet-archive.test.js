import test from "node:test";
import assert from "node:assert/strict";
import { requestStationFrame } from "../src/stationPhotos.js";
import { requestSlopeFrame, slopeStations } from "../src/geonetArchive.js";

const origin = "https://geonet-open-data.s3.ap-southeast-2.amazonaws.com/";
const id = "geoslope-FOXRB";
const { listing } = slopeStations.get(id);
const now = Date.parse("2026-12-30T08:35Z");
const root = "camera/landslide/images/2026/FOXRB/FOXRB.01/2026.364/";
const key = (clock) => root + "2026.364." + clock + ".00.FOXRB.01.jpg";
const signal = new AbortController().signal;
const xml = (folder, keys) => "<ListBucketResult><Prefix>" + folder +
  "</Prefix><IsTruncated>false</IsTruncated>" +
  keys.map(k => "<Contents><Key>" + k +
    "</Key><LastModified>2026-12-30T08:34:08Z</LastModified></Contents>").join("") +
  "</ListBucketResult>";
const data = text => new Response(text, { headers: { "Content-Type": "application/xml" } });

test("GeoNet chooses the latest exact camera time, ignoring upload order and invalid frame keys", async () => {
  const { frame } = await requestSlopeFrame(id, listing, signal, async (url, init) => {
    assert.equal(url, origin + "?list-type=2&prefix=" + root + "&max-keys=16&start-after=" + root + "2026.364.0635");
    assert.deepEqual(init, { redirect: "error", credentials: "omit", signal });
    return data(xml(root, [
      key("0800"), key("0700"), key("0840"), key("0770"), key("0820").replaceAll("FOXRB", "FOXVF"),
      key("0810") + "?url=other", key("0830").replace(".00.FOXRB", ".00.FOXVF"),
      "https://unrelated.invalid/" + key("0830"),
    ]));
  }, now);
  assert.deepEqual(frame, { url: origin + key("0800"), time: "2026-12-30T08:00:00.000Z" });
});

test("GeoNet can cross UTC midnight, a year boundary and leap day with one additional list", async () => {
  const previous = "camera/landslide/images/2024/FOXRB/FOXRB.01/2024.366/";
  const frameKey = previous + "2024.366.2350.00.FOXRB.01.jpg";
  const prefixes = [];
  const { frame } = await requestSlopeFrame(id, listing, signal, async url => {
    const prefix = new URL(url).searchParams.get("prefix");
    prefixes.push(prefix);
    return data(xml(prefix, prefix === previous ? [frameKey] : []));
  }, Date.parse("2025-01-01T00:36:00Z"));
  assert.deepEqual(prefixes, ["camera/landslide/images/2025/FOXRB/FOXRB.01/2025.001/", previous]);
  assert.deepEqual(frame, { time: "2024-12-31T23:50:00.000Z", url: origin + frameKey });
});

test("GeoNet rejects damaged lists, old files, swapped stations and cancelled lookups", async () => {
  const valid = xml(root, [key("0800")]);
  for (const body of [xml(root, [key("0520")]), valid.replace("false", "true"),
      valid.replace(root, "../"), valid.slice(0, -12), " ".repeat(17000) + valid]) {
    await assert.rejects(requestSlopeFrame(id, listing, signal, async () => data(body), now));
  }
  let requests = 0;
  const blocked = async () => { requests++; return new Response(null, { status: 429 }); };
  await assert.rejects(requestStationFrame("geoslope-FOXVF", listing, signal, blocked), /Unrecognized/);
  await assert.rejects(requestStationFrame(id, listing, AbortSignal.abort(), blocked), { name: "AbortError" });
  assert.equal(requests, 0);
  const { response, frame } = await requestStationFrame(id, listing, signal, blocked);
  assert.equal(requests, 1);
  assert.equal(response.status, 429);
  assert.equal(frame, undefined);
});
