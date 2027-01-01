import { StaleCameraFile } from "./cameraListing.js";

const base = "https://www.nps.gov/featurecontent/ard/webcams/";
const offsets = { PST: 8, PDT: 7, MST: 7, MDT: 6, CST: 6, CDT: 5, EST: 5, EDT: 4, HST: 10 };
// Visibility stations on the NPS Air Quality map. Coordinates are approximate.
// Each row supplies the same station ID to the map and the time check.
export const airViews = [
  ["acad", "E", 44.38, -68.26, "Acadia", "McFarland Hill northeast"],
  ["bibe", "C", 29.33, -103.21, "Big Bend", "Panther Junction north"],
  ["brda", "M", 37.48, -112.24, "Bryce Canyon", "Yovimpa Point east"],
  ["grcd", "E", 35.56, -83.5, "Great Smoky Mountains", "Kuwohi east"],
  ["grsm", "E", 35.63, -83.94, "Great Smoky Mountains", "Look Rock east"],
  ["grte", "M", 43.67, -110.6, "Grand Teton", "Teton Science Center west"],
  ["maca", "C", 37.19, -86.1, "Mammoth Cave", "Green River Valley north-northwest"],
  ["noca", "P", 48.67, -121.27, "North Cascades", "Newhalem northwest"],
  ["olym", "P", 48.09, -123.8, "Olympic", "Lake Crescent southeast"],
  ["pore", "P", 38, -123.02, "Point Reyes", "Point Reyes Beach north-northeast"],
  ["seki", "P", 36.57, -118.78, "Sequoia and Kings Canyon", "Giant Forest southwest"],
  ["shen", "E", 38.62, -78.32, "Shenandoah", "Pinnacles northwest"],
  ["thro", "M", 46.9, -103.38, "Theodore Roosevelt", "Painted Canyon north-northwest"],
  ["wash", "E", 38.89, -77.07, "National Mall and Memorial Parks", "Netherlands Carillon east"],
];

const parks = new Map([
  ["mora", "P"], ["grca", "M"],
  ...airViews.map(([code, zone]) => [code, zone]),
]);

export function parkStation(id) {
  const code = /^nps-([a-z]{4})-air$/.exec(id)?.[1];
  const zone = parks.get(code);
  if (!zone) return;
  return {
    code, zone,
    listing: base + "json/" + code + "json.txt",
    preview: base + "images/" + code + ".jpg",
    photo: base + "images/" + code + "large.jpg",
  };
}

// The park service republishes its files periodically even when a sensor
// has stopped updating. Last-Modified can be days newer than imagedate.
// Parse the publisher's explicit offset independently of the viewer's zone.
export function parkObservation(station, stamp, now = Date.now()) {
  const parts = typeof stamp === "string" &&
    /^Updated (\d{2})\/(\d{2})\/(20\d{2}) (0[1-9]|1[0-2]):([0-5]\d) (AM|PM) ([A-Z]{3})$/.exec(stamp);
  if (!parts || parts[7][0] !== station.zone || !Object.hasOwn(offsets, parts[7]))
    throw new Error("Unknown park observation time");
  const [, month, day, year, hour, minute, meridian, zone] = parts;
  const h = Number(hour) % 12 + (meridian === "PM" ? 12 : 0);
  const local = Date.UTC(Number(year), Number(month) - 1, Number(day), h, Number(minute));
  const at = local + offsets[zone] * 3_600_000;
  if (new Date(local).toISOString().slice(0, 10) !== year + "-" + month + "-" + day ||
      at > now + 120_000) throw new Error("Invalid park observation time");
  if (now - at >= 45 * 60_000) throw new StaleCameraFile(at);
  return new Date(at).toISOString();
}
