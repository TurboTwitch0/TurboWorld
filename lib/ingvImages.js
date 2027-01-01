import { StaleCameraFile, stationFileSeconds } from "./cameraListing.js";

// INGV-OE station codes and coordinates from the EtnaTVChn and
// AeolianTVChn datasets. Only lenses with their own current public pages.
// Do not infer that every angle in a TV programme has a working still.
export const ingvStations = new Map();
const host = "https://www.ct.ingv.it";
for (const [name, lat, lon, title] of [
  ["Emov", 37.719, 15.0036, "Etna · La Montagnola · Visible"],
  ["Emot", 37.719, 15.0036, "Etna · La Montagnola · Thermal"],
  ["Ent", 37.614, 15.0191, "Etna · Nicolosi · Thermal"],
  ["Emct", 37.735, 15.089, "Etna · Monte Cagliato · Thermal"],
  ["Vlvh", 38.4457, 14.9481, "Vulcano · View from Lipari"],
  ["Vvt", 38.4045, 14.9628, "Vulcano · La Fossa · Thermal"],
  ["Scv", 38.8076, 15.2132, "Stromboli · Visible"],
  ["Sct", 38.8075, 15.2131, "Stromboli · Thermal"],
]) {
  const code = name.toLowerCase();
  const page = code.startsWith("e") ? "Webcam" : "WebcamE";
  const listing = host + "/sezioniesterne/webcam/" + page + ".php?Vulcano=" + name;
  ingvStations.set("ingv-" + code, { name, code, lat, lon, title, listing });
}

// Accept only a key present on the single-camera page. A key contains
// a UTC hour and a four-digit file number. The number is not a timestamp.
export function ingvFile(station, key, now = Date.now()) {
  if (!station || ingvStations.get("ingv-" + station.code) !== station ||
      typeof key !== "string" || !/^\d{14}$/.test(key))
    throw new Error("Invalid INGV file");
  const folder = key.slice(0, 8) + "/" + key.slice(8, 10) + "00";
  const date = key.slice(0, 4) + "-" + key.slice(4, 6) + "-" + key.slice(6, 8) +
    "T" + key.slice(8, 10) + ":00:00.000Z";
  const hour = Date.parse(date);
  if (!Number.isFinite(hour) || new Date(hour).toISOString() !== date ||
      hour > now + 120_000 || now - hour > 75 * 60_000)
    throw new Error("Expired INGV directory");
  const { name } = station;
  const url = host + "/dati/webcams/" + name + "/" + folder + "/" + name + key.slice(10) + ".jpg";
  return { url, hour };
}

// The HTML page refreshes more often than the image. Report the actual
// JPEG's file date. The time printed on the image is the observation time.
export function ingvFrame(station, data, now = Date.now()) {
  const { url, hour } = ingvFile(station, data.key, now);
  const at = Date.parse(data.time);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== data.time ||
      at < hour || at >= hour + 62 * 60_000 || at > now + 120_000)
    throw new Error("Invalid INGV image time");
  if (now - at > stationFileSeconds.ingv * 1000) throw new StaleCameraFile(at);
  return { url, time: data.time };
}
