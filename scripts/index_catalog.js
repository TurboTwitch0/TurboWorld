// Build-time only. Keep the tiled map and the small search responses tied
// to the very same source snapshot, including its original coordinate fields.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { packReference, referenceBuckets, referenceDirectory, referenceKeys, referenceBucket, referenceWeight } from "../src/referenceSearch.js";

export async function buildIndex(root) {
  const start = performance.now();
  const archive = readFileSync(new URL("../public/catalog.pmtiles",import.meta.url));
  const meta = JSON.parse(readFileSync(new URL("../public/catalog-metadata.json",import.meta.url)));
  const reader = new PMTiles({
    getKey: () => meta.archiveSha256,
    async getBytes(offset, length) {
      return { data: archive.buffer.slice(archive.byteOffset + offset, archive.byteOffset + offset + length) };
    },
  });
  const {maxZoom} = await reader.getHeader();
  const ids = new Set();
  const groups = new Map();
  const previews = new Map();
  function append(map, key, entry) {
    if (!map.has(key)) map.set(key,[]);
    map.get(key).push(entry);
  }
  for (let x = 0; x < 2 ** maxZoom; x++) {
    for (let y = 0; y < 2 ** maxZoom; y++) {
      const tile = await reader.getZxy(maxZoom,x,y);
      if (!tile) continue;
      const layer = new VectorTile(new Pbf(new Uint8Array(tile.data))).layers.catalog;
      for (let i = 0; i < layer.length; i++) {
        const p = layer.feature(i).properties;
        const row = packReference(p);
        const keys = referenceKeys(p);
        assert.ok(keys.size && !ids.has(row[0]), p.id);
        ids.add(row[0]);
        for (const key of keys) append(groups,key.slice(0,3),[key,row]);
        // Two-letter searches should also suggest longer place names. Store
        // twelve popular names per initial pair, without duplicating every row.
        const first = keys.values().next().value;
        if (first.length > 2) {
          const prefix = first.slice(0,2);
          const preview = previews.get(prefix) || [];
          if (preview.length < 12 || referenceWeight(row) > referenceWeight(preview.at(-1))) {
            preview.push(row);
            preview.sort((a,b) => referenceWeight(b)-referenceWeight(a));
            if (preview.length > 12) preview.pop();
            previews.set(prefix,preview);
          }
        }
      }
    }
  }
  assert.equal(ids.size,meta.totalRecords);
  // Split popular prefixes until each group fits a phone-sized response.
  // Retain exact hits plus an ordered preview for the shorter query.
  const splits = new Set();
  const buckets = Array.from({length:referenceBuckets}, () => new Map());
  function distribute(prefix, entries) {
    const target = buckets[referenceBucket(prefix,splits)];
    if (entries.length <= 300) {
      for (const [,row] of entries) target.set(row[0],row);
      return;
    }
    const children = new Map();
    for (const [key,row] of entries) {
      if (prefix === key) target.set(row[0],row);
      else append(children,key.slice(0,prefix.length+1),[key,row]);
    }
    if (!children.size) return;
    splits.add(prefix);
    entries.sort((a,b) => referenceWeight(b[1])-referenceWeight(a[1]));
    for (const [,row] of entries.slice(0,20)) target.set(row[0],row);
    for (const [key,group] of children) distribute(key,group);
  }
  for (const [key,group] of groups) distribute(key,group);
  for (const [prefix,entries] of previews) {
    const target = buckets[referenceBucket(prefix,splits)];
    for (const row of entries) target.set(row[0],row);
  }
  const dir = resolve(root,referenceDirectory);
  mkdirSync(dir,{recursive:true});
  writeFileSync(resolve(dir,"routes.json"),JSON.stringify([...splits].sort()));
  const sizes = buckets.map((bucket,i) => {
    const result = JSON.stringify([...bucket.values()]);
    writeFileSync(resolve(dir, i+".json"),result);
    return Buffer.byteLength(result);
  }).sort((a,b) => a-b);
  console.log("Reference lookup",JSON.stringify({records:ids.size, buckets:sizes.length,
    totalBytes:sizes.reduce((n,m) => n+m,0), medianBytes:sizes[Math.floor(sizes.length/2)],
    maxBytes:sizes.at(-1), indexMs:Math.round(performance.now()-start)}));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildIndex(process.argv[2] || "dist");
