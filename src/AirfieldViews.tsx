import { Camera, ChevronDown, ExternalLink } from "lucide-react";
import { airfieldViews } from "./airfieldPages.js";
import "./airfield-views.css";

export default function AirfieldViews({ code }: { code: unknown }) {
  const links = airfieldViews(code);
  if (!links.length) return null;
  return (
    <details className="airfield-views" key={links[0].id}>
      <summary>
        <Camera size={16} /> Airfield photos · DGAC
        <ChevronDown size={16} />
      </summary>
      <div>
        {links.map(({ id, direction, url }) => (
          <a key={id} href={url} target="_blank" rel="noreferrer"
            aria-label={direction + " camera at " + code + " on DGAC Chile"}>
            {direction} <ExternalLink size={14} />
          </a>
        ))}
      </div>
    </details>
  );
}
