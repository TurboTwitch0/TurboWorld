import { haversineKm } from "./workspace.js";

/** @typedef {[number, number]} Coordinate Longitude, latitude in degrees. */
const rad = Math.PI / 180;

/** @param {Coordinate} point */
function unit([lon, lat]) {
  const radius = Math.cos(lat * rad);
  return [radius * Math.cos(lon * rad), radius * Math.sin(lon * rad), Math.sin(lat * rad)];
}

/** Interpolate drawing vertices on the shorter spherical arc. Never turn
 * these vertices into position reports. Antipodes have no unique short arc.
 * @param {Coordinate} a
 * @param {Coordinate} b
 * @returns {Coordinate[]}
 */
export function greatCircleArc(a, b) {
  const km = haversineKm(a[1], a[0], b[1], b[0]);
  const steps = Math.ceil(km / 30);
  if (steps <= 1) return [a, b];
  const u = unit(a);
  const v = unit(b);
  const dot = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  if (dot < -1 + 1e-10) return [];
  const angle = Math.acos(Math.min(1, dot));
  /** @type {Coordinate[]} */
  const path = [a];
  for (let i = 1; i < steps; i++) {
    const t = angle * i / steps;
    // The common 1/sin(angle) factor cancels when converting to lon/lat.
    const p = Math.sin(angle - t);
    const q = Math.sin(t);
    const x = p * u[0] + q * v[0];
    const y = p * u[1] + q * v[1];
    const z = p * u[2] + q * v[2];
    path.push([Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad]);
  }
  path.push(b);
  return path;
}

/** Cut the geometry at the date line so neither renderer draws a chord
 * across the rest of the world. Preserve the original reports and endpoints.
 * @param {Coordinate[]} coordinates
 * @returns {Coordinate[][]}
 */
export function splitAtDateline(coordinates) {
  if (coordinates.length < 2) return [];
  let path = [coordinates[0]];
  const paths = [path];
  for (let i = 1; i < coordinates.length; i++) {
    const [previousLon, previousLat] = coordinates[i - 1];
    const [lon, lat] = coordinates[i];
    const delta = lon - previousLon;
    if (Math.abs(delta) > 180) {
      const edge = previousLon > 0 ? 180 : -180;
      const wrapped = delta + 2 * edge;
      const latitude = wrapped
        ? previousLat + ((edge - previousLon) / wrapped) * (lat - previousLat)
        : previousLat;
      path.push([edge, latitude]);
      path = [[-edge, latitude]];
      paths.push(path);
    }
    path.push(coordinates[i]);
  }
  return paths;
}

export const mercatorLimit = 85.0511287798066;

/** Clip a sampled arc to the flat map. Clamping every polar vertex to
 * the same latitude would invent a horizontal segment along the edge.
 * @param {Coordinate[]} arc
 * @returns {Coordinate[][]}
 */
export function mercatorArc(arc) {
  const segments = [];
  for (const part of splitAtDateline(arc)) {
    let visible = [];
    for (let i = 0; i < part.length; i++) {
      const [lon, lat] = part[i];
      const inside = Math.abs(lat) <= mercatorLimit;
      if (i && inside !== (Math.abs(part[i - 1][1]) <= mercatorLimit)) {
        const [x, y] = part[i - 1];
        const edge = Math.sign(inside ? y : lat) * mercatorLimit;
        visible.push([x + (lon - x) * (edge - y) / (lat - y), edge]);
        if (!inside) {
          if (visible.length >= 2) segments.push(visible);
          visible = [];
        }
      }
      if (inside) visible.push(part[i]);
    }
    if (visible.length >= 2) segments.push(visible);
  }
  return segments;
}

/**
 * Keep an SVG dash pattern bounded even at street zoom, where the opposite
 * coast can be hundreds of millions of pixels offscreen. Clip each edge in
 * screen space, starting a new subpath after every gap or projection break.
 * @param {Coordinate[][]} paths
 * @param {(lon: number, lat: number) => { x: number, y: number }} project
 * @param {number} width
 * @param {number} height
 */
export function projectedArc(paths, project, width, height) {
  const right = width + 6, bottom = height + 6;
  const xy = (x, y) => x.toFixed(1) + " " + y.toFixed(1);
  let d = "";
  for (const part of paths) {
    let prior, drawing = false;
    for (const [lon, lat] of part) {
      const point = project(lon, lat);
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        prior = undefined;
        drawing = false;
        continue;
      }
      const a = prior;
      prior = point;
      if (!a) continue;
      const dx = point.x - a.x, dy = point.y - a.y;
      if ((a.x < -6 && point.x < -6) || (a.x > right && point.x > right) ||
          (a.y < -6 && point.y < -6) || (a.y > bottom && point.y > bottom)) {
        drawing = false;
        continue;
      }
      let start = 0, end = 1;
      if (dx) {
        start = Math.max(start, ((dx > 0 ? -6 : right) - a.x) / dx);
        end = Math.min(end, ((dx > 0 ? right : -6) - a.x) / dx);
      }
      if (dy) {
        start = Math.max(start, ((dy > 0 ? -6 : bottom) - a.y) / dy);
        end = Math.min(end, ((dy > 0 ? bottom : -6) - a.y) / dy);
      }
      if (start >= end) {
        drawing = false;
        continue;
      }
      if (!drawing) d += "M" + xy(a.x + start * dx, a.y + start * dy);
      d += "L" + xy(a.x + end * dx, a.y + end * dy);
      drawing = end === 1;
    }
  }
  return d;
}
