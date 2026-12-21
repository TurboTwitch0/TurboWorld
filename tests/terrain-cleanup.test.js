import test from "node:test";
import assert from "node:assert/strict";
import { clearTerrainBuffers } from "../src/terrainCleanup.js";

test("terrain teardown only forgets the disposed viewer's buffers, leaving other globe instances alone", () => {
  const retired = {}, current = {};
  const indices = new Uint16Array([0, 1, 2]);
  indices.indexBuffers = { old: { _gl: retired }, live: { _gl: current }, unknown: {} };
  const provider = {
    getRegularGridAndSkirtIndicesAndEdgeIndices(w, h) {
      assert.equal(w, h);
      if (w === 33) return { indices };
      return { indices: new Uint16Array() };
    },
  };
  clearTerrainBuffers(provider, retired);
  clearTerrainBuffers(provider, retired);
  assert.deepEqual([...indices], [0,1,2]);
  assert.deepEqual(Object.keys(indices.indexBuffers), ["live", "unknown"]);
  assert.equal(indices.indexBuffers.live._gl, current);
});

test("terrain cleanup tolerates missing Cesium cache fields", () => {
  clearTerrainBuffers({}, {});
  clearTerrainBuffers({getRegularGridAndSkirtIndicesAndEdgeIndices: () => null}, {});
  clearTerrainBuffers({getRegularGridAndSkirtIndicesAndEdgeIndices: () => ({indices:{}})}, {});
});
