import { isRotorcraft } from "./flightReadings.js";

// A representative shape only, never an inferred type or a flight detail.
// Keep one stable subregion per shape in both Cesium sprite sheets.
export const airframes = /** @type {const} */ ([
  "plane", "rotorcraft", "rearjet", "quadjet", "twinprop", "highwing", "singleprop",
]);

/** @typedef {typeof airframes[number]} Airframe */
/** @type {Map<string, Airframe>} */
const types = new Map();

/** @param {Airframe} family @param {string} designators */
function register(family, designators) {
  for (const code of designators.split(" ")) types.set(code, family);
}

// ICAO type designators only. In particular, most jets in the same weight
// class have very different engine positions. Don't use speed or callsign.
register("rearjet", "CRJ1 CRJ2 CRJ7 CRJ9 CRJX E135 E145 E45X E35L E545 E550 E50P E55P");
register("rearjet", "DC91 DC92 DC93 DC94 DC95 MD81 MD82 MD83 MD87 MD88 MD90 B712 F70 F100");
register("rearjet", "C500 C510 C525 C25A C25B C25C C550 C560 C56X C650 C680 C68A C700 C750");
register("rearjet", "CL30 CL35 CL60 GLEX GL5T GL7T GLF4 GLF5 GLF6 G280 GA5C GA6C LJ35 LJ45 LJ60 LJ75");
register("quadjet", "A342 A343 A345 A346 A388 B741 B742 B743 B744 B748 B74R B74S");
register("twinprop", "AT43 AT44 AT45 AT46 AT72 AT73 AT75 AT76 DH8A DH8B DH8C DH8D F50");
register("highwing", "C150 C152 C162 C170 C172 C175 C177 C180 C182 C185 C206 C207 C208 C210");
register("singleprop", "PC12 TBM7 TBM8 TBM9 SR20 SR22 S22T P28A P28B P28R P28T PA32 PA46 M600");

/** @param {import('./types').Observation | undefined} item
 *  @returns {Airframe}
 */
export function airframeFor(item) {
  if (isRotorcraft(item)) return "rotorcraft";
  const code = item?.kind === "flights" && item.details?.aircraftType;
  return typeof code === "string" ? types.get(code) || "plane" : "plane";
}

/** @param {Airframe} family */
export function hasPropeller(family) {
  return family === "rotorcraft" || family === "twinprop" || family === "highwing" || family === "singleprop";
}

// Geometry of the local assets in metres, not a claim about the actual
// aircraft. Match screen coverage at the fixed 24° rear-quarter camera.
const span = { plane:37, rotorcraft:11.4, rearjet:25.8, quadjet:66, highwing:11.13,
  singleprop:16.26, twinprop:28.5 };

/** @param {Airframe} family */
export function followRange(family, width, height, fovy) {
  if (![width, height, fovy].every(Number.isFinite) ||
      width <= 0 || height <= 0 || fovy <= 0 || fovy >= Math.PI) return 380;
  const desired = Math.max(84, Math.min(116, Math.min(width, height) * .14));
  const focal = height / (2 * Math.tan(fovy / 2));
  const distance = span[family] * Math.cos(24 * Math.PI / 180) * focal / desired;
  return Math.min(4200, Math.max(60, distance));
}
