import keelung from "../src/camera-data/keelung.json" with { type: "json" };
import { stationUrl } from "./keelungFrame.js";

export { keelung };
const stations = new Map(keelung.rows.map(([id, , , , key]) => [id, stationUrl(key)]));

/** @param {string} id */
export function stationMedia(id) {
  return stations.get(id);
}
