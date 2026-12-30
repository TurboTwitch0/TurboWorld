// Public GeoNet Open Data, LC camera mounts with a current published view.
// Each UTC day has its own folder. A batch can be published an hour after
// the images were taken. The S3 object time is not the observation time.
const origin = "https://geonet-open-data.s3.ap-southeast-2.amazonaws.com/";
const day = 86400000;
const lookback = 2 * 3600000;
const listingYear = new Date().getUTCFullYear();

export const slopeStations = new Map();
for (const [code, name, lat, lon] of [
  ["FOXRB", "Rapanui Bluff", -43.498265, 170.093465],
  ["FOXVF", "Victoria Falls", -43.502881, 170.097863],
]) {
  const folder = (year) => "camera/landslide/images/" + year + "/" + code + "/" + code + ".01/";
  const listing = origin + "?list-type=2&prefix=" + folder(listingYear) + "&delimiter=/";
  slopeStations.set("geoslope-" + code, { code, name, lat, lon, folder, listing });
}

function hhmm(time) {
  return new Date(time).toISOString().slice(11, 16).replace(":", "");
}

// Only an exact dated key from the requested mount can select an image.
// Never follow a URL or accept a LastModified timestamp from this XML.
function latest(xml, root, date, station, midnight, now) {
  if (xml.length > 16384 || !xml.includes("<IsTruncated>false</IsTruncated>") ||
      !xml.includes("<Prefix>" + root + "</Prefix>") || !xml.trimEnd().endsWith("</ListBucketResult>"))
    throw new Error("Incomplete GeoNet listing");
  let frame;
  let newest = now - lookback;
  const prefix = root + date + ".";
  for (const [, key] of xml.matchAll(/<Key>([^<]{1,160})<\/Key>/g)) {
    const clock = key.slice(prefix.length, prefix.length + 4);
    if (!/^(?:[01]\d|2[0-3])[0-5]\d$/.test(clock) ||
        key !== prefix + clock + ".00." + station.code + ".01.jpg") continue;
    const at = midnight + (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(2))) * 60_000;
    if (at >= newest && at <= now) {
      newest = at;
      frame = { time: new Date(at).toISOString(), url: origin + key };
    }
  }
  return frame;
}

/** @param {string} id @param {string} listing @param {AbortSignal} signal */
export async function requestSlopeFrame(id, listing, signal, request = fetch, now = Date.now()) {
  const station = slopeStations.get(id);
  if (!station || station.listing !== listing) throw new Error("Unrecognized GeoNet station");
  // The previous day is needed only before the first upload after UTC
  // midnight. Limit each response to the latest two hours of 10-min stills.
  for (let midnight = Math.floor(now / day) * day; midnight + day > now - lookback; midnight -= day) {
    const year = new Date(midnight).getUTCFullYear();
    const ordinal = (midnight - Date.UTC(year, 0, 1)) / day + 1;
    const date = year + "." + String(ordinal).padStart(3, "0");
    const root = station.folder(year) + date + "/";
    const after = root + date + "." + hhmm(Math.max(midnight, now - lookback));
    signal.throwIfAborted();
    const response = await request(origin + "?list-type=2&prefix=" + root + "&max-keys=16&start-after=" + after,
      { signal, credentials: "omit", redirect: "error" });
    signal.throwIfAborted();
    if (!response.ok) return { response };
    if (!/^application\/xml\b/i.test(response.headers.get("Content-Type") || "") ||
        Number(response.headers.get("Content-Length")) > 16384) {
      void response.body?.cancel().catch(() => {});
      throw new Error("Unexpected GeoNet listing");
    }
    const xml = await response.text();
    signal.throwIfAborted();
    const frame = latest(xml, root, date, station, midnight, now);
    if (frame) return { response, frame };
  }
  throw new Error("No current GeoNet image");
}
