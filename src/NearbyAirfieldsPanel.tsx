import { useEffect, useMemo, useState } from "react";
import { MapPin, Search } from "lucide-react";
import AirfieldViews from "./AirfieldViews";
import { PMTiles } from "pmtiles";
import type { Camera } from "./types";
import type { FlightArea } from "./LiveFlightPanel";
import {
  loadNearbyAirfields,
  nearbyAirfieldRadiusKm,
  type NearbyAirfield,
} from "./nearbyAirfields.js";
import "./nearby-airfields.css";

const displayStep = 18;
const airportTypes = new Set([
  "large_airport",
  "medium_airport",
  "small_airport",
]);
const airfieldTypes: Record<string, string> = {
  large_airport: "Large airport",
  medium_airport: "Medium airport",
  small_airport: "Small airport",
  heliport: "Heliport",
  closed: "Closed airfield",
  seaplane_base: "Seaplane base",
  balloonport: "Balloonport",
};

export default function NearbyAirfields({
  area,
  onCamera,
  onPlace,
}: {
  area: FlightArea;
  onCamera: (camera: Camera) => void;
  onPlace: (place: FlightArea) => void;
}) {
  const { lat, lon } = area;
  const key = `${lat},${lon}`;
  const [result, setResult] = useState<{
    key: string;
    items?: NearbyAirfield[];
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [allTypes, setAllTypes] = useState(false);
  const [limit, setLimit] = useState(displayStep);
  const current = result?.key === key ? result : undefined;
  const rows = useMemo(() => {
    const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const needle = fold(query.trim());
    const terms = needle.split(/\s+/).filter(Boolean);
    const filtered = (current?.items || []).filter((item) => {
      if (!allTypes && !airportTypes.has(item.type)) return false;
      const search = [
        item.name,
        item.ident,
        item.icao,
        item.iata,
        item.municipality,
      ]
        .join(" ")
        .toLocaleLowerCase();
      const text = fold(search);
      return terms.every(term => text.includes(term));
    });
    if (!needle) return filtered;
    const exact = (item: NearbyAirfield) =>
      [item.iata, item.icao, item.ident].some(code => code?.toLowerCase() === needle);
    return filtered.sort((a, b) => Number(exact(b)) - Number(exact(a)));
  }, [current, query, allTypes]);

  useEffect(() => {
    const controller = new AbortController();
    const reader = new PMTiles(
      new URL("/catalog.pmtiles", window.location.href).href,
    );
    const timeout = window.setTimeout(() => {
      controller.abort();
      setResult({
        key,
        error: "The airfield catalogue took too long to load.",
      });
    }, 12000);
    loadNearbyAirfields(reader, { lat, lon }, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setResult({ key, items });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ key, error: "The airfield catalogue could not load." });
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [key, lat, lon, attempt]);

  return (
    <div className="cinema-airfields">
      <label className="cinema-search">
        <Search size={17} aria-hidden="true" />
        <input
          type="search"
          value={query}
          aria-label="Find a nearby airfield"
          placeholder="Airport name or code"
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(displayStep);
          }}
        />
      </label>
      <div className="cinema-airfield-filters">
        <span>
          Within {nearbyAirfieldRadiusKm} km of the flight scan center
        </span>
        <label className="cinema-check">
          <input
            type="checkbox"
            checked={allTypes}
            onChange={(event) => {
              setAllTypes(event.target.checked);
              setLimit(displayStep);
            }}
          />
          All airfield types
        </label>
      </div>
      {!current && (
        <p className="cinema-muted" role="status">
          Loading nearby airfields…
        </p>
      )}
      {current?.error && (
        <div className="cinema-notice cinema-search-retry" role="status">
          <span>{current.error}</span>
          <button
            type="button"
            onClick={() => {
              setResult(undefined);
              setAttempt((previous) => previous + 1);
            }}
          >
            Retry airfields
          </button>
        </div>
      )}
      {current?.items && !rows.length && (
        <p className="cinema-muted" role="status">
          {query.trim()
            ? "No nearby airfields match your search."
            : "No airfields match in this scan area."}
        </p>
      )}
      {rows.length > 0 && (
        <ul
          className="cinema-airfield-results"
          aria-label="Nearby airfield results"
        >
          {rows.slice(0, limit).map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() =>
                  onPlace({ lat: item.lat, lon: item.lon, name: item.name })
                }
              >
                <MapPin size={15} aria-hidden="true" />
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {[
                      item.iata || item.icao || item.ident,
                      airfieldTypes[item.type] || "Airfield",
                      `${Math.round(item.distance)} km`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
              </button>
              <AirfieldViews airportId={item.id} code={item.icao || item.ident} onPhoto={onCamera} />
            </li>
          ))}
        </ul>
      )}
      {rows.length > limit && (
        <button
          type="button"
          className="cinema-airfield-more"
          onClick={() => setLimit((size) => size + displayStep)}
        >
          Show more airfields · {rows.length - limit} left
        </button>
      )}
      <a
        className="cinema-airfield-credit"
        href="https://ourairports.com/data/"
        target="_blank"
        rel="noreferrer"
      >
        Airfield reference data · OurAirports ↗
      </a>
    </div>
  );
}
