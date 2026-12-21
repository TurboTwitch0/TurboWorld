/** Terrain3D publishes 257 × 257 vertex heights (the outer edge is shared).
 * Select existing heights at power-of-two intervals. Keeping all four boundary
 * corners on the original tile avoids stretching data across adjacent tiles.
 * No averaging, invented elevations or flattening of missing data.
 * @param {{width:number,height:number,pixels:ArrayLike<number>[],mask?:ArrayLike<number>}} tile
 * @param {number} step
 */
export function elevationGrid(tile, step) {
  const { width, height, pixels, mask } = tile;
  if (width !== 257 || height !== 257 || !pixels?.[0] || pixels[0].length !== width * height ||
      ![2, 4, 8].includes(step)) throw new Error("Unexpected elevation tile dimensions");
  const size = 256 / step + 1;
  const buffer = new Float32Array(size * size);
  let target = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const source = y * width + x;
      const value = pixels[0][source];
      if ((mask && !mask[source]) || !Number.isFinite(value) || value < -12_000 || value > 9000)
        throw new Error("Elevation sample missing");
      buffer[target++] = value;
    }
  }
  return { buffer, width: size, height: size };
}
