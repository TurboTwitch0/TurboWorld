import directory from "./camera-data/airfield-pages.json" with { type: "json" };

/** @typedef {[string,string,number,number,string,string,[number,string][]]} Station */
const stations = /** @type {Station[]} */ (directory.stations);
const byCode = new Map(stations.map(station => [station[0], station]));

/** The link comes from the reviewed operator index, never a saved item's URL.
 * @param {unknown} code */
export function airfieldViews(code) {
  const airport = typeof code === "string" ? byCode.get(code.toUpperCase()) : undefined;
  return airport?.[6].map(([id, direction]) => ({
    id: "dgac-" + airport[0] + "-" + id, direction,
    url: "https://aipchile.dgac.gob.cl/camara/show/id/" + id,
  })) ?? [];
}

// Keep the DGAC pages out of the embedded camera and playback counts.
// Use the published airport position rather than guessing a camera mount.
/** @returns {import("./types").Camera[]} */
export function airfieldCameraPages() {
  return stations.flatMap(([icao, iata, lat, lon, town, name]) =>
    airfieldViews(icao).map(({id, direction, url}) => ({
      id, kind: "cameras", lat, lon, url,
      title: town + " · " + icao + " · " + direction,
      source: "DGAC Chile",
      description: name + (iata ? " (" + iata + ")" : "") +
        ". The pin marks the airfield. Check the photo time on the DGAC page.",
      details: {
        mediaType: "external", mode: "external", autoRefresh: false,
        operator: "DGAC Chile", network: "dgac", site: "dgac:" + icao,
        directoryDate: directory.retrieved, icao, ...(iata && { iata }),
        ...(icao === "SCRM"
          ? { region: "antarctica", country: "Antarctica", continent: "Antarctica" }
          : { region: "chile", country: "Chile", continent: icao === "SCIP" ? "Oceania" : "South America" }),
      },
    })));
}
