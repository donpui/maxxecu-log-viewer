import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import './style.css';
import { parseAnyLog, toCsv, type Channel, type MaxxLog } from './parser.ts';
import { drawScatter } from './scatter.ts';
import { channelInfo } from './channels.ts';
import { setupShare } from './share.ts';

// ---------------------------------------------------------------- state

const DEFAULT_CHANNELS = [
  'RPM',
  'MAP',
  'Throttle position',
  'AFR',
  'Lambda target',
  'Ignition angle',
  'Coolant temp',
  'Battery voltage',
];
const PALETTE = [
  '#ff7a1a', '#4cc9f0', '#a3e635', '#f472b6', '#facc15', '#a78bfa',
  '#34d399', '#fb7185', '#60a5fa', '#fbbf24', '#2dd4bf', '#e879f9',
  '#f87171', '#86efac', '#93c5fd', '#fdba74',
];
const SYNC_KEY = 'maxx';
const STORE_KEY = 'maxxecu-viewer:selected';

const state = {
  logs: [] as MaxxLog[],
  active: -1,
  selected: loadSelection(),
  range: null as [number, number] | null,
  cursor: null as number | null,
  view: 'timeline' as 'timeline' | 'scatter',
  filter: '',
};

let charts: uPlot[] = [];
let overview: uPlot | null = null;
let syncingScale = false;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const els = {
  fileInputs: [$<HTMLInputElement>('fileInput'), $<HTMLInputElement>('fileInput2')],
  dropzone: $('dropzone'),
  logList: $('logList'),
  logCount: $('logCount'),
  chanList: $('chanList'),
  chanSearch: $<HTMLInputElement>('chanSearch'),
  charts: $('charts'),
  overview: $('overview'),
  timelineView: $('timelineView'),
  scatterView: $('scatterView'),
  rangeLabel: $('rangeLabel'),
  ecuInfo: $('ecuInfo'),
  exportBtn: $<HTMLButtonElement>('exportBtn'),
  shareBtn: $<HTMLButtonElement>('shareBtn'),
  toast: $('toast'),
  scX: $<HTMLSelectElement>('scX'),
  scY: $<HTMLSelectElement>('scY'),
  scZ: $<HTMLSelectElement>('scZ'),
  scRange: $<HTMLInputElement>('scRange'),
  scInfo: $('scInfo'),
  scatter: $<HTMLCanvasElement>('scatter'),
  scLegend: $('scLegend'),
};

const activeLog = () => state.logs[state.active] as MaxxLog | undefined;
const colorOf = (log: MaxxLog, ch: Channel) => PALETTE[log.channels.indexOf(ch) % PALETTE.length];

// ---------------------------------------------------------------- file loading

/** Opens the files and returns whether any of them held a log. */
async function loadFiles(files: FileList | File[]): Promise<boolean> {
  const list = Array.from(files);
  if (!list.length) return false;
  const errors: string[] = [];
  const added: MaxxLog[] = [];
  for (const f of list) {
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const source = new File([bytes], f.name); // a copy, as the file on disk may change
      added.push(...parseAnyLog(bytes, f.name).map((log) => ({ ...log, source })));
    } catch (e) {
      errors.push(`${f.name}: ${(e as Error).message}`);
    }
  }
  if (errors.length) toast(errors.join('\n'));
  if (!added.length) return false;

  const collator = new Intl.Collator(undefined, { numeric: true });
  state.logs.push(...added);
  state.logs.sort((a, b) => collator.compare(a.fileName, b.fileName));
  selectLog(state.logs.indexOf(added[0]));
  return true;
}

function selectLog(i: number) {
  state.active = i;
  state.range = null;
  state.cursor = null;
  const log = activeLog();
  if (log) {
    const names = new Set(log.channels.map((c) => c.name));
    if (!state.selected.some((n) => names.has(n))) state.selected = defaultSelection(log);
  }
  renderAll();
}

function removeLog(i: number) {
  state.logs.splice(i, 1);
  if (state.active >= state.logs.length) state.active = state.logs.length - 1;
  else if (i < state.active) state.active--;
  state.range = null;
  renderAll();
}

function defaultSelection(log: MaxxLog): string[] {
  const names = new Set(log.channels.map((c) => c.name));
  const picked = DEFAULT_CHANNELS.filter((n) => names.has(n));
  return picked.length ? picked : log.channels.slice(0, 6).map((c) => c.name);
}

// ---------------------------------------------------------------- rendering

function renderAll() {
  const log = activeLog();
  const hasLog = !!log;
  els.dropzone.hidden = hasLog;
  els.dropzone.classList.remove('overlay', 'drag');
  els.timelineView.hidden = !hasLog || state.view !== 'timeline';
  els.scatterView.hidden = !hasLog || state.view !== 'scatter';
  els.exportBtn.disabled = !hasLog;
  els.shareBtn.disabled = !hasLog;
  renderLogList();
  renderEcuInfo();
  renderChannelList();
  if (!log) {
    destroyCharts();
    return;
  }
  if (state.view === 'timeline') buildCharts();
  else {
    fillScatterSelects();
    renderScatter();
  }
}

function renderLogList() {
  els.logCount.textContent = state.logs.length ? String(state.logs.length) : '';
  els.logList.replaceChildren(
    ...state.logs.map((log, i) => {
      const li = document.createElement('li');
      li.className = i === state.active ? 'active' : '';
      const rpm = log.channels.find((c) => c.name === 'RPM');
      const rpmMax = rpm ? max(rpm.data) : null;
      li.innerHTML = `
        <span class="log-name" title="${esc(log.fileName)}">${esc(shortName(log.fileName))}</span>
        <button class="log-remove" title="Close log" aria-label="Close log">✕</button>
        <span class="log-meta">${fmtDuration(log.time[log.rows - 1])} · ${log.rows.toLocaleString()} rows${
          rpmMax !== null ? ` · ${rpmMax > 0 ? `max ${rpmMax} rpm` : 'engine off'}` : ''
        }</span>`;
      li.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('.log-remove')) removeLog(i);
        else if (i !== state.active) selectLog(i);
      });
      return li;
    }),
  );
}

function renderEcuInfo() {
  const t = activeLog()?.tune;
  const log = activeLog();
  if (!log) {
    els.ecuInfo.innerHTML = '';
    return;
  }
  const parts = [
    t?.hardware && `MaxxECU ${t.hardware}`,
    t?.firmware && `FW ${t.firmware}`,
    t?.serial && `S/N ${t.serial}`,
    `${Math.round(1 / log.logRate)} Hz`,
  ].filter(Boolean) as string[];
  els.ecuInfo.innerHTML = parts.map((p) => `<span>${esc(p)}</span>`).join('');
}

function renderChannelList() {
  const log = activeLog();
  if (!log) {
    els.chanList.replaceChildren();
    return;
  }
  const f = state.filter.toLowerCase();
  els.chanList.replaceChildren(
    ...log.channels
      .filter((c) => !f || c.label.toLowerCase().includes(f))
      .map((c) => {
        const li = document.createElement('li');
        const on = state.selected.includes(c.name);
        li.className = on ? 'on' : '';
        li.dataset.name = c.name;
        const col = colorOf(log, c);
        li.innerHTML = `
          <span class="sw" style="${on ? `background:${col}` : ''}"></span>
          <span class="cn" data-tip="${esc(c.name)}">${esc(c.name)}</span>
          <span class="cv"></span>
          <span class="cs"></span>`;
        li.addEventListener('click', () => toggleChannel(c.name));
        return li;
      }),
  );
  updateValues();
  updateStats();
}

function toggleChannel(name: string) {
  const i = state.selected.indexOf(name);
  if (i >= 0) state.selected.splice(i, 1);
  else state.selected.push(name);
  saveSelection();
  renderChannelList();
  if (state.view === 'timeline') buildCharts();
}

// ---------------------------------------------------------------- timeline charts

function destroyCharts() {
  charts.forEach((c) => c.destroy());
  charts = [];
  overview?.destroy();
  overview = null;
  els.charts.replaceChildren();
}

function selectedChannels(log: MaxxLog): Channel[] {
  // Keep the log's channel order so the stack is stable.
  return log.channels.filter((c) => state.selected.includes(c.name));
}

/** Time readout that follows the cursor line. Rebuilt into the chart stack by buildCharts(). */
const cursorTimeRow = document.createElement('div');
cursorTimeRow.className = 'cursor-time-row';
const cursorTime = document.createElement('div');
cursorTime.className = 'cursor-time';
cursorTime.hidden = true;
cursorTimeRow.appendChild(cursorTime);

function updateCursorTime(u: uPlot, log: MaxxLog) {
  const { idx, left } = u.cursor;
  cursorTime.hidden = idx == null || left == null || left < 0;
  if (cursorTime.hidden) return;
  cursorTime.textContent = fmtCursorTime(log.time[idx!]);
  // Centre on the line, but stay inside the chart area.
  const w = cursorTime.offsetWidth;
  const x = u.over.offsetLeft + left! - w / 2;
  cursorTime.style.transform = `translateX(${Math.max(0, Math.min(x, els.charts.clientWidth - w))}px)`;
}

function buildCharts() {
  const log = activeLog();
  destroyCharts();
  if (!log) return;
  const chans = selectedChannels(log);
  const width = els.charts.clientWidth;
  const avail = els.charts.clientHeight - 8;
  const AXIS_H = 34;
  const paneH = Math.max(84, Math.min(240, Math.floor((avail - AXIS_H) / Math.max(1, chans.length))));
  const [xMin, xMax] = state.range ?? [log.time[0], log.time[log.rows - 1]];

  if (!chans.length) {
    els.charts.innerHTML = `<p class="hint" style="padding:24px">Pick channels in the sidebar to plot them.</p>`;
  }

  chans.forEach((ch, i) => {
    const last = i === chans.length - 1;
    const pane = document.createElement('div');
    pane.className = 'pane';
    const label = document.createElement('div');
    label.className = 'pane-label';
    const col = colorOf(log, ch);
    label.innerHTML = `<b data-tip="${esc(ch.name)}" style="color:${col}">${esc(ch.name)}</b><span class="v"></span><span class="u">${esc(ch.unit)}</span>`;
    pane.appendChild(label);
    els.charts.appendChild(pane);

    const opts: uPlot.Options = {
      width,
      height: paneH + (last ? AXIS_H : 0),
      pxAlign: false,
      // Fixed padding so every pane's plot area lines up (uPlot auto-pads the axis pane otherwise).
      padding: [6, 28, 2, 0],
      legend: { show: false },
      cursor: {
        sync: { key: SYNC_KEY, setSeries: false },
        drag: { x: true, y: false, setScale: false },
        points: { size: 6, fill: col },
        bind: { mousedown: panBinding, dblclick: () => () => (resetZoom(), null) },
      },
      select: { show: true, left: 0, top: 0, width: 0, height: 0 },
      scales: { x: { time: false, min: xMin, max: xMax }, y: { auto: true, range: yRange } },
      axes: [
        {
          show: last,
          stroke: '#8a919c',
          grid: { stroke: '#20242b', width: 1 },
          ticks: { stroke: '#262b33', width: 1, size: 4 },
          values: (_u, vals) => vals.map(fmtAxisTime),
          size: AXIS_H,
          font: '11px ui-monospace, Menlo, monospace',
        },
        {
          stroke: '#8a919c',
          size: 56,
          grid: { stroke: '#20242b', width: 1 },
          ticks: { show: false },
          font: '11px ui-monospace, Menlo, monospace',
          values: (_u, vals) => vals.map((v) => fmtNum(v)),
        },
      ],
      series: [
        {},
        { stroke: col, width: 1.25, fill: col + '14', points: { show: false } },
      ],
      hooks: {
        setSelect: [
          (u) => {
            if (u.select.width < 3) return;
            const a = u.posToVal(u.select.left, 'x');
            const b = u.posToVal(u.select.left + u.select.width, 'x');
            u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
            setRange([a, b]);
          },
        ],
        setScale: [
          (u, key) => {
            if (key !== 'x' || syncingScale) return;
            const { min, max } = u.scales.x;
            if (min != null && max != null) setRange([min, max], u);
          },
        ],
        setCursor: [
          (u) => {
            const idx = u.cursor.idx;
            label.querySelector('.v')!.textContent = idx == null ? '' : fmtVal(ch, ch.data[idx]);
            if (u === charts[0] || charts.length === 0) {
              state.cursor = idx ?? null;
              updateCursorTime(u, log);
              scheduleValues();
            }
          },
        ],
      },
    };
    const u = new uPlot(opts, [log.time as unknown as number[], ch.data as unknown as number[]], pane);
    u.over.addEventListener('wheel', (e) => onWheel(e, u), { passive: false });
    charts.push(u);
  });
  cursorTime.hidden = true;
  els.charts.appendChild(cursorTimeRow);

  buildOverview(log);
  updateRangeLabel();
  updateStats();
}

/** Pad flat lines so they don't hug the edges. */
function yRange(_u: uPlot, min: number, max: number): uPlot.Range.MinMax {
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    return [min - pad, max + pad];
  }
  const pad = (max - min) * 0.08;
  return [min - pad, max + pad];
}

function buildOverview(log: MaxxLog) {
  overview?.destroy();
  const ch =
    log.channels.find((c) => c.name === 'RPM' && max(c.data) > 0) ??
    selectedChannels(log)[0] ??
    log.channels[0];
  const col = '#5d6470';
  overview = new uPlot(
    {
      width: els.overview.clientWidth,
      height: els.overview.clientHeight,
      legend: { show: false },
      cursor: { drag: { x: true, y: false, setScale: false }, points: { show: false }, y: false },
      scales: { x: { time: false }, y: { range: yRange } },
      axes: [{ show: false }, { show: false }],
      series: [{}, { stroke: col, width: 1, fill: '#5d647022' }],
      hooks: {
        setSelect: [
          (u) => {
            if (u.select.width < 3) return;
            setRange([u.posToVal(u.select.left, 'x'), u.posToVal(u.select.left + u.select.width, 'x')]);
          },
        ],
      },
    },
    [log.time as unknown as number[], ch.data as unknown as number[]],
    els.overview,
  );
  syncOverviewSelection();
}

function syncOverviewSelection() {
  const log = activeLog();
  if (!overview || !log) return;
  if (!state.range) {
    overview.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
    return;
  }
  const l = overview.valToPos(state.range[0], 'x');
  const r = overview.valToPos(state.range[1], 'x');
  overview.setSelect({ left: l, width: Math.max(2, r - l), top: 0, height: overview.bbox.height / devicePixelRatio }, false);
}

function setRange(r: [number, number] | null, source?: uPlot) {
  const log = activeLog();
  if (!log) return;
  const t0 = log.time[0];
  const t1 = log.time[log.rows - 1];
  if (r) {
    let [a, b] = r[0] < r[1] ? r : [r[1], r[0]];
    const minSpan = log.logRate * 10;
    if (b - a < minSpan) {
      const m = (a + b) / 2;
      a = m - minSpan / 2;
      b = m + minSpan / 2;
    }
    // Clamp to the log while preserving span.
    const span = Math.min(b - a, t1 - t0);
    if (a < t0) [a, b] = [t0, t0 + span];
    if (b > t1) [a, b] = [t1 - span, t1];
    r = a <= t0 + 1e-9 && b >= t1 - 1e-9 ? null : [a, b];
  }
  state.range = r;
  const [mn, mx] = r ?? [t0, t1];
  syncingScale = true;
  for (const c of charts) if (c !== source) c.setScale('x', { min: mn, max: mx });
  syncingScale = false;
  syncOverviewSelection();
  updateRangeLabel();
  scheduleStats();
  if (state.view === 'scatter') renderScatter();
}

function resetZoom() {
  setRange(null);
}

function onWheel(e: WheelEvent, u: uPlot) {
  e.preventDefault();
  const log = activeLog();
  if (!log) return;
  const { min, max } = u.scales.x as { min: number; max: number };
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    // horizontal scroll / shift+wheel pans
    const d = ((e.shiftKey ? e.deltaY : e.deltaX) / u.over.clientWidth) * (max - min);
    setRange([min + d, max + d]);
    return;
  }
  const rect = u.over.getBoundingClientRect();
  const at = u.posToVal(e.clientX - rect.left, 'x');
  const factor = Math.exp(e.deltaY * (e.deltaMode ? 0.05 : 0.0015));
  setRange([at - (at - min) * factor, at + (max - at) * factor]);
}

/** Shift+drag or middle-drag pans instead of starting a zoom selection. */
function panBinding(u: uPlot, _t: HTMLElement, handler: (e: MouseEvent) => null) {
  return (e: MouseEvent) => {
    if (!(e.shiftKey || e.button === 1)) return handler(e);
    e.preventDefault();
    const startX = e.clientX;
    const { min, max } = u.scales.x as { min: number; max: number };
    const perPx = (max - min) / u.over.clientWidth;
    const move = (ev: MouseEvent) => {
      const d = (startX - ev.clientX) * perPx;
      setRange([min + d, max + d]);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return null;
  };
}

function visibleIndexRange(log: MaxxLog): [number, number] {
  if (!state.range) return [0, log.rows - 1];
  return [lowerBound(log.time, state.range[0]), Math.max(0, lowerBound(log.time, state.range[1]) - 1)];
}

function updateRangeLabel() {
  const log = activeLog();
  if (!log) return;
  const [a, b] = state.range ?? [log.time[0], log.time[log.rows - 1]];
  els.rangeLabel.textContent = `${fmtAxisTime(a)} – ${fmtAxisTime(b)}  (${fmtDuration(b - a)})`;
}

// ---------------------------------------------------------------- sidebar values / stats

let valuesQueued = false;
function scheduleValues() {
  if (valuesQueued) return;
  valuesQueued = true;
  requestAnimationFrame(() => {
    valuesQueued = false;
    updateValues();
  });
}

function updateValues() {
  const log = activeLog();
  if (!log) return;
  const idx = state.cursor;
  for (const li of els.chanList.children as HTMLCollectionOf<HTMLElement>) {
    const ch = log.channels.find((c) => c.name === li.dataset.name);
    const cv = li.querySelector('.cv')!;
    if (!ch || idx == null) cv.textContent = '';
    else cv.innerHTML = `${fmtVal(ch, ch.data[idx])}<small>${esc(ch.unit)}</small>`;
  }
}

let statsTimer = 0;
function scheduleStats() {
  clearTimeout(statsTimer);
  statsTimer = window.setTimeout(updateStats, 60);
}

function updateStats() {
  const log = activeLog();
  if (!log) return;
  const [a, b] = visibleIndexRange(log);
  for (const li of els.chanList.querySelectorAll<HTMLElement>('li.on')) {
    const ch = log.channels.find((c) => c.name === li.dataset.name);
    if (!ch) continue;
    let mn = Infinity;
    let mx = -Infinity;
    let sum = 0;
    for (let r = a; r <= b; r++) {
      const v = ch.data[r];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
      sum += v;
    }
    const n = b - a + 1;
    li.querySelector('.cs')!.textContent =
      n > 0 ? `min ${fmtVal(ch, mn)}  avg ${fmtVal(ch, sum / n, 1)}  max ${fmtVal(ch, mx)}` : '';
  }
}

// ---------------------------------------------------------------- scatter

function fillScatterSelects() {
  const log = activeLog();
  if (!log) return;
  const opts = log.channels.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  const pick = (sel: HTMLSelectElement, prefs: string[], extra = '') => {
    const cur = sel.value;
    const hadChoice = sel.options.length > 0; // empty on first fill → apply preferences
    sel.innerHTML = extra + opts;
    const names = log.channels.map((c) => c.name);
    const keep = hadChoice && (names.includes(cur) || (extra && cur === ''));
    sel.value = keep ? cur : prefs.find((p) => names.includes(p)) ?? names[0];
  };
  pick(els.scX, ['RPM']);
  pick(els.scY, ['MAP', 'Throttle position']);
  pick(els.scZ, ['Lambda target error', 'AFR', 'Ignition angle'], '<option value="">(none)</option>');
}

function renderScatter() {
  const log = activeLog();
  if (!log || state.view !== 'scatter') return;
  const find = (n: string) => log.channels.find((c) => c.name === n);
  const x = find(els.scX.value);
  const y = find(els.scY.value);
  const z = els.scZ.value ? find(els.scZ.value) : undefined;
  if (!x || !y) return;
  const [a, b] = els.scRange.checked ? visibleIndexRange(log) : [0, log.rows - 1];
  const res = drawScatter(els.scatter, { x, y, z, from: a, to: b });
  els.scInfo.textContent = `${(b - a + 1).toLocaleString()} points`;
  if (z && res.zRange) {
    els.scLegend.innerHTML = `<span>${fmtVal(z, res.zRange[1])}</span><div class="bar" style="background:${res.gradientCss}"></div><span>${fmtVal(z, res.zRange[0])}</span>`;
  } else els.scLegend.innerHTML = '';
}

// ---------------------------------------------------------------- export

function exportCsv() {
  const log = activeLog();
  if (!log) return;
  const [a, b] = visibleIndexRange(log);
  const blob = new Blob([toCsv(log, a, b)], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = log.fileName.replace(/\.(MaxxECU-Zip-log|maxxlog|zip)$/i, '') + (state.range ? '_range' : '') + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------- events

for (const input of els.fileInputs) {
  input.addEventListener('change', () => {
    if (input.files) loadFiles(input.files);
    input.value = '';
  });
}

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  els.dropzone.hidden = false;
  els.dropzone.classList.add('drag');
  if (activeLog()) els.dropzone.classList.add('overlay');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth > 0) return;
  dragDepth = 0;
  els.dropzone.classList.remove('drag');
  if (activeLog()) els.dropzone.hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropzone.classList.remove('drag');
  if (activeLog()) els.dropzone.hidden = true;
  if (e.dataTransfer?.files.length) loadFiles(e.dataTransfer.files);
});

els.chanSearch.addEventListener('input', () => {
  state.filter = els.chanSearch.value;
  renderChannelList();
});
$('selAll').addEventListener('click', () => {
  // The list holds only the channels that match the filter; keep what else was selected.
  const listed = Array.from(els.chanList.children, (li) => (li as HTMLElement).dataset.name!);
  if (!listed.length) return;
  state.selected = [...new Set([...state.selected, ...listed])];
  saveSelection();
  renderChannelList();
  if (state.view === 'timeline') buildCharts();
});
$('selNone').addEventListener('click', () => {
  state.selected = [];
  saveSelection();
  renderChannelList();
  if (state.view === 'timeline') buildCharts();
});
$('selDefault').addEventListener('click', () => {
  const log = activeLog();
  if (!log) return;
  state.selected = defaultSelection(log);
  saveSelection();
  renderChannelList();
  if (state.view === 'timeline') buildCharts();
});
$('resetZoom').addEventListener('click', resetZoom);
els.exportBtn.addEventListener('click', exportCsv);

for (const tab of document.querySelectorAll<HTMLButtonElement>('.tab')) {
  tab.addEventListener('click', () => {
    state.view = tab.dataset.view as typeof state.view;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    renderAll();
  });
}
for (const s of [els.scX, els.scY, els.scZ, els.scRange]) s.addEventListener('change', renderScatter);

window.addEventListener('keydown', (e) => {
  const log = activeLog();
  if (!log || state.view !== 'timeline' || !charts.length) return;
  if ((e.target as HTMLElement).matches('input, select, textarea')) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const [a, b] = visibleIndexRange(log);
    const step = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowLeft' ? -1 : 1);
    const idx = Math.min(b, Math.max(a, (state.cursor ?? a) + step));
    const u = charts[0];
    u.setCursor({ left: u.valToPos(log.time[idx], 'x'), top: 10 });
  } else if (e.key === 'Escape' || e.key === '0') resetZoom();
});

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (!activeLog()) return;
    if (state.view === 'timeline') buildCharts();
    else renderScatter();
  }, 120);
});

// ---------------------------------------------------------------- channel tooltips

const tip = document.createElement('div');
tip.className = 'tip';
tip.hidden = true;
document.body.appendChild(tip);
let tipTimer = 0;
let tipTarget: HTMLElement | null = null;

document.addEventListener('mouseover', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]');
  if (el === tipTarget) return;
  hideTip();
  if (!el) return;
  tipTarget = el;
  tipTimer = window.setTimeout(() => showTip(el), 350);
});
document.addEventListener('mousedown', hideTip);
els.charts.addEventListener('scroll', hideTip);
els.chanList.addEventListener('scroll', hideTip);

function showTip(el: HTMLElement) {
  const log = activeLog();
  const ch = log?.channels.find((c) => c.name === el.dataset.tip);
  if (!ch) return;
  const info = channelInfo(ch.name);
  tip.innerHTML = `
    <div class="tip-head"><b>${esc(info?.title ?? ch.name)}</b>${info ? `<span class="tip-group">${info.group}</span>` : ''}</div>
    <p>${info ? esc(info.desc) : 'No description available for this channel yet.'}</p>
    <div class="tip-meta">${esc(ch.label)}${ch.unit ? ` · ${esc(ch.unit)}` : ''} · resolution ${+ch.scale.toPrecision(6)}</div>`;
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  let left = r.right + 12;
  let top = r.top - 6;
  if (left + tw > innerWidth - 8) left = Math.max(8, r.left);
  if (left !== r.right + 12) top = r.bottom + 6; // fell back to below the element
  if (top + th > innerHeight - 8) top = Math.max(8, r.top - th - 6);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function hideTip() {
  clearTimeout(tipTimer);
  tipTarget = null;
  tip.hidden = true;
}

// ---------------------------------------------------------------- helpers

function loadSelection(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string');
  } catch {
    /* ignore */
  }
  return [...DEFAULT_CHANNELS];
}
function saveSelection() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state.selected));
}

function lowerBound(arr: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}
function max(a: ArrayLike<number>): number {
  let m = -Infinity;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  return m;
}
function fmtVal(ch: Channel, v: number, extra = 0): string {
  return v.toFixed(Math.min(6, ch.decimals + extra));
}
function fmtNum(v: number): string {
  if (v == null) return '';
  const a = Math.abs(v);
  if (a >= 10000) return (v / 1000).toFixed(a >= 100000 ? 0 : 1) + 'k';
  return String(+v.toPrecision(6));
}
function fmtAxisTime(s: number): string {
  if (s == null) return '';
  if (s < 60) return `${+s.toFixed(2)}s`;
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, '0')}`;
}
/** Cursor position to the millisecond, e.g. "12.340s" or "1:05.120". */
function fmtCursorTime(s: number): string {
  const ms = Math.round(s * 1000);
  if (ms < 60000) return `${(ms / 1000).toFixed(3)}s`;
  const m = Math.floor(ms / 60000);
  return `${m}:${((ms - m * 60000) / 1000).toFixed(3).padStart(6, '0')}`;
}
function fmtDuration(s: number): string {
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s - m * 60)}s`;
}
function shortName(n: string): string {
  return n.replace(/\.(MaxxECU-Zip-log|maxxlog|zip)$/i, '');
}
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
let toastTimer = 0;
function toast(msg: string) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (els.toast.hidden = true), 6000);
}

renderAll();
setupShare({
  currentFile: () => activeLog()?.source,
  openFile: (file) => loadFiles([file]),
});
