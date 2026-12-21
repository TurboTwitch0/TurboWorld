import { HeightmapEncoding, HeightmapTerrainData } from "cesium";
import Lerc from "lerc";
import { elevationGrid } from "./terrainGrid.js";

/**
 * ArcGIS returns LERC bytes before Cesium queues tessellation. Use existing
 * elevation samples to spend less GPU time on small triangles. Cesium 1.147
 * does not expose a public accessor for untessellated bytes. If that layout,
 * the source format or coverage changes, leave the original tile intact.
 * @param {import("cesium").TerrainData} tile
 * @param {number} level
 */
function lighterTile(tile, level) {
  if (
    tile._encoding !== HeightmapEncoding.LERC ||
    !(tile._buffer instanceof ArrayBuffer) ||
    tile._width !== 257 || tile._height !== 257 ||
    !Number.isInteger(tile.childTileMask)
  ) return tile;
  try {
    const grid = elevationGrid(Lerc.decode(tile._buffer), level < 9 ? 8 : 4);
    return new HeightmapTerrainData({
      ...grid,
      childTileMask: tile.childTileMask,
      waterMask: tile.waterMask,
      structure: tile._structure,
    });
  } catch {
    return tile;
  }
}

/** Delegate requests to the native provider at every zoom. This preserves
 * Cesium's cancellation, throttling, coverage checks and imagery detail.
 * @param {import('cesium').ArcGISTiledElevationTerrainProvider} source
 * @returns {import('cesium').TerrainProvider}
 */
export function softwareTerrain(source) {
  return {
    tilingScheme: source.tilingScheme,
    credit: source.credit,
    availability: source.availability,
    errorEvent: source.errorEvent,
    hasWaterMask: source.hasWaterMask,
    hasVertexNormals: source.hasVertexNormals,
    getLevelMaximumGeometricError: level => source.getLevelMaximumGeometricError(level),
    getTileDataAvailable: (x, y, level) => source.getTileDataAvailable(x, y, level),
    loadTileDataAvailability: (x, y, level) => source.loadTileDataAvailability(x, y, level),
    requestTileGeometry(x, y, level, request) {
      return source.requestTileGeometry(x, y, level, request)?.then(tile => lighterTile(tile, level));
    },
  };
}
