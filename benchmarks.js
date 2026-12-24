// Verified PonderUAV evaluation datasets & interactive SVG chart renderer.
// Source: PonderUAV_handoff_20261130/results/paper/seven_models_heading.csv,
// api_cgr_comparison_values.csv, local_cgr_vs_heading_r20_d50.csv,
// ponder_lenbin_track.csv & ponder_lenbin_correct.csv (r20_d50, 200 usval routes).
// Time and calls use ordinary tracking totals from api/16组完整指标_r20_d50.csv
// and mode_comparison/local/source/*_track.csv. Only the bins use per-bin means.
import {t, onLanguageChange} from './i18n.js';

export const SEVEN_MODELS = [
  {id: 'PonderUAV', label: 'PonderUAV', family: 'local', mode: 'CGR', highlight: true, color: '#38bdf8',
    seconds: 4.64, calls: 9.74,
    TSR: 55.00, CAR: 84.57, nDTW: 60.39, SR20: 75.00, SPL: 72.99, RPS: 55.00, RSR: 95.00, RD: 21.05},
  {id: 'TrackUAV', label: 'TrackUAV', family: 'local', mode: 'Local Baseline', highlight: false, color: '#818cf8',
    seconds: 5.00, calls: 9.33,
    TSR: 44.50, CAR: 76.91, nDTW: 54.53, SR20: 55.00, SPL: 54.60, RPS: 4.05, RSR: 10.50, RD: 30.71},
  {id: 'GPT6.1-Sol', label: 'GPT6.1-Sol', family: 'api', mode: 'Heading API', highlight: false, color: '#fb923c',
    seconds: 28.37, calls: 16.97,
    TSR: 29.00, CAR: 65.80, nDTW: 53.77, SR20: 63.50, SPL: 53.18, RPS: 33.26, RSR: 76.50, RD: 28.26},
  {id: 'TravelUAV*', label: 'TravelUAV*', family: 'local', mode: 'Adapted Baseline', highlight: false, color: '#c084fc',
    seconds: 2.14, calls: 13.86,
    TSR: 11.00, CAR: 57.68, nDTW: 44.52, SR20: 28.50, SPL: 25.98, RPS: 16.72, RSR: 66.50, RD: 37.43},
  {id: 'Qwen3.8-27B', label: 'Qwen3.8-27B', family: 'api', mode: 'Heading API', highlight: false, color: '#64748b',
    seconds: 30.91, calls: 29.27,
    TSR: 4.50, CAR: 31.23, nDTW: 27.06, SR20: 9.00, SPL: 7.68, RPS: 12.99, RSR: 32.50, RD: 30.02},
  {id: 'GPT6-Luna', label: 'GPT6-Luna', family: 'api', mode: 'Heading API', highlight: false, color: '#475569',
    seconds: 24.56, calls: 8.20,
    TSR: 1.00, CAR: 24.17, nDTW: 14.84, SR20: 5.50, SPL: 4.56, RPS: 15.43, RSR: 35.00, RD: 27.96, note: 'CAR 143/200'},
  {id: 'GLM-5.3-Flash', label: 'GLM-5.3-Flash', family: 'api', mode: 'Heading API', highlight: false, color: '#334155',
    seconds: 4.59, calls: 38.52,
    TSR: 0.50, CAR: 19.07, nDTW: 18.67, SR20: 8.50, SPL: 3.86, RPS: 9.79, RSR: 24.00, RD: 29.60},
];

export const MODE_ABLATION = [
  {model: 'PonderUAV', group: '本地微调', highlight: true,
    heading: {seconds: 3.29, calls: 9.63, TSR: 21.0, SR20: 41.5, CAR: 74.44, RSR: 90.0, RD: 22.97, tokens: 8.73},
    cgr:     {seconds: 4.64, calls: 9.74, TSR: 55.0, SR20: 75.0, CAR: 84.57, RSR: 95.0, RD: 21.05, tokens: 7.35}},
  {model: 'TravelUAV*', group: '本地基线', highlight: false,
    heading: {seconds: 2.14, calls: 13.86, TSR: 11.0, SR20: 28.5, CAR: 57.68, RSR: 66.5, RD: 37.43, tokens: 12.78},
    cgr:     {seconds: 4.63, calls: 13.26, TSR: 43.0, SR20: 61.0, CAR: 77.64, RSR: 77.0, RD: 38.75, tokens: 9.57}},
  {model: 'GPT6.1-Sol', group: '闭源 API', highlight: false,
    heading: {seconds: 28.37, calls: 16.97, TSR: 29.0, SR20: 63.5, CAR: 65.80, RSR: 76.5, RD: 28.26},
    cgr:     {seconds: 39.04, calls: 16.11, TSR: 26.0, SR20: 63.5, CAR: 64.11, RSR: 80.0, RD: 24.48}},
  {model: 'Qwen3.8-27B', group: '开源 API', highlight: false,
    heading: {seconds: 30.91, calls: 29.27, TSR: 4.5, SR20: 9.0, CAR: 31.23, RSR: 32.5, RD: 30.02},
    cgr:     {seconds: 33.11, calls: 15.61, TSR: 9.0, SR20: 16.5, CAR: 44.03, RSR: 36.5, RD: 27.59}},
  {model: 'GLM-5.3-Flash', group: 'API', highlight: false,
    heading: {seconds: 4.59, calls: 38.52, TSR: 0.5, SR20: 8.5, CAR: 19.07, RSR: 24.0, RD: 29.60},
    cgr:     {seconds: 5.29, calls: 27.91, TSR: 1.5, SR20: 5.5, CAR: 23.18, RSR: 27.0, RD: 29.96}},
  {model: 'GPT6-Luna', group: 'API', highlight: false,
    heading: {seconds: 24.56, calls: 8.20, TSR: 1.0, SR20: 5.5, CAR: 24.17, RSR: 35.0, RD: 27.96},
    cgr:     {seconds: 29.75, calls: 5.96, TSR: 2.0, SR20: 7.0, CAR: 26.51, RSR: 12.0, RD: 23.00}},
];

export const LENGTH_BINS = [
  {bin: '短航程 0–157 m', n: 67,
    ponder: {seconds: 4.90, calls: 4.87, SR20: 88.06, TSR: 50.75, CAR: 88.81, RSR: 97.01, RD: 19.92},
    travel: {seconds: 2.30, calls: 7.61, SR20: 52.24, TSR: 13.43, CAR: 70.78, RSR: 89.55, RD: 37.17}},
  {bin: '中航程 157–273 m', n: 66,
    ponder: {seconds: 4.64, calls: 10.38, SR20: 78.79, TSR: 74.24, CAR: 88.51, RSR: 93.94, RD: 21.11},
    travel: {seconds: 2.15, calls: 14.38, SR20: 19.70, TSR: 15.15, CAR: 57.19, RSR: 60.61, RD: 38.05}},
  {bin: '长航程 273–1000 m', n: 67,
    ponder: {seconds: 4.56, calls: 13.99, SR20: 58.21, TSR: 40.30, CAR: 76.05, RSR: 94.03, RD: 22.16},
    travel: {seconds: 2.07, calls: 19.58, SR20: 13.43, TSR: 4.48, CAR: 43.76, RSR: 49.25, RD: 37.15}},
];

// Resolve descriptions at render time so a locale change preserves the selected metrics.
function metricInfo() {
  return {
    SR20: {label: 'SR@20', title: t('终点到达率', 'Goal success rate'),
      desc: t('结束时距终点不超过 20 m 的任务比例。', 'Share of flights that end within 20 m of the goal.')},
    TSR: {label: 'TSR', title: t('循迹成功率', 'Tracking success rate'),
      desc: t('到达终点且至少 90% 的航程位于走廊内的任务比例。', 'Share of flights that reach the goal and stay in the corridor for at least 90% of the distance.')},
    CAR: {label: 'CAR', title: t('走廊贴合率', 'Corridor adherence ratio'),
      desc: t('飞行距离中，距参考路线不超过 20 m 的平均占比。', 'Mean fraction of flight distance within 20 m of the reference route.')},
    SPL: {label: 'SPL', title: t('路径效率加权成功率', 'Success weighted by path length'),
      desc: t('按飞行效率加权的到达率，绕行越远得分越低。', 'Successful flights score less when they take longer detours.')},
    nDTW: {label: 'nDTW', title: t('归一化轨迹相似度', 'Normalized dynamic time warping'),
      desc: t('按飞行顺序比较实际航迹与参考路线的相似程度。', 'Measures how closely the flight follows the reference route in sequence.')},
    RSR: {label: 'RSR', correction: true, title: t('纠偏成功率', 'Recovery success rate'),
      desc: t('侧偏 30 m 后，在 50 m 航程内回到走廊并稳定前进的比例。', 'After a 30 m offset, the share of flights that resume steady tracking within 50 m of travel.')},
    RPS: {label: 'RPS', correction: true, title: t('恢复性能得分', 'Recovery performance score'),
      desc: t('恢复所需航程越短，得分越高。恢复失败记零分。', 'Shorter recoveries score higher. Failed recoveries score zero.')},
    RD: {label: 'RD ↓', correction: true, lowerBetter: true, title: t('平均恢复距离', 'Mean recovery distance'),
      desc: t('仅统计成功恢复的飞行。柱长表示剩余的恢复预算（50 m − RD），越长越好。', 'Successful recoveries only. Longer bars show more of the 50 m budget left after recovery.')},
    seconds: {label: t('单轮耗时 ↓', 'Time ↓'), lowerBetter: true, efficiency: true, unit: ' s',
      title: t('单轮推理时间（秒 / 次）', 'Inference time per VLM call (s)'),
      desc: t('普通循迹的总调用耗时除以调用次数。API 耗时包含网络往返和服务端等待。', 'Total call time divided by VLM calls during tracking. API times include network and queue delays.')},
    calls: {label: t('VLM 调用 ↓', 'VLM calls ↓'), lowerBetter: true, efficiency: true, unit: t(' 次', ''),
      title: t('VLM 调用次数（次 / 任务）', 'VLM calls per episode'),
      desc: t('200 条普通循迹任务的平均调用次数。提前结束也会减少调用次数，需结合成功率解读。', 'Mean calls across 200 tracking episodes. Early stops can lower the count, so compare success rates too.')},
  };
}

function modeName(mode) {
  return {
    'Heading API': 'API',
    'Local Baseline': t('本地基线', 'Local baseline'),
    'Adapted Baseline': t('改编基线', 'Adapted baseline'),
  }[mode] ?? mode;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const child of children) if (child != null) node.append(child);
  return node;
}

const radarModels = ['PonderUAV', 'GPT6.1-Sol', 'TrackUAV', 'TravelUAV*']
  .map(id => SEVEN_MODELS.find(m => m.id === id));

function renderRadarSVG() {
  const axes = [
    {key: 'TSR', label: 'TSR', max: 100},
    {key: 'CAR', label: 'CAR', max: 100},
    {key: 'nDTW', label: 'nDTW', max: 100},
    {key: 'SR20', label: 'SR@20', max: 100},
    {key: 'SPL', label: 'SPL', max: 100},
    {key: 'RPS', label: 'RPS', max: 100},
    {key: 'RSR', label: 'RSR', max: 100},
    {key: 'RD', label: t('RD (反向)', 'RD (reversed)'), max: 50, invert: true},
  ];
  const cx = 190, cy = 165, R = 114;
  const pt = (idx, ratio) => {
    const a = -Math.PI / 2 + (idx / axes.length) * Math.PI * 2;
    return [cx + Math.cos(a) * R * ratio, cy + Math.sin(a) * R * ratio];
  };
  const rings = [0.25, 0.5, 0.75, 1].map(r => {
    const pts = axes.map((_, i) => pt(i, r).map(v => v.toFixed(1)).join(',')).join(' ');
    return `<polygon points="${pts}" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="1"/>`;
  }).join('');
  const spokes = axes.map((ax, i) => {
    const [x2, y2] = pt(i, 1);
    const [lx, ly] = pt(i, 1.2);
    const anchor = Math.abs(lx - cx) < 10 ? 'middle' : lx > cx ? 'start' : 'end';
    return `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="rgba(148,163,184,0.14)" stroke-width="1"/>
            <text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${anchor}" fill="#9eb0c8" font-size="11" font-family="ui-monospace,Consolas,monospace" font-weight="600">${ax.label}</text>`;
  }).join('');

  // Show top 4 representative models clearly on radar
  const polys = [...radarModels].reverse().map(m => {
    const coords = axes.map((ax, i) => {
      const val = m[ax.key];
      const norm = ax.invert ? Math.max(0, Math.min(1, (ax.max - val) / ax.max)) : Math.max(0, Math.min(1, val / ax.max));
      return pt(i, norm);
    });
    const ptsStr = coords.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');
    const fillAlpha = m.highlight ? '0.22' : '0.07';
    const strokeW = m.highlight ? '2.4' : '1.4';
    const dots = m.highlight ? coords.map(p => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.4" fill="${m.color}" stroke="#070a12" stroke-width="1.5"/>`).join('') : '';
    return `<polygon points="${ptsStr}" fill="${m.color}" fill-opacity="${fillAlpha}" stroke="${m.color}" stroke-width="${strokeW}" stroke-linejoin="round"/>${dots}`;
  }).join('');

  return `<svg viewBox="0 0 380 330" class="radar-svg" role="img" aria-label="${t('四个模型的八项导航与纠偏指标', 'Eight navigation and recovery metrics for four models')}">
    ${rings}${spokes}${polys}
  </svg>`;
}

export function mountBenchmarks(container) {
  if (!container) return;
  const primary = SEVEN_MODELS.find(m => m.highlight);
  for (const key of ['seconds', 'calls']) {
    const node = document.querySelector(`[data-kpi="${key}"]`);
    if (node) node.textContent = primary[key].toFixed(2);
  }
  let activeTab = 'overview'; // 'overview' | 'ablation' | 'length'
  let activeMetric = 'RSR';
  let ablationMetric = 'TSR';

  function render() {
    container.innerHTML = '';

    // Top tab bar
    const tabBar = el('div', {class: 'bench-head'}, [
      el('div', {class: 'bench-tabs', role: 'tablist', 'aria-label': t('性能对比', 'Performance comparisons')}, [
        makeTab('overview', t('七模型对比', 'Seven models')),
        makeTab('ablation', t('CGR 与航向模式', 'CGR vs. heading')),
        makeTab('length', t('分航程对比', 'By route length')),
      ]),
    ]);
    container.append(tabBar);

    if (activeTab === 'overview') {
      container.append(renderOverview());
    } else if (activeTab === 'ablation') {
      container.append(renderAblation());
    } else {
      container.append(renderLengthBins());
    }
  }

  function makeTab(id, label) {
    const b = el('button', {
      type: 'button',
      role: 'tab',
      'aria-selected': String(activeTab === id),
      class: 'bench-tab' + (activeTab === id ? ' active' : ''),
      text: label,
    });
    b.addEventListener('click', () => { activeTab = id; render(); });
    return b;
  }

  function renderOverview() {
    const metricKeys = ['SR20', 'TSR', 'CAR', 'SPL', 'nDTW', 'RSR', 'RPS', 'RD', 'seconds', 'calls'];
    const metrics = metricInfo();
    const meta = metrics[activeMetric];

    const pills = el('div', {class: 'metric-pills', role: 'group', 'aria-label': t('选择指标', 'Select a metric')},
      metricKeys.map(k => {
        const m = metrics[k];
        const btn = el('button', {
          type: 'button',
          class: 'metric-pill' + (k === activeMetric ? ' active' : '') + (m.correction ? ' corr' : ''),
          'aria-pressed': String(k === activeMetric), title: m.title,
          text: m.label,
        });
        btn.addEventListener('click', () => { activeMetric = k; render(); });
        return btn;
      })
    );

    const sorted = [...SEVEN_MODELS].sort((a, b) =>
      meta.lowerBetter ? a[activeMetric] - b[activeMetric] : b[activeMetric] - a[activeMetric]
    );

    // Efficiency bars show actual magnitude, ordered from lowest to highest.
    const max = meta.efficiency ? Math.max(...sorted.map(m => m[activeMetric])) : 100;
    const bars = el('div', {class: 'bar-list'}, sorted.map(m => {
      const val = m[activeMetric];
      const pct = activeMetric === 'RD' ? (50 - val) * 2 : val / max * 100;
      const mode = modeName(m.mode);
      return el('div', {class: 'bar-row' + (m.highlight ? ' is-hero' : '')}, [
        el('div', {class: 'bar-meta'}, [
          el('span', {class: 'bar-name'}, [
            el('i', {class: 'dot', style: `background:${m.color}`}),
            document.createTextNode(m.label),
          ]),
          el('span', {class: 'bar-mode', text: m.note && activeMetric === 'CAR' ? `${mode} · ${m.note}` : mode}),
        ]),
        el('div', {class: 'bar-track'}, [
          el('div', {class: 'bar-fill', style: `width:${pct.toFixed(1)}%;--bar-color:${m.color}`}),
        ]),
        el('div', {class: 'bar-val', text: val.toFixed(2) + (meta.unit ?? (activeMetric === 'RD' ? ' m' : '%'))}),
      ]);
    }));

    const leftCol = el('div', {class: 'bench-card bench-bars-card'}, [
      el('div', {class: 'bench-card-head'}, [
        el('div', {}, [
          el('h3', {text: meta.efficiency ? meta.title : `${meta.label} · ${meta.title}`}),
          el('p', {class: 'bench-sub', text: meta.desc}),
        ]),
      ]),
      pills,
      bars,
    ]);

    const legendItems = radarModels.map(item => el('span', {class: 'radar-leg-item'}, [
      el('i', {style: `background:${item.color}`}),
      document.createTextNode(item.label),
    ]));

    const rightCol = el('div', {class: 'bench-card bench-radar-card'}, [
      el('div', {class: 'bench-card-head'}, [
        el('div', {}, [
          el('h3', {text: t('八项指标对比', 'Eight metrics')}),
          el('p', {class: 'bench-sub', text: t('越靠外表现越好。RD 从中心的 50 m 递减至边缘的 0 m。', 'Farther out is better. RD decreases from 50 m at the center to 0 m at the edge.')}),
        ]),
      ]),
      el('div', {class: 'radar-wrap', html: renderRadarSVG()}),
      el('div', {class: 'radar-legend'}, legendItems),
    ]);

    return el('div', {class: 'bench-grid-overview'}, [leftCol, rightCol]);
  }

  function renderAblation() {
    const metrics = metricInfo();
    const keys = [
      {id: 'TSR', label: 'TSR (%)', unit: '%', max: 70, lower: false},
      {id: 'SR20', label: 'SR@20 (%)', unit: '%', max: 90, lower: false},
      {id: 'CAR', label: 'CAR (%)', unit: '%', max: 100, lower: false},
      {id: 'RSR', label: 'RSR (%)', unit: '%', max: 100, lower: false},
      {id: 'RD', label: 'RD (m) ↓', unit: ' m', max: 45, lower: true},
      ...['seconds','calls'].map(id => ({id, label: metrics[id].label, unit: metrics[id].unit, max: 40, lower: true})),
    ];
    const current = keys.find(k => k.id === ablationMetric) || keys[0];
    const digits = current.lower ? 2 : 1;
    const pills = el('div', {class: 'metric-pills', role: 'group', 'aria-label':t('选择指标', 'Select a metric')}, keys.map(k => {
      const btn = el('button', {
        type: 'button',
        class: 'metric-pill' + (k.id === ablationMetric ? ' active' : ''),
        'aria-pressed': String(k.id === ablationMetric), title: metrics[k.id].title,
        text: k.label,
      });
      btn.addEventListener('click', () => { ablationMetric = k.id; render(); });
      return btn;
    }));

    const groups = {
      '本地微调': t('本地微调', 'Fine-tuned locally'),
      '本地基线': t('本地基线', 'Local baseline'),
      '闭源 API': t('闭源 API', 'Proprietary API'),
      '开源 API': t('开放权重 · API', 'Open weights · API'),
    };
    const rows = MODE_ABLATION.map(item => {
      const hVal = item.heading[current.id];
      const cVal = item.cgr[current.id];
      const diff = cVal - hVal;
      const improved = current.lower ? diff < 0 : diff > 0;
      const diffText = (diff >= 0 ? '+' : '') + diff.toFixed(digits) + (current.lower ? current.unit : ' pp');
      const hPct = Math.min(100, (hVal / current.max) * 100);
      const cPct = Math.min(100, (cVal / current.max) * 100);

      return el('div', {class: 'ablation-row' + (item.highlight ? ' is-hero' : '')}, [
        el('div', {class: 'ablation-model'}, [
          el('strong', {text: item.model}),
          el('span', {text: groups[item.group] ?? item.group}),
        ]),
        el('div', {class: 'ablation-bars'}, [
          el('div', {class: 'pair-line'}, [
            el('span', {class: 'pair-tag', text: t('航向', 'Heading')}),
            el('div', {class: 'pair-track'}, [el('div', {class: 'pair-fill heading', style: `width:${hPct.toFixed(1)}%`})]),
            el('span', {class: 'pair-num', text: hVal.toFixed(digits) + current.unit}),
          ]),
          el('div', {class: 'pair-line'}, [
            el('span', {class: 'pair-tag cgr', text: 'CGR'}),
            el('div', {class: 'pair-track'}, [el('div', {class: 'pair-fill cgr', style: `width:${cPct.toFixed(1)}%`})]),
            el('span', {class: 'pair-num cgr', text: cVal.toFixed(digits) + current.unit}),
          ]),
        ]),
        el('div', {class: 'ablation-delta ' + (Math.abs(diff) < 0.05 ? 'neutral' : improved ? 'pos' : 'neg'), text: diffText}),
      ]);
    });

    return el('div', {class: 'bench-card'}, [
      el('div', {class: 'bench-card-head'}, [
        el('div', {}, [
          el('h3', {text: metrics[current.id].title}),
          el('p', {class: 'bench-sub', text: metrics[current.id].efficiency
            ? t('差值为 CGR 减去航向模式。', 'Differences show CGR minus heading. ') + metrics[current.id].desc
            : current.lower
            ? t('差值为 CGR 减去航向模式的平均恢复距离。负值表示 CGR 恢复距离更短。', 'The difference is CGR minus heading. Negative values indicate shorter recoveries with CGR.')
            : t('差值为 CGR 减去航向模式的得分，单位为百分点（pp）。', 'Differences show CGR minus heading in percentage points (pp).')}),
        ]),
      ]),
      pills,
      el('div', {class: 'ablation-list'}, rows),
    ]);
  }

  function renderLengthBins() {
    const lengths = [t('短航程', 'Short'), t('中航程', 'Medium'), t('长航程', 'Long')];
    const cards = LENGTH_BINS.map((b,i) => el('div', {class: 'lenbin-card'}, [
      el('div', {class: 'lenbin-head'}, [
        el('h4', {text: `${lengths[i]} · ${b.bin.slice(b.bin.indexOf(' ') + 1)}`}),
        el('span', {text: t(`${b.n} 条路线`, `${b.n} routes`)}),
      ]),
      el('div', {class: 'lenbin-metrics'}, [
        makeBinRow(t('SR@20 到达率', 'SR@20 · Goal success'), b.ponder.SR20, b.travel.SR20, '%', 100),
        makeBinRow(t('TSR 循迹成功', 'TSR · Tracking'), b.ponder.TSR, b.travel.TSR, '%', 100),
        makeBinRow(t('CAR 走廊贴合', 'CAR · Adherence'), b.ponder.CAR, b.travel.CAR, '%', 100),
        makeBinRow(t('RSR 纠偏恢复', 'RSR · Recovery'), b.ponder.RSR, b.travel.RSR, '%', 100),
        makeBinRow(t('单轮推理时间 ↓', 'Time per call ↓'), b.ponder.seconds, b.travel.seconds, ' s', 5, 2),
        makeBinRow(t('VLM 调用次数 / 任务 ↓', 'VLM calls per episode ↓'), b.ponder.calls, b.travel.calls, t(' 次',''), 20, 2),
      ]),
      el('div', {class: 'lenbin-rd'}, [
        el('span', {text: t('RD 恢复距离 ↓', 'RD · Distance ↓')}),
        el('span', {class: 'bin-nums', html: `<b>${b.ponder.RD.toFixed(2)} m</b><i> / ${b.travel.RD.toFixed(2)} m</i>`}),
      ]),
    ]));

    return el('div', {class: 'bench-card'}, [
      el('div', {class: 'bench-card-head'}, [
        el('div', {}, [
          el('h3', {text: t('按参考路线长度分组', 'Reference route length')}),
          el('div', {class: 'bin-key'}, [
            el('span', {text: 'PonderUAV'}),
            el('span', {text: 'TravelUAV*'}),
          ]),
        ]),
      ]),
      el('div', {class: 'lenbin-grid'}, cards),
    ]);
  }

  function makeBinRow(label, pVal, tVal, unit, max, digits = 1) {
    return el('div', {class: 'bin-metric'}, [
      el('div', {class: 'bin-metric-top'}, [
        el('span', {text: label}),
        el('span', {class: 'bin-nums', html: `<b>${pVal.toFixed(digits)}${unit}</b> <i>/ ${tVal.toFixed(digits)}${unit}</i>`}),
      ]),
      el('div', {class: 'bin-bar-stack'}, [
        el('div', {class: 'bin-bar ponder', style: `width:${(pVal / max * 100).toFixed(1)}%`}),
        el('div', {class: 'bin-bar travel', style: `width:${(tVal / max * 100).toFixed(1)}%`}),
      ]),
    ]);
  }

  render();
  return onLanguageChange(render);
}
