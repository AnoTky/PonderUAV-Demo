import {t, onLanguageChange} from './i18n.js';
// Recorded high-altitude UE/AirSim camera panel with dual-layer rendering:
// 1) Instant 60fps GPU-blitted scrub filmstrip / poster / snapshot backdrop (zero black frames)
// 2) H.264 playback with serialized non-cancelling seek queue
// 3) Pixel-calibrated trajectory & CGRF vector overlay locked to the displayed frame timestamp.
const COLORS = {
  route: '#f97316',
  trail: '#0ea5e9',
  arrow: '#10b981',
  planArrow: '#c084fc',
  C: '#38bdf8',
  G: '#f43f5e',
  R: '#c084fc',
  F: '#10b981',
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rowTime = row => row[0];

function floorIndex(rows, t, time = rowTime) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (time(rows[mid]) <= t + 1e-6) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function nearestIndex(times, t) {
  if (!times?.length) return -1;
  const i = floorIndex(times, t, v => v);
  if (i < 0) return 0;
  if (i + 1 >= times.length) return times.length - 1;
  return (t - times[i]) <= (times[i + 1] - t) ? i : i + 1;
}

function projector(camera, width, height) {
  const [cx, cy, cz] = camera.slice(2, 5);
  const q = camera.slice(5, 9), n = Math.hypot(...q) || 1;
  const [x, y, z, w] = q.map(v => v / n);
  const forward = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
  const right = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
  const down = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
  const f = width / (2 * Math.tan(camera[9] * Math.PI / 360));
  return (wx, wy, wz) => {
    const a = wx - cx, b = wy - cy, c = wz - cz;
    const d = forward[0] * a + forward[1] * b + forward[2] * c;
    if (!(d > 1e-6)) return null;
    return [
      width / 2 + f * (right[0] * a + right[1] * b + right[2] * c) / d,
      height / 2 + f * (down[0] * a + down[1] * b + down[2] * c) / d,
    ];
  };
}

function actualPosition(poses, t, index) {
  const a = poses[Math.max(0, index)];
  const b = poses[index + 1];
  const s = b && b !== a && b[0] > a[0] ? clamp((t - a[0]) / (b[0] - a[0]), 0, 1) : 0;
  return b ? [a[1] + s * (b[1] - a[1]), a[2] + s * (b[2] - a[2]), a[3] + s * (b[3] - a[3])] : a.slice(1, 4);
}

function trace(context, count, step, pointAt, styleStr, width) {
  let pen = false;
  context.beginPath();
  const add = i => {
    const p = pointAt(i);
    if (p && p.every(Number.isFinite)) {
      if (pen) context.lineTo(...p);
      else context.moveTo(...p);
      pen = true;
    } else pen = false;
  };
  for (let i = 0; i < count - 1; i += step) add(i);
  if (count > 0) add(count - 1);
  context.lineWidth = width + 3.2;
  context.strokeStyle = 'rgba(5, 10, 18, 0.78)';
  context.stroke();
  context.lineWidth = width;
  context.strokeStyle = styleStr;
  context.stroke();
}

function arrow(context, a, b, dashed, scale, color = COLORS.arrow) {
  if (!a || !b) return;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 2 * scale) return;
  const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length;
  const head = Math.min(9.5 * scale, length * 0.25);
  const tip = [b[0] - Math.min(11 * scale, length * 0.14) * ux, b[1] - Math.min(11 * scale, length * 0.14) * uy];
  context.setLineDash(dashed ? [7 * scale, 5 * scale] : []);
  context.beginPath();
  context.moveTo(...a);
  context.lineTo(tip[0] - head * 0.5 * ux, tip[1] - head * 0.5 * uy);
  context.strokeStyle = 'rgba(5, 10, 18, 0.85)';
  context.lineWidth = (dashed ? 4.4 : 5.4) * scale;
  context.stroke();
  context.strokeStyle = color;
  context.lineWidth = (dashed ? 2.4 : 3.2) * scale;
  context.stroke();
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(...tip);
  context.lineTo(tip[0] - head * ux + head * 0.55 * uy, tip[1] - head * uy - head * 0.55 * ux);
  context.lineTo(tip[0] - head * ux - head * 0.55 * uy, tip[1] - head * uy + head * 0.55 * ux);
  context.closePath();
  context.fillStyle = color;
  context.fill();
}

function badge(context, label, point, scale, w, h) {
  if (!point || point[0] < -10 || point[0] > w + 10 || point[1] < -10 || point[1] > h + 10) return;
  const radius = 10.5 * scale;
  context.save();
  context.beginPath();
  context.arc(point[0], point[1], radius, 0, Math.PI * 2);
  context.fillStyle = 'rgba(7, 13, 22, 0.92)';
  context.fill();
  context.lineWidth = 2 * scale;
  context.strokeStyle = COLORS[label];
  context.stroke();
  context.fillStyle = '#f8fafc';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = '700 ' + Math.round(11 * scale) + 'px ui-monospace, Consolas, monospace';
  context.fillText(label, point[0], point[1] + 0.5 * scale);
  context.restore();
}

function style(el, values) { Object.assign(el.style, values); }

function replayMedia(path, base) {
  const url = new URL(path, base);
  if (/^https?:$/.test(url.protocol)) url.searchParams.set('v','424');
  return url.href;
}

// Cache loaded scrub filmstrips per route base URL so route switches are instant.
const scrubCache = new Map();

async function loadScrubPack(baseUrl) {
  const metaUrl = new URL('scrub.json', baseUrl).href;
  if (scrubCache.has(metaUrl)) return scrubCache.get(metaUrl);
  const promise = (async () => {
    const res = await fetch(metaUrl);
    if (!res.ok) return null;
    const meta = await res.json();
    if (!meta?.sheets?.length || !meta?.times?.length) return null;
    const sheets = await Promise.all(meta.sheets.map(name => new Promise(resolve => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = replayMedia(name, baseUrl);
    })));
    if (!sheets.some(Boolean)) return null;
    return {...meta, images: sheets};
  })().catch(() => null);
  scrubCache.set(metaUrl, promise);
  return promise;
}

export class FootageView {
  constructor(host, {onStatus = () => {}} = {}) {
    this.host = host;
    this.onStatus = onStatus;
    this.flags = {route: true, trail: true, decisions: true};
    this.abort = new AbortController();
    this.duration = 0;
    this.rate = 1;
    this.target = 0;
    this.playing = false;
    this.scrubbing = false;
    this.pendingSeek = null;
    this.seekDebounce = 0;
    this.lastPlaySync = -Infinity;
    this.generation = 0;
    this.retryCount = 0;
    this.scrub = null;
    this.posterImg = null;
    this.hasVisual = false;
    this.videoVisible = false;
    this.displayedScrubTime = null;

    // Layer 1: Instant backdrop canvas (draws 60fps scrub sprite frame or poster)
    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.className = 'footage-backdrop';
    this.baseCanvas.setAttribute('aria-hidden', 'true');
    style(this.baseCanvas, {position: 'absolute', display: 'block', pointerEvents: 'none'});
    this.baseCtx = this.baseCanvas.getContext('2d', {alpha: false});

    // Layer 2: Native video at the current viewport size
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.preload = 'metadata';
    this.video.disablePictureInPicture = true;
    const translate = () => {
      this.video.setAttribute('aria-label', t('高空俯拍同步录像','Synchronized aerial video'));
      this.translateFallback?.();
    };
    translate();
    this.unwatch = onLanguageChange(translate);
    this.video.className = 'footage-video';
    style(this.video, {
      position: 'absolute', display: 'block', objectFit: 'fill',
      maxWidth: 'none', pointerEvents: 'none', opacity: '0',
      transition: 'opacity 85ms linear',
    });

    // Layer 3: Calibrated vector overlay canvas (always synchronized & never cleared blank)
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'footage-overlay';
    this.canvas.setAttribute('aria-hidden', 'true');
    style(this.canvas, {position: 'absolute', display: 'block', pointerEvents: 'none'});
    this.context = this.canvas.getContext('2d');

    this.clip = document.createElement('div');
    this.clip.className = 'footage-clip';
    style(this.clip, {position: 'absolute', inset: '0', overflow: 'hidden', background: '#090e1c'});

    this.fallback = document.createElement('div');
    this.fallback.className = 'footage-fallback';
    this.fallback.setAttribute('aria-live', 'polite');
    style(this.fallback, {
      position: 'absolute', inset: '0', display: 'grid', placeContent: 'center',
      textAlign: 'center', gap: '.4rem', padding: '1.25rem', color: '#94a3b8',
      background: 'radial-gradient(circle at 50% 45%, #121b31, #080d1a)',
      fontSize: '.82rem', pointerEvents: 'none',
    });
    this.fallbackTitle = document.createElement('strong');
    this.fallbackTitle.style.color = '#f1f5f9';
    this.fallback.append(this.fallbackTitle);
    this.fallbackDetail = document.createElement('span');
    this.fallback.append(this.fallbackDetail);

    this.clip.append(this.baseCanvas, this.video, this.canvas, this.fallback);
    const position = getComputedStyle(host).position;
    if (position === 'static') host.style.position = 'relative';
    host.style.userSelect = 'none';
    host.append(this.clip);

    this.showFallback(() => t('高空俯拍图','Aerial view'), () => t('正在加载实拍录像…','Loading footage…'));
    this.connectEvents();
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(host);
  }

  listen(element, event, handler, extra = {}) {
    element.addEventListener(event, handler, {signal: this.abort.signal, ...extra});
  }

  hideFallback() {
    this.hasVisual = true;
    if (this.fallback.style.display !== 'none') {
      this.fallback.style.display = 'none';
    }
  }

  setVideoVisible(visible) {
    const next = Boolean(visible);
    if (this.videoVisible !== next) {
      this.videoVisible = next;
      this.video.style.opacity = next ? '1' : '0';
    }
  }

  clampedTarget(rawTime) {
    const fps = this.replay?.video?.fps || 30;
    const dur = this.duration || this.video.duration || this.replay?.video?.duration_s;
    const end = Number.isFinite(dur) && dur > 0 ? Math.max(0, dur - 0.45 / fps) : Infinity;
    return clamp(Math.max(0, rawTime), 0, end);
  }

  // Serialized non-cancelling seek: never aborts an active H.264 decode in-flight.
  requestVideoSeek(rawTime) {
    const v = this.video;
    if (!this.replay?.video || !v.hasAttribute('src') || v.readyState < 1 || v.error) return;
    const target = this.clampedTarget(rawTime);
    const fps = this.replay.video.fps || 30;
    if (Math.abs(v.currentTime - target) <= 0.51 / fps && !v.seeking) {
      this.pendingSeek = null;
      this.mediaTime = v.currentTime;
      if (v.readyState >= 2) {
        this.hideFallback();
        this.setVideoVisible(!this.scrubbing);
        this.render(v.currentTime);
      }
      return;
    }
    this.pendingSeek = target;
    if (!v.seeking) {
      this.flushPendingSeek();
    }
  }

  flushPendingSeek() {
    const v = this.video;
    if (this.pendingSeek == null || !this.replay?.video || v.readyState < 1 || v.error || v.seeking) return;
    const target = this.pendingSeek;
    this.pendingSeek = null;
    const fps = this.replay.video.fps || 30;
    if (Math.abs(v.currentTime - target) <= 0.51 / fps) {
      if (v.readyState >= 2 && !this.scrubbing) {
        this.hideFallback();
        this.setVideoVisible(true);
        this.render(v.currentTime);
      }
      return;
    }
    // Keep scrub backdrop visible underneath while H.264 decodes the target GOP.
    if (this.scrub) this.setVideoVisible(false);
    try {
      v.currentTime = target;
    } catch {}
  }

  connectEvents() {
    const video = this.video;
    this.listen(video, 'loadedmetadata', () => {
      if (!this.replay?.video) return;
      this.duration = video.duration;
      this.layout();
      if (!this.scrubbing) this.sync(true);
      this.onStatus(t('录像已就绪','Ready'), 'ready');
    });

    const onVideoFrameReady = () => {
      if (!this.replay?.video || video.readyState < 2) return;
      this.hideFallback();
      const target = this.clampedTarget(this.target);
      const closeEnough = Math.abs(video.currentTime - target) <= 0.45;
      if (!this.scrubbing && !video.seeking && (this.playing || closeEnough)) {
        this.mediaTime = video.currentTime;
        this.setVideoVisible(true);
        this.render(video.currentTime);
      } else {
        this.drawBackdrop(this.target);
        this.render(this.displayedScrubTime ?? this.target);
      }
    };

    this.listen(video, 'loadeddata', onVideoFrameReady);
    this.listen(video, 'canplay', onVideoFrameReady);
    this.listen(video, 'playing', onVideoFrameReady);

    this.listen(video, 'seeked', () => {
      if (!this.replay?.video) return;
      // If a newer seek arrived while decoding, execute ONE clean catch-up seek.
      if (this.pendingSeek != null) {
        const fps = this.replay.video.fps || 30;
        if (Math.abs(video.currentTime - this.pendingSeek) > 0.51 / fps) {
          this.flushPendingSeek();
          return;
        }
        this.pendingSeek = null;
      }
      this.mediaTime = video.currentTime;
      if (video.readyState >= 2) {
        this.hideFallback();
        if (!this.scrubbing) {
          this.setVideoVisible(true);
          this.render(video.currentTime);
        }
      }
    });

    this.listen(video, 'stalled', () => {
      // Never blank the panel on transient stall; scrub backdrop stays visible.
      if (this.scrub && video.readyState < 2) {
        this.setVideoVisible(false);
        this.drawBackdrop(this.target);
      }
    });

    this.listen(video, 'error', () => {
      if (!this.replay?.video || !video.hasAttribute('src')) return;
      // Retry once transparently in case a local range socket dropped on route switch.
      if (this.retryCount < 1) {
        this.retryCount++;
        const gen = this.generation;
        const src = video.src;
        setTimeout(() => {
          if (gen !== this.generation) return;
          video.src = src;
          video.load();
        }, 250);
        return;
      }
      if (!this.scrub && !this.posterImg) {
        this.showFallback(() => t('高空俯拍暂不可用','Aerial view unavailable'), () => t('请确认通过 serve.py 启动；三维轨迹仍可正常回放。','The 3D replay remains available.'));
      }
      this.onStatus(t('录像不可用','Video unavailable'), 'error');
    });
  }

  showFallback(title, description) {
    this.translateFallback = () => {
      this.fallbackTitle.textContent = title();
      this.fallbackDetail.textContent = description();
    };
    this.translateFallback();
    this.fallback.style.display = 'grid';
  }

  setRoute(replay, dataUrl = document.baseURI) {
    const generation = ++this.generation;
    clearTimeout(this.seekDebounce);
    this.seekDebounce = 0;
    this.replay = replay;
    this.playing = false;
    this.scrubbing = false;
    this.target = 0;
    this.duration = replay?.video?.duration_s || 0;
    this.mediaTime = NaN;
    this.pendingSeek = null;
    this.lastPlaySync = -Infinity;
    this.retryCount = 0;
    this.scrub = null;
    this.posterImg = null;
    this.hasVisual = false;
    this.displayedScrubTime = null;
    this.setVideoVisible(false);

    this.video.pause();
    this.video.removeAttribute('src');
    this.video.removeAttribute('poster');
    this.cancelFrameLoop();
    this.playRequest = false;

    if (!replay?.video?.path) {
      this.video.load();
      this.showFallback(() => t('此路线暂无高空俯拍','No aerial footage'), () => t('三维视图仍可完整回放导航轨迹与决策。','Use the 3D view to replay the flight.'));
      this.onStatus(t('仅三维回放','3D replay only'), 'unavailable');
      return;
    }

    const base = new URL(dataUrl, document.baseURI);
    this.showFallback(() => t('载入高空俯拍…','Loading aerial footage…'), () => t('同步解码原摄影机画幅','Synchronizing video'));

    // Load poster immediately as zero-latency first-frame visual
    if (replay.video.poster) {
      const posterUrl = replayMedia(replay.video.poster, base);
      this.video.poster = posterUrl;
      const pImg = new Image();
      pImg.onload = () => {
        if (generation !== this.generation) return;
        this.posterImg = pImg;
        this.hideFallback();
        this.drawBackdrop(this.target);
        this.render(this.displayedScrubTime ?? this.target);
      };
      pImg.src = posterUrl;
    }

    // Load 5fps GPU scrub filmstrip in parallel for 60fps instant dragging
    loadScrubPack(base).then(pack => {
      if (generation !== this.generation || !pack) return;
      this.scrub = pack;
      this.hideFallback();
      this.drawBackdrop(this.target);
      if (!this.videoVisible) this.render(this.displayedScrubTime ?? this.target);
    });

    this.video.src = replayMedia(replay.video.path, base);
    this.onStatus(t('录像加载中','Loading video'), 'loading');
    this.video.load();
    this.layout();
    this.frameLoop(generation);
  }

  cancelFrameLoop() {
    if (this.frameHandle != null) this.video.cancelVideoFrameCallback?.(this.frameHandle);
    this.frameHandle = null;
  }

  frameLoop(generation) {
    if (generation !== this.generation || !this.video.requestVideoFrameCallback) return;
    this.frameHandle = this.video.requestVideoFrameCallback((_, metadata) => {
      this.frameHandle = null;
      if (generation !== this.generation) return;
      this.mediaTime = metadata.mediaTime;
      if (!this.scrubbing && this.video.readyState >= 2) {
        this.hideFallback();
        if (this.playing || Math.abs(metadata.mediaTime - this.clampedTarget(this.target)) <= 0.45) {
          this.setVideoVisible(true);
          this.render(this.mediaTime);
        }
      }
      this.frameLoop(generation);
    });
  }

  // Commit the actual video frame when dragging stops.
  commitSeek(rawTime = this.target) {
    clearTimeout(this.seekDebounce);
    this.seekDebounce = 0;
    this.scrubbing = false;
    this.target = Math.max(0, rawTime);
    this.drawBackdrop(this.target);
    this.requestVideoSeek(this.target);
  }

  setState(state, {
    play = false,
    rate = 1,
    videoTime = state?.videoTime ?? state?.t ?? 0,
    seek = false,
    scrubbing = false,
  } = {}) {
    const justStarted = play && !this.playing;
    this.playing = play;
    this.scrubbing = Boolean(scrubbing && !play);
    this.rate = clamp(rate, 0.25, 4);
    this.target = Math.max(0, videoTime);

    if (this.scrubbing) {
      // 60 FPS instant scrub path: pause video, paint instant scrub frame + locked vectors,
      // and debounce HD video seek so we NEVER cancel decodes mid-drag.
      if (!this.video.paused) this.video.pause();
      if (this.scrub) this.setVideoVisible(false);
      this.drawBackdrop(this.target);
      this.render(this.displayedScrubTime ?? this.target);
      clearTimeout(this.seekDebounce);
      const gen = this.generation;
      const targetAtInput = this.target;
      this.seekDebounce = setTimeout(() => {
        if (gen !== this.generation || this.playing) return;
        this.commitSeek(targetAtInput);
      }, 130);
      return;
    }

    clearTimeout(this.seekDebounce);
    this.seekDebounce = 0;
    this.drawBackdrop(this.target);
    this.sync(justStarted || seek);

    if (this.videoVisible && this.video.readyState >= 2) {
      const t = this.playing && Number.isFinite(this.mediaTime) ? this.mediaTime : this.video.currentTime;
      this.render(t);
    } else {
      this.render(this.displayedScrubTime ?? this.target);
    }
  }

  sync(force = false) {
    const v = this.video;
    if (!this.replay?.video || !v.hasAttribute('src') || v.readyState < 1 || v.error) return;
    const fps = this.replay.video.fps || 30;
    const target = this.clampedTarget(this.target);
    const dur = this.duration || v.duration;
    const end = Number.isFinite(dur) && dur > 0 ? dur - 0.45 / fps : Infinity;
    const endHold = Number.isFinite(end) && this.target >= end;
    const difference = Math.abs(v.currentTime - target);
    const now = performance.now();

    if (!this.playing || endHold) {
      if (!v.paused) v.pause();
      if (difference > 0.51 / fps || force) {
        this.requestVideoSeek(target);
      } else if (v.readyState >= 2) {
        this.hideFallback();
        this.setVideoVisible(true);
      }
      return;
    }

    if (v.playbackRate !== this.rate) v.playbackRate = this.rate;
    if (difference > (force ? 0.51 / fps : 0.4) && !v.seeking && now - this.lastPlaySync > (force ? 60 : 750)) {
      this.lastPlaySync = now;
      this.requestVideoSeek(target);
    }
    if (v.paused && !this.playRequest) {
      const generation = this.generation;
      this.playRequest = true;
      v.play().then(() => {
        if (generation !== this.generation) return;
        if (v.readyState >= 2) {
          this.hideFallback();
          this.setVideoVisible(true);
        }
      }).catch(() => {}).finally(() => {
        if (generation !== this.generation) return;
        this.playRequest = false;
        if (!this.playing && !v.paused) v.pause();
      });
    }
  }

  setOverlays(flags) {
    this.flags = {...this.flags, ...flags};
    if (this.videoVisible && this.video.readyState >= 2) {
      const t = this.playing && Number.isFinite(this.mediaTime) ? this.mediaTime : this.video.currentTime;
      this.render(t);
    } else {
      this.render(this.displayedScrubTime ?? this.target);
    }
  }

  layout() {
    const W = this.host.clientWidth, H = this.host.clientHeight;
    if (!W || !H) return;
    // Keep the source camera aspect even if YUV 4:2:0 needs an even pixel height.
    const ratio = this.replay?.video?.display_aspect || (this.replay?.video?.width || 1280) / (this.replay?.video?.height || 720);
    const fitW = Math.min(W, H * ratio), fitH = fitW / ratio;
    this.rect = {x: (W - fitW) / 2, y: (H - fitH) / 2, w: fitW, h: fitH};

    style(this.video, {left: this.rect.x + 'px', top: this.rect.y + 'px', width: fitW + 'px', height: fitH + 'px'});
    style(this.baseCanvas, {inset: '0', width: W + 'px', height: H + 'px'});
    style(this.canvas, {inset: '0', width: W + 'px', height: H + 'px'});

    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.round(W * this.pixelRatio), pxH = Math.round(H * this.pixelRatio);
    if (this.baseCanvas.width !== pxW || this.baseCanvas.height !== pxH) {
      this.baseCanvas.width = pxW;
      this.baseCanvas.height = pxH;
    }
    if (this.canvas.width !== pxW || this.canvas.height !== pxH) {
      this.canvas.width = pxW;
      this.canvas.height = pxH;
    }

    this.drawBackdrop(this.target);
    this.render(this.videoVisible && this.video.readyState >= 2
      ? (this.playing && Number.isFinite(this.mediaTime) ? this.mediaTime : this.video.currentTime)
      : (this.displayedScrubTime ?? this.target));
  }

  drawBackdrop(targetTime) {
    const c = this.baseCtx, box = this.rect;
    if (!c || !box) return;
    const dpr = this.pixelRatio || 1;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#090e1c';
    c.fillRect(0, 0, this.baseCanvas.width, this.baseCanvas.height);

    c.setTransform(dpr, 0, 0, dpr, box.x * dpr, box.y * dpr);

    // 1. Best path: 60fps GPU blit from pre-extracted 5fps scrub filmstrip
    if (this.scrub?.images?.length && this.scrub.times?.length) {
      const idx = nearestIndex(this.scrub.times, targetTime);
      if (idx >= 0) {
        const sIdx = Math.floor(idx / this.scrub.per_sheet);
        const sheet = this.scrub.images[sIdx];
        if (sheet) {
          const local = idx % this.scrub.per_sheet;
          const row = Math.floor(local / this.scrub.cols);
          const col = local % this.scrub.cols;
          c.drawImage(
            sheet,
            col * this.scrub.tile_w, row * this.scrub.tile_h,
            this.scrub.tile_w, this.scrub.tile_h,
            0, 0, box.w, box.h
          );
          this.displayedScrubTime = this.scrub.times[idx];
          return;
        }
      }
    }

    // 2. Fallback: poster image for route without scrub pack
    this.displayedScrubTime = null;
    if (this.posterImg && this.posterImg.complete && this.posterImg.naturalWidth) {
      c.drawImage(this.posterImg, 0, 0, box.w, box.h);
    }
  }

  render(displayedTime = this.target) {
    const c = this.context;
    if (!c) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const r = this.replay, box = this.rect;
    if (!r?.camera?.length || !r.poses?.length || !box || !this.hasVisual) return;

    const safeTime = Number.isFinite(displayedTime) ? displayedTime : this.target;
    const frame = r.camera[Math.max(0, floorIndex(r.camera, safeTime))];
    const time = frame[1], posIndex = Math.max(0, floorIndex(r.poses, time));
    const point = actualPosition(r.poses, time, posIndex);
    const screen = projector(frame, box.w, box.h);
    const aircraft = screen(...point);
    const radius = Math.max(9, Math.min(18, box.w * 0.019));
    const size = clamp(box.w / 720, 0.72, 1.35);
    const dpr = this.pixelRatio || 1;

    c.setTransform(dpr, 0, 0, dpr, box.x * dpr, box.y * dpr);
    c.save();
    c.beginPath();
    c.rect(0, 0, box.w, box.h);
    c.clip();
    c.lineJoin = 'round';
    c.lineCap = 'round';

    c.save();
    if (aircraft) {
      c.beginPath();
      c.rect(0, 0, box.w, box.h);
      c.moveTo(aircraft[0] + radius, aircraft[1]);
      c.arc(...aircraft, radius, 0, Math.PI * 2);
      c.clip('evenodd');
    }
    if (this.flags.route && r.reference_xy?.length) {
      trace(c, r.reference_xy.length, 1, i => screen(...r.reference_xy[i], r.reference_plane_z), COLORS.route, 2.7 * size);
    }
    if (this.flags.trail) {
      const count = posIndex + 2;
      trace(c, count, Math.max(1, Math.floor(count / 550)),
        i => i === count - 1 ? aircraft : screen(r.poses[i][1], r.poses[i][2], r.poses[i][3]),
        COLORS.trail, 2.8 * size);
    }

    const decisions = r.decisions ?? [];
    const latest = decisions[floorIndex(decisions, time, d => d.t)];
    const visible = this.flags.decisions && latest;
    const screenPoint = p => p ? screen(...p) : null;
    if (visible) {
      c.globalAlpha = 1 - 0.5 * clamp((time - latest.t - 0.5) / 2.4, 0, 1);
      arrow(c, screenPoint(latest.C), screenPoint(latest.R), true, size, COLORS.planArrow);
      arrow(c, screenPoint(latest.position), screenPoint(latest.F), false, size, COLORS.arrow);
    }
    c.restore();

    if (aircraft && this.flags.trail) {
      c.beginPath();
      c.arc(...aircraft, radius, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(5, 10, 18, 0.88)';
      c.lineWidth = 4.2;
      c.stroke();
      c.strokeStyle = COLORS.trail;
      c.lineWidth = 2.1;
      c.stroke();
    }
    if (visible) {
      c.globalAlpha = 1 - 0.5 * clamp((time - latest.t - 0.5) / 2.4, 0, 1);
      for (const label of ['G', 'C', 'R', 'F']) badge(c, label, screenPoint(latest[label]), size, box.w, box.h);
    }
    c.restore();
  }

  destroy() {
    this.unwatch();
    this.generation++;
    clearTimeout(this.seekDebounce);
    this.cancelFrameLoop();
    this.abort.abort();
    this.observer.disconnect();
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.clip.remove();
  }
}
