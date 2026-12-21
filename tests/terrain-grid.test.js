import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elevationGrid } from '../src/terrainGrid.js';

const tile = () => ({ width: 257, height: 257,
  pixels: [Float32Array.from({ length: 257 ** 2 }, (_, i) => i / 20 - 300)] });

test("software terrain preserves real sample positions, edges and negative elevations", () => {
  const data = tile();
  for (const step of [4,8]) {
    const { width, height, buffer } = elevationGrid(data, step);
    assert.equal(width, height);
    assert.equal(width, 256 / step + 1);
    assert.equal(buffer.length,width * height);
    for (let j=0; j<height; j++)
      for (let i=0; i<width; i++)
        assert.equal(buffer[j*width+i],data.pixels[0][step*(j*257+i)]);
    assert.equal(buffer.at(-1),data.pixels[0].at(-1));
  }
});

test("unsupported elevation layouts and unavailable heights cannot silently become sea level", () => {
  const t = tile();
  assert.throws(() => elevationGrid({...t,width:256}, 8));
  assert.throws(() => elevationGrid(t, 0));
  assert.throws(() => elevationGrid({...t,mask:new Uint8Array(257**2)}, 8));
  for (const value of [-3.4e38, Infinity, NaN, 1e6]) {
    t.pixels[0][8] = value;
    assert.throws(() => elevationGrid(t, 8));
  }
});

test("software elevation preserves provider limits, scheduling and child coverage at every zoom",async t=>{
  const { HeightmapEncoding, HeightmapTerrainData } = await import("cesium");
  const { softwareTerrain } = await import("../src/softwareTerrain.js");
  const { default: lerc } = await import("lerc");
  const elevation = tile();
  const bytes = new ArrayBuffer(1);
  const raw = new HeightmapTerrainData({
    width: 257, height: 257, encoding:HeightmapEncoding.LERC,
    buffer: bytes, childTileMask: 5, waterMask: new Uint8Array([255])
  });
  const decode = t.mock.method(lerc,"decode",() => elevation);
  let answer;
  const request = {};
  const calls = [];
  const provider = softwareTerrain({
    getLevelMaximumGeometricError: level => 128 / (2**level),
    requestTileGeometry(...args){ calls.push(args); return answer; },
  });
  assert.equal(provider.requestTileGeometry(0,0,0,request),undefined);
  assert.equal(provider.getLevelMaximumGeometricError(4),8);
  assert.equal(decode.mock.calls.length,0);
  for (const level of [2,8,9,12,14]) {
    answer = Promise.resolve(raw);
    const reduced = await provider.requestTileGeometry(0,1,level,request);
    assert.equal(decode.mock.calls.at(-1).arguments[0],bytes);
    assert.deepEqual(calls.at(-1),[0,1,level,request]);
    assert.equal(reduced.childTileMask,5);
    assert.equal(reduced.waterMask,raw.waterMask);
    assert.equal(reduced._width,level<9?33:65);
    assert.equal(reduced._height,reduced._width);
    assert.equal(reduced._buffer.at(-1),elevation.pixels[0].at(-1));
  }
  answer = Promise.resolve({childTileMask:0});
  assert.equal(await provider.requestTileGeometry(0,0,1),await answer);
  answer = Promise.resolve(raw);
  elevation.pixels[0][0] = NaN;
  assert.equal(await provider.requestTileGeometry(0,0,1),raw);
  answer = Promise.reject(new Error("Request canceled"));
  await assert.rejects(provider.requestTileGeometry(0,0,1),/Request canceled/);
});
