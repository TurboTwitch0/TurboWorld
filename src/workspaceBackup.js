import { validateFence, validIdentifier } from "./workspace.js";
import { normalizeDirectorScenes } from "./directorScenes.js";
import { decodeHistory, encodeHistory } from "./historyStorage.js";
import { cameraFilters } from "./cameraFilters.js";

export const backupLimit = 10_000_000;
export const noteLimit = 50_000;
const prefix = "turboworld.";
const format = "TurboWorld workspace";
const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const string = (v) => typeof v === "string";
const bool = (v) => typeof v === "boolean";
const oneOf = (...choices) => (v) => choices.includes(v);
const denied = new Set(["__proto__", "constructor", "prototype"]);
const id = (v) => validIdentifier(v) && !denied.has(v);
const list = (max, validate) => (v) => Array.isArray(v) && v.length <= max && v.every(validate);
const unique = (values) => new Set(values).size === values.length;
const ids = (max) => (v) => list(max, id)(v) && unique(v);
const records = (max, test) => (v) => list(max, test)(v) && unique(v.map(item => item.id));
const coords = (v) => Number.isFinite(v.lat) && Math.abs(v.lat) <= 90 &&
  Number.isFinite(v.lon) && Math.abs(v.lon) <= 180;
const timestamp = (v) => Number.isFinite(v) ? Number.isFinite(new Date(v).getTime()) :
  string(v) && Number.isFinite(Date.parse(v));
const time = (v) => string(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const observationKinds = ["earthquakes","events","flights","iss","cameras","airports","ports","power",
  "cables","markets","conflict","ships","weather","news","custom","places","countries","broadcasts","quotes","search"];
const layers = new Set([...observationKinds, "radar", "catalogAirports", "flightTrails", "infrastructure"]);
const deskKinds = new Set([...observationKinds, "watchlist", "health", "airQuality", "spaceWeather"]);
function validUrl(value, httpsOnly = false) {
  if (!string(value)) return false;
  try {
    const u = new URL(value);
    return !u.username && !u.password && (u.protocol === "https:" || (!httpsOnly && u.protocol === "http:"));
  } catch { return false; }
}
function observation(v) {
  if (!record(v) || !id(v.id) || !observationKinds.includes(v.kind) || !string(v.title) ||
      !v.title.trim() || !(coords(v) || (["news", "quotes"].includes(v.kind) && v.lat == null && v.lon == null)) ||
      (v.time != null && !timestamp(v.time)) || (v.url && !validUrl(v.url)) ||
      (v.source != null && !string(v.source)) || (v.description != null && !string(v.description)) ||
      (v.details != null && !record(v.details))) return false;
  if (v.kind === "countries" && v.details?.iso3 != null && !id(v.details.iso3)) return false;
  if (v.kind === "cameras") {
    for (const key of ["streamUrl", "providerUrl", "snapshotUrl", "fallbackImageUrl"]) {
      if (v.details?.[key] && !validUrl(v.details[key], key !== "providerUrl")) return false;
    }
  }
  return true;
}
function scenes(v) {
  if (!Array.isArray(v)) return false;
  const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && timestamp(value) &&
    new Date(value).toISOString().slice(0,10) === value && value >= "2000-02-24" &&
    value <= new Date().toISOString().slice(0,10);
  const scenes = normalizeDirectorScenes(v, date);
  return scenes.every((scene,i) => {
    const raw = v[i];
    return id(raw.id) && raw.id === scene.id && string(raw.title) && raw.title === scene.title &&
      (raw.duration == null || raw.duration === scene.duration) &&
      (raw.date == null || raw.date === scene.date) &&
      (raw.compareDate == null || raw.compareDate === scene.compareDate) &&
      (raw.split == null || (Number.isFinite(raw.split) && raw.split >= 0.05 && raw.split <= 0.95));
  });
}
const mapStyle = oneOf("dark","light","satellite");
const perFeed = validateValue => v => record(v) &&
  Object.entries(v).every(([tab, value]) => ["flights","cameras","events","news","markets"].includes(tab) && validateValue(value));
const atlasSettings = {
  globe: bool, autoScan: bool, freshOnly: bool, showFlightCoverage: bool, compactFlightOpen: bool,
  cameraRegion: v => string(v) && v.length > 0 && v.length <= 80,
  cameraFilter: oneOf(...cameraFilters.map(({id}) => id)),
  flightFilter: oneOf("airborne","all","jets","military","emergency"),
  explorerSaved: perFeed(bool), explorerSorts: perFeed(oneOf("default","speed","az","recent","nearest")),
};
const rules = {
  layers: v => record(v) && Object.entries(v).every(([key, value]) => layers.has(key) && bool(value)),
  clarityVersion: v => Number.isSafeInteger(v) && v >= 0 && v <= 2,
  basemap: mapStyle, clearMapStyle: mapStyle,
  viewMode: oneOf("3d", "atlas"),
  performanceMode: oneOf("auto", "quality", "performance"),
  renderQuality: oneOf("speed","native","4k","auto"),
  globeAutoScan: bool, weatherFahrenheit: bool,
  atlasOptions: v => record(v) && Object.entries(v).every(([key, value]) =>
    Object.hasOwn(atlasSettings, key) && atlasSettings[key](value)),
  flightListOptions: v => record(v) && oneOf("all","airborne")(v.traffic) &&
    oneOf("default","nearest","recent","speed")(v.sort) &&
    ["onlySaved","onlyFresh","mapMatches"].every(k => v[k] === undefined || bool(v[k])),
  desk: records(100, v => record(v) && id(v.id) && deskKinds.has(v.kind) &&
    oneOf("list","table","tiles","figure")(v.format) && oneOf("newest","name","magnitude","speed")(v.sort) &&
    string(v.filter) && v.filter.length <= 100 && bool(v.wide)),
  director: scenes,
  cameras: records(16, v => observation(v) && v.kind === "cameras" && v.id.startsWith("camera-custom-") &&
    oneOf("image","video")(v.details?.mode) && validUrl(v.details?.streamUrl, true) &&
    (!v.details?.mediaType || oneOf("snapshot", "hls", "video", "clip", "youtube")(v.details.mediaType))),
  wallIds: ids(16),
  wallLayout: oneOf("grid","hero","rotate"),
  wallSeconds: oneOf(10,15,30,60),
  quietHours: v => record(v) && time(v.start) && time(v.end),
  quietEnabled: bool,
  history: list(5000, v => observation(v) && ["flights","iss"].includes(v.kind) &&
    Number.isFinite(v.observedAt ?? v.recordedAt) && (!v.positionStatus || v.positionStatus === "observed") &&
    !v.details?.modelBased && !v.details?.imported),
  imported: records(5000, v => observation(v) && coords(v) && v.details?.imported === true),
  watchIds: ids(10000),
  watchRecords: v => record(v) && Object.entries(v).every(([key, item]) => observation(item) && item.id === key),
  fences: records(500, v => record(v) && id(v.id) && validateFence(v).name === v.name),
  alerts: records(250, v => record(v) && id(v.id) && id(v.fenceId) && id(v.itemId) && string(v.fenceName) &&
    string(v.title) && observationKinds.includes(v.kind) && coords(v) && (v.time == null || timestamp(v.time)) &&
    (v.read === undefined || bool(v.read)) && (v.receivedAt === undefined || timestamp(v.receivedAt))),
  seenAlerts: ids(100000),
  note: v => string(v) && v.length <= noteLimit,
};

function safeValues(value, depth = 0) {
  if (depth > 30) throw new Error("Workspace data is nested too deeply.");
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Invalid number in workspace.");
    return;
  }
  for (const key of Object.keys(value)) {
    if (denied.has(key)) throw new Error("Unsafe workspace property.");
    safeValues(value[key], depth + 1);
  }
}
function validate(key, value) {
  if (!Object.hasOwn(rules, key)) throw new Error("Unrecognized workspace setting.");
  safeValues(value);
  if (!rules[key](value)) throw new Error(`Invalid workspace data for ${key}.`);
  return value;
}
function decode(key, raw) {
  // The original notebook and wall layout were saved as unquoted strings.
  if (key === "note" || (key === "wallLayout" && rules.wallLayout(raw))) return raw;
  try {
    const value = JSON.parse(raw);
    return key === "history" ? decodeHistory(value) : value;
  }
  catch { throw new Error(`Unable to read stored ${key}. No data was replaced.`); }
}
function encode(key, value) {
  if (key === "history") return encodeHistory(value);
  return key === "note" ? value : JSON.stringify(value);
}

/** @template T @param {string} key @param {T} fallback @param {() => void} [invalid] @returns {T} */
export function readSetting(key, fallback, invalid) {
  try {
    const raw = localStorage.getItem(prefix + key);
    if (raw == null) return fallback;
    return validate(key, decode(key, raw));
  } catch {
    invalid?.();
    return fallback;
  }
}

/** Preserve the exact value observed by this tab. A scheduled flush or a
 * pagehide handler may run after a second tab has restored, cleared, or
 * damaged this origin's history. Never silently replace that version.
 * @param {() => Pick<Storage, "getItem" | "setItem" | "removeItem">} getStorage
 */
export function openHistoryStore(getStorage = () => globalThis.localStorage) {
  const key = prefix + "history";
  /** @type {string | null | undefined} */
  let saved;
  let damagedRaw;
  return {
    load() {
      damagedRaw = undefined;
      try {
        const raw = getStorage().getItem(key);
        damagedRaw = raw;
        const items = raw === null ? [] : validate("history", decode("history", raw));
        saved = raw;
        damagedRaw = undefined;
        return items;
      } catch {
        saved = undefined;
        return [];
      }
    },
    check() {
      if (saved === undefined) return "damaged";
      try {
        return getStorage().getItem(key) === saved ? "current" : "changed";
      } catch { return "unavailable"; }
    },
    /** @param {unknown[]} items @param {string} [prepared] */
    flush(items, prepared) {
      if (saved === undefined) return "damaged";
      try {
        const storage = getStorage();
        const next = prepared ?? encodeHistory(items);
        // A second tab can edit its workspace while compression is running.
        if (storage.getItem(key) !== saved) return "changed";
        if (saved !== next) storage.setItem(key, next);
        saved = next;
        return "saved";
      } catch { return "unavailable"; }
    },
    clear() {
      const storage = getStorage();
      const current = storage.getItem(key);
      const expected = saved === undefined ? damagedRaw : saved;
      // Allow clearing a damaged value only if it is still the one we read.
      // An already empty log has no reports left to overwrite.
      if (current !== expected && current !== null && current !== "[]") {
        throw new WorkspaceChanged("History changed in another tab. Reload before clearing it.");
      }
      storage.removeItem(key);
      damagedRaw = undefined;
      saved = null;
    },
  };
}

function checkSize(text) {
  if (!string(text) || text.length > backupLimit || new TextEncoder().encode(text).length > backupLimit)
    throw new Error("Choose a workspace JSON file no larger than 10 MB.");
}
function verifyFile(file) {
  if (!record(file) || file.format !== format || file.version !== 1 ||
    !string(file.createdAt) || !timestamp(file.createdAt) || !record(file.data) ||
    !Object.keys(file.data).length || Object.keys(file).some(k => !["format","version","createdAt","data"].includes(k)))
    throw new Error("Choose a valid TurboWorld workspace backup (version 1).");
  for (const [key, value] of Object.entries(file.data)) validate(key, value);
  return file;
}
export function parseWorkspace(text) {
  checkSize(text);
  let file;
  try { file = JSON.parse(text); }
  catch { throw new Error("This workspace file is not valid JSON."); }
  return verifyFile(file);
}
export function exportWorkspace(storage, overrides = {}) {
  const data = {};
  for (const key of Object.keys(rules)) {
    const raw = storage.getItem(prefix + key);
    // A buffered value must not conceal damage in persisted history/notes.
    if (raw !== null) data[key] = validate(key, decode(key, raw));
    if (Object.hasOwn(overrides, key)) data[key] = overrides[key];
  }
  const text = JSON.stringify(verifyFile({ format, version: 1, createdAt: new Date().toISOString(), data }));
  checkSize(text);
  return text;
}

/** Prepare all replacements before touching storage. Free space first so a
 * quota failure can be rolled back in reverse order without using more space.
 * Only our allowlist may change. Other origin storage is never cleared. */
export function writeWorkspace(storage, changes, replace = false) {
  const operations = [];
  if (!record(changes)) throw new Error("Invalid workspace settings.");
  for (const [key, value] of Object.entries(changes)) validate(key, value);
  for (const key of replace ? Object.keys(rules) : Object.keys(changes)) {
    const name = prefix + key;
    const next = Object.hasOwn(changes, key) ? encode(key, changes[key]) : null;
    const before = storage.getItem(name);
    // Timed alert matches and saved-flight refreshes can run without a
    // manual edit. Only a confirmed restore can replace unreadable records.
    if (!replace && before !== null && before !== next &&
        ["watchIds", "watchRecords", "alerts", "seenAlerts"].includes(key)) {
      validate(key, decode(key, before));
    }
    if (before !== next)
      operations.push({ name, next, before, delta: (next?.length ?? 0) - (before?.length ?? 0) });
  }
  operations.sort((a,b) => a.delta - b.delta);
  const set = (key, value) => value === null ? storage.removeItem(key) : storage.setItem(key, value);
  const applied = [];
  try {
    for (const op of operations) {
      set(op.name, op.next);
      applied.push(op);
    }
  } catch {
    let damaged = false;
    for (const op of applied.reverse()) {
      try { set(op.name, op.before); } catch { damaged = true; }
    }
    throw new Error(damaged ?
      "Storage failed during rollback. Keep your backup and check available browser storage before reloading." :
      "Browser storage is unavailable or full. Your previous workspace was preserved.");
  }
}
export function restoreWorkspace(storage, text) {
  const {data} = parseWorkspace(text);
  writeWorkspace(storage, data, true);
}

// Even a GeoJSON export of aircraft must come back as personal markers.
// Keep its ID for repeated imports and legacy watchlist references.
export function asImportedPoint(item) {
  return { ...item, kind: "custom", source: "Imported GeoJSON", details: { imported: true } };
}

export function writeImports(storage, previous, next) {
  const raw = storage.getItem(prefix + "imported");
  const current = raw === null ? [] : validate("imported", decode("imported", raw)).map(asImportedPoint);
  if (JSON.stringify(current) !== JSON.stringify(previous)) {
    throw new Error("Imported points changed in another tab. Reload before editing them.");
  }
  writeWorkspace(storage, { imported: next });
}

const emptyCollections = {
  fences: [], alerts: [], seenAlerts: [], watchIds: [], watchRecords: {}, cameras: [], wallIds: null, note: "",
};

export class WorkspaceChanged extends Error {}

/** Reject a stale edit before changing any key. A timer in an older tab can
 * otherwise resurrect a deleted area or replace a restored notebook. */
export function checkWorkspaceEdit(storage, previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (!Object.hasOwn(emptyCollections, key)) throw new Error("Unknown workspace collection.");
    const raw = storage.getItem(prefix + key);
    const current = raw === null ? emptyCollections[key] : validate(key, decode(key, raw));
    if (JSON.stringify(current) !== JSON.stringify(value)) {
      throw new WorkspaceChanged("This workspace changed in another tab. Reload before editing it.");
    }
  }
}

/** Keep the seen markers for remaining zones, including IDs containing colons.
 * Dropping a zone does not remove its reports from the user's alert history. */
export function writeZones(storage, previous, next, seen) {
  if (next.length > 500) throw new Error("Remove a zone to make room for another.");
  checkWorkspaceEdit(storage, {fences:previous, seenAlerts:seen});
  const keep = new Set(next.map(zone => encodeURIComponent(zone.id)));
  const seenAlerts = seen.filter(id => keep.has(id.split(":")[0]));
  writeWorkspace(storage, {fences:next, seenAlerts});
  return seenAlerts;
}
