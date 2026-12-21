// Full offline audit of the delivered data, independent of the build manifest.
// Decode a tile at a time so the audit also works on memory-limited machines.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { packReference, referenceBucket, referenceBuckets, referenceDirectory, referenceKeys,
  unpackReference } from "../src/referenceSearch.js";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const start = performance.now();
const archive = readFileSync(new URL("../public/catalog.pmtiles", import.meta.url));
const metadata = JSON.parse(readFileSync(new URL("../public/catalog-metadata.json", import.meta.url)));
assert.equal(createHash("sha256").update(archive).digest("hex"),metadata.archiveSha256);
const lookupArg = process.argv.indexOf("--lookup");
const directory = resolve(lookupArg > 0 && process.argv[lookupArg+1] || "public",referenceDirectory);
const splits = lookupArg > 0 ? new Set(JSON.parse(readFileSync(resolve(directory,"routes.json")))) : undefined;
const expected = Array.from({ length: referenceBuckets }, () => new Set());
const rows = new Map();
let aliases = 0;
const reader = new PMTiles({
  getKey: () => "catalog.pmtiles",
  async getBytes(offset, length) {
    return { data: archive.buffer.slice(archive.byteOffset + offset, archive.byteOffset + offset + length) };
  },
});
const { minZoom, maxZoom } = await reader.getHeader();
const totals = [];
const ids = new Set();
for (let z = minZoom; z <= maxZoom; z++) {
  const counts = { places: 0, airports: 0 };
  let tiles = 0;
  for (let x = 0; x < 2 ** z; x++) {
    for (let y = 0; y < 2 ** z; y++) {
      const tile = await reader.getZxy(z, x, y);
      if (!tile) continue;
      tiles++;
      const layer = new VectorTile(new Pbf(new Uint8Array(tile.data))).layers.catalog;
      for (let i = 0; i < layer.length; i++) {
        const p = layer.feature(i).properties;
        assert.ok(Object.hasOwn(counts, p.kind));
        if (z === maxZoom) {
          assert.equal(p.cluster, false);
          assert.ok(Number.isFinite(p.lon) && Math.abs(p.lon) <= 180);
          assert.ok(Number.isFinite(p.lat) && Math.abs(p.lat) <= 90);
          assert.ok(typeof p.id === "string" && p.id && !ids.has(p.id), p.id);
          ids.add(p.id);
          if (splits) {
            const row = packReference(p);
            rows.set(row[0], JSON.stringify(row));
            const keys = referenceKeys(p);
            assert.ok(keys.size);
            for (const key of keys) {
              expected[referenceBucket(key,splits)].add(row[0]);
              aliases++;
            }
          }
          counts[p.kind]++;
        } else {
          assert.ok(p.cluster && Number.isInteger(p.count) && p.count > 0);
          counts[p.kind] += p.count;
        }
      }
    }
  }
  assert.deepEqual(counts, metadata.counts);
  totals.push({ zoom: z, tiles, ...counts });
}
assert.equal(ids.size, metadata.totalRecords);
let lookup;
if (splits) {
  const found = new Set();
  const sizes = [];
  for (let i=0; i<referenceBuckets; i++) {
    const file = readFileSync(resolve(directory,i+".json"));
    sizes.push(file.length);
    const seen = new Set();
    for (const row of JSON.parse(file)) {
      const record = unpackReference(row);
      assert.ok(record && ids.has(record.id), "Missing record or invalid location in bucket "+i);
      assert.equal(JSON.stringify(row),rows.get(row[0]),record.id);
      assert.ok(!seen.has(row[0]),"Duplicate "+record.id+" in bucket "+i);
      seen.add(row[0]);
      found.add(record.id);
      expected[i].delete(row[0]);
    }
    assert.equal(expected[i].size,0,"Missing name or code route in bucket "+i);
  }
  assert.equal(found.size,metadata.totalRecords);
  sizes.sort((a,b) => a-b);
  lookup = { records:found.size, aliases, buckets:sizes.length, bytes:sizes.reduce((n,m)=>n+m,0),
    medianBytes:sizes[Math.floor(sizes.length/2)], maxBytes:sizes.at(-1) };
}
console.log(JSON.stringify({
  uniqueRecords: ids.size, bytes: archive.byteLength, totals, lookup,
  auditMs: Math.round(performance.now() - start),
}, null, 2));
