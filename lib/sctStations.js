import catalogue from "../src/camera-data/catalonia.json" with { type: "json" };

export { catalogue as catalonia };
const ids = new Set(catalogue.rows.map(row => "sct-" + row[0]));
const base = "https://mct.gencat.cat/mct2bo/";

/** @param {string} id */
export function sctStation(id) {
  if (!ids.has(id)) return;
  const name = id.slice(4) + ".gif";
  const prefix = base + "TransitCamera?nom=" + name + "&time";
  return {
    url: base + "RenderService?sctidcam=" + name,
    resolveTicket(location) {
      if (typeof location !== "string" || !location.startsWith(prefix)) return;
      const token = location.slice(prefix.length, prefix.length + 13);
      const url = prefix + token + "&visualitzacio=imatge";
      return /^\d{13}$/.test(token) && location === url ? url : undefined;
    },
  };
}
