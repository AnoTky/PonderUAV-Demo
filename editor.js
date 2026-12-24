import {invertHomography} from './scene.js';
import {worldToVsim} from './replay.js';
import {RADIUS, movePoint, smoothRoute, conflict, previousLeg} from './corridor.js';
import {drawCorridor, drawContact, drawProjection} from './corridor-paint.js';
import {t, onLanguageChange} from './i18n.js';

// All editable geometry stays in NED metres. The unmarked JPEG may be 512²
// even when its calibration and the final model input are both 768².
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const metres = n => Number.isFinite(n) ? n.toFixed(1) + ' m' : '—';
const MAX_POINTS = 512;
export const HANDLE_COUNT = 5;

// Never derive the endpoints from screen pixels. Preserve the selected
// route's exact world positions even when the user resizes the map.
export function directRoute(reference) {
  const a = reference[0].slice(0, 2), b = reference.at(-1).slice(0, 2);
  const middle = Array.from({length: HANDLE_COUNT}, (_, i) =>
    a.map((v, j) => v + (b[j] - v) * ((i + 1) / (HANDLE_COUNT + 1))));
  return [a, ...middle, b];
}

function foot(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return [a[0] + t * dx, a[1] + t * dy];
}

function measure(points, pose) {
  let length = 0, deviation = Infinity, nearest = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    length += distance(a, b);
    if (!pose) continue;
    const q = foot(pose, a, b), d = distance(pose, q);
    if (d < deviation) { deviation = d; nearest = q; }
  }
  const remaining = points.length >= 2 && pose ? distance(points.at(-1), pose) : Infinity;
  return {length, deviation, remaining, nearest};
}

// Simplify just the current freehand stroke, preserving deliberate click points.
function simplify(points) {
  const last = points.length - 1;
  if (last < 2) return points;
  const keep = new Set([0, last]), stack = [[0, last]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 1.25, k;
    for (let i = a + 1; i < b; i++) {
      const d = distance(points[i], foot(points[i], points[a], points[b]));
      if (d > max) { max = d; k = i; }
    }
    if (k != null) { keep.add(k); stack.push([a, k], [k, b]); }
  }
  return points.filter((_, i) => keep.has(i));
}

const icons = {
  route: '<circle cx="5" cy="17" r="2.5"/><circle cx="19" cy="7" r="2.5"/><path d="M7.5 17H16a2.5 2.5 0 0 0 0-5H8a2.5 2.5 0 0 1 0-5h8.5"/>',
  place: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1 6M4 4v6h6"/>',
  undo: '<path d="m9 4-6 6 6 6M4 10h10a6 6 0 0 1 6 6v3"/>',
  clear: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"/>',
};

const button = name => `<button type="button" data-tool="${name}">
  <svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg><span></span></button>`;

export class MapEditor {
  constructor(host, {onChange = () => {}} = {}) {
    this.onChange = onChange;
    this.root = document.createElement('div');
    this.root.className = 'pu-map-editor';
    this.root.innerHTML = `
      <div class="pue-tools" role="group">
        <p class="pue-guide"></p>
        ${['route','place','reset','undo','clear'].map(button).join('')}
      </div>
      <div class="pue-area">
        <canvas tabindex="0"></canvas>
        <span class="pue-wait" role="status"></span>
      </div>
      <div class="pue-stats">${'<div><span></span><strong>—</strong></div>'.repeat(3)}</div>
      <div class="pue-hint"></div>`;
    host.append(this.root);
    this.canvas = this.root.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.wait = this.root.querySelector('.pue-wait');
    this.stats = this.root.querySelectorAll('.pue-stats strong');
    this.hint = this.root.querySelector('.pue-hint');
    this.buttons = Object.fromEntries([...this.root.querySelectorAll('button')].map(b => [b.dataset.tool, b]));
    this.root.addEventListener('click', e => this.action(e.target.closest('button')?.dataset.tool));
    this.root.addEventListener('keydown', e => this.key(e));
    this.canvas.addEventListener('pointerdown', e => this.begin(e));
    this.canvas.addEventListener('pointermove', e => this.move(e));
    this.canvas.addEventListener('pointerup', e => this.finish(e));
    for (const name of ['lostpointercapture', 'pointercancel']) {
      this.canvas.addEventListener(name, e => {
        if (this.drag?.id === e.pointerId) this.cancel();
      });
    }
    this.resize = new ResizeObserver(() => this.paint());
    this.resize.observe(this.canvas);
    this.points = []; // Editable controls, preserved by undo and language changes.
    this.route = [];  // Exact centreline used by preview, metrics, VSIM and flight.
    this.projection = null;
    this.history = [];
    this.unsubscribe = onLanguageChange(() => {
      this.localize();
      if (this.image) this.update(false);
    });
    this.localize();
  }

  localize() {
    this.root.querySelector('.pue-tools').setAttribute('aria-label', t('地图编辑工具','Map tools'));
    this.canvas.setAttribute('aria-label', this.fixed
      ? t(`起终点固定，拖动 ${HANDLE_COUNT} 个编号航点，方向键微调选中航点`,
          `Start and goal are fixed. Drag the ${HANDLE_COUNT} numbered waypoints. Arrow keys adjust the selected point.`)
      : t('俯视地图，点击或拖动编辑，方向键微调无人机位置',
          'Edit the overhead map by clicking or dragging. Arrow keys adjust the drone position.'));
    this.root.querySelector('.pue-guide').textContent = this.fixed
      ? t('固定起点和终点，拖动航点改变路线，测试 PonderUAV 对路径变化的敏感性。',
          'Drag the route while keeping the start and goal fixed to evaluate PonderUAV’s sensitivity to route variations.')
      : this.draw
      ? t('手动绘制轨迹，进行循迹测试。', 'Draw a custom route to evaluate route-following performance.')
      : t('点击地图并拖动偏置点，进行纠偏实验。', 'Click the map and drag the offset point to test route recovery.');
    const labels = {
      route: t('画路线','Draw'), place: t('放置无人机','Place UAV'),
      reset: this.fixed ? t('恢复直线','Straighten') : t('回到起点','To start'),
      undo: t('撤销','Undo'), clear: t('清空','Clear'),
    };
    for (const [key, label] of Object.entries(labels)) {
      this.buttons[key].title = label;
      this.buttons[key].querySelector('span').textContent = label;
    }
    const stats = [t('路线长度','Route length'),
      this.fixed ? t('增加路程','Added length') : t('偏离路线','Off route'),
      this.fixed ? t('直线距离','Direct distance') : t('距终点','To goal')];
    this.root.querySelectorAll('.pue-stats span').forEach((s,i) => {s.textContent = stats[i];});
    this.wait.textContent = this.loadFailed ? t('地图载入失败，请重新选择路线','Map unavailable. Select the route again.')
      : t('正在载入地图…','Loading map…');
  }

  configure({mode, replay, imageUrl}) {
    this.drag = null;
    this.draw = mode === 'draw';
    this.fixed = mode === 'sensitivity';
    this.clearProjection();
    this.tool = this.draw || this.fixed ? 'route' : 'place';
    this.canvas.style.cursor = this.fixed ? 'default' : 'crosshair';
    this.selected = 1;
    this.baseline = this.fixed ? directRoute(replay.reference_xy) : null;
    this.points = this.fixed ? this.baseline.slice()
      : this.draw ? [] : replay.reference_xy.map(p => p.slice(0, 2));
    this.pose = this.fixed ? this.points[0] : this.draw ? null : replay.poses?.[0]?.slice(1, 3) ?? this.points[0];
    this.attached = this.draw || this.fixed;
    this.history = [];
    this.buttons.route.hidden = this.buttons.place.hidden = this.buttons.clear.hidden = !this.draw;
    this.buttons.reset.hidden = this.draw;
    this.transform = replay.vsim.world_xy_to_pixel;
    this.inverse = invertHomography(this.transform);
    this.size = replay.vsim.size_px.map(n => n - 1);
    this.wait.hidden = false;
    this.loadFailed = false;
    this.localize();
    const image = this.image = new Image();
    image.onload = () => {
      if (image !== this.image) return;
      this.wait.hidden = true;
      this.update();
    };
    image.onerror = () => {
      if (image !== this.image) return;
      this.loadFailed = true;
      this.localize();
      this.update();
    };
    image.src = imageUrl;
    this.update();
  }

  getData() {
    const {length} = measure(this.route, this.pose);
    let reason = '';
    if (!this.wait.hidden) reason = this.wait.textContent;
    else if (this.drag) reason = t('松开后确认位置','Release to set the position.');
    else if (this.points.length < 2 || length < 0.01) reason = t('请绘制一条路线','Draw a route.');
    else if (this.points.length > MAX_POINTS) reason = t('路线过于密集，请撤销上一笔','Too many points. Undo the last stroke.');
    else if (!this.pose) reason = t('请放置无人机','Place the UAV on the map.');
    else if (this.outside()) reason = t('无人机已飞出地图，请重新放置','Move the UAV back onto the map.');
    else if (this.fixed && (this.points.length !== HANDLE_COUNT + 2 ||
      ![this.pose, this.points[0], this.points.at(-1)].every((p,i) =>
        distance(p, this.baseline.at(i === 2 ? -1 : 0)) === 0))) {
      reason = t('请恢复初始直线','Reset the route to a straight line.');
    }
    return {
      reference_xy: this.route.map(p => [...p]),
      control_xy: this.points.map(p => [...p]), start_xy: this.pose ? [...this.pose] : null,
      length_m: length, valid: !reason, reason,
    };
  }

  clearProjection() {
    clearTimeout(this.feedbackTimer);
    this.projection = null;
  }

  constrain(index, raw) {
    const snap = movePoint(this.points, index, raw, point => {
      const uv=worldToVsim(point,this.transform);
      return uv && uv.every((n,i)=>n>=13-1e-6 && n<=this.size[i]-13+1e-6);
    });
    this.clearProjection();
    if (distance(raw,snap)>.05) this.projection = {raw,snap};
    return snap;
  }

  // Keep a brief pointer-to-boundary cue after releasing a touch or mouse.
  fadeProjection() {
    if (!this.projection) return;
    clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(() => {
      this.projection = null;
      this.hint.classList.remove('constrained');
      this.update(false);
    },1500);
  }

  setPose(position) {
    if (this.fixed) return;
    this.pose = position.slice(0, 2);
    this.attached = false;
    this.update(false);
  }

  outside() {
    const uv = worldToVsim(this.pose, this.transform);
    return !uv || uv.some((x, i) => !Number.isFinite(x) || x < 0 || x > this.size[i]);
  }

  snapshot() {
    return {points: this.points.slice(), pose: this.pose, attached: this.attached};
  }

  remember(previous) {
    this.history.push(previous);
    if (this.history.length > 50) this.history.shift();
  }

  action(name) {
    if (!name || this.drag || this.buttons[name]?.hidden || this.buttons[name]?.disabled) return;
    this.clearProjection();
    if (name === 'route' || name === 'place') {
      this.tool = name;
      this.update(false);
      return;
    }
    if (name === 'undo') {
      if (this.history.length) Object.assign(this, this.history.pop());
    } else {
      this.remember(this.snapshot());
      if (this.fixed) this.points = this.baseline.slice();
      if (name === 'clear') { this.points = []; this.tool = 'route'; }
      this.attached = true;
      this.pose = this.points[0] ?? null;
    }
    this.update();
  }

  key(e) {
    if (e.key === 'Escape') { this.cancel(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.action('undo');
      return;
    }
    if (this.fixed && e.target === this.canvas && !this.drag && /^[1-9]$/.test(e.key) && Number(e.key) <= HANDLE_COUNT) {
      e.preventDefault();
      e.stopPropagation();
      this.selected = Number(e.key);
      this.paint();
      return;
    }
    const delta = {ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1]}[e.key];
    if (!delta || e.target !== this.canvas || this.drag || !this.pose) return;
    e.preventDefault();
    e.stopPropagation();
    const source = this.fixed ? this.points[this.selected] : this.pose;
    const next = source.map((x, i) => x + (e.shiftKey ? 5 : 1) * delta[i]);
    const uv = worldToVsim(next, this.transform);
    const margin = this.fixed ? 13.1 : 0;
    if (uv.some((x, i) => x < margin || x > this.size[i]-margin)) return;
    const target = this.fixed ? this.constrain(this.selected,next) : next;
    if (!e.repeat && distance(source,target)>.0001) this.remember(this.snapshot());
    if (this.fixed) this.points[this.selected] = target;
    else {
      this.pose = next;
      this.attached = false;
    }
    this.update();
    this.fadeProjection();
  }

  pixel(point) {
    return worldToVsim(point, this.transform).map((x, i) => x * this.side / this.size[i]);
  }

  local(e) {
    const box = this.canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  }

  toWorld(pixel, route) {
    // Leave room for the standard VSIM start circle and goal triangle.
    const margin = route ? 13.1 : 0.1;
    const uv = pixel.map((x, i) => clamp(x * this.size[i] / this.side, margin, this.size[i] - margin));
    return worldToVsim(uv, this.inverse);
  }

  hit(pixel, touch) {
    if (this.tool === 'place') return {type: 'place'};
    let gap = touch ? 18 : this.fixed ? 12 : 9, index = -1;
    this.points.forEach((p, i) => {
      const d = distance(this.pixel(p), pixel);
      if (d < gap) { gap = d; index = i; }
    });
    if (this.fixed && (index <= 0 || index > HANDLE_COUNT)) return null;
    if (index >= 0) return {type: 'vertex', index};
    if (this.pose && !this.attached && distance(this.pixel(this.pose), pixel) < 15) return {type: 'place'};
    return {type: 'stroke'};
  }

  begin(e) {
    if (e.button !== 0 || this.drag || !this.wait.hidden || !this.side) return;
    e.preventDefault();
    this.canvas.focus({preventScroll: true});
    const pixel = this.local(e);
    const hit = this.hit(pixel, e.pointerType === 'touch');
    if (!hit) return;
    this.clearProjection();
    this.canvas.setPointerCapture(e.pointerId);
    if (this.fixed) this.selected = hit.index;
    this.drag = {...hit, id: e.pointerId, previous: this.snapshot(), stroke: []};
    if (hit.type === 'vertex') {
      // Preserve the finger-to-centre offset. A tap selects without moving.
      this.drag.origin = pixel;
      this.drag.center = this.pixel(this.points[hit.index]);
      this.update();
      return;
    }
    this.move(e, true);
  }

  move(e, force = false) {
    if (!this.wait.hidden || !this.side) return;
    const d = this.drag, pixel = this.local(e);
    if (!d) {
      const hit = this.hit(pixel, false);
      const near = this.pose && distance(this.pixel(this.pose), pixel) < 16;
      this.canvas.style.cursor = !hit ? 'default' : hit.type === 'vertex' ? 'move' : near ? 'grab' : 'crosshair';
      return;
    }
    if (e.pointerId !== d.id) return;
    this.canvas.style.cursor = 'grabbing';
    if (d.origin && !d.moved && distance(pixel, d.origin) < 1) return;
    d.moved = true;
    const p = this.toWorld(d.origin ? pixel.map((v,i) => v-d.origin[i]+d.center[i]) : pixel, d.type !== 'place');
    if (d.type === 'place') {
      this.pose = p;
      this.attached = false;
    } else {
      if (d.type === 'vertex') {
        this.points[d.index] = this.constrain(d.index,p);
      } else {
        if (d.lastRaw && distance(d.lastRaw,p) < (force ? .05 : 2)) return;
        d.lastRaw = p;
        const q = this.constrain(this.points.length,p);
        // A cursor pushing against a boundary need not create duplicate vertices.
        if (!this.points.length || distance(this.points.at(-1),q) >= (force ? .05 : .4)) {
          d.stroke.push(q);
          if (d.stroke.length >= 420) this.compact(d);
          this.points = d.previous.points.concat(d.stroke);
        }
      }
      if (this.attached) this.pose = this.points[0];
    }
    this.update(e.type === 'pointerdown');
  }

  compact(d) {
    const simple=simplify(d.stroke);
    // A shortcut introduced by simplification may cut a rounded buffer.
    if (simple.length < d.stroke.length && !conflict(d.previous.points.concat(simple))) d.stroke=simple;
  }

  finish(e) {
    const d = this.drag;
    if (d?.id !== e.pointerId) return;
    this.move(e, true);
    if (d.type === 'stroke') {
      this.compact(d);
      this.points=d.previous.points.concat(d.stroke);
    }
    this.drag = null;
    this.canvas.style.cursor = this.fixed ? 'default' : 'crosshair';
    if (d.moved && (this.pose!==d.previous.pose || this.points.length!==d.previous.points.length ||
      this.points.some((p,i)=>distance(p,d.previous.points[i])>.0001))) this.remember(d.previous);
    this.update();
    this.fadeProjection();
  }

  cancel() {
    if (!this.drag) return;
    this.clearProjection();
    Object.assign(this, this.drag.previous);
    this.drag = null;
    this.canvas.style.cursor = this.fixed ? 'default' : 'crosshair';
    this.update();
  }

  update(notify = true) {
    this.route = this.draw || this.fixed ? smoothRoute(this.points) : this.points;
    const {length, deviation, remaining, nearest} = measure(this.route, this.pose);
    this.nearest = nearest;
    this.stats[0].textContent = metres(length);
    this.stats[1].textContent = this.fixed ? metres(Math.max(0,length-remaining)) : metres(deviation);
    this.stats[1].classList.toggle('pue-away', Number.isFinite(deviation) && deviation > 20);
    this.stats[2].textContent = metres(remaining);
    this.buttons.undo.disabled = !this.history.length;
    this.buttons.clear.disabled = !this.points.length && !this.pose;
    this.buttons.reset.disabled = this.fixed
      ? this.points.every((point,i) => distance(point,this.baseline[i]) < .001)
      : !!(this.pose && this.points.length && distance(this.pose, this.points[0]) < 0.001);
    for (const item of ['place', 'route']) this.buttons[item].setAttribute('aria-pressed', String(this.tool === item));
    this.hint.textContent = this.fixed
      ? t(`数字键 1–${HANDLE_COUNT} 选择航点，方向键微调位置`,`Select a waypoint with 1–${HANDLE_COUNT}. Use arrow keys to fine-tune its position.`)
      : this.tool === 'place'
      ? t('点击地图或拖动无人机调整位置，方向键可微调','Click or drag the UAV. Use arrow keys to fine-tune.')
      : !this.points.length ? t('点击添加航点，或按住拖动绘制路线','Click to add points or drag to draw.')
      : t('点击延长路线，拖动节点调整形状，末点为终点','Click to extend the route. Drag points to adjust it.');
    if (this.pose && this.outside()) this.hint.textContent = t('无人机已飞出地图，请重新放置','Move the UAV back onto the map.');
    if (this.points.length > MAX_POINTS && !this.drag) this.hint.textContent = t('路线过于密集，请撤销上一笔','Too many points. Undo the last stroke.');
    this.hint.classList.toggle('constrained',!!this.projection);
    if (this.projection) this.hint.textContent=t(`已自动避开旧路线 · 走廊半径 ${RADIUS} m`,`Adjusted to avoid the earlier route · ${RADIUS} m radius`);
    this.paint();
    if (notify) this.onChange(this.getData());
  }

  paint() {
    const side = this.side = this.canvas.getBoundingClientRect().width;
    if (!side) return;
    const size = Math.round(side * window.devicePixelRatio);
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    const g = this.ctx;
    g.setTransform(size / side, 0, 0, size / side, 0, 0);
    g.clearRect(0, 0, side, side);
    if (!this.wait.hidden) return;
    g.drawImage(this.image, 0, 0, side, side);
    g.fillStyle = 'rgba(4, 18, 36, .1)';
    g.fillRect(0, 0, side, side);
    g.lineJoin = g.lineCap = 'round';
    const pts = this.points.map(p => this.pixel(p));
    const line = this.route.map(p => this.pixel(p));
    if ((this.draw || this.fixed) && line.length) {
      // Town05 maps are level and north-up. Use the calibrated map projection,
      // not the device's pixel density or the JPEG's native dimensions.
      const [x,y]=this.route[0];
      const radius = distance(this.pixel([x+RADIUS,y]),line[0]);
      drawCorridor(g,line,radius);
    }
    const disk = ([x, y], r, fill, border = '#fff', width = 1.7) => {
      g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI);
      g.fillStyle = fill; g.fill();
      g.strokeStyle = border; g.lineWidth = width; g.stroke();
    };
    const stroke = (color, width) => { g.strokeStyle = color; g.lineWidth = width; g.stroke(); };
    if (pts.length > 1) {
      g.beginPath(); g.moveTo(...line[0]);
      for (const p of line.slice(1)) g.lineTo(...p);
      stroke('#1c182286', 7); stroke('#fff9ed', 5.5); stroke('#ff931c', 3.6);
      if (this.projection) {
        const {raw,snap}=this.projection;
        if (distance(snap,this.route.at(-1))<.02) {
          const {gap,nearest}=previousLeg(this.route);
          if(Math.abs(gap-RADIUS)<.05)drawContact(g,this.pixel(nearest),line.at(-1));
        }
        drawProjection(g,this.pixel(raw),this.pixel(snap));
      }
      if (this.draw && this.tool === 'route' && this.drag?.type !== 'stroke') {
        for (const p of pts.slice(1, -1)) disk(p, 3, '#fff', '#bc570c', 1.25);
      }
      if (this.fixed) {
        this.paintFixed(pts, disk);
        return;
      }
      const [x, y] = pts.at(-1);
      g.beginPath(); g.moveTo(x, y - 8); g.lineTo(x + 8, y + 6); g.lineTo(x - 8, y + 6);
      g.closePath(); g.fillStyle = '#f53542'; g.fill(); stroke('#fff', 2);
    }
    if (pts.length) disk(pts[0], 6.8, '#027afa');
    if (!this.pose) return;
    const [x, y] = this.pixel(this.pose);
    if (this.nearest && distance(this.pixel(this.nearest), [x, y]) >= 22) {
      const closest = this.pixel(this.nearest);
      g.beginPath(); g.moveTo(x, y); g.lineTo(...closest);
      g.setLineDash([4, 4]); stroke('#091a36ba', 3); stroke('#e7f8ff', 1.3); g.setLineDash([]);
      disk(closest, 3.6, '#0c2849');
    }
    g.save();
    g.translate(x, y);
    g.shadowColor = '#0818288a'; g.shadowBlur = 8; g.shadowOffsetY = 2;
    disk([0, 0], 15, '#0a2849', '#fff', 2);
    g.shadowColor = 'transparent';
    g.beginPath(); g.moveTo(-6, -6); g.lineTo(6, 6); g.moveTo(-6, 6); g.lineTo(6, -6);
    stroke('#eaf8ff', 2.4);
    for (const a of [-5.6, 5.6]) for (const b of [-5.6, 5.6]) disk([a, b], 3.1, '#102e51', '#89e0ff', 1.6);
    disk([0, 0], 2.7, '#fff', '#fff', 0.5);
    g.restore();
  }

  paintFixed(pts, disk) {
    const g = this.ctx;
    const spacing = distance(pts[0], pts.at(-1)) / (HANDLE_COUNT+1);
    const radius = clamp(spacing*.415, 6, 11);
    const angle = Math.atan2(pts.at(-1)[1]-pts[0][1],pts.at(-1)[0]-pts[0][0]);
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [index, color, label] of [[0,'#037bf2',t('起点','Start')],[-1,'#dc3249',t('终点','Goal')]]) {
      const [x,y] = pts.at(index);
      const dir = index === 0 ? -1 : 1;
      // Position lock labels outside the straight path, away from the handles.
      g.font = '600 11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      const width = Math.ceil(g.measureText(label).width)+28;
      const left = clamp(x + Math.cos(angle)*dir*(width/2+10)-width/2, 2, this.side-width-2);
      const top = clamp(y+Math.sin(angle)*dir*24-10, 2, this.side-22);
      g.fillStyle = '#071d33';
      g.strokeStyle = '#f0f9ff';
      g.lineWidth = 1;
      g.beginPath();g.roundRect(left, top, width, 20, 5);g.fill();g.stroke();
      g.beginPath();g.arc(left+10,top+9,2.7,Math.PI,2*Math.PI);g.stroke();
      g.fillStyle='#e0f2fe';g.fillRect(left+6,top+9,8,6);
      g.fillText(label,left+width/2+6,top+10);
      if(index===0) disk([x,y],radius*.82,color);
      else {
        g.beginPath();g.moveTo(x,y-radius);g.lineTo(x+radius,y+radius*.78);g.lineTo(x-radius,y+radius*.78);
        g.closePath();g.fillStyle=color;g.fill();g.lineWidth=1.7;g.stroke();
      }
    }
    const indices=Array.from({length:HANDLE_COUNT},(_,i)=>i+1);
    for(const i of [...indices.filter(i=>i!==this.selected),this.selected]) {
      const active=i===this.selected;
      const [x,y]=pts[i];
      disk(pts[i],radius,active?'#ffb351':'#112841',active?'#fff':'#ffbd78',active?2:1.5);
      g.fillStyle=active?'#051520':'#fff';
      g.font='700 '+clamp(radius*1.2,8,12)+'px "Segoe UI",sans-serif';
      g.fillText(i,x,y+.3);
    }
    g.restore();
  }

  destroy() {
    this.clearProjection();
    this.unsubscribe?.();
    this.image = null;
    this.resize.disconnect();
    this.root.remove();
  }
}
