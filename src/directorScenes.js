/**
 * @typedef {object} DirectorScene
 * @property {string} id
 * @property {string} title
 * @property {import('./ImmersiveGlobe').GlobeView} view
 * @property {number} duration
 * @property {string} [date]
 * @property {string} [compareDate]
 * @property {number} [split]
 */

export const directorSceneLimit = 30;
export const minimumSceneDuration = 3;
export const maximumSceneDuration = 30;
export const defaultSceneDuration = 7;

/** @param {unknown} value @param {number} fallback */
export function directorSceneDuration(value, fallback = defaultSceneDuration) {
  const seconds =
    typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return fallback;
  return Math.min(
    maximumSceneDuration,
    Math.max(minimumSceneDuration, seconds),
  );
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function sceneId(value) {
  return typeof value === "string" && Boolean(value.trim());
}

/** @param {unknown} value @param {number} min @param {number} max @returns {value is number} */
function inRange(value, min, max) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

/**
 * Accept old stored arrays and exported Director files. Preserve the first
 * occurrence of each nonempty ID, reserving all supplied IDs before generating
 * replacements so a missing or repeated ID cannot displace an unrelated scene.
 * @param {unknown} input
 * @param {(value: string) => boolean} dateAvailable
 * @returns {DirectorScene[]}
 */
export function normalizeDirectorScenes(input, dateAvailable) {
  const entries = record(input) ? input.shots : input;
  if (!Array.isArray(entries) || entries.length > directorSceneLimit)
    throw new Error(
      `Choose a sequence with up to ${directorSceneLimit} shots.`,
    );

  const reserved = new Set(entries.map((entry) => entry?.id).filter(sceneId));
  const used = new Set();
  return entries.map((entry, index) => {
    if (!record(entry) || !record(entry.view))
      throw new Error("One of these camera positions is invalid.");
    const { lon, lat, height, heading, pitch } = entry.view;
    if (
      !inRange(lon, -180, 180) ||
      !inRange(lat, -90, 90) ||
      !inRange(height, 20, 50_000_000) ||
      typeof heading !== "number" ||
      !Number.isFinite(heading) ||
      !inRange(pitch, -90, 90)
    )
      throw new Error("One of these camera positions is invalid.");

    let id = entry.id;
    if (!sceneId(id) || used.has(id)) {
      const base = `scene-${index + 1}`;
      id = base;
      for (let suffix = 2; reserved.has(id) || used.has(id); suffix++)
        id = `${base}-${suffix}`;
    }
    used.add(id);
    const date =
      typeof entry.date === "string" && dateAvailable(entry.date)
        ? entry.date
        : undefined;
    const compareDate =
      date &&
      typeof entry.compareDate === "string" &&
      date !== entry.compareDate &&
      dateAvailable(entry.compareDate)
        ? entry.compareDate
        : undefined;
    const title =
      typeof entry.title === "string" && entry.title.trim()
        ? entry.title.slice(0, 70)
        : `Shot ${index + 1}`;

    return {
      id,
      title,
      view: { lon, lat, height, heading, pitch },
      duration: directorSceneDuration(entry.duration),
      ...(date && { date }),
      ...(compareDate && {
        compareDate,
        split: inRange(entry.split, 0.05, 0.95) ? entry.split : 0.5,
      }),
    };
  });
}

/** @param {DirectorScene[]} scenes */
export function serializeDirectorScenes(scenes) {
  return JSON.stringify(
    { name: "TurboWorld Director", shots: scenes },
    null,
    2,
  );
}
