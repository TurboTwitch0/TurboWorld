import japan from "../src/camera-data/japan.json" with { type: "json" };
export { japan };

// These two operators publish a page with a time-stamped image, not a
// permanent image URL. Never synthesize a frame from the device clock.
const jmaBase = "https://www.data.jma.go.jp/vois/data/obs/";
const parkBase = "https://www.sizenken.biodic.go.jp/";
export const japanStations = new Map();

for (const source of ["jma", "moej"]) {
  const volcano = source === "jma";
  for (const [code, lat, lon, title, localName, directory] of japan[source]) {
    const page = volcano ? jmaBase + "volcam/volcam.php?VC=" + code : parkBase + "view_new.php?no=" + code;
    japanStations.set(source + "-" + code, {
      source, code, lat, lon, title, localName, directory, page, retrieved: japan.retrieved,
      refreshSeconds: volcano ? 300 : 1800,
    });
  }
}

/** Resolve only a publisher-provided, recent Japan Standard Time stamp.
 * @param {object} station
 * @param {unknown} stamp
 * @param {number} [now]
 */
export function japanFrame(station, stamp, now = Date.now()) {
  const volcano = station.source === "jma";
  if (typeof stamp !== "string" || !(volcano ? /^\d{14}$/ : /^\d{15,19}$/).test(stamp))
    throw new Error("Invalid camera timestamp");
  const date = stamp.slice(0, 4) + "-" + stamp.slice(4, 6) + "-" + stamp.slice(6, 8);
  const time = stamp.slice(8, 10) + ":" + stamp.slice(10, 12) + ":" + stamp.slice(12, 14);
  const local = date + "T" + time;
  const captured = Date.parse(local + "+09:00");
  // Date.parse can silently normalize 31 February or 24:00.
  if (!Number.isFinite(captured) || new Date(captured + 9 * 3_600_000).toISOString().slice(0, 19) !== local ||
      captured > now + 120_000 || now - captured > (volcano ? 30 : 140) * 60_000)
    throw new Error("No current camera image");
  if (volcano ? !/^\d{3}_[0-9A-F]{8}$/.test(station.directory) : !/^\d{1,3}$/.test(station.code))
    throw new Error("Unknown viewpoint");
  const url = volcano ? jmaBase + "camera/" + station.directory + "/" + stamp + ".jpg" :
    parkBase + "camera_img/" + station.code + "_c/image/" + date.replaceAll("-", "/") + "/NCS" + stamp + ".jpg";
  return { url, time: new Date(captured).toISOString() };
}
