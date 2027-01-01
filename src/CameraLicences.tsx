import type { Camera } from "./types";
import { fotoWebcamPage } from "./publishedStreams.js";

// A fitted wall hides individual player footers. Keep required notices
// visible even when a temporary camera changes the operator.
const notices = new Map([
  ["avwx", {
    text: "Weather data from AviationWX.org",
    href: "https://terms.aviationwx.org/",
  }],
  ["meteoswiss", {
    text: "Source: MeteoSwiss",
    href: "https://www.meteoswiss.admin.ch/about-us/legal-basis.html",
  }],
  ["metno", {
    text: "MET Norway · CC BY 4.0",
    href: "https://creativecommons.org/licenses/by/4.0/",
  }],
  ["chmi", {
    text: "ČHMÚ · CC BY 4.0",
    href: "https://creativecommons.org/licenses/by/4.0/",
  }],
  ["galicia", {
    text: "MeteoGalicia e Consellería de Medio Ambiente e Cambio Climático da Xunta de Galicia",
    href: "https://www.meteogalicia.gal/web/aviso-legal",
  }],
  ["drivebc", {
    text: "Contains information licensed under the Open Government Licence – British Columbia.",
    href: "https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc",
  }],
  ["calgary", {
    text: "Contains information licensed under the Open Government Licence – City of Calgary.",
    href: "https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa/",
  }],
]);

// These source links lead directly to the published station. Use the
// required credit as the link text instead of a second operator link.
export function stationCredit(camera: Camera) {
  const network = camera.details?.network;
  return network === "avwx" || network === "meteoswiss" ? notices.get(network)?.text : undefined;
}

// A long list in front of the wall can push even the first picture
// off a landscape phone. In that case keep notices with the pictures.
export function needsTileCredits(cameras: Camera[]) {
  const networks = new Set(cameras.map(c => String(c.details?.network)));
  return networks.has("fweu") || [...networks].filter(network => notices.has(network)).length > 2;
}

export default function CameraLicences({ cameras, wall = false }: { cameras: Camera[]; wall?: boolean }) {
  const networks = new Set(cameras.map(c => String(c.details?.network)));
  const credits = [...networks].flatMap(network => {
    const credit = notices.get(network);
    return credit ? [
      <a key={network} className="tw-camera-provenance" href={credit.href}
        target="_blank" rel="noreferrer">{credit.text}</a>,
    ] : [];
  });
  // Foto-Webcam requires a separate, visible link for each picture.
  // Outside the fitted wall the player's ordinary source link is visible.
  if (wall) for (const camera of cameras) {
    const href = fotoWebcamPage(camera);
    if (href) credits.push(
      <a key={camera.id} className="tw-camera-provenance" href={href}
        target="_blank" rel="noreferrer">{camera.source}</a>,
    );
  }
  if (!credits.length) return null;
  return wall ? <div className="tw-wall-credits">{credits}</div> : <>{credits}</>;
}
