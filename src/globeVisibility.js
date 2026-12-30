/** Reject degenerate, non-finite or behind-camera points before asking Cesium
 * to project. A tracked aircraft in cockpit view coincides with the eye. */
export function inFrontOfCamera(position, eye, direction) {
  if (!position || !eye || !direction) return false;
  const x = position.x - eye.x;
  const y = position.y - eye.y;
  const z = position.z - eye.z;
  const depth = x * direction.x + y * direction.y + z * direction.z;
  return Number.isFinite(depth) && depth > 1;
}

/** Project a batch member using the same 3D perspective transform and CSS
 * viewport for the whole visibility pass. The matrix is Cesium's column-major
 * projection × view. The output is scratch space, never a retained position.
 */
export function projectMarker(matrix, position, width, height, out) {
  const { x, y, z } = position;
  const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  // With perspective, w is distance along the camera's forward vector.
  if (!(w > 1) || !Number.isFinite(w)) return;
  const clipZ = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
  if (clipZ < 0 || !Number.isFinite(clipZ)) return;
  const clipX = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
  const clipY = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
  out.x = (1 + clipX / w) * width / 2;
  out.y = (1 - clipY / w) * height / 2;
  if (Number.isFinite(out.x) && Number.isFinite(out.y)) return out;
}

export function validGlobeView(view) {
  return !!view && Number.isFinite(view.lat) && Math.abs(view.lat) <= 90 &&
    Number.isFinite(view.lon) && Math.abs(view.lon) <= 180 &&
    Number.isFinite(view.height) && view.height > 0 && view.height <= 50_000_000 &&
    Number.isFinite(view.heading) && Number.isFinite(view.pitch) && Math.abs(view.pitch) <= 90 &&
    (view.duration == null || (Number.isFinite(view.duration) && view.duration >= 0));
}

export function densityLimits(width, height, cameraHeight, tracking, pitch = -Math.PI / 2) {
  const compact = width < 720 || height < 500;
  const zoom = Math.max(0, Math.log2(28_000_000 / Math.max(30,cameraHeight)));
  const area = Math.min(1.35, Math.max(0.65,width * height / (compact ? 340000 : 1100000)));
  // An oblique view compresses hundreds of distant reports into the horizon.
  // The altitude alone cannot represent the useful scale of that view.
  const clamp = value => Math.min(1, Math.max(0, value));
  const oblique = tracking ? 1 :
    clamp((58 + pitch * 180 / Math.PI) / 34) * clamp((550000 - cameraHeight) / 440000);
  const overhead = Math.round(area * Math.min(compact ? 65 : 175,
    (compact ? 5 : 11) + zoom ** 1.8 * (compact ? 1.2 : 2.6)));
  const horizon = Math.max(3, Math.round(width / (compact ? 112 : 124)));
  const maxVisible = tracking ? (compact ? 5 : 9) :
    Math.round(overhead * (1 - oblique) + Math.min(overhead, horizon) * oblique);
  const typical = compact ? 42 : 38;
  const minSpacing = tracking ? (compact ? 70 : 84) :
    Math.round(typical + oblique * (108 - typical));
  return {compact, zoom, maxVisible, minSpacing, oblique};
}

/** Group points in CSS pixels using real camera locations as anchors. The
 * selected camera always keeps its identity, even when locations coincide.
 * @param {{id:string,x:number,y:number}[]} points
 * @param {number} spacing
 * @param {string} [selectedId]
 * @returns {Map<string,number>}
 */
export function clusterCameras(points, spacing, selectedId) {
  const bins = new Map();
  const counts = new Map();
  if (!Number.isFinite(spacing) || spacing < 1) return counts;
  const selected = selectedId ? points.find(point => point.id === selectedId) : undefined;
  const radius2 = spacing * spacing;
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    if (point === selected) {
      counts.set(point.id, 1);
      continue;
    }
    if (selected && (selected.x - point.x) ** 2 + (selected.y - point.y) ** 2 < 28 * 28) continue;
    const col = Math.floor(point.x / spacing), row = Math.floor(point.y / spacing);
    let closest;
    let best = radius2;
    for (let x = col - 1; x <= col + 1; x++) {
      for (let y = row - 1; y <= row + 1; y++) {
        const cell = bins.get(`${x},${y}`);
        if (!cell) continue;
        for (const other of cell) {
          const distance = (point.x - other.x) ** 2 + (point.y - other.y) ** 2;
          if (distance < best) { closest = other; best = distance; }
        }
      }
    }
    if (closest) counts.set(closest.id, counts.get(closest.id) + 1);
    else {
      const key = `${col},${row}`;
      const cell = bins.get(key);
      if (cell) cell.push(point);
      else bins.set(key,[point]);
      counts.set(point.id,1);
    }
  }
  return counts;
}

/**
 * Project the local horizontal velocity onto the camera screen. A heading
 * relative to geographic north is not a screen angle on a tilted globe.
 * Position and camera vectors are Earth-fixed, angles are in degrees.
 * Returns Cesium's counterclockwise sprite rotation in radians.
 */
export function aircraftScreenRotation(sample, position, camera) {
  const { lon, lat, heading } = sample;
  if (![lon, lat, heading].every(Number.isFinite)) return 0;
  const unit = Math.PI / 180;
  const east = Math.sin(heading * unit);
  const north = Math.cos(heading * unit);
  const sinLon = Math.sin(lon * unit), cosLon = Math.cos(lon * unit);
  const northXY = -north * Math.sin(lat * unit);
  const vx = northXY * cosLon - east * sinLon;
  const vy = northXY * sinLon + east * cosLon;
  const vz = north * Math.cos(lat * unit);
  const {positionWC: eye, directionWC: forward, rightWC: right, upWC: up} = camera;
  const px = position.x - eye.x, py = position.y - eye.y, pz = position.z - eye.z;
  const depth = px * forward.x + py * forward.y + pz * forward.z;
  if (!(depth > 1)) return 0;
  // Perspective division changes direction away from the optical axis.
  const rate = (vx * forward.x + vy * forward.y + vz * forward.z) / depth;
  const x = vx - px * rate, y = vy - py * rate, z = vz - pz * rate;
  const dx = x * right.x + y * right.y + z * right.z;
  const dy = x * up.x + y * up.y + z * up.z;
  return dx * dx + dy * dy > 1e-12 ? -Math.atan2(dx, dy) : 0;
}

/** Position the aircraft and the horizon inside the map left between the
 * top bar and a portrait flight sheet. Coordinates are CSS pixels relative
 * to the globe, so density changes do not move a target behind its panel.
 * @param {number} height
 * @param {number} top
 * @param {number} bottom
 * @param {number} fovy vertical field of view, radians
 */
export function portraitTrackingFrame(height, top, bottom, fovy) {
  if (![height, top, bottom, fovy].every(Number.isFinite) || height <= 0 ||
      fovy <= 0 || fovy >= Math.PI || bottom <= top || top < 0 || bottom > height)
    return { lift:0, horizon:0, showLabel:true };
  const available = bottom - top;
  const target = top + available * 0.56;
  const horizon = top + available * 0.35;
  const tilt = y => Math.atan(Math.max(0, 1 - 2*y/height)*Math.tan(fovy/2));
  return { lift:tilt(target), horizon:tilt(horizon), showLabel:available >= 138 };
}

/** Apparent horizon drops as the selected aircraft gains height. The view
 * is an observer camera. It never infers the aircraft's attitude from track. */
export function cockpitPitch(altitude, horizon = 0) {
  if (!Number.isFinite(altitude) || !Number.isFinite(horizon) || horizon <= 0)
    return -Math.PI / 90;
  const dip = Math.acos(6371008.8 / (6371008.8 + Math.max(0, altitude)));
  return -Math.min(Math.PI/3, dip + horizon);
}

/** Keep complete unselected silhouettes outside the controls. The popup
 * still lists all projected reports, including those obscured by a panel.
 * @param {{x:number,y:number}} point
 * @param {number} width
 * @param {number} height
 * @param {{left:number,right:number,top:number,bottom:number}[]} occupied
 * @param {number} padding
 */
export function clearAircraftTarget({x,y},width,height,occupied,padding=18) {
  return x >= padding && x <= width-padding && y >= padding && y <= height-padding &&
    !occupied.some(rect => x+padding > rect.left && x-padding < rect.right &&
      y+padding > rect.top && y-padding < rect.bottom);
}

/** Rank the shown markers before other reports in this viewport. Compute
 * this list on demand only when the flight picker is actually open.
 * @param {{id:string,x:number,y:number}[]} reports
 * @param {Set<string>} markers
 * @param {number} width
 * @param {number} height
 */
export function trafficOrder(reports,markers,width,height) {
  return reports.map(({id,x,y}) => ({
    id,
    shown: markers.has(id),
    distance: (x-width/2)**2 + (y-height/2)**2,
  })).sort((a,b) => Number(b.shown)-Number(a.shown) ||
    a.distance-b.distance || a.id.localeCompare(b.id));
}
