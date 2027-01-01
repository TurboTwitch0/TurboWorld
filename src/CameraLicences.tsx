import type { Camera } from "./types";

// A fitted wall hides individual player footers. Keep each required
// credit once, including when a temporary view changes the operator.
const notices = new Map([
  ["drivebc", {
    text: "Contains information licensed under the Open Government Licence – British Columbia.",
    href: "https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc",
  }],
  ["calgary", {
    text: "Contains information licensed under the Open Government Licence – City of Calgary.",
    href: "https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa/",
  }],
]);

export default function CameraLicences({ cameras, wall = false }: { cameras: Camera[]; wall?: boolean }) {
  const networks = new Set(cameras.map(c => String(c.details?.network)));
  const credits = [...networks].flatMap(network => {
    const credit = notices.get(network);
    return credit ? [
      <a key={network} className="tw-camera-provenance" href={credit.href}
        target="_blank" rel="noreferrer">{credit.text}</a>,
    ] : [];
  });
  if (!credits.length) return null;
  return wall ? <div className="tw-wall-credits">{credits}</div> : <>{credits}</>;
}
