import { StaleCameraFile } from "./cameraListing.js";

const base = "https://www.nps.gov/featurecontent/ard/webcams/";
const offsets = { PST: 8, PDT: 7, MST: 7, MDT: 6, CST: 6, CDT: 5, EST: 5, EDT: 4, HST: 10 };
const parks = new Map([
  ["mora", "P"], ["grca", "M"],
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
