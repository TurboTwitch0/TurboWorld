// Keep the saved key, the short Atlas label and the full selector names
// together. A subject can include multiple formats, including stills.
export const cameraFilters = /** @type {const} */ ([
  { id: "live", tab: "Live", label: "Verified live", full: "Playback-verified live streams", note: "Previously tested. Open a camera to check it now." },
  { id: "streams", tab: "HLS", label: "Streaming video", full: "HLS video streams", note: "Operator HLS video. Availability varies." },
  { id: "youtube", tab: "YouTube", label: "YouTube", full: "YouTube alternatives", note: "Official streams via YouTube." },
  { id: "clips", tab: "Clips", label: "Recent clips", full: "Recent traffic clips", note: "Recent traffic clips. Capture times vary." },
  { id: "snapshots", tab: "Images", label: "Snapshots", full: "Updating snapshots", note: "Still images that refresh periodically." },
  { id: "nature", tab: "Nature", label: "Nature", full: "Nature and weather", note: "Wildlife, parks, coastlines and weather stations." },
  { id: "roads", tab: "Roads", label: "Road cameras", full: "Road and traffic cameras", note: "Road conditions, traffic and crossings." },
  { id: "all", tab: "All", label: "All cameras", full: "All camera sources", note: "Video, recent clips, snapshots and links." },
]);

// This date describes an earlier playback check, never the age of the
// picture on screen. A catalogue update or a YouTube listing does not count.
let dateLabel;
export function playbackCheckDate(camera) {
  const d = camera.details;
  const checked = d?.liveVerifiedAt;
  if (d?.livePlaybackVerified !== true || d.mediaType !== "hls" ||
      typeof checked !== "string" || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(checked)) return;
  const date = new Date(checked);
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(checked.slice(0, 10))) return;
  dateLabel ??= new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
  return dateLabel.format(date);
}

// Use stable catalogue IDs. A title such as "Mountain Road" or "Park Avenue"
// is not evidence that a traffic camera shows wildlife or a national park.
const nature = new Set([
  "live-royal-cam", "live-alma-sky", "live-kalahari-desert", "live-nazare-coast",
  "live-koh-samui-bang-po", "live-fort-myers-beach", "live-portillo-laguna-del-inca",
  "live-camps-bay-beach", "live-durban-blue-waters", "live-ohope-beach",
  "live-douarnenez-beach", "live-penestin-beach", "live-tybee-beach",
]);

// The same network prefixes control subject filters and lazy directory
// loading on shared links. Keep featured and remote catalogues separate.
/** @param {string} id */
export function regionalCameraSubject(id) {
  if (/^(?:fweu|eso|ismar|ingv|jma|moej|jcg|geoslope|dwd|avwx|meteoswiss|metno|chmi|galicia|arso|usgs|nps|npolar|usap)-/.test(id))
    return "nature";
  if (/^(?:lta|sdot|iowa|mdsha|calgary|drivebc|qld|hktd|klcg|irca|vegvesen|fintraffic|dgt|cita|lyon|sct)-/.test(id))
    return "roads";
}

/** @param {string} id */
export function cameraSubject(id) {
  if (/^(?:geonet|noaa|nature|live-jeju)-/.test(id) || nature.has(id)) return "nature";
  if (/^(?:tfl|caltrans)-/.test(id)) return "roads";
  return regionalCameraSubject(id);
}
