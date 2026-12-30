import { cameraEndpoint, readCameraListing } from "../lib/cameraEndpoint.js";
import { japanStations, japanFrame } from "../lib/japanImages.js";

function resolve(id) {
  const station = japanStations.get(id);
  if (!station) return;
  const volcano = station.source === "jma";
  return {
    url: station.page, lifetimeMs: volcano ? 120_000 : 600_000, contentType: "application/json",
    async decode(response, now) {
      const page = await readCameraListing(response, 128 * 1024);
      const path = volcano
        ? /file_array\[0\]\s*=\s*"(\.\.\/camera\/\d{3}_[0-9A-F]{8}\/(\d{14})\.jpg)"/.exec(page)
        : /<img\s+src="(\.\/camera_img\/\d{1,3}_c\/image\/\d{4}\/\d{2}\/\d{2}\/NCS(\d{15,19})\.jpg)"/.exec(page);
      if (!path) throw new Error("Missing operator image");
      const { url } = japanFrame(station, path[2], now());
      // Reject a reassigned view, even on this same publisher's domain.
      if (url !== new URL(path[1], station.page).href) throw new Error("View changed");
      return JSON.stringify({ station: id, stamp: path[2] });
    },
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();
