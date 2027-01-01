import { airframes, type Airframe } from "./airframes.js";

// An atlas texture is bilinearly sampled when rotated. A 128–256 px
// source minified to 24 px skips the coverage pixels along the wing edges.
// Keep one shared texture near the displayed density on each screen.
export function aircraftRasterSize(density: number) {
  return density > 2.25 ? 128 : density > 1.25 ? 96 : 48;
}

// Shared north-facing twinjet for the map texture and the flight list.
// Slightly exaggerated nacelles and tailplanes stay legible at icon scale.
export const aircraftPath = [
  "M32 3 C29 3 27 9 27 15 L27 22 L21 25.5 L21 23 Q21 21 19 21",
  "Q17 21 17 23 L17 28 L4 36 L4 42 L27 35 L28.5 49 L19 55 L19 60",
  "L32 56.5 L45 60 L45 55 L35.5 49 L37 35 L60 42 L60 36 L47 28",
  "L47 23 Q47 21 45 21 Q43 21 43 23 L43 25.5 L37 22 L37 15 C37 9 35 3 32 3 Z",
].join(" ");

// Rounded cabin facing north, four main rotor blades and a tapered tail.
export const rotorcraftPath = [
  "M32 4 C26 4 23 10 23 18 L7 7 L4 12 L21 25 L4 38 L8 43 L23 32",
  "Q24 38 29 40 L30 51 L21 54 L21 59 L30 57 L31 61 L34 61 L35 57",
  "L43 59 L43 54 L34 51 L35 40 Q40 38 41 32 L56 43 L60 38 L43 25",
  "L60 12 L57 7 L41 18 C41 10 38 4 32 4 Z",
].join(" ");

// At marker size the positions of the wing roots, nacelles and tail are
// more legible than surface details. The nose always faces straight up.
export const airframePath: Record<Airframe, string> = {
  plane: aircraftPath,
  rotorcraft: rotorcraftPath,
  rearjet: [
    "M32 3 Q27 5 28 21 L28 25 L6 37 L6 43 L28 36 L28 42 L25 42 L25 40",
    "Q22 37 20 40 L20 48 Q22 51 25 48 L28 47 L29 51 L20 56 L20 60 L32 57",
    "L44 60 L44 56 L35 51 L36 47 L39 48 Q42 51 44 48 L44 40 Q42 37 39 40",
    "L39 42 L36 42 L36 36 L58 43 L58 37 L36 25 L36 21 Q37 5 32 3 Z",
  ].join(" "),
  quadjet: [
    "M32 3 Q26 4 26 21 L22 24 L22 21 Q19 18 16 21 L16 28 L13 30 L13 27",
    "Q10 24 8 28 L8 33 L3 37 L3 43 L26 36 L28 49 L18 55 L18 60 L32 57",
    "L46 60 L46 55 L36 49 L38 36 L61 43 L61 37 L56 33 L56 28 Q54 24 51 27",
    "L51 30 L48 28 L48 21 Q45 18 42 21 L42 24 L38 21 Q38 4 32 3 Z",
  ].join(" "),
  twinprop: [
    "M32 4 Q27 4 27 15 L27 22 L24 22 L24 16 L20 12 L16 16 L16 24 L4 27 L4 33",
    "L17 34 L19 39 L22 39 L24 34 L27 34 L29 49 L20 54 L20 59 L32 57 L44 59",
    "L44 54 L35 49 L37 34 L40 34 L42 39 L45 39 L47 34 L60 33 L60 27 L48 24",
    "L48 16 L44 12 L40 16 L40 22 L37 22 L37 15 Q37 4 32 4 Z",
  ].join(" "),
  highwing: [
    "M32 6 Q26 6 26 14 L26 18 L6 19 Q3 20 3 23 L3 29 L26 30 L29 47 L20 51",
    "L20 56 L32 54 L44 56 L44 51 L35 47 L38 30 L61 29 L61 23 Q61 20 58 19",
    "L38 18 L38 14 Q38 6 32 6 Z",
  ].join(" "),
  singleprop: [
    "M32 3 Q28 4 26 22 L26 25 L4 31 L4 38 L27 36 L29 50 L20 54 L20 59 L32 57",
    "L44 59 L44 54 L35 50 L37 36 L60 38 L60 31 L38 25 L38 22 Q36 4 32 3 Z",
  ].join(" "),
};

/** North-facing. Keep the dark outline outside the illuminated fuselage. */
export function aircraftSprite(size: number, selected = false, tint = "#ffffff", airframe: Airframe = "plane") {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.dataset.aircraftSprite = selected ? "selected" : "ordinary";
  canvas.dataset.airframe = airframe;
  // Atlas reads the pixels of each small icon immediately. A readback
  // canvas avoids waiting for the map's WebGL queue seven times at startup.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return canvas;
  context.scale(size / 64, size / 64);
  if (selected) {
    context.beginPath();
    context.arc(32, 32, 27, 0, Math.PI * 2);
    context.strokeStyle = "#061522";
    context.lineWidth = 7;
    context.stroke();
    context.strokeStyle = "#ffe58a";
    context.lineWidth = 3;
    context.stroke();
    context.translate(32, 32);
    context.scale(0.67, 0.67);
    context.translate(-32, -32);
  }
  const shape = new Path2D(airframePath[airframe]);
  context.fillStyle = tint;
  context.strokeStyle = "#03111e";
  context.lineWidth = 5;
  context.lineJoin = "round";
  context.stroke(shape);
  context.fill(shape);
  return canvas;
}

/** One upload per density and selection state in the Cesium atlas. */
export function aircraftSheet(size: number, selected: boolean) {
  const sheet = document.createElement("canvas");
  sheet.width = size * airframes.length;
  sheet.height = size;
  sheet.dataset.aircraftSprite = selected ? "selected" : "ordinary";
  const context = sheet.getContext("2d");
  airframes.forEach((family, index) => {
    context?.drawImage(aircraftSprite(size, selected, "#ffffff", family), index*size, 0);
  });
  return sheet;
}

/** A circular position mark carries no invented direction for a parked or
 * untracked aircraft. The centre dot keeps it distinct from camera halos. */
export function aircraftPositionSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return canvas;
  context.beginPath();
  context.arc(32, 32, 16, 0, Math.PI * 2);
  context.fillStyle = "#10202c";
  context.fill();
  context.strokeStyle = "#071521";
  context.lineWidth = 11;
  context.stroke();
  context.strokeStyle = "#fff4bb";
  context.lineWidth = 5;
  context.stroke();
  context.fillStyle = "#fff4bb";
  context.beginPath();
  context.arc(32, 32, 6, 0, Math.PI * 2);
  context.fill();
  return canvas;
}
