import {t, onLanguageChange} from './i18n.js';
// Interactive 3D flight reconstruction (pure Canvas 2D, zero dependencies).
// Visualizes recorded NED telemetry, VSIM satellite ground plane, 20m evaluation
// corridor, 3D altitude curtain, downward camera footprint, and CGRF vectors.
const P = {
  orange: '#ff9f43',
  orangeSoft: 'rgba(255, 159, 67, 0.28)',
  corridorFill: 'rgba(255, 159, 67, 0.085)',
  corridorStroke: 'rgba(255, 159, 67, 0.34)',
  blue: '#38bdf8',
  blueGlow: 'rgba(56, 189, 248, 0.32)',
  mint: '#34d399',
  mintGlow: 'rgba(52, 211, 153, 0.35)',
  C: '#38bdf8',
  G: '#fb7185',
  R: '#c084fc',
  F: '#34d399',
  amber: '#fbbf24',
  text: '#f1f5f9',
  muted: '#94a3b8',
  gridMajor: '#3b4f74',
  gridMinor: '#1c2840',
};

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const add = (a, b) => a.map((n, i) => n + b[i]);
const sub = (a, b) => a.map((n, i) => n - b[i]);
const mul = (a, s) => a.map(n => n * s);
const dot = (a, b) => a.reduce((acc, n, i) => acc + n * b[i], 0);
const norm = a => Math.hypot(...a);
const unit = a => mul(a, 1 / (norm(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const world = ([north, east, down]) => [east, -down, -north];
const valid = p => Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(Number.isFinite);
const rad = deg => deg * Math.PI / 180;
const deg = r => ((r * 180 / Math.PI) % 360 + 360) % 360;

export function invertHomography(mat) {
  const [[a, b, c], [d, e, f], [g, h, i]] = mat;
  const inv = [
    [e * i - f * h, c * h - b * i, b * f - c * e],
    [f * g - d * i, a * i - c * g, c * d - a * f],
    [d * h - e * g, b * g - a * h, a * e - b * d],
  ];
  const det = a * inv[0][0] + b * inv[1][0] + c * inv[2][0];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error('Invalid VSIM plane calibration');
  return inv.map(row => row.map(v => v / det));
}

function toXY(inverse, u, v) {
  const xyw = inverse.map(r => r[0] * u + r[1] * v + r[2]);
  if (!xyw.every(Number.isFinite) || Math.abs(xyw[2]) < 1e-10) return null;
  return xyw.slice(0, 2).map(k => k / xyw[2]);
}

function makeMap(replay) {
  const vsim = replay.vsim;
  const plane = Number(replay.map_plane_ned_z ?? vsim?.reference_plane_z ?? 0);
  if (!vsim?.world_xy_to_pixel || !vsim?.size_px?.every(n => n > 1)) return null;
  const inverse = invertHomography(vsim.world_xy_to_pixel);
  const [W, H] = vsim.size_px;
  const N = 14;
  const pixel = [], vertices = [];
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const uv = [W * i / N, H * j / N];
      const xy = toXY(inverse, uv[0] * (W - 1) / W, uv[1] * (H - 1) / H);
      if (!xy) return null;
      pixel.push(uv);
      vertices.push(world([...xy, plane]));
    }
  }
  const faces = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      faces.push([a, b, d], [a, d, c]);
    }
  }
  return {pixel, vertices, faces, outline: [0, N, vertices.length - 1, N * (N + 1)], W, H, base: -plane};
}

// Build +-radius metric corridor boundary around the 2D reference polyline in NED, converted to world coords.
function makeCorridor(refXY, z, radius = 20) {
  if (!refXY || refXY.length < 2) return null;
  // Subsample gently to keep polygon smooth and fast.
  const pts = [];
  for (let i = 0; i < refXY.length; i++) {
    const p = refXY[i];
    if (!pts.length || Math.hypot(p[0] - pts.at(-1)[0], p[1] - pts.at(-1)[1]) >= 2.2 || i === refXY.length - 1) {
      pts.push(p);
    }
  }
  if (pts.length < 2) return null;
  const left = [], right = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next[0] - prev[0], ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len, ny = tx / len;
    left.push(world([pts[i][0] + nx * radius, pts[i][1] + ny * radius, z]));
    right.push(world([pts[i][0] - nx * radius, pts[i][1] - ny * radius, z]));
  }
  // Goal 20m circle (SR@20 evaluation boundary).
  const goal = pts.at(-1);
  const goalRing = [];
  const segs = 36;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    goalRing.push(world([goal[0] + Math.cos(a) * radius, goal[1] + Math.sin(a) * radius, z]));
  }
  return {left, right, goalRing};
}

function bounds(points) {
  return [0, 1, 2].map(i => points.reduce(([min, max], p) => [Math.min(p[i], min), Math.max(p[i], max)], [Infinity, -Infinity]));
}

function qRotate([x, y, z, w], [a, b, c]) {
  const q = [x, y, z];
  const t = mul(cross(q, [a, b, c]), 2);
  return add([a, b, c], add(mul(t, w), cross(q, t)));
}

function connect(g, vertices) {
  let previous = false;
  g.beginPath();
  for (const p of vertices) {
    if (p) {
      if (previous) g.lineTo(p[0], p[1]);
      else g.moveTo(p[0], p[1]);
      previous = true;
    } else previous = false;
  }
}

function triangle(g, img, src, dst) {
  const [a, b, c] = src, [A, B, C] = dst;
  const X = b[0] - a[0], Y = b[1] - a[1], U = c[0] - a[0], V = c[1] - a[1], T = X * V - Y * U;
  if (Math.abs(T) < 1e-8) return;
  const ax = ((B[0] - A[0]) * V - (C[0] - A[0]) * Y) / T;
  const cy = (X * (C[0] - A[0]) - U * (B[0] - A[0])) / T;
  const bx = ((B[1] - A[1]) * V - (C[1] - A[1]) * Y) / T;
  const dy = (X * (C[1] - A[1]) - U * (B[1] - A[1])) / T;
  if (![ax, cy, bx, dy].every(Number.isFinite)) return;
  const center = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3];
  const clip = dst.map(p => p.slice(0, 2).map((n, i) => n + (n - center[i]) * (0.55 / (Math.hypot(p[0] - center[0], p[1] - center[1]) || 1))));
  g.save();
  connect(g, clip);
  g.closePath();
  g.clip();
  g.transform(ax, bx, cy, dy, A[0] - ax * a[0] - cy * a[1], A[1] - bx * a[0] - dy * a[1]);
  g.drawImage(img, 0, 0);
  g.restore();
}

function line(g, points, color, width, {dashes, glow = false, glowColor = 'rgba(4,10,18,0.85)'} = {}) {
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (dashes) g.setLineDash(dashes);
  if (glow) {
    g.strokeStyle = glowColor;
    g.lineWidth = width + 3.2;
    connect(g, points);
    g.stroke();
  }
  g.strokeStyle = color;
  g.lineWidth = width;
  connect(g, points);
  g.stroke();
  g.restore();
}

function arrow(g, a, b, color, dashed = false) {
  if (!a || !b) return;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 7) return;
  const [dx, dy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const cut = Math.min(11, len * 0.34);
  const tip = [b[0] - dx * cut, b[1] - dy * cut];
  line(g, [a, tip], color, dashed ? 1.65 : 2.35, {dashes: dashed ? [6, 5] : undefined, glow: true});
  const tail = [tip[0] - dx * 9, tip[1] - dy * 9];
  g.save();
  g.fillStyle = color;
  g.shadowColor = color;
  g.shadowBlur = 8;
  g.beginPath();
  g.moveTo(...tip);
  g.lineTo(tail[0] - dy * 4.4, tail[1] + dx * 4.4);
  g.lineTo(tail[0] + dy * 4.4, tail[1] - dx * 4.4);
  g.closePath();
  g.fill();
  g.restore();
}

function badge(g, p, label, color, w, h) {
  if (!p || p[0] < -16 || p[1] < -16 || p[0] > w + 16 || p[1] > h + 16) return;
  g.save();
  g.shadowColor = color;
  g.shadowBlur = 10;
  g.fillStyle = 'rgba(7, 13, 22, 0.94)';
  g.strokeStyle = color;
  g.lineWidth = 1.75;
  g.beginPath();
  g.arc(p[0], p[1], 9.5, 0, 2 * Math.PI);
  g.fill();
  g.stroke();
  g.shadowBlur = 0;
  g.fillStyle = '#f8fafc';
  g.font = '700 10.5px ui-monospace, Consolas, monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, p[0], p[1] + 0.5);
  g.restore();
}

// Keep each anchor and arrow at its measured projection. When model points
// coincide, use small leader lines so their labels remain individually legible.
function labelDecision(g, marks, origin, routeEnds, w, h) {
  const occupied = [];
  if (origin) occupied.push([...origin.slice(0,2), 31]);
  for (const p of routeEnds) if (p) occupied.push([p[0],p[1]-16,23]);
  const tags=[];
  for(const letter of ['F','C','R','G']){
    const p=marks[letter];
    if(!p || p[0]<0 || p[0]>w || p[1]<0 || p[1]>h)continue;
    const offsets={C:[-28,-27],F:[24,-19],R:[-23,25],G:[25,23]};
    const candidates=[[0,0], offsets[letter], ...Object.values(offsets)];
    const isFree=([x,y])=>x>12 && y>12 && x<w-12 && y<h-12 &&
      occupied.every(([u,v,min])=>Math.hypot(x-u,y-v)>min);
    let q=candidates.map(([x,y])=>[x+p[0],y+p[1]]).find(isFree);
    if(!q) q=[clamp(p[0],13,w-13),clamp(p[1]+44,13,h-13)];
    if(q[0]!==p[0] || q[1]!==p[1]){
      line(g,[p,q],P[letter],1.1,{glow:true});
      g.fillStyle=P[letter];g.beginPath();g.arc(p[0],p[1],2.6,0,Math.PI*2);g.fill();
    }
    occupied.push([...q,23]);
    tags.push([q,letter]);
  }
  for (const [q,key] of tags) badge(g,q,key,P[key],w,h);
}

export function createScene(host, {onViewChange = () => {}} = {}) {
  const ownsCanvas = host.tagName !== 'CANVAS';
  const canvas = ownsCanvas ? document.createElement('canvas') : host;
  if (ownsCanvas) {
    canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab';
    host.append(canvas);
  }
  function labelScene() {
    canvas.setAttribute('aria-label',t('三维航迹视图。左键拖动旋转，Shift 加左键拖动平移，Ctrl 加左键上下拖动调节相机高度，滚轮缩放。','3D flight. Drag to rotate, Shift-drag to pan, Ctrl-drag vertically to change camera height, scroll to zoom.'));
  }
  labelScene();
  const unwatch = onLanguageChange(() => { labelScene(); invalidate(); });
  const g = canvas.getContext('2d', {alpha: false});
  if (!g) throw new Error('Canvas 2D is unavailable');

  const pointer = new Map();
  let dragDistance = 0;
  let mode = 'orbit';
  let az = rad(36), elev = rad(46), distance = 340, offset = [0, 0, 0];
  let targetCam = null; // Smooth camera preset transition target
  let data = null, state = null, map = null, corridor = null, reference = [], box, center = [0, 0, 0], span = 200, img = null;
  let W = 0, H = 0, pixelScale = 1, frame = 0, routeToken = 0, disposed = false;
  let cacheKey = '', back = document.createElement('canvas');
  const bg = back.getContext('2d', {alpha: false});
  let animPhase = 0;

  function invalidate() {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const pw = Math.max(1, rect.width), ph = Math.max(1, rect.height);
    const scale = clamp(window.devicePixelRatio || 1, 1, 2);
    if (pw !== W || ph !== H || scale !== pixelScale) {
      W = pw; H = ph; pixelScale = scale;
      canvas.width = Math.round(W * scale);
      canvas.height = Math.round(H * scale);
      back.width = canvas.width;
      back.height = canvas.height;
      cacheKey = '';
      if (data) draw();
      else invalidate();
    }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  function getCamera() {
    const focus = add(mode === 'follow' && valid(state?.pose?.position) ? world(state.pose.position) : center, offset);
    const ce = Math.cos(elev);
    const eye = add(focus, [Math.sin(az) * ce * distance, Math.sin(elev) * distance, Math.cos(az) * ce * distance]);
    const forward = unit(sub(focus, eye));
    const right = unit(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);
    // Limit the horizontal field on portrait screens so both endpoints stay in view.
    const f = 0.5 * (mode === 'follow' ? H : Math.min(H, W * .77)) / Math.tan(rad(23));
    return {
      focus, eye, forward, right, up, f,
      measure(raw) {
        const d = sub(raw, eye), z = dot(d, forward);
        if (z < 1) return null;
        return [W / 2 + f * dot(d, right) / z, H * 0.48 - f * dot(d, up) / z, z];
      },
    };
  }

  function niceGrid(raw) {
    return raw <= 12 ? 10 : raw <= 24 ? 20 : raw <= 40 ? 25 : raw <= 70 ? 50 : 100;
  }

  function background(cam) {
    const key = [W, H, pixelScale, mode, az.toFixed(4), elev.toFixed(4), distance.toFixed(2),
      cam.focus.map(n => n.toFixed(2)).join(','), routeToken, !!img, t("zh","en")].join('|');
    if (key === cacheKey) return;
    cacheKey = key;

    bg.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
    bg.globalAlpha = 1;
    const fill = bg.createRadialGradient(W * 0.5, H * 0.34, 10, W * 0.5, H * 0.56, Math.max(W, H) * 0.85);
    fill.addColorStop(0, '#162038');
    fill.addColorStop(0.55, '#0e1526');
    fill.addColorStop(1, '#090e1a');
    bg.fillStyle = fill;
    bg.fillRect(0, 0, W, H);
    if (!data) return;

    const project = p => cam.measure(p);
    const grid = niceGrid(span / 10);
    const extent = Math.ceil((span * 0.95 + 110) / grid) * grid;
    const bx = Math.round(center[0] / grid) * grid;
    const bz = Math.round(center[2] / grid) * grid;
    const base = map?.base ?? 0;

    for (let i = -extent; i <= extent; i += grid) {
      const major = (i % (grid * 2)) === 0;
      const fade = Math.max(0.08, 1 - Math.abs(i) / (extent || 1) * 0.78);
      bg.globalAlpha = (major ? 0.28 : 0.13) * fade;
      const col = major ? P.gridMajor : P.gridMinor;
      line(bg, [project([bx + i, base, bz - extent]), project([bx + i, base, bz + extent])], col, 1);
      line(bg, [project([bx - extent, base, bz + i]), project([bx + extent, base, bz + i])], col, 1);
    }
    bg.globalAlpha = 1;

    if (map) {
      const sq = map.outline.map(i => project(map.vertices[i]));
      if (sq.every(Boolean)) {
        // Subtle architectural plinth shadow under VSIM plate
        bg.save();
        connect(bg, sq.map(p => [p[0], p[1] + 8]));
        bg.closePath();
        bg.fillStyle = 'rgba(0, 0, 0, 0.45)';
        bg.fill();
        bg.restore();

        if (img) {
          const projected = map.vertices.map(project);
          for (const face of map.faces) {
            const dst = face.map(i => projected[i]);
            if (dst.every(Boolean)) triangle(bg, img, face.map(i => map.pixel[i]), dst);
          }
        } else {
          connect(bg, sq);
          bg.closePath();
          bg.fillStyle = '#132133';
          bg.fill();
        }
        // Gentle neutral atmospheric glaze (keeps Town05 crisp, zero green cast)
        connect(bg, sq);
        bg.closePath();
        bg.fillStyle = 'rgba(12, 18, 34, 0.28)';
        bg.fill();
        bg.strokeStyle = 'rgba(96, 165, 250, 0.45)';
        bg.lineWidth = 1.25;
        bg.stroke();
      } else if (img) {
        const projected = map.vertices.map(project);
        for (const face of map.faces) {
          const dst = face.map(i => projected[i]);
          if (dst.every(Boolean)) {
            triangle(bg, img, face.map(i => map.pixel[i]), dst);
            connect(bg, dst);
            bg.closePath();
            bg.fillStyle = 'rgba(6, 13, 24, 0.32)';
            bg.fill();
          }
        }
      }
    }

    // Soft outer vignette to frame the 3D scene
    const vig = bg.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.32, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    vig.addColorStop(0, 'rgba(5, 8, 15, 0)');
    vig.addColorStop(1, 'rgba(5, 8, 15, 0.56)');
    bg.fillStyle = vig;
    bg.fillRect(0, 0, W, H);
  }

  function drawCorridor(cam) {
    if (!corridor) return;
    const project = p => cam.measure(p);
    const L = corridor.left.map(project);
    const R = corridor.right.map(project);
    const ring = corridor.goalRing.map(project);

    // Translucent 20m corridor polygon
    if (L.every(Boolean) && R.every(Boolean)) {
      g.save();
      g.beginPath();
      g.moveTo(L[0][0], L[0][1]);
      for (let i = 1; i < L.length; i++) g.lineTo(L[i][0], L[i][1]);
      for (let i = R.length - 1; i >= 0; i--) g.lineTo(R[i][0], R[i][1]);
      g.closePath();
      g.fillStyle = P.corridorFill;
      g.fill();
      g.restore();
      line(g, L, P.corridorStroke, 1.1, {dashes: [5, 5]});
      line(g, R, P.corridorStroke, 1.1, {dashes: [5, 5]});
    }

    // 20m SR@20 evaluation goal boundary circle
    if (ring.some(Boolean)) {
      g.save();
      connect(g, ring);
      g.closePath();
      g.fillStyle = 'rgba(46, 230, 166, 0.09)';
      g.fill();
      g.strokeStyle = 'rgba(46, 230, 166, 0.55)';
      g.lineWidth = 1.25;
      g.setLineDash([4, 4]);
      g.stroke();
      g.restore();
    }
  }

  function drawCurtain(worldPts, cam) {
    if (worldPts.length < 2) return;
    const base = map?.base ?? 0;
    const project = p => cam.measure(p);
    const step = Math.max(1, Math.floor(worldPts.length / 110));
    const sampled = [];
    for (let i = 0; i < worldPts.length; i += step) sampled.push(worldPts[i]);
    if (sampled.at(-1) !== worldPts.at(-1)) sampled.push(worldPts.at(-1));

    const topPts = sampled.map(project);
    const botPts = sampled.map(p => project([p[0], base, p[2]]));

    g.save();
    for (let i = 0; i < sampled.length - 1; i++) {
      const a = topPts[i], b = topPts[i + 1], c = botPts[i + 1], d = botPts[i];
      if (!a || !b || !c || !d) continue;
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.lineTo(c[0], c[1]);
      g.lineTo(d[0], d[1]);
      g.closePath();
      g.fillStyle = 'rgba(56, 189, 248, 0.08)';
      g.fill();
    }
    // Periodic vertical elevation struts
    const strutEvery = Math.max(4, Math.floor(sampled.length / 10));
    g.strokeStyle = 'rgba(56, 189, 248, 0.18)';
    g.lineWidth = 0.9;
    g.setLineDash([2, 4]);
    for (let i = 0; i < sampled.length; i += strutEvery) {
      if (topPts[i] && botPts[i]) {
        g.beginPath();
        g.moveTo(topPts[i][0], topPts[i][1]);
        g.lineTo(botPts[i][0], botPts[i][1]);
        g.stroke();
      }
    }
    g.restore();

    // Crisp ground shadow trajectory on VSIM surface
    line(g, botPts, 'rgba(56, 189, 248, 0.42)', 1.5, {dashes: [4, 4]});
  }

  function drawCompass(cam) {
    const bottomPad = W < 640 ? 164 : 102;
    const anchor = [36, Math.max(74, H - bottomPad)];
    const north = [0, 0, -1];
    const dir = [dot(north, cam.right), -dot(north, cam.up)];
    const d = Math.hypot(...dir) || 1;
    const dx = dir[0] / d, dy = dir[1] / d;

    g.save();
    g.fillStyle = 'rgba(9, 14, 23, 0.86)';
    g.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    g.lineWidth = 1;
    g.beginPath();
    g.arc(...anchor, 21, 0, Math.PI * 2);
    g.fill();
    g.stroke();

    // Cardinal tick marks
    g.strokeStyle = 'rgba(148, 163, 184, 0.3)';
    for (let k = 0; k < 4; k++) {
      const ang = Math.atan2(dy, dx) + k * Math.PI / 2;
      g.beginPath();
      g.moveTo(anchor[0] + Math.cos(ang) * 15, anchor[1] + Math.sin(ang) * 15);
      g.lineTo(anchor[0] + Math.cos(ang) * 19, anchor[1] + Math.sin(ang) * 19);
      g.stroke();
    }

    // North needle (electric sky) & South needle (slate)
    g.beginPath();
    g.moveTo(anchor[0] + dx * 12, anchor[1] + dy * 12);
    g.lineTo(anchor[0] + dy * 4, anchor[1] - dx * 4);
    g.lineTo(anchor[0] - dy * 4, anchor[1] + dx * 4);
    g.closePath();
    g.fillStyle = P.blue;
    g.fill();

    g.beginPath();
    g.moveTo(anchor[0] - dx * 10, anchor[1] - dy * 10);
    g.lineTo(anchor[0] + dy * 3.5, anchor[1] - dx * 3.5);
    g.lineTo(anchor[0] - dy * 3.5, anchor[1] + dx * 3.5);
    g.closePath();
    g.fillStyle = 'rgba(148, 163, 184, 0.45)';
    g.fill();

    g.font = '700 9px ui-monospace, Consolas, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = P.blue;
    g.fillText('N', anchor[0] + dx * 27, anchor[1] + dy * 27);
    g.restore();
  }

  function drawScaleBar(cam) {
    const base = map?.base ?? 0;
    const p1 = cam.measure([cam.focus[0], base, cam.focus[2]]);
    const p2 = cam.measure([cam.focus[0] + 50, base, cam.focus[2]]);
    if (!p1 || !p2) return;
    const pxPer50m = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    if (!Number.isFinite(pxPer50m) || pxPer50m < 1) return;
    const pxPerM = pxPer50m / 50;
    const candidates = [10, 20, 25, 50, 100, 200];
    let meters = 50;
    for (const c of candidates) {
      if (c * pxPerM >= 48 && c * pxPerM <= 125) { meters = c; break; }
    }
    const barW = clamp(meters * pxPerM, 36, 130);
    const bottomPad = W < 640 ? 164 : 102;
    const x = 74, y = Math.max(82, H - bottomPad + 10);

    g.save();
    g.fillStyle = 'rgba(9, 14, 23, 0.78)';
    g.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    g.lineWidth = 1;
    g.beginPath();
    g.roundRect(x - 8, y - 16, barW + 16, 24, 6);
    g.fill();
    g.stroke();

    g.strokeStyle = '#cbd5e1';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(x, y - 4);
    g.lineTo(x, y);
    g.lineTo(x + barW, y);
    g.lineTo(x + barW, y - 4);
    g.stroke();

    g.font = '600 10px ui-monospace, Consolas, monospace';
    g.fillStyle = '#cbd5e1';
    g.textAlign = 'center';
    g.fillText(`${meters} m`, x + barW / 2, y - 6);

    // Relocated VSIM · NED / m coordinate badge cleanly seated right beside the scale bar
    if (W >= 480) {
      const label = 'VSIM · NED / m';
      g.font = '600 9.5px ui-monospace, Consolas, monospace';
      const lw = g.measureText(label).width;
      const bx = x + barW + 14;
      const bw = lw + 16;
      g.fillStyle = 'rgba(9, 14, 23, 0.78)';
      g.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      g.lineWidth = 1;
      g.beginPath();
      g.roundRect(bx, y - 16, bw, 24, 6);
      g.fill();
      g.stroke();
      g.fillStyle = '#9eb0c8';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, bx + bw / 2, y - 4);
    }
    g.restore();
  }

  function drawEndpoint(p, text, color, subText = '') {
    if (!p || p[0] < -30 || p[0] > W + 30 || p[1] < -30 || p[1] > H + 30) return;
    g.save();
    g.shadowColor = color;
    g.shadowBlur = 12;
    g.strokeStyle = color;
    g.fillStyle = '#070c14';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(p[0], p[1], 5.5, 0, Math.PI * 2);
    g.fill();
    g.stroke();

    g.shadowBlur = 0;
    const label = subText ? `${text} · ${subText}` : text;
    g.font = '700 10px ui-monospace, Consolas, monospace';
    const tw = g.measureText(label).width;
    const boxW = tw + 12;
    const boxX = clamp(p[0] - boxW / 2, 8, Math.max(8, W - boxW - 8));
    const boxY = clamp(p[1] - 25, 8, Math.max(8, H - 24));
    g.fillStyle = 'rgba(7, 12, 20, 0.88)';
    g.strokeStyle = color;
    g.lineWidth = 0.9;
    g.beginPath();
    g.roundRect(boxX, boxY, boxW, 16, 4);
    g.fill();
    g.stroke();

    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, boxX + boxW / 2, boxY + 8);
    g.restore();
  }

  function drone(ned, rotation, cam, decisionState) {
    const p = cam.measure(world(ned));
    if (!p) return;
    const groundZ = -(map?.base ?? 0);
    const alt = Math.max(0, groundZ - ned[2]);
    const drop = cam.measure(world([ned[0], ned[1], groundZ]));
    const statusColor = decisionState === 'STOP' ? P.mint : decisionState === 'APPROACH' ? P.amber : P.blue;

    // Subtle downward camera FOV footprint (53.14 deg square footprint projected onto ground plane)
    if (drop && alt > 5) {
      const slope = Math.tan(rad(53.14 / 2));
      const q = Array.isArray(rotation) && rotation.length === 4 ? rotation : [0, 0, 0, 1];
      // Intersect the camera rays with the ground. Only the rigid camera
      // follows body yaw, pitch and roll. Archived inputs were north-up.
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([lx, ly]) => {
        const ray = [lx*slope, ly*slope, 1];
        const [dn,de,dz] = state.bodyCamera ? qRotate(q,ray) : ray;
        if (dz <= 0) return null;
        const wn = ned[0] + dn * alt / dz;
        const we = ned[1] + de * alt / dz;
        return cam.measure(world([wn, we, groundZ]));
      });
      if (corners.every(Boolean)) {
        g.save();
        connect(g, corners);
        g.closePath();
        g.fillStyle = 'rgba(56, 189, 248, 0.065)';
        g.fill();
        g.strokeStyle = 'rgba(56, 189, 248, 0.28)';
        g.lineWidth = 1;
        g.setLineDash([4, 4]);
        g.stroke();
        // Faint frustum rays from drone to 4 ground footprint corners
        g.strokeStyle = 'rgba(56, 189, 248, 0.11)';
        g.setLineDash([]);
        for (const c of corners) {
          g.beginPath();
          g.moveTo(p[0], p[1]);
          g.lineTo(c[0], c[1]);
          g.stroke();
        }
        g.restore();
      }
    }

    // Vertical drop line + ground anchor ellipse + live altitude label
    if (drop) {
      line(g, [p, drop], 'rgba(148, 215, 255, 0.55)', 1.15, {dashes: [3, 4]});
      g.save();
      g.fillStyle = 'rgba(56, 189, 248, 0.24)';
      g.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      g.lineWidth = 1.1;
      g.beginPath();
      g.ellipse(drop[0], drop[1], 8.5, 3.6, 0, 0, 2 * Math.PI);
      g.fill();
      g.stroke();
      g.restore();
    }

    // Outer telemetry pulse ring around UAV
    const pulse = 1 + 0.12 * Math.sin(animPhase * 0.08);
    g.save();
    g.strokeStyle = statusColor;
    g.globalAlpha = 0.32;
    g.lineWidth = 1.4;
    g.beginPath();
    g.arc(p[0], p[1], 17 * pulse, 0, 2 * Math.PI);
    g.stroke();
    g.globalAlpha = 0.85;
    g.lineWidth = 1.3;
    g.beginPath();
    g.arc(p[0], p[1], 12.5, 0, 2 * Math.PI);
    g.stroke();

    // 3D quadcopter arms + spinning rotor discs + forward heading cone
    const q = Array.isArray(rotation) && rotation.length === 4 ? rotation : [0, 0, 0, 1];
    const scale = clamp(p[2] / 50, 2.0, 14);
    const projectLocal = (a, b, c) => cam.measure(world(add(ned, qRotate(q, [a * scale, b * scale, c * scale]))));

    const nose = projectLocal(1.15, 0, 0);
    if (nose) {
      line(g, [p, nose], P.mint, 2.3, {glow: true});
    }
    for (const [f, r] of [[0.62, 0.62], [0.62, -0.62], [-0.62, 0.62], [-0.62, -0.62]]) {
      const arm = projectLocal(f, r, 0);
      if (arm) {
        line(g, [p, arm], '#e2e8f0', 1.75, {glow: true});
        // Rotor disc glow
        g.fillStyle = 'rgba(56, 189, 248, 0.22)';
        g.strokeStyle = statusColor;
        g.lineWidth = 1.1;
        g.beginPath();
        g.arc(arm[0], arm[1], 4.2, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = '#09111d';
        g.beginPath();
        g.arc(arm[0], arm[1], 1.5, 0, Math.PI * 2);
        g.fill();
      }
    }

    // Center avionics core dot
    g.shadowColor = statusColor;
    g.shadowBlur = 10;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(p[0], p[1], 3.4, 0, 2 * Math.PI);
    g.fill();
    g.shadowBlur = 0;

    // Compact live altitude tag next to drone (clamped cleanly inside viewport)
    if (alt > 1 && !data.online) {
      const tag = `${alt.toFixed(1)}m`;
      g.font = '600 9.5px ui-monospace, Consolas, monospace';
      const tw = g.measureText(tag).width;
      const boxW = tw + 10;
      const boxX = clamp(p[0] + 16, 8, Math.max(8, W - boxW - 8));
      const boxY = clamp(p[1] - 8, 8, Math.max(8, H - 24));
      g.fillStyle = 'rgba(7, 12, 20, 0.84)';
      g.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      g.lineWidth = 0.85;
      g.beginPath();
      g.roundRect(boxX, boxY, boxW, 15, 4);
      g.fill();
      g.stroke();
      g.fillStyle = '#bae6fd';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(tag, boxX + 5, boxY + 7.5);
    }
    g.restore();
  }

  function stepCameraTransition() {
    if (!targetCam) return false;
    const ease = 0.22;
    let dAz = targetCam.az - az;
    while (dAz > Math.PI) dAz -= Math.PI * 2;
    while (dAz < -Math.PI) dAz += Math.PI * 2;
    az += dAz * ease;
    elev += (targetCam.elev - elev) * ease;
    distance += (targetCam.distance - distance) * ease;
    offset = offset.map((v, i) => v + (targetCam.offset[i] - v) * ease);

    const done = Math.abs(dAz) < 0.002 && Math.abs(targetCam.elev - elev) < 0.002 &&
      Math.abs(targetCam.distance - distance) < 0.4 && norm(sub(targetCam.offset, offset)) < 0.2;
    if (done) {
      az = targetCam.az; elev = targetCam.elev; distance = targetCam.distance; offset = [...targetCam.offset];
      targetCam = null;
      return false;
    }
    return true;
  }

  function draw() {
    frame = 0;
    if (!W || !H || disposed) return;
    const animatingCam = stepCameraTransition();
    animPhase++;

    const cam = getCamera(), project = cam.measure;
    background(cam);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(back, 0, 0);
    g.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);

    if (!data || !reference.length) {
      drawCompass(cam);
      return;
    }

    // 1. Optional 20m evaluation corridor + SR@20 goal circle
    if (state?.layers?.corridor !== false) {
      drawCorridor(cam);
    }

    // 2. Reference route polyline
    const projectedRef = reference.map(project);
    if (state?.layers?.route !== false) {
      line(g, projectedRef, 'rgba(255, 159, 67, 0.24)', 8.5);
      line(g, projectedRef, P.orange, 2.9, {glow: true});
      drawEndpoint(projectedRef[0], t('起点','START'), P.orange);
      drawEndpoint(projectedRef.at(-1), t('终点','GOAL'), P.mint, 'R20m');
    }

    // 3. Flown 3D trajectory + altitude curtain + decision overlays + UAV
    if (state?.pose && valid(state.pose.position)) {
      const i = Number(state.pose.lastSampleIndex);
      const worldPath = [];
      if (Number.isFinite(i) && i >= 0) {
        const step = Math.max(1, Math.floor(i / 800));
        for (let j = 0; j <= i; j += step) worldPath.push(world(data.poses[j].slice(1, 4)));
      } else {
        for (const pt of state.flown ?? []) if (valid(pt)) worldPath.push(world(pt));
      }
      worldPath.push(world(state.pose.position));

      if (state.layers?.curtain !== false && state.layers?.trail !== false) {
        drawCurtain(worldPath, cam);
      }

      if (state.layers?.trail !== false) {
        const projectedTrail = worldPath.map(project);
        line(g, projectedTrail, P.blueGlow, 8.5);
        line(g, projectedTrail, P.blue, 3.1, {glow: true});
      }

      const d = state.latest;
      let labels;
      if (d && state.layers?.decisions !== false) {
        const at = p => valid(p) ? project(world(p)) : null;
        const posP = at(d.position);
        const marks = {C: at(d.C), G: at(d.G), R: at(d.R), F: at(d.F)};
        g.save();
        g.globalAlpha = clamp(state.alpha ?? 1, 0.48, 1);
        // Subtle localization offset Pos -> C
        if (posP && marks.C) line(g, [posP, marks.C], 'rgba(56, 189, 248, 0.65)', 1.3, {dashes: [3, 3]});
        // Planning vector C -> R
        arrow(g, marks.C, marks.R, P.R, true);
        // Commanded waypoint vector Pos -> F
        arrow(g, posP, marks.F, P.F, false);
        labels=marks;
        g.restore();
      }

      drone(state.pose.position, state.pose.orientation, cam, d?.state);
      if (labels) {
        g.save();
        g.globalAlpha=clamp(state.alpha ?? 1, .75, 1);
        labelDecision(g,labels,project(world(d.position)),[projectedRef[0],projectedRef.at(-1)],W,H);
        g.restore();
      }
    }

    drawCompass(cam);
    drawScaleBar(cam);
    if (animatingCam) invalidate();
  }

  function setRoute(next, imageUrl) {
    const token = ++routeToken;
    data = next; state = null; img = null; targetCam = null;
    if (!data?.reference_xy?.length) throw new Error('Missing reference route');
    const z = data.reference_plane_z ?? data.poses?.[0]?.[3] ?? 0;
    reference = data.reference_xy.map(([x, y]) => world([x, y, z]));
    corridor = makeCorridor(data.reference_xy, z, 20);
    try { map = makeMap(data); } catch { map = null; }
    const base = map?.base ?? 0;
    box = bounds(reference.concat(data.poses?.filter((_, i) => i % 20 === 0).map(p => world(p.slice(1, 4))) ?? []));
    center = box.map(([a, b]) => (a + b) * 0.5);
    center[1] = center[1] * 0.70 + base * 0.30;
    span = Math.max(85, box[0][1] - box[0][0], box[2][1] - box[2][0], Math.abs(box[1][1] - base) * 1.28);
    if (imageUrl && map) {
      const image = new Image();
      const attach = () => {
        if (routeToken!==token || img===image) return;
        // Geometry uses the VSIM calibration. UV sampling must span the
        // full source texture even for an unmarked 512 px image.
        map.pixel=map.pixel.map(([x,y])=>[x*image.naturalWidth/map.W,y*image.naturalHeight/map.H]);
        img=image;cacheKey='';draw();
      };
      image.onload=attach;
      image.src = imageUrl;
      if (image.complete && image.naturalWidth) attach();
    }
    setView('orbit', false);
    if (W && H) draw();
  }

  // Include deviations as well as the reference. Perspective can otherwise
  // push a nearby goal behind the timeline, even for short flights.
  function fitRecording(azimuth, elevation, initial) {
    if (!data?.video || !W || !H) return initial;
    const c = Math.cos(elevation);
    const forward = [-Math.sin(azimuth)*c,-Math.sin(elevation),-Math.cos(azimuth)*c];
    const right = unit(cross(forward,[0,1,0]));
    const up = cross(right,forward);
    const f = .5 * Math.min(H,W*.77) / Math.tan(rad(23));
    const dock = host.closest('.scene-viewport')?.querySelector('.canvas-hud-dock');
    const bottom = Math.max(78, H*.52 - (dock?.offsetHeight || 60) - 55);
    const top = Math.max(80, H*.48 - (W<560 ? 94 : 65));
    const side = Math.max(80,W/2-53);
    let dist = initial;
    for (const point of reference.concat(data.poses.map(p=>world(p.slice(1,4))))) {
      const rel = sub(point,center), y = dot(rel,up);
      const slope = Math.max(Math.abs(dot(rel,right))/side, y/top, -y/bottom);
      dist = Math.max(dist,f*slope-dot(rel,forward));
    }
    return dist;
  }

  function setView(next = 'orbit', animate = true) {
    if (next === 'overview') next = 'orbit';
    if (!['orbit', 'top', 'follow', 'iso'].includes(next)) return;
    mode = next;
    const adaptive = H && W ? clamp(0.92 + Math.max(0, H / W - 0.72) * 0.34, 0.92, 1.28) : 1;
    let nextAz, nextElev, nextDist;
    if (next === 'top') { nextAz = 0; nextElev = rad(89.7); nextDist = Math.max(span * 1.56, 240) * adaptive; }
    else if (next === 'follow') { nextAz = rad(42); nextElev = rad(48); nextDist = Math.max(span * 0.48, 96) * adaptive; }
    else if (next === 'iso') { nextAz = rad(-34); nextElev = rad(24); nextDist = Math.max(span * 1.18, 195) * adaptive; }
    else { nextAz = rad(36); nextElev = rad(46); nextDist = Math.max(span * 1.44, 224) * adaptive; }

    if (next === 'top' || next === 'orbit') nextDist = fitRecording(nextAz,nextElev,nextDist);
    if (animate && data) {
      targetCam = {az: nextAz, elev: nextElev, distance: nextDist, offset: [0, 0, 0]};
    } else {
      targetCam = null;
      az = nextAz; elev = nextElev; distance = nextDist; offset = [0, 0, 0];
    }
    canvas.dataset.sceneView = mode;
    onViewChange(mode);
    invalidate();
  }

  const reset = () => setView(mode, true);
  const zoom = factor => {
    if (Number.isFinite(factor) && factor > 0) {
      targetCam = null;
      distance = clamp(distance * factor, 18, Math.max(span * 8, 880));
      invalidate();
    }
  };

  function orbit(dx, dy) {
    targetCam = null;
    az -= dx * 0.0068;
    elev = clamp(elev + dy * 0.0058, rad(10), rad(89.7));
    if (mode === 'top') {
      mode = 'orbit';
      canvas.dataset.sceneView = mode;
      onViewChange(mode);
    }
    invalidate();
  }

  function pan(dx, dy) {
    targetCam = null;
    const right = [Math.cos(az), 0, -Math.sin(az)];
    const back = [Math.sin(az), 0, Math.cos(az)];
    const speed = distance / (H || 1) * 0.96;
    offset = add(offset, add(mul(right, -dx * speed), mul(back, -dy * speed)));
    invalidate();
  }

  function down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    if (pointer.size === 0) dragDistance = 0;
    pointer.set(e.pointerId, {x: e.clientX, y: e.clientY, b: e.button});
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
    canvas.style.cursor = 'grabbing';
  }

  function move(e) {
    const old = pointer.get(e.pointerId);
    if (!old) return;
    const dx = e.clientX - old.x, dy = e.clientY - old.y;
    dragDistance += Math.abs(dx) + Math.abs(dy);
    if (pointer.size >= 2) {
      const other = [...pointer].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const a = Math.hypot(old.x - other.x, old.y - other.y);
        const b = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (a > 3 && b > 3) zoom(a / b);
        pan(dx * 0.5, dy * 0.5);
      }
    } else if (e.ctrlKey && old.b === 0) {
      // Translate the eye and focus vertically together. The UAV never moves.
      targetCam = null;
      const limit = Math.max(span, 200);
      offset[1] = clamp(offset[1] - dy * distance * .96 / (H || 1), -limit, limit);
      invalidate();
    } else if (e.shiftKey || old.b === 2) {
      pan(dx, dy);
    } else {
      orbit(dx, dy);
    }
    pointer.set(e.pointerId, {...old, x: e.clientX, y: e.clientY});
  }

  function up(e) {
    pointer.delete(e.pointerId);
    if (!pointer.size) {
      canvas.classList.remove('dragging');
      canvas.style.cursor = 'grab';
    }
  }

  const menu = e => e.preventDefault();
  const wheel = e => {
    e.preventDefault();
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    zoom(Math.exp(clamp(e.deltaY, -100, 100) * .0028));
  };
  function keys(e) {
    switch (e.key) {
      case 'ArrowLeft': orbit(-22, 0); break;
      case 'ArrowRight': orbit(22, 0); break;
      case 'ArrowUp': orbit(0, -16); break;
      case 'ArrowDown': orbit(0, 16); break;
      case '+': case '=': zoom(0.83); break;
      case '-': zoom(1.19); break;
      case 'Home': reset(); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  const dblclick = () => { if (dragDistance < 8) reset(); };

  canvas.style.touchAction = 'none';
  canvas.tabIndex = 0;
  const hooks = {
    pointerdown: down, pointermove: move, pointerup: up,
    pointercancel: up, lostpointercapture: up, contextmenu: menu,
    wheel, keydown: keys, dblclick,
  };
  for (const [name, cb] of Object.entries(hooks)) canvas.addEventListener(name, cb, {passive: false});

  return {
    setRoute,
    setState(next) { state = next; invalidate(); },
    setView,
    reset,
    zoom,
    getView() { return mode; },
    getAzimuth() { return deg(az); },
    destroy() {
      unwatch();
      disposed = true;
      cancelAnimationFrame(frame);
      ro.disconnect();
      for (const [name, cb] of Object.entries(hooks)) canvas.removeEventListener(name, cb);
      if (ownsCanvas) canvas.remove();
    },
  };
}
