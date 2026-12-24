// Coordinate, time, and telemetry helpers for routes/*/replay.json. Zero dependencies.
export function floorIndex(rows, t, key = x => x[0]) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (key(rows[mid]) <= t + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

const unit = q => {
  const n = Math.hypot(...q) || 1;
  return q.map(x => x / n);
};

function slerp(left, right, a) {
  const q = unit(left);
  let r = unit(right);
  let d = q.reduce((v, x, i) => v + x * r[i], 0);
  if (d < 0) { r = r.map(x => -x); d = -d; }
  if (d > 0.9995) return unit(q.map((x, i) => x + a * (r[i] - x)));
  const theta = Math.acos(Math.min(1, d));
  const u = Math.sin((1 - a) * theta) / Math.sin(theta);
  const v = Math.sin(a * theta) / Math.sin(theta);
  return q.map((x, i) => u * x + v * r[i]);
}

export function poseAt(poses, time) {
  const i = Math.max(0, floorIndex(poses, time));
  const left = poses[i], right = poses[i + 1];
  const a = right && right[0] > left[0]
    ? Math.max(0, Math.min(1, (time - left[0]) / (right[0] - left[0])))
    : 0;
  return {
    position: left.slice(1, 4).map((x, k) => right ? x + a * (right[k + 1] - x) : x),
    orientation: right ? slerp(left.slice(4), right.slice(4), a) : unit(left.slice(4)),
    lastSampleIndex: i,
  };
}

export function worldToVsim([x, y], h) {
  const [u, v, w] = h.map(row => row[0] * x + row[1] * y + row[2]);
  return Math.abs(w) > 1e-12 ? [u / w, v / w] : null;
}

// A camera row is [video time, flight time, x,y,z,qx,qy,qz,qw,hFov].
export function worldToCamera(point, camera, width, height) {
  if (!point || !camera) return null;
  const [x, y, z, w] = unit(camera.slice(5, 9));
  const [dx, dy, dz] = point.map((v, i) => v - camera[i + 2]);
  const depth = (1 - 2 * (y * y + z * z)) * dx + 2 * (x * y + w * z) * dy + 2 * (x * z - w * y) * dz;
  const right = 2 * (x * y - w * z) * dx + (1 - 2 * (x * x + z * z)) * dy + 2 * (y * z + w * x) * dz;
  const down = 2 * (x * z + w * y) * dx + 2 * (y * z - w * x) * dy + (1 - 2 * (x * x + y * y)) * dz;
  if (depth <= 1e-8) return null;
  const f = width / (2 * Math.tan(camera[9] * Math.PI / 360));
  return [width / 2 + f * right / depth, height / 2 + f * down / depth];
}

// Distance from 2D point to polyline (for exact cross-track deviation in meters).
export function distanceToPolyline(px, py, poly) {
  if (!poly?.length) return 0;
  if (poly.length === 1) return Math.hypot(px - poly[0][0], py - poly[0][1]);
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const ax = poly[i][0], ay = poly[i][1];
    const bx = poly[i + 1][0], by = poly[i + 1][1];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best) best = d;
  }
  return best;
}

// Convert AirSim NED XYZW quaternion to heading in degrees (0 = North, 90 = East).
export function headingDegrees(q) {
  if (!Array.isArray(q) || q.length < 4) return 0;
  const [x, y, z, w] = unit(q);
  const fx = 1 - 2 * (y * y + z * z); // North
  const fy = 2 * (x * y + w * z);     // East
  return ((Math.atan2(fy, fx) * 180 / Math.PI) + 360) % 360;
}

// Precompute route-level telemetry curve and per-decision diagnostics once per route load.
export function buildTelemetry(replay) {
  const poses = replay.poses ?? [];
  const ref = replay.reference_xy ?? [];
  const goal = ref.at(-1) ?? null;
  const groundZ = Number(replay.vsim?.reference_plane_z ?? 0);

  // Downsample curve (~240 points) for fast timeline sparkline and corridor stats.
  const targetSamples = 240;
  const stride = Math.max(1, Math.floor(poses.length / targetSamples));
  const series = [];
  let sumCte = 0, maxCte = 0, inCorridor = 0, totalFlown = 0;

  // Cumulative flown distance array at pose resolution.
  const cumDist = new Float32Array(poses.length);
  for (let i = 1; i < poses.length; i++) {
    const dx = poses[i][1] - poses[i - 1][1];
    const dy = poses[i][2] - poses[i - 1][2];
    const dz = poses[i][3] - poses[i - 1][3];
    totalFlown += Math.hypot(dx, dy, dz);
    cumDist[i] = totalFlown;
  }

  for (let i = 0; i < poses.length; i += stride) {
    const p = poses[i];
    const cte = distanceToPolyline(p[1], p[2], ref);
    const goalDist = goal ? Math.hypot(p[1] - goal[0], p[2] - goal[1]) : 0;
    const alt = groundZ - p[3];
    series.push({t: p[0], cte, goalDist, alt});
    sumCte += cte;
    if (cte > maxCte) maxCte = cte;
    if (cte <= 20) inCorridor++;
  }
  if (poses.length && series.at(-1)?.t !== poses.at(-1)[0]) {
    const p = poses.at(-1);
    const cte = distanceToPolyline(p[1], p[2], ref);
    const goalDist = goal ? Math.hypot(p[1] - goal[0], p[2] - goal[1]) : 0;
    series.push({t: p[0], cte, goalDist, alt: groundZ - p[3]});
    sumCte += cte;
    if (cte > maxCte) maxCte = cte;
    if (cte <= 20) inCorridor++;
  }

  const count = Math.max(1, series.length);
  const decisions = (replay.decisions ?? []).map(d => {
    const cte = Array.isArray(d.position) ? distanceToPolyline(d.position[0], d.position[1], ref) : null;
    const locErr = (Array.isArray(d.position) && Array.isArray(d.C))
      ? Math.hypot(d.position[0] - d.C[0], d.position[1] - d.C[1])
      : null;
    const goalDist = (Array.isArray(d.position) && goal)
      ? Math.hypot(d.position[0] - goal[0], d.position[1] - goal[1])
      : null;
    const predGoalDist = (Array.isArray(d.C) && Array.isArray(d.G))
      ? Math.hypot(d.C[0] - d.G[0], d.C[1] - d.G[1])
      : null;
    return {...d, cte_m: cte, loc_err_m: locErr, goal_dist_m: goalDist, pred_goal_dist_m: predGoalDist};
  });

  const validLocs = decisions.map(d => d.loc_err_m).filter(Number.isFinite);
  const meanLocErr = validLocs.length ? validLocs.reduce((a, b) => a + b, 0) / validLocs.length : null;
  const steadyWall = decisions.slice(1).map(d => d.predict_wall_seconds).filter(Number.isFinite).sort((a, b) => a - b);
  const medianWall = steadyWall.length ? steadyWall[Math.floor(steadyWall.length / 2)] : null;

  return {
    series,
    cumDist,
    decisions,
    goal,
    groundZ,
    summary: {
      meanCte: sumCte / count,
      maxCte,
      corridorPct: (inCorridor / count) * 100,
      totalFlown,
      meanLocErr,
      medianWall,
    },
  };
}

export function replayState(replay, videoTime, telemetry = null) {
  const ci = Math.max(0, floorIndex(replay.camera, videoTime));
  const camera = replay.camera[ci] ?? null;
  const nextCamera = replay.camera[ci + 1];
  // Keep the video-to-flight mapping continuous between frames (including holds).
  const fraction = camera && nextCamera && nextCamera[0] > camera[0]
    ? Math.max(0, Math.min(1, (videoTime - camera[0]) / (nextCamera[0] - camera[0]))) : 0;
  const t = camera ? camera[1] + fraction * ((nextCamera?.[1] ?? camera[1]) - camera[1])
                   : Math.min(Math.max(0, videoTime), replay.report.flight_seconds);
  const decisionList = telemetry?.decisions ?? replay.decisions;
  const i = floorIndex(decisionList, t, d => d.t);
  const latest = decisionList[i] ?? null;
  const pose = poseAt(replay.poses, t);
  const alpha = latest ? 1 - 0.48 * Math.max(0, Math.min(1, (t - latest.t - 0.5) / 2.6)) : 0;

  // Instantaneous ground speed over a small window (~0.3s) for smooth HUD readout.
  const idx = pose.lastSampleIndex;
  // Extra decision frames can be only milliseconds apart. Measure over
  // elapsed flight time so that the last tiny interval cannot dominate.
  const prevIdx = Math.max(0, floorIndex(replay.poses, t - .2));
  const nextIdx = Math.min(replay.poses.length - 1, Math.max(idx+1,floorIndex(replay.poses,t+.2)));
  const pA = replay.poses[prevIdx], pB = replay.poses[nextIdx];
  let speed = 0;
  if (latest?.state !== 'STOP' && pA && pB && pB[0] - pA[0] > 1e-4) {
    speed = Math.hypot(pB[1] - pA[1], pB[2] - pA[2]) / (pB[0] - pA[0]);
  }
  const groundZ = telemetry?.groundZ ?? Number(replay.vsim?.reference_plane_z ?? 0);
  const goal = telemetry?.goal ?? replay.reference_xy?.at(-1) ?? null;
  const cte = distanceToPolyline(pose.position[0], pose.position[1], replay.reference_xy);
  const goalDist = goal ? Math.hypot(pose.position[0] - goal[0], pose.position[1] - goal[1]) : 0;
  const altitude = groundZ - pose.position[2];
  const heading = headingDegrees(pose.orientation);
  const flownDist = telemetry?.cumDist?.[idx] ?? 0;

  return {
    t,
    camera,
    pose,
    latest,
    decisionIndex: i,
    alpha,
    metrics: {
      altitude,
      speed,
      cte,
      goalDist,
      heading,
      flownDist,
    },
    flown: replay.poses.slice(0, idx + 1).map(row => row.slice(1, 4)).concat([pose.position]),
    flownVectors: decisionList.slice(0, i + 1).filter(d => d.F && d.state !== 'STOP').map(d => [d.position, d.F]),
  };
}
