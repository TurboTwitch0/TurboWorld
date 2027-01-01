import { ArrowRight, ExternalLink, LocateFixed, Route } from "lucide-react";
import type { RouteLookup } from "./useFlightRoute";
import { routeUrl } from "../lib/flightRoute.js";

type Props = {
  lookup: RouteLookup;
  expanded?: boolean;
  onView?: () => void;
  viewing?: boolean;
  following?: boolean;
};

export default function FlightRoutePanel({ lookup, expanded, onView, viewing, following }: Props) {
  const { route, status, direction } = lookup;
  if (!route) {
    if (!expanded) return null;
    return (
      <div className="route-message" role="status">
        {status === "failed" ? <>Route service unavailable. <button onClick={lookup.retry}>Retry</button></>
          : status === "limited" ? "The route provider asked us to wait. Retrying automatically."
          : status === "offline" ? "Route lookup will resume when connected."
          : status === "refreshing" || status === "loading" ? "Checking callsign reference…"
          : status === "paused" ? "Route lookup paused."
          : "No matching route for this report."}
      </div>
    );
  }
  const { origin, destination, callsign, distanceKm } = route;
  const label = origin.name + " to " + destination.name;
  const held = status === "offline" || status === "failed" || status === "limited" ||
    status === "refreshing" || status === "paused";
  const lastCheck = held && lookup.checkedAt
    ? "VRS reference checked " + new Date(lookup.checkedAt).toUTCString() : undefined;
  return (
    <section className="flight-route" aria-label="Callsign route reference">
      <div className="route-head">
        <div>
          <div className="route-airports" title={label}>
            <b title={origin.name}>{origin.code}</b>
            <ArrowRight size={16} aria-label="to" />
            <b title={destination.name}>{destination.code}</b>
            <span>{Math.round(distanceKm / 1.852).toLocaleString()} nm</span>
          </div>
          <span className="route-caption" data-held={held || undefined} title={lastCheck}>
            {held ? "Cached" : "VRS reference"} · Unconfirmed
          </span>
        </div>
        {onView && (
          <button className="route-action" type="button" onClick={onView} aria-pressed={viewing}
            title={viewing ? "Return to the aircraft" : following ? "Pause Follow and view reference route" : "View great-circle reference on the map"}>
            {viewing ? <LocateFixed size={16} /> : <Route size={16} />}
            {viewing ? "Aircraft" : "Route"}
          </button>
        )}
      </div>
      {viewing && <div className="reference-legend">
        <i />Great circle · {direction?.away ? `Track away from ${destination.code}` : "Actual track may differ"}
      </div>}
      {expanded && <>
        {held && <div role="status" className="route-message">
          {lastCheck && lastCheck + ". "}
          {status === "offline" ? "Offline. The reference will refresh when connected."
            : status === "refreshing" ? "Refreshing route…"
            : status === "paused" ? "Route lookup paused."
            : status === "limited" ? "The provider asked us to wait. Retrying automatically."
            : <>Refresh failed. <button type="button" onClick={lookup.retry}>Retry</button></>}
        </div>}
        <p>{origin.name} ({origin.icao}) to {destination.name} ({destination.icao})</p>
        {direction && <p className="route-direction">
          Track {direction.track}° · Bearing to {destination.code} {direction.bearing}°
        </p>}
        <p>{direction?.away
          ? `The reported track points away from ${destination.code}. Aircraft can turn and callsigns can be reused.`
          : "The flight may take a different path. Callsigns can be reused."}</p>
        <a href={routeUrl(callsign)} target="_blank" rel="noreferrer">VRS standing data <ExternalLink size={13} /></a>
      </>}
    </section>
  );
}
