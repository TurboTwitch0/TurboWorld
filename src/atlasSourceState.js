import { flightSourceState, newestFlightReport } from "./flightSourceState.js";
import { satellitePositionState } from "./satellitePosition.js";

export const feedsByName = {
  flights: "Regional aircraft",
  ships: "Baltic vessels",
  iss: "Space station",
  earthquakes: "Earthquakes",
  events: "Natural events",
  news: "World news",
  quotes: "Crypto markets",
  cameraLondon: "London cameras",
  cameraCalifornia: "California cameras",
};

/** @param {string} key @param {import('./types').FeedResult|undefined} feed
 * @param {boolean} paused @param {number} now */
export function sourceState(key, feed, paused, now) {
  if (paused) return "Paused";
  if (!feed) return "Connecting";
  if (feed.stale || feed.status === "unavailable") {
    return feed.items.length ? "Last known" : "Unavailable";
  }
  if (feed.partial) return "Partial";
  if (!feed.items.length) return "No reports";
  if (key === "flights") {
    return flightSourceState(feed, false, now - newestFlightReport(feed.items)) === "live"
      ? "Connected" : "Waiting for reports";
  }
  if (key === "iss") {
    const state = satellitePositionState(feed.items[0], false, now);
    if (state === "estimate") return "Orbit estimate";
    if (state !== "current") return "Last known";
  }
  return "Connected";
}

export function recordCount(count) {
  return count.toLocaleString() + (count === 1 ? " record" : " records");
}

export function positionTag(point) {
  if (!point) return "ISS POSITION";
  return point.details?.modelBased ? "ORBIT ESTIMATE" : "REPORTED POSITION";
}
