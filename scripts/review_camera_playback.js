// Review two regional HLS reports locally. Never fetch URLs from a report
// or edit the catalogue. Standard output contains candidate records only.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { publicCameras } from "../src/publicCameraDirectory.js";

const listed = new Map(publicCameras.filter(c => c.details.mediaType === "hls")
  .map(c => [c.id, c.details.streamUrl]));
const empty = value => Array.isArray(value) && value.length === 0;
const utc = value => typeof value === "string" && /(?:Z|\+00:00)$/.test(value)
  ? Date.parse(value) : NaN;

function index(report, browser) {
  if (report?.browser !== browser || !Array.isArray(report.entries) || !report.entries.length ||
      !empty(report.pending) || !empty(report.pageErrors) || !Array.isArray(report.unverified) ||
      !(utc(report.checkedAt) <= Date.now())) {
    throw new Error(`Expected a complete ${browser} report without page errors`);
  }
  const rows = new Map();
  for (const row of report.entries) {
    if (typeof row?.id !== "string" || !/^[\w-]{1,90}$/.test(row.id) || rows.has(row.id)) {
      throw new Error(`Missing, invalid or duplicate camera ID in ${browser}`);
    }
    rows.set(row.id, row);
  }
  return rows;
}

function picture(sample) {
  return Number.isSafeInteger(sample?.frames) && sample.frames >= 0 &&
    Number.isFinite(sample.seconds) && sample.seconds >= 0 &&
    Number.isInteger(sample.width) && sample.width > 0 &&
    Number.isInteger(sample.height) && sample.height > 0;
}

function advances(report, row, url) {
  if (!row || !url || row.published !== url || row.type !== "hls" ||
      report.unverified.includes(row.id) || !empty(row.failures) ||
      (row.id.startsWith("mdsha-") && row.trafficPicture !== "clear") ||
      !(utc(row.opened) < utc(row.checked) && utc(row.checked) <= utc(report.checkedAt))) return false;
  const { first, last } = row;
  return row.result === "advancing frames" && row.label === "Live HLS" &&
    picture(first) && picture(last) && last.label === "Live HLS" &&
    typeof first.session === "string" && first.session.length > 0 && first.session === last.session &&
    typeof first.mse === "boolean" && first.mse === last.mse &&
    last.frames > first.frames + 12 && last.seconds > first.seconds + 2.5;
}

export function reviewPlayback(chromium, webkit) {
  const c = index(chromium, "chromium");
  const w = index(webkit, "webkit");
  const eligible = {}, excluded = [];
  for (const id of [...new Set([...c.keys(), ...w.keys()])].sort()) {
    const url = listed.get(id);
    if (!advances(chromium, c.get(id), url) || !advances(webkit, w.get(id), url)) {
      excluded.push(id);
      continue;
    }
    const time = Math.max(utc(c.get(id).checked), utc(w.get(id).checked));
    eligible[id] = { url, checked: new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z") };
  }
  return { eligible, excluded };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw new Error("Pass chromium-providers.json and webkit-providers.json");
  const [c, w] = process.argv.slice(2).map(path => JSON.parse(readFileSync(path, "utf8")));
  const { eligible, excluded } = reviewPlayback(c, w);
  console.log(JSON.stringify(eligible, null, 2));
  if (excluded.length) {
    console.error("Missing or inconclusive playback evidence for", excluded.join(", "));
    process.exitCode = 1;
  }
}
