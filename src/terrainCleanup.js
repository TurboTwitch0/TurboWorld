/**
 * Cesium 1.147 keeps its heightmap indices for the lifetime of the page.
 * GlobeSurfaceTile stores GPU buffers on those arrays under a per-renderer
 * ID. Even a destroyed buffer holds its GL context and the detached canvas.
 * Drop only entries for this viewer after viewer.destroy(). The shared
 * geometry and buffers belonging to other viewers must remain intact.
 *
 * This small compatibility adapter can be removed when the upstream cache
 * releases disposed contexts. Guard both undocumented properties on upgrade.
 * @param {{getRegularGridAndSkirtIndicesAndEdgeIndices?: Function}} provider
 * @param {WebGLRenderingContext | WebGL2RenderingContext} gl
 */
export function clearTerrainBuffers(provider, gl) {
  if (!gl || typeof provider?.getRegularGridAndSkirtIndicesAndEdgeIndices !== "function") return;
  // Fill tiles, default ellipsoid, lighter elevation grids and native Terrain3D.
  for (const size of [9, 16, 33, 65, 257]) {
    const grid = provider.getRegularGridAndSkirtIndicesAndEdgeIndices(size, size);
    const buffers = grid?.indices?.indexBuffers;
    if (!buffers || typeof buffers !== "object") continue;
    for (const [id, buffer] of Object.entries(buffers)) {
      if (buffer?._gl === gl) Reflect.deleteProperty(buffers, id);
    }
  }
}
