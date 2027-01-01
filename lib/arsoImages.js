import slovenia from "../src/camera-data/slovenia.json" with { type: "json" };

const base = "https://vreme.arso.gov.si/uploads/probase/www/observ/webcam/";
const compass = {
  n: "North", ne: "Northeast", e: "East", se: "Southeast",
  s: "South", sw: "Southwest", w: "West", nw: "Northwest",
};

// Multiple lenses can share a weather station. A view is the station plus
// its compass direction, including across daylight saving transitions.
export const arsoStations = new Map();
for (const [number, lat, lon, name, folder, directions] of slovenia.rows) {
  for (const direction of directions) {
    const code = number + "-" + direction;
    const title = name + " · " + compass[direction];
    const page = "https://vreme.arso.gov.si/napoved/Ljubljana/kamere?cam=" +
      encodeURIComponent(name) + "&direction=" + direction;
    const listing = base + "json/sl/webcam_METEO-" + number + "_" + direction + "_data.json";
    arsoStations.set("arso-" + code, { code, lat, lon, title, page, folder, direction, listing });
  }
}
export const arsoDate = slovenia.retrieved;

// The station listing and file key both use UTC. Require an exact round
// trip because the date parser accepts some invalid days as the next month.
export function arsoFrame(station, stamp, now = Date.now()) {
  if (typeof stamp !== "string" || !/^\d{12}$/.test(stamp)) throw new Error("Invalid weather camera time");
  const time = stamp.slice(0, 4) + "-" + stamp.slice(4, 6) + "-" + stamp.slice(6, 8) +
    "T" + stamp.slice(8, 10) + ":" + stamp.slice(10) + ":00Z";
  const at = Date.parse(time);
  if (!Number.isFinite(at) || new Date(at).toISOString().replace(".000Z", "Z") !== time ||
      at > now + 120_000 || now - at > 40 * 60_000)
    throw new Error("No current weather camera image");
  const { folder, direction } = station;
  if (!/^[A-Za-z0-9_-]+$/.test(folder) || !Object.hasOwn(compass, direction))
    throw new Error("Unrecognized weather camera");
  const file = "siwc_" + stamp.slice(0, 8) + "-" + stamp.slice(8) + "_" + folder + "_" + direction + ".jpg";
  return { time, url: base + folder + "_dir/" + file };
}
