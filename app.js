import {t, bindPage, onLanguageChange} from './i18n.js';
import {createScene} from './scene.js';
import {FootageView} from './footage.js';
import {replayState, floorIndex, buildTelemetry} from './replay.js';
import {mountBenchmarks} from './benchmarks.js';
import {mountLab} from './online.js';

bindPage();
const by = id => document.getElementById(id);
const catalogUrl = new URL('./data/routes.json', import.meta.url);
const take = url => fetch(url).then(res => {
  if (!res.ok) throw new Error(t('无法加载资源：HTTP ', 'Failed to load flight data. HTTP ') + res.status);
  return res.json();
});

const cameraButtons = [...document.querySelectorAll('[data-mode]')];
const layerInputs = [...document.querySelectorAll('[data-layer]')];
const layers = {route: true, corridor: true, trail: true, curtain: true, decisions: true};

const sceneCanvas = document.createElement('canvas');
by('scene-host').append(sceneCanvas);

const scene = createScene(sceneCanvas, {
  onViewChange(mode) {
    cameraButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    by('camera-preset').value = mode;
  },
});
by('camera-preset').onchange = e => scene.setView(e.target.value);

const footage = new FootageView(by('footage-host'));

const cache = new Map();
let entries = [], selected = null, active = null, activeUrl = null, telemetry = null;
let length = 1, time = 0, playing = false, looping = false, rate = 1;
let ticker = 0, lastWall = 0, version = 0, lastDecisionIdx = -2;
let lab;

const slider = by('seek');
const playBtn = by('play-button');
const routeDropdown = by('route-dropdown');
const routeTrigger = by('route-trigger');
const routeMenu = by('route-menu');
const toolToggle = by('tools-toggle');
function expandTools(show) {
  toolToggle.setAttribute('aria-expanded',String(show));
  if (!show) setDropdownOpen(false);
}
toolToggle.addEventListener('click',()=>expandTools(toolToggle.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click',e=>{
  if (!e.target.closest('#flight-tools, #tools-toggle')) expandTools(false);
});
document.addEventListener('keydown',e=>{
  if (e.key === 'Escape' && toolToggle.getAttribute('aria-expanded') === 'true') {
    expandTools(false);
    toolToggle.focus();
  }
});
const defaultRoute = '42e3362f-1bf6-4cae-b4f7-b246ea1e3456';
const cityOf = entry => entry.city || entry.scene || 'Town05';
// The interactive simulator has only Town05 loaded. Other cities are recordings.
const canEdit = entry => cityOf(entry) === 'Town05';
let savedReplay = null, lastEditorMap = null;

function clock(seconds) {
  const ticks = Math.max(0, Math.floor(seconds * 10 + 1e-6));
  return String(Math.floor(ticks / 600)).padStart(2, '0') + ':' +
    String(Math.floor(ticks / 10) % 60).padStart(2, '0') + '.' + (ticks % 10);
}

function videoTimeForFlight(flightTime) {
  const cam = active?.camera;
  if (!cam?.length) return flightTime;
  const idx = cam.findIndex(row => row[1] >= flightTime - 1e-6);
  return idx >= 0 ? cam[idx][0] : Math.min(length, flightTime);
}

// ==================== MERGED DECISION FRAME STRIP UNDER PROGRESS BAR ====================
function buildDecisionFrames() {
  const decs = telemetry?.decisions ?? [];
  const host = by('markers');
  const rawPct = decs.map(d => Math.max(0, Math.min(100, (d.t / Math.max(length, 1e-6)) * 100)));
  const minGapPct = decs.length > 1 ? Math.min(4.2, 92 / decs.length) : 0;
  const placed = [...rawPct];
  for (let i = 1; i < placed.length; i++) {
    if (placed[i] - placed[i - 1] < minGapPct) placed[i] = placed[i - 1] + minGapPct;
  }
  if (placed.length && placed.at(-1) > 100) {
    placed[placed.length - 1] = 100;
    for (let i = placed.length - 2; i >= 0; i--) {
      if (placed[i + 1] - placed[i] < minGapPct) placed[i] = Math.max(0, placed[i + 1] - minGapPct);
    }
  }

  host.replaceChildren(...decs.map((d, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'decision-frame-btn';
    b.style.left = placed[idx].toFixed(2) + '%';
    b.dataset.index = String(d.index);
    b.dataset.state = d.state || 'NORMAL';
    b.textContent = String(d.index + 1).padStart(2, '0');
    b.title = `${t('决策帧', 'Step')} ${String(d.index + 1).padStart(2, '0')} · ${clock(d.t)} · ${d.state || 'NORMAL'}` +
      (Number.isFinite(d.cte_m) ? ` · ${t('偏离','Offset')} ${d.cte_m.toFixed(1)}m` : '') +
      (Number.isFinite(d.step_m) && d.state !== 'STOP' ? ` · ${t('步长','Step')} ${d.step_m.toFixed(0)}m` : '');
    b.setAttribute('aria-label', b.title);
    b.addEventListener('click', () => seek(videoTimeForFlight(d.t)));
    return b;
  }));
}

function updateDecisionInspector(d) {
  const total = telemetry?.decisions?.length ?? 0;
  by('decision-index').textContent = d ? `${t('决策','STEP')} ${String(d.index + 1).padStart(2, '0')}` +
    (lab?.busy ? '' : ' / '+String(total).padStart(2, '0')) : '—';

  const stEl = by('decision-state');
  const st = d?.state || 'NORMAL';
  stEl.textContent = d ? t(({NORMAL:'巡航',APPROACH:'抵近',STOP:'停止'})[st] || st, st) : '—';
  stEl.dataset.state = st;

  const imgEl = by('obs-img');
  const label = t('模型输入','Model input');
  by('obs-mode').textContent = label;
  by('obs-angle').textContent = d ? (d.camera_mount === 'body'
    ? t('随机身','Body-fixed') : t('北向','North-up')) : '';
  if (d?.observation && activeUrl) {
    const viewUrl = new URL(d.observation, activeUrl);
    if (!active.online && /^https?:$/.test(viewUrl.protocol)) viewUrl.searchParams.set('v','231');
    const src = viewUrl.href;
    if (active.online && viewUrl.origin !== location.origin) {
      if (imgEl.crossOrigin !== 'anonymous') imgEl.crossOrigin = 'anonymous';
    } else imgEl.removeAttribute('crossorigin');
    if (imgEl.src !== src) imgEl.src = src;
    imgEl.alt = label + ' · ' + t('第 ', 'Step ') + (d.index+1) + t(' 步','');
  } else {
    imgEl.removeAttribute('src');
    imgEl.removeAttribute('crossorigin');
  }

  by('diag-step').textContent = !d ? '—' : st === 'STOP' ? t('0.0 m (停)', '0.0 m (stop)') : Number.isFinite(d.step_m) ? d.step_m.toFixed(1) + ' m' : '—';
  by('diag-loc').textContent = Number.isFinite(d?.loc_err_m) ? d.loc_err_m.toFixed(1) + ' m' : '—';
  by('diag-cte').textContent = Number.isFinite(d?.cte_m) ? d.cte_m.toFixed(1) + ' m' : '—';
  by('diag-wall').textContent = Number.isFinite(d?.predict_wall_seconds)
    ? (d.predict_wall_seconds >= 60 ? d.predict_wall_seconds.toFixed(0) + ' s*' : d.predict_wall_seconds.toFixed(2) + ' s')
    : '—';
  by('diag-wall').title = d?.index === 0 && d?.predict_wall_seconds > 30
    ? t('首步含模型冷启动/编译耗时', 'Includes model startup and compilation') : t('该步 VLM 推理耗时', 'VLM inference time for this step');

  const norm = d?.normalized;
  by('tok-c').textContent = norm?.C ? `${norm.C[0]}, ${norm.C[1]}` : '—';
  by('tok-r').textContent = norm?.R ? `${norm.R[0]}, ${norm.R[1]}` : '—';
  by('tok-g').textContent = norm?.G ? `${norm.G[0]}, ${norm.G[1]}` : '—';
  const f = by('tok-f');
  f.textContent = d?.F ? d.F.slice(0,2).map(n=>n.toFixed(1)).join(', ') : st === 'STOP' ? t('判停', 'STOP') : '—';
  f.parentElement.querySelector('span').textContent=t('航点 F · N/E (m)', 'F · N/E (m)');
  f.closest('.cgr-card').title = t('北向、东向世界坐标（米），C/R/G 为地图归一化坐标', 'North and east in metres. C, R and G use normalized map coordinates.');


  for (const b of by('markers').children) {
    b.setAttribute('aria-current', String(Number(b.dataset.index) === d?.index));
  }
}

// ==================== CUSTOM ROUTE DROPDOWN (Item 2) ====================
function setDropdownOpen(open) {
  routeTrigger.setAttribute('aria-expanded', String(open));
  routeMenu.hidden = !open;
}

function renderRouteDropdown(editorOnly = lab?.online) {
  if (!entries.length) return;
  const groups = new Map();
  for (const e of entries) {
    if (editorOnly && !canEdit(e)) continue;
    const city = cityOf(e);
    if (!groups.has(city)) groups.set(city, []);
    groups.get(city).push(e);
  }
  const nodes = [];
  for (const [city, list] of groups) {
    const sorted = [...list].sort((a, b) =>
      Number(b.id === defaultRoute) - Number(a.id === defaultRoute) ||
      Number(b.kind === 'reference') - Number(a.kind === 'reference')
    );
    const label = document.createElement('div');
    label.className = 'route-group-label';
    label.textContent = `${t('场景','SCENE')} · ${city}`;
    nodes.push(label);

    for (const [i, entry] of sorted.entries()) {
      entry.area = t('区域 ', 'Area ') + String(i + 1).padStart(2,'0');
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'route-option';
      opt.setAttribute('role', 'option');
      opt.dataset.route = entry.id;
      opt.dataset.area = entry.area;
      opt.setAttribute('aria-selected', String(entry === selected));

      const left = document.createElement('span');
      left.className = 'route-opt-left';
      const dot = document.createElement('i');
      dot.className = 'route-dot ' + (entry.success_at_20m ? 'ok' : 'warn');
      const dist = document.createElement('strong');
      dist.style.fontFamily = 'var(--font-mono)';
      dist.textContent = Number.isFinite(entry.reference_length_m) ? Math.round(entry.reference_length_m) + ' m' : entry.label;
      left.append(dot, dist);
      if (entry.kind === 'reference') {
        const tag = document.createElement('span');
        tag.className = 'route-opt-tag';
        tag.textContent = t('原演示', 'Original');
        left.append(tag);
      }

      const right = document.createElement('span');
      right.className = 'route-opt-right';
      right.textContent = Number.isFinite(entry.NE_m) ? `NE ${entry.NE_m.toFixed(2)} m` : '';
      opt.setAttribute('aria-label', [city, dist.textContent, right.textContent].filter(Boolean).join(' · '));

      opt.append(left, right);
      opt.addEventListener('click', () => {
        setDropdownOpen(false);
        expandTools(false);
        if (entry !== selected) loadRoute(entry);
      });
      nodes.push(opt);
    }
  }
  routeMenu.replaceChildren(...nodes);
  routeTrigger.disabled = false;
  updateRouteTrigger(selected);
}

function updateRouteTrigger(entry) {
  if (!entry) return;
  const city = cityOf(entry);
  const dist = Number.isFinite(entry.reference_length_m) ? Math.round(entry.reference_length_m) + ' m' : entry.label;
  const ne = Number.isFinite(entry.NE_m) ? `NE ${entry.NE_m.toFixed(1)}m` : '';
  const dotClass = entry.success_at_20m ? 'ok' : 'warn';
  const neClass = entry.success_at_20m ? 'rt-ne' : 'rt-ne warn';
  const refBadge = entry.kind === 'reference' ? `<span class="route-opt-tag">${t('原演示','Original')}</span>` : '';

  routeTrigger.innerHTML =
    `<svg class="ico pin-ico"><use href="#pin"/></svg>` +
    `<span class="rt-city">${city}</span><span class="rt-sep">·</span>` +
    `<i class="route-dot ${dotClass}"></i>` +
    `<span class="rt-dist">${dist}</span>${refBadge}` +
    (ne ? `<span class="${neClass}">${ne}</span>` : '') +
    `<svg class="ico chev-ico"><use href="#chevron"/></svg>`;
  routeTrigger.querySelector('.rt-dist').dataset.area=entry.area;

  for (const opt of routeMenu.querySelectorAll('.route-option')) {
    opt.setAttribute('aria-selected', String(opt.dataset.route === entry.id));
  }
}

routeTrigger.addEventListener('click', e => {
  e.stopPropagation();
  setDropdownOpen(routeMenu.hidden);
});
document.addEventListener('click', e => {
  if (!routeDropdown.contains(e.target)) setDropdownOpen(false);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !routeMenu.hidden) setDropdownOpen(false);
});

// ==================== CORE RENDER LOOP ====================
function render(force = false, scrubbing = false) {
  if (!active || lab?.editing) return;
  const state = replayState(active, time, telemetry);
  state.bodyCamera = !!active.online && (!state.latest || state.latest.camera_mount === 'body');
  state.layers = layers;
  scene.setState(state);
  if (!lab?.online) footage.setState(state, {play: playing, rate, videoTime: time, seek: force, scrubbing});

  const m = state.metrics;
  by('hud-alt').textContent = m.altitude.toFixed(1) + ' m';
  by('hud-spd').textContent = m.speed.toFixed(1) + ' m/s';
  by('hud-hdg').textContent = String(Math.round(m.heading)).padStart(3, '0') + '°';
  by('hud-cte').textContent = m.cte.toFixed(1) + ' m';
  by('hud-goal').textContent = m.goalDist.toFixed(1) + ' m';

  const cteChip = by('hud-cte-chip');
  cteChip.className = 'hud-chip ' + (m.cte > 20 ? 'danger' : m.cte > 14 ? 'warn' : 'ok');

  slider.value = String(time);
  slider.style.setProperty('--progress', (100 * time / Math.max(length, 1e-6)) + '%');
  slider.setAttribute('aria-valuetext', clock(state.t) + t('，总时长 ', ' of ') + clock(active.report.flight_seconds));

  const caption = clock(state.t) + ' <span>/ ' + clock(active.report.flight_seconds) + '</span>';
  if (by('clock').innerHTML !== caption) by('clock').innerHTML = caption;

  const decIdx = state.latest ? state.latest.index : -1;
  if (lastDecisionIdx !== decIdx) {
    lastDecisionIdx = decIdx;
    updateDecisionInspector(state.latest);
  }

  by('previous').disabled = time <= 0.001;
  by('next-decision').disabled = !active.decisions.some(d => d.t > time + 0.01);
}

function tick(now) {
  ticker = 0;
  if (!playing || !active) return;
  time = Math.min(length, time + Math.max(0, now - lastWall) / 1000 * rate);
  lastWall = now;
  if (time >= length - 1e-5) {
    if (looping) {
      time = 0;
      render(true);
      ticker = requestAnimationFrame(tick);
      return;
    }
    return setPlaying(false);
  }
  render();
  ticker = requestAnimationFrame(tick);
}

function setPlaying(value) {
  playing = Boolean(value && active);
  cancelAnimationFrame(ticker);
  ticker = 0;
  updateTransportLabels();
  render(playing);
  if (playing) {
    lastWall = performance.now();
    ticker = requestAnimationFrame(tick);
  }
}

function updateTransportLabels() {
  playBtn.setAttribute('aria-label', playing ? t('暂停', 'Pause') : t('播放', 'Play'));
  playBtn.title = playing ? t('暂停 (Space)', 'Pause (Space)') : t('播放 (Space)', 'Play (Space)');
  const statusEl = by('replay-status');
  statusEl.className = 'status-flag' + (playing ? ' playing' : '');
  statusEl.querySelector('b').textContent = playing ? t('回放中', 'Playing') : active && time >= length - 0.005 ? t('已结束', 'Ended') : t('暂停', 'Paused');
  by('play-symbol').setAttribute('href', playing ? '#pause' : '#play');
}

function togglePlay() {
  if (!active || lab?.locked) return;
  if (!playing && time >= length - 0.005) time = 0;
  setPlaying(!playing);
}

function seek(value, scrubbing = false) {
  if (!active || lab?.locked) return;
  time = Math.min(length, Math.max(0, value));
  if (playing) setPlaying(false);
  else {
    const statusEl = by('replay-status');
    statusEl.className = 'status-flag';
    statusEl.querySelector('b').textContent = time >= length - 0.005 ? t('已结束', 'Ended') : t('暂停', 'Paused');
  }
  render(!scrubbing, scrubbing);
}

function updateSummary(r, sum, model) {
  by('stat-length').textContent = r.reference_length_m.toFixed(1) + ' m';
  const neEl = by('stat-ne');
  neEl.textContent = Number.isFinite(r.NE_m) ? r.NE_m.toFixed(2) + ' m' : '—';
  neEl.className = r.success_at_20m ? 'ok' : 'warn';
  by('stat-time').textContent = r.flight_seconds.toFixed(1) + ' s';
  by('stat-corridor').textContent = sum.corridorPct.toFixed(1) + '%';
  by('stat-cte-range').textContent = `${sum.meanCte.toFixed(1)} / ${sum.maxCte.toFixed(1)} m`;
  updateStepCount(r, model);
}
function updateStepCount(r, model) {
  const devTag = model?.device ? ' · ' + model.device.toUpperCase() : '';
  by('stat-calls').textContent = `${r.decisions} ${t('步',r.decisions === 1 ? 'step' : 'steps')}${devTag}`;
}

async function loadRoute(entry, editorOnly = lab?.online) {
  if (!entry || lab?.busy || (editorOnly && !canEdit(entry))) return false;
  const request = ++version;
  const shell = by('workbench');
  setPlaying(false);
  shell.setAttribute('aria-busy', 'true');
  if (!editorOnly) playBtn.disabled = slider.disabled = true;
  by('error').hidden = true;

  const url = new URL(entry.replay_5hz || entry.replay, catalogUrl);
  try {
    if (!cache.has(entry.id)) {
      cache.set(entry.id, take(url).catch(err => { cache.delete(entry.id); throw err; }));
    }
    const data = await cache.get(entry.id);
    if (version !== request) return;
    if (data.id !== entry.id || (editorOnly && !canEdit(data)) ||
        !data.poses?.length || !data.reference_xy?.length || !data.report || !data.vsim) {
      throw new Error(t('回放数据格式不完整。', 'Incomplete replay data.'));
    }
    data.camera ??= [];
    data.decisions ??= [];
    selected = entry;
    updateRouteTrigger(entry);
    if (editorOnly) {
      // Changing the editor map does not need a video or a filmstrip.
      lab.setBase(data, url);
      shell.setAttribute('aria-busy', 'false');
      return true;
    }
    active = data;
    activeUrl = url;
    telemetry = buildTelemetry(active);
    length = Math.max(active.video?.duration_s || 0, active.report.flight_seconds);
    time = 0;
    lastDecisionIdx = -2;

    const vsimUrl = new URL(active.vsim.path, url).href;
    slider.max = String(length);
    slider.disabled = false;
    playBtn.disabled = false;

    scene.setRoute(active, vsimUrl);
    footage.setRoute(active, url);
    footage.setOverlays(layers);
    buildDecisionFrames();
    updateSummary(active.report, telemetry.summary, active.model);
    render(true);
    lab?.setBase(active, url);

    const nextUrl = new URL(location.href);
    nextUrl.searchParams.set('route', entry.id);
    history.replaceState(null, '', nextUrl);
    by('workbench').setAttribute('aria-busy', 'false');
  } catch (error) {
    if (version === request) {
      by('error').textContent = t('无法载入这条路线，请重新选择。','Could not load this route. Select a route and try again.');
      by('error').hidden = false;
      by('workbench').setAttribute('aria-busy', 'false');
      if (!editorOnly && active) playBtn.disabled = slider.disabled = false;
    }
    return false;
  }
}

// ==================== EVENT WIRING ====================
slider.addEventListener('input', () => seek(Number(slider.value), true));
slider.addEventListener('change', () => { if (active && !lab?.online) footage.commitSeek(Number(slider.value)); });
playBtn.addEventListener('click', togglePlay);

by('previous').addEventListener('click', () => {
  if (!active) return;
  const state = replayState(active, time, telemetry);
  const i = floorIndex(active.decisions, state.t - 0.02, d => d.t);
  seek(i >= 0 ? videoTimeForFlight(active.decisions[i].t) : 0);
});
by('next-decision').addEventListener('click', () => {
  if (!active) return;
  const state = replayState(active, time, telemetry);
  const n = active.decisions.find(d => d.t > state.t + 0.02);
  if (n) seek(videoTimeForFlight(n.t));
});
by('loop-button').addEventListener('click', e => {
  looping = !looping;
  e.currentTarget.setAttribute('aria-pressed', String(looping));
});

const RATES = [0.5, 1, 1.5, 2, 4];
let rateIndex = 1;
by('rate-btn').addEventListener('click', e => {
  rateIndex = (rateIndex + 1) % RATES.length;
  rate = RATES[rateIndex];
  e.currentTarget.textContent = rate.toFixed(1) + '×';
  lastWall = performance.now();
  render();
});

layerInputs.forEach(input => input.addEventListener('change', () => {
  layers[input.dataset.layer] = input.checked;
  footage.setOverlays(layers);
  render();
}));

cameraButtons.forEach(b => b.addEventListener('click', () => scene.setView(b.dataset.mode)));
by('scene-reset').addEventListener('click', () => scene.reset());
by('scene-plus').addEventListener('click', () => scene.zoom(0.8));
by('scene-minus').addEventListener('click', () => scene.zoom(1.25));

const dialog = by('hotkey-dialog');
by('open-hotkeys')?.addEventListener('click', () => dialog?.showModal());
by('close-hotkeys')?.addEventListener('click', () => dialog?.close());
dialog?.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });

// Section controls are buttons. They keep the selected flight and route intact.
const sections = [...document.querySelectorAll('button[data-section]')].map(button =>
  ({button, panel:by(button.dataset.section)}));
function updateActiveNav() {
  const limit = document.querySelector('.topbar').offsetHeight + 36;
  let current = sections[0];
  for (const item of sections) {
    if (item.panel.getBoundingClientRect().top <= limit) current = item;
  }
  if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) current = sections.at(-1);
  sections.forEach(item => {
    item.button.classList.toggle('active', item === current);
    if (item === current) item.button.setAttribute('aria-current','location');
    else item.button.removeAttribute('aria-current');
  });
}
function goTo(panel) {
  panel.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
window.addEventListener('scroll',updateActiveNav,{passive:true});
window.addEventListener('resize',updateActiveNav);
sections.forEach(({button,panel}) => button.addEventListener('click',()=>goTo(panel)));
by('try-step').addEventListener('click',()=>goTo(by('flight-deck')));
updateActiveNav();

// Global keyboard shortcuts
window.addEventListener('keydown', e => {
  if (lab?.locked || e.defaultPrevented) return;
  if (e.altKey || e.ctrlKey || e.metaKey || e.target.closest('a,button,input,select,textarea,summary,[contenteditable]')) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); seek(time + (e.key === 'ArrowRight' ? 5 : -5)); }
  else if (e.key === '[') { e.preventDefault(); by('previous').click(); }
  else if (e.key === ']') { e.preventDefault(); by('next-decision').click(); }
  else if (e.key === '1') scene.setView('orbit');
  else if (e.key === '2') scene.setView('top');
  else if (e.key === '3') scene.setView('follow');
  else if (e.key === '4') scene.setView('iso');
  else if (e.key === 'r' || e.key === 'R') scene.reset();
  else if (e.key === 'l' || e.key === 'L') by('loop-button').click();
  else if (e.key === '?') {
    e.preventDefault();
    if (dialog?.open) dialog.close(); else dialog?.showModal();
  }
});

mountBenchmarks(by('benchmark-root'));

lab = mountLab({
  stop: () => setPlaying(false),
  clear: () => { setPlaying(false); lastDecisionIdx = -2; updateDecisionInspector(null); },
  async prepareEditor() {
    setDropdownOpen(false);
    if (!canEdit(selected)) {
      const previous = selected;
      const map = lastEditorMap || entries.find(e => canEdit(e) && e.id === defaultRoute) || entries.find(canEdit);
      if (!await loadRoute(map, true)) return false;
      savedReplay = previous;
    }
    renderRouteDropdown(true);
    return true;
  },
  restore() {
    setDropdownOpen(false);
    lastEditorMap = selected;
    const entry = savedReplay || selected;
    savedReplay = null;
    renderRouteDropdown();
    return loadRoute(entry);
  },
  start(data, vsim) {
    active = data;
    activeUrl = location.href;
    time = length = 0;
    lastDecisionIdx = -2;
    telemetry = null;
    scene.setRoute(active, vsim);
    scene.setView('orbit', false);
    render();
  },
  frame(t, changed) {
    if (changed) telemetry = buildTelemetry(active);
    length=active.report.flight_seconds;
    slider.max=String(length);
    time = t;
    render();
  },
  finish(data) {
    active = data;
    telemetry = buildTelemetry(active);
    time = length = data.report.flight_seconds;
    slider.max = String(length);
    slider.disabled = playBtn.disabled = length <= 0;
    buildDecisionFrames();
    updateSummary(active.report, telemetry.summary, active.model);
    lastDecisionIdx = -2;
    setPlaying(false);
  },
});

onLanguageChange(() => {
  const disabled = routeTrigger.disabled;
  renderRouteDropdown();
  routeTrigger.disabled = disabled;
  updateActiveNav();
  updateTransportLabels();
  if (lab?.editing || !active) {
    updateDecisionInspector(null);
    return;
  }
  if (!lab?.busy && telemetry) {
    buildDecisionFrames();
    updateStepCount(active.report, active.model);
  }
  lastDecisionIdx = -2;
  render();
});

playBtn.disabled = true;
slider.disabled = true;
try {
  entries = (await take(catalogUrl)).routes;
  if (!Array.isArray(entries) || !entries.length) throw new Error(t('没有可展示的路线。', 'No routes found.'));
  const requested = new URL(location.href).searchParams.get('route');
  const next = entries.find(e => e.id === requested) || entries.find(e => e.id === defaultRoute) || entries[0];
  selected = next;
  renderRouteDropdown();
  await loadRoute(next);
} catch (error) {
  by('error').textContent = t('无法载入路线目录。','Unable to load the route list.');
  by('error').hidden = false;
}
