/* ==========================================================================
   本地音乐整理小插件 · 前端应用
   原生 JavaScript，无构建步骤。按视图渲染 + 事件委托，便于在树莓派上直接运行。
   ========================================================================== */

'use strict';

/* -------------------------------------------------------------------------
   基础工具
   ------------------------------------------------------------------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = (value) =>
  String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

const fmtTime = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const fmtSize = (bytes) => {
  let value = Number(bytes) || 0;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return i === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[i]}`;
};

const pct = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

const relativeTime = (iso) => {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (!then || Number.isNaN(then)) return iso;
  const diff = (Date.now() - then) / 1000;
  if (diff < -60) return timeUntil(iso);
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 172800) return '昨天';
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;
  const d = new Date(then);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const timeUntil = (iso) => {
  if (!iso) return '未安排';
  const then = new Date(iso).getTime();
  if (!then || Number.isNaN(then)) return iso;
  const diff = then - Date.now();
  if (diff <= 0) return '即将';
  const mins = Math.round(diff / 60000);
  if (mins < 1) return '不到 1 分钟';
  if (mins < 60) return `${mins} 分钟后`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} 小时后`;
  const days = Math.round(hours / 24);
  if (days === 1) return '明天';
  return `${days} 天后`;
};

const debounce = (fn, ms) => {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
};

const clone = (obj) => JSON.parse(JSON.stringify(obj || {}));

const setDeep = (obj, path, value) => {
  const parts = path.split('.');
  let node = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!node[parts[i]] || typeof node[parts[i]] !== 'object') node[parts[i]] = {};
    node = node[parts[i]];
  }
  node[parts[parts.length - 1]] = value;
};

const getDeep = (obj, path, fallback = undefined) => {
  let node = obj;
  for (const part of path.split('.')) {
    if (node == null || typeof node !== 'object' || !(part in node)) return fallback;
    node = node[part];
  }
  return node;
};

/* -------------------------------------------------------------------------
   图标
   ------------------------------------------------------------------------- */

const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>',
  wrench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-2.4 2.6-2.6z"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m21 16-5-5-6 6-3-3-4 4"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4.5 4.5L19 7"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19z"/><path d="M12 9v5M12 17.5v.1"/></svg>',
  lyrics: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h10M4 12h8M4 18h6"/><path d="M16 18V8l5-1v8"/><circle cx="14" cy="18" r="2"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/></svg>',
  zap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h6l-1 8 9-12h-6z"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.6 1.6 0 0 0 15 19.4a1.6 1.6 0 0 0-1 1.47V21a2 2 0 1 1-4 0v-.09A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.77.32l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.6 1.6 0 0 0 4.6 15a1.6 1.6 0 0 0-1.47-1H3a2 2 0 1 1 0-4h.09A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.32-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.6 1.6 0 0 0 9 4.6a1.6 1.6 0 0 0 1-1.47V3a2 2 0 1 1 4 0v.09a1.6 1.6 0 0 0 1 1.47 1.6 1.6 0 0 0 1.77-.32l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.6 1.6 0 0 0 19.4 9v.09a1.6 1.6 0 0 0 1.47 1H21a2 2 0 1 1 0 4h-.09a1.6 1.6 0 0 0-1.51 1z"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M4 3h16"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  arrowLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
  arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  arrowUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
  duplicate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

/* -------------------------------------------------------------------------
   全局状态
   ------------------------------------------------------------------------- */

const IS_DESKTOP_SHELL = new URLSearchParams(location.search).has('desktop');

const state = {
  route: 'dashboard',
  overview: null,
  library: {
    items: [], total: 0, page: 1, page_size: 40, q: '', filter: 'all', sort: 'artist',
    counts: {}, loading: false, error: '', loaded: false, seq: 0,
  },
  artists: { items: [], loading: false, selected: null, tab: 'albums', album: null, sortSongs: 'default', sortAlbums: 'year' },
  daily: { items: [], all: [], tab: 'recommend', loading: false, date: '', shuffle: 0, q: '' },
  selected: new Set(),
  settings: null,
  providersDraft: { lyrics: [], cover: [] },
  autoDraft: null,
  job: null,
  jobId: null,
  jobTimer: null,
  current: null,
  queue: [],
  queueIndex: -1,
  lyrics: { lines: [], text: '', offset: 0, active: -1, synced: false, source: '' },
  repeat: localStorage.getItem('morg.repeat') || 'list',
  shuffle: localStorage.getItem('morg.shuffle') === '1',
  folder: { path: '', parent: '', roots: [], disks: [], dirs: [], audio_count: 0, mandatory: false },
  uploadDraft: { folder: '', autoClassify: true, onlyExisting: true, classifyMode: 'artist_album', strategy: 'skip', picker: null, clientFolder: null },
  dirChoices: [],
  candidates: { data: null, kind: 'lyrics', trackId: 0, loading: false },
  trackDetail: null,
  files: {
    path: '', root: '', breadcrumbs: [], entries: [], disk: {},
    loading: false, error: '', q: '', sort: 'name', selected: new Set(),
    original: null, historyCount: 0, plan: null, dirs: [], seq: 0, searchTimer: null,
    transferDraft: null,
  },
  storage: {
    devices: [], scanned: false, scanning: false, path: '', q: '', sort: 'name',
    entries: [], breadcrumbs: [], disk: {}, selected: new Set(),
    loading: false, clipboard: null, seq: 0, searchTimer: null,
    ejecting: new Set(), mounting: new Set(), picker: null,
  },
  transfers: [], transferTimers: new Map(), transferDismissTimers: new Map(),
  storageExportDraft: null,
  autoFixed: new Set(),
  lrcStats: null,
  lrcLoading: false,
  confirmResolve: null,
  playTimer: null,
  lastOverviewAt: 0,
  playRetry: 0,
  lastPlayTime: 0,
  retrying: false,
  compatFallback: false,
  coverSpin: false,
  playerHideTimer: null,
  eqRaf: 0,
  audioCtx: null,
  audioAnalyser: null,
  audioSource: null,
};

try {
  state.coverSpin = localStorage.getItem('morg.coverSpin') === '1';
} catch (err) { /* 忽略隐私模式限制 */ }

const audio = $('#audio');
const recentToasts = new Map();

/* -------------------------------------------------------------------------
   API
   ------------------------------------------------------------------------- */

async function api(path, options = {}) {
  const opts = { credentials: 'same-origin', ...options };
  if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
    opts.headers = { ...(opts.headers || {}), 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(opts.body);
  }
  let response;
  try {
    response = await fetch(path, opts);
  } catch (err) {
    throw new Error('无法连接服务器，请检查服务是否在运行');
  }
  let data = null;
  try { data = await response.json(); } catch (err) { /* 非 JSON */ }
  if (response.status === 401) {
    const next = encodeURIComponent(location.pathname + location.hash);
    location.href = `/login?next=${next}`;
    throw new Error('需要登录');
  }
  if (!response.ok || (data && data.ok === false)) {
    const message = (data && (data.error || data.message)) || `请求失败（${response.status}）`;
    if (message.includes('曲目不存在') && !sessionStorage.getItem('morg.libraryReload')) {
      sessionStorage.setItem('morg.libraryReload', '1');
      setTimeout(() => location.reload(), 120);
    }
    throw new Error(message);
  }
  return data;
}

let libraryRevision = null;

async function pollLibraryRevision() {
  try {
    const data = await api('/api/health');
    if (libraryRevision === null) {
      libraryRevision = data.library_rev || '';
    } else if (data.library_rev && data.library_rev !== libraryRevision) {
      location.reload();
    }
  } catch (err) {
    // 服务重启期间忽略，恢复后继续比较版本。
  }
}

/* -------------------------------------------------------------------------
   Toast / 弹窗 / 确认框
   ------------------------------------------------------------------------- */

function toast(message, type = 'ok', ms = 3600) {
  const key = `${type}:${message}`;
  const now = Date.now();
  const previous = recentToasts.get(key);
  if (previous && now - previous < 1800) return; // 同一个错误短时间只提示一次
  recentToasts.set(key, now);
  if (recentToasts.size > 30) {
    for (const [k, ts] of recentToasts) {
      if (now - ts > 60000) recentToasts.delete(k);
    }
  }
  const root = $('#toastRoot');
  while (root.children.length >= 3) root.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-ic">${type === 'err' ? '!' : '✓'}</span><span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'all .25s';
    setTimeout(() => el.remove(), 260);
  }, ms);
}

function openModal(html, { wide = false, closable = true, above = false, className = '' } = {}) {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal ${wide ? 'modal-lg' : ''} ${className}" role="dialog" aria-modal="true">${html}</div>`;
  root.dataset.closable = closable ? '1' : '0';
  root.classList.toggle('above', above);
  root.classList.add('open');
  root.setAttribute('aria-hidden', 'false');
  document.body.classList.add('no-scroll');
}

function closeModal() {
  const root = $('#modalRoot');
  root.classList.remove('open');
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = '';
  if (
    !$('#queueDrawer').classList.contains('open')
    && !$('#trackDrawer').classList.contains('open')
    && !$('#nowPlaying').classList.contains('open')
  ) {
    document.body.classList.remove('no-scroll');
  }
}

function confirmDialog(title, text, okText = '确认') {
  return new Promise((resolve) => {
    state.confirmResolve = resolve;
    openModal(`
      <div class="modal-head">
        <div><div class="modal-title">${esc(title)}</div></div>
        <button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button>
      </div>
      <div class="modal-body"><p class="confirm-text">${text}</p></div>
      <div class="modal-foot">
        <div class="spacer"></div>
        <button class="btn btn-ghost" data-action="modal-cancel">取消</button>
        <button class="btn btn-primary" data-action="modal-ok">${esc(okText)}</button>
      </div>`, { above: true });
  });
}

function resolveConfirm(value) {
  const resolve = state.confirmResolve;
  state.confirmResolve = null;
  closeModal();
  if (resolve) resolve(value);
}

/* -------------------------------------------------------------------------
   概览 / 外壳
   ------------------------------------------------------------------------- */

async function loadOverview() {
  const data = await api('/api/overview');
  state.overview = data;
  state.lastOverviewAt = Date.now();
  updateShell();
  return data;
}

function updateShell() {
  const o = state.overview;
  if (!o) return;
  const s = o.stats || {};
  const filters = o.filters || {};
  const dir = o.music_dir || '';
  const pathEl = $('#sidebarPath');
  pathEl.textContent = dir ? (dir.length > 38 ? '…' + dir.slice(-36) : dir) : '未选择音乐文件夹';
  pathEl.title = dir;
  $('#sidebarStat').textContent = o.initialized
    ? `${s.total || 0} 首 · 缺词 ${filters.missing_lyrics || 0} · 缺图 ${filters.missing_cover || 0}`
    : '点击选择音乐文件夹';

  const auto = o.automation || {};
  const status = auto.status || {};
  const enabled = auto.watch_enabled || auto.schedule_enabled || auto.scan_on_start;
  const dot = $('#autoDot');
  dot.className = 'pulse-dot';
  if (status.scan_running || status.fix_running) {
    $('#autoText').textContent = status.fix_running ? '后台修复中' : '后台扫描中';
  } else if (status.running && enabled) {
    $('#autoText').textContent = '自动任务运行中';
    dot.classList.add('on');
  } else if (enabled) {
    $('#autoText').textContent = '自动任务未运行';
    dot.classList.add('warn');
  } else {
    $('#autoText').textContent = '自动任务已关闭';
    dot.classList.add('off');
  }
  updatePlayerShell();
}

const PAGE_META = {
  dashboard: ['概览', '欢迎回来，这里是你的本地曲库'],
  sources: ['音源', '在线搜索、试听并下载到树莓派服务器'],
  library: ['音乐库', '浏览、播放与批量修复'],
  daily: ['每日推荐', '每天从你的曲库里挑一些好听的'],
  artists: ['歌手', '按歌手浏览歌曲与专辑'],
  files: ['文件管理', '浏览、整理与导入当前音乐目录'],
  repair: ['修复中心', '让每一首歌都有正确的歌词与封面'],
  automation: ['自动化', '让整理工作在后台自动完成'],
  settings: ['设置', '目录、数据源与访问方式'],
};

function currentRoute() {
  const hash = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
  return PAGE_META[hash] ? hash : 'dashboard';
}

async function route() {
  const r = currentRoute();
  state.route = r;
  document.body.classList.toggle('source-route', r === 'sources');
  const [title, subtitle] = PAGE_META[r];
  $('#pageTitle').textContent = title;
  $('#pageSubtitle').textContent = subtitle;
  const searchInput = $('#globalSearch');
  if (searchInput) searchInput.value = r === 'library' ? state.library.q : '';
  const topSave = $('#topSaveBtn');
  if (topSave) topSave.style.display = r === 'settings' ? '' : 'none';
  $$('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.route === r));
  if (!state.overview) return;
  if (!state.overview.initialized && r !== 'settings') {
    renderNotInitialized();
    return;
  }
  if (r === 'dashboard') renderDashboard();
  else if (r === 'sources') { renderSources(); loadSourceCatalog(); }
  else if (r === 'library') { renderLibrary(); loadLibrary(); }
  else if (r === 'daily') { renderDaily(); loadDaily(); }
  else if (r === 'artists') { renderArtists(); loadArtists(); }
  else if (r === 'files') { await loadDirChoices(); renderFiles(); loadFiles(); }
  else if (r === 'repair') renderRepair();
  else if (r === 'automation') { await loadDirChoices(); renderAutomation(); }
  else if (r === 'settings') { await loadSettings(); renderSettings(); }
}

function navigate(r) {
  if (currentRoute() === r) { route(); return; }
  location.hash = `#/${r}`;
}

/* -------------------------------------------------------------------------
   概览视图
   ------------------------------------------------------------------------- */

function renderNotInitialized() {
  $('#view').innerHTML = `
    <div class="card card-pad" style="max-width:680px;margin:8vh auto;text-align:center;padding:52px 32px">
      <div class="empty-icon" style="font-size:56px">📁</div>
      <h2 style="font-size:24px;margin:10px 0 10px">先选择你的音乐文件夹</h2>
      <p class="muted" style="line-height:1.8;max-width:460px;margin:0 auto 24px">
        插件会在这个目录里扫描音频文件，并把歌词、封面直接写入歌曲标签。
        树莓派上的音乐目录通常位于 <code class="mono">/home/pi/Music</code> 或外接硬盘的挂载点。
      </p>
      <button class="btn btn-primary btn-lg" data-action="open-folder">选择音乐文件夹</button>
    </div>`;
}

function ringSvg(score) {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);
  return `
    <div class="health-ring">
      <svg viewBox="0 0 128 128">
        <defs>
          <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#b388ff"/><stop offset=".55" stop-color="#7c5cff"/><stop offset="1" stop-color="#38e8ff"/>
          </linearGradient>
        </defs>
        <circle class="ring-bg" cx="64" cy="64" r="${radius}"/>
        <circle class="ring-fill" cx="64" cy="64" r="${radius}"
          stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>
      </svg>
      <div class="ring-text"><span class="ring-score">${score}</span><span class="ring-label">健康度</span></div>
    </div>`;
}

function pendingRow(icon, cls, title, sub, count, action, filter) {
  return `
    <button class="pending-row" data-action="${action}" data-filter="${filter || ''}" style="text-align:left;border:1px solid transparent;width:100%">
      <span class="pending-ic ${cls}">${ICONS[icon]}</span>
      <span class="pending-text"><span class="pending-title">${esc(title)}</span><span class="pending-sub">${esc(sub)}</span></span>
      <span class="pending-count">${count}<small>首</small></span>
    </button>`;
}

function renderDashboard() {
  const o = state.overview;
  const s = o.stats || {};
  const f = o.filters || {};
  const auto = o.automation || {};
  const status = auto.status || {};
  const total = s.total || 0;
  const lyricCovered = Math.max(0, total - (s.missing_lyrics || 0));
  const coverCovered = Math.max(0, total - (s.missing_cover || 0));
  const hour = new Date().getHours();
  const hello = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const pendingTotal = (s.missing_lyrics || 0) + (s.missing_cover || 0) + (s.issues || 0) + (s.timing_issues || 0);

  const pendingRows = [];
  if (s.missing_lyrics) pendingRows.push(pendingRow('lyrics', 'bad', '缺少歌词', '从网易云 / QQ 音乐 / LRCLIB 自动补齐并内嵌', s.missing_lyrics, 'quick-fix-filter', 'missing_lyrics'));
  if (s.missing_cover) pendingRows.push(pendingRow('image', 'warn', '缺少封面', '自动抓取专辑封面并写入音频标签', s.missing_cover, 'quick-fix-filter', 'missing_cover'));
  if (s.timing_issues) pendingRows.push(pendingRow('alert', 'warn', '歌词时间轴异常', '逐行歌词与音频时长/位置不匹配，可自动重新匹配', s.timing_issues, 'quick-fix-filter', 'bad_lyrics'));
  if (s.issues) pendingRows.push(pendingRow('alert', 'warn', '标签异常', '标题、歌手或专辑存在占位值或缺失', s.issues, 'goto-library-filter', 'issues'));
  if (f.duplicates) pendingRows.push(pendingRow('duplicate', 'info', '重复文件', '同名同曲或内容完全相同的文件', f.duplicates, 'goto-library-filter', 'duplicates'));
  if (!pendingRows.length) {
    pendingRows.push(`<div class="empty" style="padding:36px 10px">
      <span class="empty-icon" style="color:var(--green)">${ICONS.check}</span>
      <h3>曲库很健康</h3><p>所有曲目都有歌词和封面，暂时没有需要处理的内容。</p></div>`);
  }

  const autoRows = [
    ['启动时扫描', auto.scan_on_start],
    ['目录变化监听', auto.watch_enabled],
    ['播放时自动修复', auto.fix_on_play],
    ['每日自动修复', auto.schedule_enabled],
  ].map(([label, value]) => `
      <div class="auto-summary-row">
        <span class="label">${label}</span>
        <span class="right"><span class="status-pill ${value ? '' : 'off'}"><span class="dot"></span>${value ? '已开启' : '已关闭'}</span></span>
      </div>`).join('');

  const recentRows = (o.recent || []).slice(0, 6).map((t) => `
    <div class="recent-row" data-action="play" data-id="${t.id}" role="button" tabindex="0">
      <img class="recent-cover" src="${esc(t.cover_url)}" alt="" loading="lazy" onerror="this.src='/static/img/icon.svg'">
      <span class="recent-meta"><span class="recent-title">${esc(t.title)}</span><span class="recent-sub">${esc(t.artist_display)} · ${esc(t.album_display)}</span></span>
      <span class="recent-time">${relativeTime(t.added_at)}</span>
    </div>`).join('') || '<div class="empty" style="padding:28px">还没有最近添加的歌曲</div>';

  const activityRows = (o.activity || []).slice(0, 8).map((a) => {
    const cls = a.status === 'ok' ? 'ok' : a.status === 'error' ? 'bad' : 'warn';
    return `<div class="activity-item">
      <span class="activity-dot ${cls}"></span>
      <span class="activity-body"><span class="activity-title">${esc(a.action)}${a.track_title ? ' · ' + esc(a.track_title) : ''}</span>
      <span class="activity-detail">${esc(a.detail)}</span></span>
      <span class="activity-time">${relativeTime(a.ts)}</span>
    </div>`;
  }).join('') || '<div class="empty" style="padding:28px">还没有活动记录</div>';

  const jobs = o.jobs || [];
  const runningJob = jobs.find((j) => j.status === 'running' || j.status === 'queued');
  if (runningJob && state.jobId !== runningJob.id) {
    state.jobId = runningJob.id;
    state.job = runningJob;
    watchJob(runningJob.id, { silent: true });
  }

  $('#view').innerHTML = `
    <div class="dash">
      <section class="hero">
        <div class="hero-main">
          <div>
            <div class="hero-eyebrow">CURATED LOCALLY · 本地音乐整理</div>
            <h2>${hello}。你的曲库健康度 <em>${s.health_score || 0}</em> 分</h2>
            <p class="hero-desc">${
              total === 0
                ? '还没有扫描到曲目。选择一个音乐文件夹，插件会自动建立索引并检查歌词与封面。'
                : pendingTotal > 0
                  ? `共 ${total} 首曲目，还有 ${s.missing_lyrics || 0} 首缺歌词、${s.missing_cover || 0} 首缺封面${s.timing_issues ? `、${s.timing_issues} 首时间轴异常` : ''}。一次批量修复就能把它们补齐。`
                  : `共 ${total} 首曲目，歌词与封面都已齐全。偶尔点一次扫描，就能自动发现新加入的音乐。`
            }</p>
          </div>
          <div class="hero-actions">
            <button class="btn btn-primary" data-action="start-quick-fix">${ICONS.wrench}<span>一键修复缺失内容</span></button>
            <button class="btn btn-ghost" data-action="check-providers">${ICONS.shield}<span>检查数据源</span></button>
            <button class="btn btn-ghost" data-action="export-m3u">${ICONS.download}<span>导出 M3U</span></button>
          </div>
        </div>
        <div class="hero-side">
          ${ringSvg(s.health_score || 0)}
          <div class="hero-mini">
            <div class="hero-mini-item"><span class="hero-mini-value">${total}</span><span class="hero-mini-label">首曲目</span></div>
            <div class="hero-mini-item"><span class="hero-mini-value">${pct(lyricCovered, total)}%</span><span class="hero-mini-label">歌词覆盖</span></div>
            <div class="hero-mini-item"><span class="hero-mini-value">${pct(coverCovered, total)}%</span><span class="hero-mini-label">封面覆盖</span></div>
          </div>
        </div>
      </section>

      <div class="stats-grid">
        <div class="card stat-card">
          <div class="stat-head"><span class="stat-label">曲目总数</span><span class="stat-icon">${ICONS.play}</span></div>
          <div class="stat-value">${total}<small>首</small></div>
          <div class="stat-foot"><span class="stat-note">${fmtSize(s.size)} · ${fmtTime(s.duration).replace(/^00:/, '')}</span></div>
        </div>
        <div class="card stat-card">
          <div class="stat-head"><span class="stat-label">专辑 / 歌手</span><span class="stat-icon">${ICONS.list}</span></div>
          <div class="stat-value">${s.albums || 0}<small>张</small></div>
          <div class="stat-foot"><span class="stat-note">${s.artists || 0} 位歌手 · ${(s.formats || []).length} 种格式</span></div>
        </div>
        <div class="card stat-card">
          <div class="stat-head"><span class="stat-label">歌词覆盖</span><span class="stat-icon">${ICONS.lyrics}</span></div>
          <div class="stat-value">${pct(lyricCovered, total)}<small>%</small></div>
          <div class="stat-foot"><div class="mini-bar"><span style="width:${pct(lyricCovered, total)}%"></span></div><span class="stat-note">${s.missing_lyrics || 0} 首待补</span></div>
        </div>
        <div class="card stat-card">
          <div class="stat-head"><span class="stat-label">封面覆盖</span><span class="stat-icon">${ICONS.image}</span></div>
          <div class="stat-value">${pct(coverCovered, total)}<small>%</small></div>
          <div class="stat-foot"><div class="mini-bar"><span style="width:${pct(coverCovered, total)}%"></span></div><span class="stat-note">${s.missing_cover || 0} 首待补</span></div>
        </div>
      </div>

      <div class="dash-grid">
        <section class="card card-pad">
          <div class="card-head">
            <div><div class="card-title">待处理</div><div class="card-sub">按优先级整理你的曲库</div></div>
            <button class="link-btn" data-action="goto-repair">打开修复中心 →</button>
          </div>
          <div class="pending-list">${pendingRows.join('')}</div>
          <div class="pending-foot">
            <span>匹配策略：标题 + 歌手 + 时长 + 版本</span>
            <button class="link-btn" data-action="test-providers">数据源检测 →</button>
          </div>
        </section>
        <section class="card card-pad">
          <div class="card-head">
            <div><div class="card-title">自动任务</div><div class="card-sub">${status.running ? '调度器运行中' : '调度器未运行'} · ${status.next_fix_at ? '下次修复 ' + timeUntil(status.next_fix_at) : '未设置每日修复'}</div></div>
            <span class="status-pill ${status.running ? '' : 'off'}"><span class="dot"></span>${status.running ? '运行中' : '已停止'}</span>
          </div>
          <div class="auto-summary">${autoRows}</div>
          ${runningJob ? `<div class="pending-row" style="margin-top:12px">
            <span class="pending-ic info">${ICONS.zap}</span>
            <span class="pending-text"><span class="pending-title">${esc(runningJob.title)}</span><span class="pending-sub">${esc(runningJob.message)}</span></span>
            <span class="pending-count">${runningJob.percent || 0}<small>%</small></span>
          </div>` : ''}
          <div style="margin-top:14px;display:flex;gap:8px">
            <button class="btn btn-ghost btn-sm" data-action="goto-automation">管理自动化</button>
            <button class="btn btn-soft btn-sm" data-action="scan">立即扫描</button>
          </div>
        </section>
      </div>

      <div class="dash-grid">
        <section class="card card-pad">
          <div class="card-head">
            <div><div class="card-title">最近添加</div><div class="card-sub">新加入曲库的歌曲</div></div>
            <button class="link-btn" data-action="goto-library">查看全部 →</button>
          </div>
          <div class="recent-list">${recentRows}</div>
        </section>
        <section class="card card-pad">
          <div class="card-head">
            <div><div class="card-title">最近活动</div><div class="card-sub">扫描、修复与设置变更</div></div>
            <button class="link-btn" data-action="refresh">刷新</button>
          </div>
          <div class="activity-list">${activityRows}</div>
        </section>
      </div>
    </div>`;
}

/* -------------------------------------------------------------------------
   音乐库
   ------------------------------------------------------------------------- */

function libParams() {
  const l = state.library;
  const params = new URLSearchParams({
    q: l.q || '', filter: l.filter || 'all', sort: l.sort || 'artist',
    page: String(l.page || 1), page_size: String(l.page_size || 40),
  });
  return params;
}

async function loadLibrary() {
  const l = state.library;
  const seq = ++l.seq;
  l.loading = true;
  if (state.route === 'library') renderLibrary();
  try {
    const data = await api(`/api/tracks?${libParams().toString()}`);
    if (seq !== l.seq) return;
    l.items = data.items || [];
    l.total = data.total || 0;
    l.counts = data.counts || {};
    l.loading = false;
    l.loaded = true;
    l.error = '';
  } catch (err) {
    if (seq !== l.seq) return;
    l.loading = false;
    l.error = err.message;
  }
  if (state.route === 'library') renderLibrary();
}

function statusBadges(t) {
  const badges = [];
  if (t.no_lyrics) {
    badges.push('<span class="status-mini ok" title="已标记为纯音乐，不需要歌词">纯</span>');
  } else if (t.has_lyrics) {
    badges.push(`<span class="status-mini ok" title="${t.lyrics_synced ? '逐行歌词已内嵌' : '歌词已内嵌（无时间轴）'}">词</span>`);
  } else {
    badges.push('<span class="status-mini bad" title="缺少歌词">缺词</span>');
  }
  if (t.has_cover) {
    badges.push(`<span class="status-mini ok" title="${t.cover_source === 'embed' ? '封面已内嵌' : '封面来自同目录图片'}">图</span>`);
  } else {
    badges.push('<span class="status-mini bad" title="缺少封面">缺图</span>');
  }
  if (['broken', 'suspect'].includes(t.lyrics_timing_status)) {
    const detail = (t.lyrics_timing_issues || []).map((i) => i.label || '').filter(Boolean).join('；');
    badges.push(`<span class="status-mini warn" title="${esc(detail || '歌词时间轴异常')}">轴</span>`);
  }
  if ((t.tag_issues || []).length) {
    badges.push(`<span class="status-mini warn" title="${esc(t.tag_issues.map((i) => i.label).join('；'))}">签</span>`);
  }
  return badges.join('');
}

function trackRow(t) {
  const playing = state.current && state.current.id === t.id;
  const checked = state.selected.has(t.id);
  const duplicateRow = state.library.filter === 'duplicates';
  return `
    <div class="track-row ${playing ? 'playing' : ''}" data-track-id="${t.id}" data-action="open-track" data-id="${t.id}" tabindex="0">
      <div class="track-check"><input type="checkbox" data-select-id="${t.id}" ${checked ? 'checked' : ''} aria-label="选择 ${esc(t.title)}"></div>
      <div class="track-cover-wrap">
        <img class="track-cover" src="${esc(t.cover_url)}" alt="" loading="lazy" onerror="this.src='/static/img/icon.svg'">
        <button class="track-play" data-action="play" data-id="${t.id}" title="播放">${ICONS.play}</button>
        <span class="track-eq"><span></span><span></span><span></span></span>
      </div>
      <div class="track-main">
        <div class="track-title">${esc(t.title)}</div>
        <div class="track-sub">${esc(t.artist_display)}${t.album ? ' · ' + esc(t.album) : ''}</div>
      </div>
      <div class="track-album">${esc(t.album_display)}</div>
      <div class="track-duration">${esc(t.duration_text)}</div>
      <div class="track-format">${esc((t.ext || '').toUpperCase())}${t.bits ? ' · ' + t.bits + 'bit' : ''}</div>
      <div class="track-status">${statusBadges(t)}</div>
      <div class="track-actions">
        ${duplicateRow ? `<button class="btn btn-ghost btn-xs dup-ignore" data-action="ignore-duplicate" data-id="${t.id}" title="这组不是重复，忽略">不是重复</button>` : ''}
        <button class="icon-btn primary-action" data-action="repair-track" data-id="${t.id}" data-targets="lyrics,cover" title="一键修复">${ICONS.wrench}</button>
        <button class="icon-btn" data-action="candidates" data-id="${t.id}" data-kind="cover" title="更换封面">${ICONS.image}</button>
        <button class="icon-btn" data-action="open-track" data-id="${t.id}" title="详情">${ICONS.more}</button>
      </div>
    </div>`;
}

function skeletonRows(n) {
  return Array.from({ length: n }).map(() => `
    <div class="track-row" style="cursor:default">
      <div></div><div class="skeleton" style="width:44px;height:44px"></div>
      <div><div class="skeleton" style="height:13px;width:55%;margin-bottom:8px"></div><div class="skeleton" style="height:10px;width:32%"></div></div>
      <div class="skeleton" style="height:11px;width:70%"></div>
      <div class="skeleton" style="height:11px;width:40%"></div>
      <div class="skeleton" style="height:11px;width:40%"></div>
      <div></div><div></div>
    </div>`).join('');
}

async function loadArtists() {
  const a = state.artists;
  a.loading = true;
  if (state.route === 'artists') renderArtists();
  try {
    const data = await api('/api/artists');
    a.items = data.items || [];
  } catch (err) {
    a.items = [];
    toast(err.message, 'err');
  } finally {
    a.loading = false;
    if (state.route === 'artists') renderArtists();
  }
}

async function artistOpen(name) {
  const a = state.artists;
  a.loading = true;
  a.selected = { name };
  a.album = null;
  a.tab = 'albums';
  if (state.route === 'artists') renderArtists();
  try {
    a.selected = (await api('/api/artist?name=' + encodeURIComponent(name))).artist;
  } catch (err) {
    toast(err.message, 'err');
    a.selected = null;
  } finally {
    a.loading = false;
    if (state.route === 'artists') renderArtists();
  }
}

function artistSortSongs(tracks) {
  const rows = [...(tracks || [])];
  const mode = state.artists.sortSongs || 'default';
  if (mode === 'title') rows.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN'));
  else if (mode === 'album') rows.sort((a, b) => String(a.album || '').localeCompare(String(b.album || ''), 'zh-CN') || String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN'));
  else if (mode === 'year') rows.sort((a, b) => String(b.year || '').localeCompare(String(a.year || '')) || String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN'));
  else if (mode === 'duration') rows.sort((a, b) => Number(b.duration || 0) - Number(a.duration || 0));
  else if (mode === 'added') rows.sort((a, b) => String(b.added_at || '').localeCompare(String(a.added_at || '')));
  return rows;
}

function artistSortAlbums(albums) {
  const rows = [...(albums || [])];
  const mode = state.artists.sortAlbums || 'year';
  if (mode === 'name') rows.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
  else if (mode === 'tracks') rows.sort((a, b) => Number(b.track_count || 0) - Number(a.track_count || 0));
  else rows.sort((a, b) => String(b.year || '').localeCompare(String(a.year || '')) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
  return rows;
}

function artistSongRows(tracks, showAlbum = true) {
  return artistSortSongs(tracks).map((t, index) => `
    <div class="artist-song-row" data-action="play" data-id="${t.id}">
      <span class="idx">${String(index + 1).padStart(2, '0')}</span>
      <img class="artist-song-cover" src="${esc(t.cover_url)}" alt="">
      <div class="artist-song-main"><b>${esc(t.title)}</b>${showAlbum ? `<span>${esc(t.album_display || t.album || '')}</span>` : ''}</div>
      <span class="artist-song-dur">${esc(t.duration_text || '')}</span>
      <button class="icon-btn" data-action="open-track" data-id="${t.id}" title="详情">···</button>
    </div>`).join('');
}

function artistSortBar(kind) {
  if (kind === 'albums') {
    const value = state.artists.sortAlbums || 'year';
    return `<label class="artist-sort"><span>排序</span><select class="select" id="artistAlbumSort">
      <option value="year" ${value === 'year' ? 'selected' : ''}>按年份</option>
      <option value="name" ${value === 'name' ? 'selected' : ''}>按专辑名</option>
      <option value="tracks" ${value === 'tracks' ? 'selected' : ''}>按歌曲数</option>
    </select></label>`;
  }
  const value = state.artists.sortSongs || 'default';
  return `<label class="artist-sort"><span>排序</span><select class="select" id="artistSongSort">
    <option value="default" ${value === 'default' ? 'selected' : ''}>默认顺序</option>
    <option value="title" ${value === 'title' ? 'selected' : ''}>按歌名</option>
    <option value="album" ${value === 'album' ? 'selected' : ''}>按专辑</option>
    <option value="year" ${value === 'year' ? 'selected' : ''}>按年份</option>
    <option value="duration" ${value === 'duration' ? 'selected' : ''}>按时长</option>
    <option value="added" ${value === 'added' ? 'selected' : ''}>最近加入</option>
  </select></label>`;
}

function renderArtists() {
  const a = state.artists;
  if (a.selected) {
    const artist = a.selected;
    const album = a.album;
    const tabs = `<div class="artist-tabs">
      <button class="artist-tab ${a.tab === 'songs' ? 'active' : ''}" data-action="artist-tab" data-tab="songs">歌曲 <em>${artist.track_count || 0}</em></button>
      <button class="artist-tab ${a.tab === 'albums' ? 'active' : ''}" data-action="artist-tab" data-tab="albums">专辑 <em>${artist.album_count || 0}</em></button>
    </div>`;
    let body = '';
    if (album) {
      body = `<div class="artist-subhead"><button class="artist-back artist-back-sm" data-action="artist-album-back">← 返回专辑</button><div><div class="artist-subtitle">${esc(artist.name)}</div><div class="artist-title-sm">${esc(album.name)}</div></div><span>${album.track_count || 0} 首</span></div>
        <div class="artist-toolbar">${artistSortBar('songs')}</div>
        <div class="artist-song-list">${artistSongRows(album.tracks)}</div>`;
    } else if (a.tab === 'albums') {
      body = `<div class="artist-toolbar">${artistSortBar('albums')}</div>
        <div class="artist-album-grid">${artistSortAlbums(artist.albums).map((item) => `
        <button class="artist-album-card" data-action="artist-album" data-album="${esc(item.name)}">
          <img src="${esc(item.cover_url)}" alt="">
          <b>${esc(item.name)}</b><span>${item.track_count || 0} 首${item.year ? ' · ' + esc(item.year) : ''}</span>
        </button>`).join('')}</div>`;
    } else {
      body = `<div class="artist-toolbar">${artistSortBar('songs')}</div>
        <div class="artist-song-list">${artistSongRows(artist.tracks)}</div>`;
    }
    $('#view').innerHTML = `
      <div class="artist-page">
        <div class="artist-hero">
          <div class="artist-hero-bg" style="background-image:url('${esc(artist.image_url || artist.cover_url)}')"></div>
          <div class="artist-hero-glow"></div>
          <div class="artist-hero-inner">
            <button class="artist-back" data-action="artist-back">← 返回歌手</button>
            <div class="artist-hero-main">
              <div class="artist-avatar"><img src="${esc(artist.image_url || artist.cover_url)}" data-artist-image="${esc(artist.name)}" data-cover="${esc(artist.cover_url)}" ${artist.image_url ? 'data-loaded="1"' : ''} onerror="this.src=this.dataset.cover" alt=""></div>
              <div class="artist-hero-copy">
                <div class="artist-kicker">ARTIST</div>
                <h1>${esc(artist.name)}</h1>
                <div class="artist-meta">${artist.track_count || 0} 首歌曲 · ${artist.album_count || 0} 张专辑</div>
              </div>
            </div>
          </div>
        </div>
        <div class="artist-tabs-row">${tabs}</div>
        ${body}
      </div>`;
    loadArtistImages();
    return;
  }
  const cards = (a.items || []).map((artist) => `
    <button class="artist-card" data-action="artist-open" data-name="${esc(artist.name)}">
      <div class="artist-card-img"><img src="${esc(artist.image_url || artist.cover_url)}" loading="lazy" decoding="async" data-artist-image="${esc(artist.name)}" data-cover="${esc(artist.cover_url)}" ${artist.image_url ? 'data-loaded="1"' : ''} onerror="this.src=this.dataset.cover" alt=""><span class="artist-card-ring"></span></div>
      <b>${esc(artist.name)}</b>
      <span>${artist.track_count || 0} 首 · ${artist.album_count || 0} 张专辑</span>
    </button>`).join('');
  $('#view').innerHTML = `
    <div class="artists-page">
      <div class="artists-head"><div><div class="artist-kicker">ARTISTS</div><h1>歌手</h1><p>${(a.items || []).length} 位歌手 · 按歌曲数量排序</p></div></div>
      <div class="artist-grid">${cards || `<div class="empty-note">${a.loading ? '正在加载歌手…' : '还没有歌手'}</div>`}</div>
    </div>`;
  loadArtistImages();
}

function loadArtistImages() {
  const images = $$('img[data-artist-image]');
  const load = async (img, attempt = 0) => {
    if (img.dataset.loaded) return;
    img.dataset.loaded = '1';
    try {
      const result = await api('/api/artist-image?name=' + encodeURIComponent(img.dataset.artistImage));
      if (result && result.url) {
        img.src = result.url;
      } else if (attempt < 4) {
        setTimeout(() => {
          img.dataset.loaded = '';
          load(img, attempt + 1);
        }, 2500);
      }
    } catch (err) {
      // 接口失败时保留歌曲封面作为头像
    }
  };
  if (!('IntersectionObserver' in window)) {
    images.forEach((img) => load(img));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        observer.unobserve(entry.target);
        load(entry.target);
      }
    });
  }, { rootMargin: '160px' });
  images.forEach((img) => {
    if (!img.dataset.loaded) observer.observe(img);
  });
}

function sourceStore() {
  if (!state.sources) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('morg.sourcePrefs') || '{}') || {}; } catch (err) {}
    state.sources = {
      catalog: [],
      selected: new Set(Array.isArray(saved.sources) ? saved.sources : []),
      labels: saved.labels && typeof saved.labels === 'object' ? saved.labels : {},
      items: [],
      query: typeof saved.query === 'string' ? saved.query : '',
      onlyLossless: Boolean(saved.onlyLossless),
      loading: false,
      error: '',
      previewToken: '',
      currentToken: '',
      queue: [],
      lyrics: [],
      lyricActive: -1,
      lyricsOpen: false,
      volume: Number.isFinite(Number(saved.volume)) ? Math.min(1, Math.max(0, Number(saved.volume))) : 0.75,
      downloads: [],
      searchES: null,
    };
  }
  return state.sources;
}

function saveSourcePrefs() {
  const s = sourceStore();
  try {
    localStorage.setItem('morg.sourcePrefs', JSON.stringify({
      sources: [...s.selected],
      labels: s.labels || {},
      onlyLossless: s.onlyLossless,
      query: s.query,
      volume: s.volume,
    }));
  } catch (err) {}
}

function sourceQuality(item) {
  return item.lossless ? '无损' : (item.ext || '').toUpperCase() || '未知音质';
}

function renderSourceChips() {
  const s = sourceStore();
  const wrap = $('#sourceChips');
  if (!wrap) return;
  wrap.innerHTML = s.catalog.map((source) => `
    <button class="source-chip ${s.selected.has(source.id) ? 'on' : ''}" data-action="source-toggle" data-source="${esc(source.id)}" title="双击修改音源名称/启用状态">
      <span class="source-dot"></span>${esc(s.labels[source.id] || source.label)}
    </button>`).join('');
}

function sourceLabel(sourceId) {
  const s = sourceStore();
  const source = s.catalog.find((item) => item.id === sourceId);
  return (s.labels && s.labels[sourceId]) || (source && source.label) || sourceId;
}

function editSource(sourceId) {
  const s = sourceStore();
  const source = s.catalog.find((item) => item.id === sourceId);
  if (!source) return;
  const label = s.labels[sourceId] || source.label;
  const enabled = s.selected.has(sourceId);
  api(`/api/source/override/${encodeURIComponent(sourceId)}`).then((data) => {
    const code = (data && data.code) || '';
    openModal(`
    <div class="modal-head"><div><div class="modal-title">编辑音源</div><div class="modal-sub">修改名称、启用状态或客户端代码</div></div><button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button></div>
    <div class="modal-body">
      <label class="field"><span>显示名称</span><input class="input" id="sourceEditLabel" value="${esc(label)}" maxlength="24"></label>
      <label class="field"><span>musicdl 客户端</span><input class="input" value="${esc(source.id)}" disabled></label>
      <label class="source-edit-check"><input type="checkbox" id="sourceEditEnabled" ${enabled ? 'checked' : ''}> 启用这个音源</label>
      <label class="field"><span>源补丁代码（Python，可选）</span><textarea class="input source-code-editor" id="sourceEditCode" spellcheck="false" placeholder="# 可用变量：client（musicdl 客户端实例）&#10;# 例：client.default_search_headers = {'User-Agent': '...', 'Referer': '...'}&#10;# 也可覆盖 client 的 URL / 请求方法，保存后自动重新初始化该音源">${esc(code)}</textarea></label>
      <p class="source-edit-hint">平台接口变更时，可在这里修改该源客户端的请求头、Cookie、URL 或方法；保存后立即写入本地并重新初始化音源，无需重启程序。留空则恢复官方客户端。</p>
    </div>
    <div class="modal-foot"><span class="spacer"></span><button class="btn btn-ghost" data-action="reset-source-edit" data-source="${esc(sourceId)}">恢复默认</button><button class="btn btn-primary" data-action="save-source-edit" data-source="${esc(sourceId)}">保存并更新</button></div>`);
  }).catch((err) => toast(err.message, 'err'));
}


function sourceVisibleItems() {
  const s = sourceStore();
  let rows = [...s.items];
  if (s.onlyLossless) rows = rows.filter((item) => item.lossless);
  return rows.sort((a, b) => {
    if (a.local_downloaded !== b.local_downloaded) return a.local_downloaded ? -1 : 1;
    if (a.lossless !== b.lossless) return a.lossless ? -1 : 1;
    return String(a.song_name).localeCompare(String(b.song_name), 'zh-CN');
  });
}

function renderSourceResults() {
  const s = sourceStore();
  const box = $('#sourceResults');
  if (!box) return;
  const rows = sourceVisibleItems();
  const status = $('#sourceSearchStatus');
  if (status) {
    status.textContent = s.loading
      ? (s.items.length ? `已找到 ${rows.length} 条，仍在补充其他音源…` : '正在搜索并解析在线音源…')
      : (s.items.length ? `共 ${rows.length} 条结果${s.onlyLossless ? '（仅无损）' : ''}` : '');
  }
  if (!s.items.length) {
    box.innerHTML = `<div class="source-empty">${s.loading ? '<div class="boot-orb"></div><p>正在连接音源…</p>' : '<span class="source-empty-icon">♫</span><p>输入关键词，搜索在线音乐并下载到服务器</p><small>支持咪咕、网易云、酷我、QQ 等音源</small>'}</div>`;
    return;
  }
  if (!rows.length) {
    box.innerHTML = '<div class="source-empty"><p>当前筛选下没有无损资源</p><small>关闭“只看无损”查看全部结果</small></div>';
    return;
  }
  box.innerHTML = rows.map((item) => {
    const active = state.current && state.current.source_token === item.token;
    return `<div class="source-row ${active ? 'playing' : ''}" data-token="${esc(item.token)}">
      <div class="source-cover">${item.cover_url ? `<img src="/api/source/cover/${esc(item.token)}" alt="" loading="lazy" onerror="this.style.display='none'">` : '<span>♫</span>'}</div>
      <div class="source-main">
        <b>${esc(item.song_name)}${item.local_downloaded ? ' <span class="source-local-badge">本地已下载</span>' : ''}</b>
        <span>${esc(item.singers)}${item.album ? ' · ' + esc(item.album) : ''}</span>
      </div>
      <div class="source-quality ${item.lossless ? 'is-lossless' : ''}">${esc(item.quality || sourceQuality(item))}<small>${esc(item.source_label || item.source || '')}</small></div>
      <div class="source-actions">
        <button class="btn btn-ghost btn-sm" data-action="source-preview" data-token="${esc(item.token)}">${active ? '暂停' : '试听'}</button>
        ${item.local_downloaded
          ? (item.local_pending || !item.local || !item.local.id
              ? '<button class="btn btn-soft btn-sm" disabled title="正在等待曲库索引完成">已下载（入库中…）</button>'
              : `<button class="btn btn-soft btn-sm" disabled title="本地曲库中已有这首歌">已下载</button>
                 <button class="btn btn-ghost btn-sm" data-action="source-delete-local" data-token="${esc(item.token)}" ${item.deleting ? 'disabled' : ''} title="只删除当前条目对应的本地文件，移入应用回收站">${item.deleting ? '删除中…' : '删除本地'}</button>`)
          : `<button class="btn btn-primary btn-sm" data-action="source-download" data-token="${esc(item.token)}">下载到服务器</button>`}
      </div>
    </div>`;
  }).join('');
}

function renderSourceDownloads() {
  const s = sourceStore();
  const box = $('#sourceDownloads');
  if (!box) return;
  if (!s.downloads.length) { box.innerHTML = ''; return; }
  box.innerHTML = s.downloads.slice(-6).reverse().map((item) => {
    const percent = item.total > 0 ? Math.min(100, Math.round(item.downloaded / item.total * 100)) : (item.status === 'done' ? 100 : 0);
    return `<div class="source-download-row">
      <div class="source-dl-head"><b>${esc(item.name || '下载任务')}</b><span>${item.status === 'done' ? '已下载' : item.status === 'error' ? '失败' : percent + '%'}</span></div>
      <div class="source-dl-bar"><i style="width:${percent}%"></i></div>
      <small>${esc(item.status === 'done' ? (item.directory || item.path || '') : (item.message || '下载中…'))}</small>
    </div>`;
  }).join('');
}

function renderSources() {
  const s = sourceStore();
  $('#view').innerHTML = `
    <div class="sources-page">
      <section class="sources-hero">
        <div>
          <div class="artist-kicker">ONLINE SOURCE · MUSICDL</div>
          <h1>音源</h1>
          <p>在线搜索、试听并下载音乐到树莓派服务器曲库</p>
        </div>
        <div class="source-notice">
          <b>音源可用性说明</b>
          <span>下方音源来自 musicdl，不能保证长期可用。若某个源失效，可停用它并启用其他源；双击音源名称可修改名称和启用状态，保存后会记住。</span>
        </div>
      </section>
      <section class="source-search-card">
        <div class="source-chip-row" id="sourceChips">${s.catalog.length ? '' : '<span class="dim">正在加载音源…</span>'}</div>
        <div class="source-search-line">
          <div class="source-search-input">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input class="input" id="sourceSearchInput" placeholder="搜索歌名、歌手、专辑…" autocomplete="off" value="${esc(s.query)}">
          </div>
          <button class="btn btn-primary" data-action="source-search">搜索</button>
          <button class="btn btn-ghost ${s.onlyLossless ? 'active' : ''}" data-action="source-quality">只看无损</button>
        </div>
        <div class="source-search-meta"><span id="sourceSearchStatus">${s.error || '音源搜索只用于下载，不会影响本地音乐搜索'}</span><span>服务器下载目录：当前音乐目录 · 优先歌手文件夹</span></div>
      </section>
      <section class="source-results-card">
        <div class="source-table-head"><span>曲目</span><span>下载音质 / 来源</span><span></span></div>
        <div id="sourceResults"></div>
      </section>
      <section class="source-downloads" id="sourceDownloads"></section>
    </div>`;
  renderSourceChips();
  renderSourceResults();
  renderSourceDownloads();
  const sourceInput = $('#sourceSearchInput');
  if (sourceInput) {
    sourceInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); sourceSearch(); }
    });
  }
  const sourcePreviewAudio = $('#sourcePreview');
  if (sourcePreviewAudio) {
    sourcePreviewAudio.addEventListener('ended', () => sourceStep(1));
  }
  sourceBindPlayer();
}

async function loadSourceCatalog() {
  const s = sourceStore();
  try {
    const data = await api('/api/source/catalog');
    s.catalog = data.sources || [];
    if (!data.available) {
      s.error = '音源服务未安装：需要 musicdl';
    } else {
      s.error = '';
    }
    if (!s.selected.size) s.catalog.filter((item) => item.default).forEach((item) => s.selected.add(item.id));
    if (!s.selected.size && s.catalog.length) s.selected.add(s.catalog[0].id);
    const valid = new Set(s.catalog.map((item) => item.id));
    s.selected = new Set([...s.selected].filter((id) => valid.has(id)));
    if (!s.selected.size) s.catalog.filter((item) => item.default).forEach((item) => s.selected.add(item.id));
    saveSourcePrefs();
    if (state.route === 'sources') {
      renderSources();
    }
  } catch (err) {
    s.error = err.message;
    if (state.route === 'sources') renderSources();
  }
}

function sourceSearch() {
  const s = sourceStore();
  const input = $('#sourceSearchInput');
  const q = (input ? input.value : '').trim();
  if (!q) { toast('请输入要搜索的歌曲、歌手或专辑', 'err'); return; }
  if (s.searchES) { s.searchES.close(); s.searchES = null; }
  s.query = q;
  saveSourcePrefs();
  s.items = [];
  s.loading = true;
  s.error = '';
  sourceStopPreview();
  renderSourceResults();
  const selected = [...s.selected];
  const fastSources = ['KuwoMusicClient', 'MiguMusicClient', 'TwoT58MusicClient'];
  if (selected.includes('QQMusicClient') && !selected.some((id) => fastSources.includes(id))) {
    // QQ 搜索接口会按 IP 返回 2001 风控，自动带上酷我备用源，避免整页无结果。
    selected.push('KuwoMusicClient');
    s.selected.add('KuwoMusicClient');
    saveSourcePrefs();
    renderSourceChips();
  }
  if (!selected.length) { s.loading = false; s.error = '请至少选择一个音源'; renderSourceResults(); return; }
  const es = new EventSource(`/api/source/search?q=${encodeURIComponent(q)}&sources=${encodeURIComponent(selected.join(','))}`);
  s.searchES = es;
  es.addEventListener('result', (event) => {
    try {
      s.items.push(JSON.parse(event.data));
      renderSourceResults();
    } catch (err) {}
  });
  es.addEventListener('source_error', (event) => {
    try {
      const data = JSON.parse(event.data);
      s.error = `${data.source || '音源'}：${data.message || '不可用'}`;
      renderSourceResults();
    } catch (err) {}
  });
  es.addEventListener('done', () => {
    s.loading = false;
    es.close();
    if (s.searchES === es) s.searchES = null;
    renderSourceResults();
  });
  es.onerror = () => {
    if (!s.loading) return;
    s.loading = false;
    es.close();
    if (s.searchES === es) s.searchES = null;
    if (!s.items.length) s.error = '搜索连接中断，请重试';
    renderSourceResults();
  };
}

function sourceItem(token) {
  return sourceStore().items.find((item) => item.token === token) || null;
}

function sourceStopPreview() {
  const s = sourceStore();
  const player = $('#sourcePreview');
  if (player) {
    player.pause();
    player.removeAttribute('src');
    player.load();
  }
  s.currentToken = '';
  s.lyrics = [];
  s.lyricActive = -1;
  sourceUpdatePlayer();
  if (state.route === 'sources') renderSourceResults();
}

function sourcePlayItem(token) {
  const s = sourceStore();
  if (state.current && state.current.source_token === token) {
    togglePlay();
    return;
  }
  const items = sourceVisibleItems();
  const index = items.findIndex((item) => item.token === token);
  if (index < 0) return;
  const queue = items.map((item, position) => ({
    id: `source-${item.token}`,
    source_token: item.token,
    source_label: item.source_label,
    title: item.song_name,
    artist_display: item.singers,
    album: item.album && item.album !== 'NULL' ? item.album : '',
    quality: item.quality,
    ext: item.ext,
    cover_url: `/api/source/cover/${item.token}`,
    duration_text: item.duration || '--:--',
    has_lyrics: true,
    has_cover: Boolean(item.cover_url),
    lyrics_synced: true,
    favorite: false,
    source_index: position,
  }));
  state.queue = queue;
  state.queueIndex = index;
  state.sourceMode = true;
  loadTrack(queue[index]);
  renderQueue();
}

function sourcePlay(token) {
  sourcePlayItem(token);
}

function sourceToggle() {
  const s = sourceStore();
  const player = $('#sourcePreview');
  if (!player) return;
  if (!s.currentToken) {
    const first = sourceVisibleItems()[0];
    if (first) sourcePlay(first.token);
    return;
  }
  if (player.paused) player.play().catch(() => toast('无法继续播放', 'err'));
  else player.pause();
  sourceUpdatePlayer();
}

function sourceStep(dir) {
  const s = sourceStore();
  if (!s.currentToken) return;
  let index = s.queue.indexOf(s.currentToken);
  if (index < 0) index = 0;
  const next = s.queue[index + dir];
  if (next) sourcePlay(next);
}

function sourceFmt(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function sourceUpdatePlayer() {
  const s = sourceStore();
  const player = $('#sourcePreview');
  const item = s.currentToken ? sourceItem(s.currentToken) : null;
  const shell = $('#sourcePlayer');
  if (shell) shell.dataset.empty = item ? 'false' : 'true';
  if (item) {
    const title = $('#sourceTitle');
    const artist = $('#sourceArtist');
    if (title) title.textContent = item.song_name;
    if (artist) artist.textContent = `${item.singers}${item.quality ? ' · ' + item.quality : ''}`;
    const cover = $('#sourceCover');
    if (cover) cover.innerHTML = item.cover_url ? `<img src="/api/source/cover/${item.token}" alt="">` : '<span>♫</span>';
  }
  const button = $('#sourcePlayBtn');
  if (button) button.textContent = player && !player.paused ? '⏸' : '▶';
  const fill = $('#sourceSeekFill');
  const knob = $('#sourceSeekKnob');
  const cur = $('#sourceCur');
  const dur = $('#sourceDur');
  const total = player && Number.isFinite(player.duration) ? player.duration : 0;
  const elapsed = player && Number.isFinite(player.currentTime) ? player.currentTime : 0;
  const percent = total ? Math.min(100, elapsed / total * 100) : 0;
  if (fill) fill.style.width = `${percent}%`;
  if (knob) knob.style.left = `${percent}%`;
  if (cur) cur.textContent = sourceFmt(elapsed);
  if (dur) dur.textContent = sourceFmt(total);
  const vol = $('#sourceVolFill');
  if (vol && player) vol.style.width = `${Math.round(player.volume * 100)}%`;
  document.body.classList.toggle('source-playing', Boolean(s.currentToken));
  const lyricButton = $('[data-action="source-lyrics"]');
  if (lyricButton) lyricButton.classList.toggle('on', s.lyricsOpen);
}

function parseSourceLRC(text) {
  if (!text) return [];
  const rows = [];
  for (const line of String(text).split('\n')) {
    const times = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const content = line.replace(/\[[^\]]*\]/g, '').trim();
    if (!content) continue;
    for (const match of times) {
      const time = Number(match[1]) * 60 + Number(match[2]) + (match[3] ? Number('0.' + match[3]) : 0);
      rows.push({ time, text: content });
    }
  }
  return rows.sort((a, b) => a.time - b.time);
}

async function sourceLoadLyrics(token) {
  const s = sourceStore();
  s.lyrics = [];
  s.lyricActive = -1;
  const box = $('#sourceLyricsScroll');
  if (box) box.innerHTML = '<div class="source-lyrics-empty">加载歌词…</div>';
  try {
    const data = await api(`/api/source/lyric/${token}`);
    if (s.currentToken !== token) return;
    s.lyrics = parseSourceLRC(data.lyric || '');
    if (!box) return;
    if (!s.lyrics.length) {
      box.innerHTML = '<div class="source-lyrics-empty">暂无歌词</div>';
      return;
    }
    box.innerHTML = s.lyrics.map((line, index) => `<div class="source-lyric-line" data-index="${index}" data-time="${line.time}">${esc(line.text)}</div>`).join('');
    box.querySelectorAll('.source-lyric-line').forEach((element) => {
      element.addEventListener('click', () => {
        const player = $('#sourcePreview');
        if (player && Number.isFinite(Number(element.dataset.time))) player.currentTime = Number(element.dataset.time);
      });
    });
  } catch (err) {
    if (box) box.innerHTML = '<div class="source-lyrics-empty">暂无歌词</div>';
  }
}

function sourceSyncLyrics() {
  const s = sourceStore();
  const player = $('#sourcePreview');
  if (!player || !s.lyrics.length) return;
  const time = player.currentTime || 0;
  let active = -1;
  for (let index = 0; index < s.lyrics.length; index++) {
    if (s.lyrics[index].time <= time + 0.2) active = index;
    else break;
  }
  if (active === s.lyricActive) return;
  s.lyricActive = active;
  const box = $('#sourceLyricsScroll');
  if (!box) return;
  box.querySelectorAll('.source-lyric-line.active').forEach((element) => element.classList.remove('active'));
  const line = box.querySelector(`.source-lyric-line[data-index="${active}"]`);
  if (line) {
    line.classList.add('active');
    if (s.lyricsOpen) {
      box.scrollTo({ top: line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2, behavior: 'smooth' });
    }
  }
}

function sourceToggleLyrics(force) {
  const s = sourceStore();
  s.lyricsOpen = typeof force === 'boolean' ? force : !s.lyricsOpen;
  const panel = $('#sourceLyricsPanel');
  if (panel) panel.classList.toggle('open', s.lyricsOpen);
  sourceUpdatePlayer();
}

function sourceSeekTo(ratio) {
  const player = $('#sourcePreview');
  if (!player || !Number.isFinite(player.duration)) return;
  player.currentTime = Math.min(player.duration, Math.max(0, ratio * player.duration));
  sourceUpdatePlayer();
}

function sourceSetVolume(ratio) {
  const s = sourceStore();
  const player = $('#sourcePreview');
  if (!player) return;
  s.volume = Math.min(1, Math.max(0, ratio));
  player.volume = s.volume;
  saveSourcePrefs();
  sourceUpdatePlayer();
}

function sourceBindPlayer() {
  const player = $('#sourcePreview');
  if (!player) return;
  player.volume = sourceStore().volume;
  player.addEventListener('loadedmetadata', sourceUpdatePlayer);
  player.addEventListener('timeupdate', () => { sourceUpdatePlayer(); sourceSyncLyrics(); });
  player.addEventListener('play', sourceUpdatePlayer);
  player.addEventListener('pause', sourceUpdatePlayer);
  player.addEventListener('ended', () => sourceStep(1));
  const seek = $('#sourceSeek');
  if (seek) {
    let dragging = false;
    const apply = (event) => {
      const rect = seek.getBoundingClientRect();
      const x = (event.touches ? event.touches[0].clientX : event.clientX) - rect.left;
      sourceSeekTo(Math.min(1, Math.max(0, x / rect.width)));
    };
    seek.addEventListener('mousedown', (event) => { dragging = true; apply(event); event.preventDefault(); });
    seek.addEventListener('touchstart', (event) => { dragging = true; apply(event); event.preventDefault(); }, { passive: false });
    window.addEventListener('mousemove', (event) => dragging && apply(event));
    window.addEventListener('touchmove', (event) => dragging && apply(event), { passive: false });
    window.addEventListener('mouseup', () => { dragging = false; });
    window.addEventListener('touchend', () => { dragging = false; });
  }
  const volume = $('#sourceVolTrack');
  if (volume) {
    let dragging = false;
    const apply = (event) => {
      const rect = volume.getBoundingClientRect();
      const x = (event.touches ? event.touches[0].clientX : event.clientX) - rect.left;
      sourceSetVolume(Math.min(1, Math.max(0, x / rect.width)));
    };
    volume.addEventListener('mousedown', (event) => { dragging = true; apply(event); event.preventDefault(); });
    volume.addEventListener('touchstart', (event) => { dragging = true; apply(event); event.preventDefault(); }, { passive: false });
    window.addEventListener('mousemove', (event) => dragging && apply(event));
    window.addEventListener('touchmove', (event) => dragging && apply(event), { passive: false });
    window.addEventListener('mouseup', () => { dragging = false; });
    window.addEventListener('touchend', () => { dragging = false; });
  }
  sourceUpdatePlayer();
}

function sourceDownload(token) {
  const s = sourceStore();
  const item = s.items.find((row) => row.token === token);
  if (!item) return;
  if (item.local_downloaded) {
    toast('这首歌本地曲库已经有下载，无需重复下载', 'ok', 3000);
    return;
  }
  const qualityText = item.quality || `${(item.ext || '').toUpperCase()} ${item.file_size || ''}`;
  if (!window.confirm(`下载到服务器「${item.song_name}」\n音质：${qualityText}\n\n保存到树莓派当前音乐目录，优先放入已有歌手文件夹，否则放入“其他”。`)) return;
  api('/api/source/download', { method: 'POST', body: { token } }).then((res) => {
    const record = {
      id: res.download_id,
      name: `${item.singers} - ${item.song_name}.${item.ext}`,
      status: 'starting',
      downloaded: 0,
      total: 0,
      directory: '',
    };
    s.downloads.push(record);
    renderSourceDownloads();
    const es = new EventSource(`/api/source/download/${res.download_id}/progress`);
    es.addEventListener('progress', (event) => {
      try {
        const data = JSON.parse(event.data);
        Object.assign(record, data);
        renderSourceDownloads();
        if (data.status === 'done') {
          es.close();
          item.local_downloaded = true;
          item.local_pending = true;
          item.local = {};
          renderSourceResults();
          toast(`已下载到服务器：${data.path || data.name}`, 'ok', 5000);
          loadOverview().then(() => {}).catch(() => {});
          sourceResolveLocal(token);
        } else if (data.status === 'error') {
          es.close();
          toast(`下载失败：${data.message || '未知错误'}`, 'err', 5000);
        }
      } catch (err) {}
    });
    es.onerror = () => es.close();
  }).catch((err) => toast(err.message, 'err'));
}

async function sourceResolveLocal(token) {
  const s = sourceStore();
  const item = s.items.find((row) => row.token === token);
  if (!item) return;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const data = await api(`/api/source/local?token=${encodeURIComponent(token)}`);
      if (data.local && data.local.id) {
        item.local = data.local;
        item.local_downloaded = true;
        item.local_pending = false;
        renderSourceResults();
        return;
      }
    } catch (err) {}
  }
  item.local_pending = false;
  renderSourceResults();
  toast('歌曲已下载，曲库索引稍后完成；刷新搜索结果后可删除本地文件', 'ok', 5000);
}

async function sourceDeleteLocal(token) {
  const s = sourceStore();
  const item = s.items.find((row) => row.token === token);
  const local = item && item.local;
  if (!item || !local || !local.id || item.deleting) {
    toast('没有找到对应的本地歌曲', 'err');
    return;
  }
  const detail = `${local.artist || item.singers} - ${local.title || item.song_name}${local.album ? ' · ' + local.album : ''}`;
  if (!window.confirm(`只删除这一条本地文件？\n\n${detail}\n${local.path || ''}\n\n其他同名歌曲、其他版本不会被删除。文件会进入应用回收站，可在文件管理的撤销历史中恢复。`)) return;
  item.deleting = true;
  renderSourceResults();
  try {
    await api(`/api/tracks/${local.id}/trash`, { method: 'POST' });
    const removedId = Number(local.id);
    // 同一份本地文件可能被搜索结果里的旧缓存引用，全部解除绑定，避免残留“已下载”按钮。
    for (const row of s.items) {
      if (row.local && Number(row.local.id) === removedId) {
        row.local_downloaded = false;
        row.local_pending = false;
        delete row.local;
      }
      row.deleting = false;
    }
    renderSourceResults();
    toast('已只移除这一首，其他同名歌曲不受影响', 'ok', 4000);
    loadOverview().catch(() => {});
  } catch (err) {
    item.deleting = false;
    renderSourceResults();
    toast(err.message, 'err', 5000);
  }
}

function dailyDateString() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function dailySeed(date, id, salt = 0) {
  let h = 2166136261;
  const text = `${date}:${id}:${salt}`;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function dailyPick(all, date, salt = 0, count = 12) {
  const sorted = [...(all || [])].sort(
    (a, b) => dailySeed(date, a.id, salt) - dailySeed(date, b.id, salt)
  );
  const selected = [];
  const used = new Map();
  const artistOf = (track) => String(track.artist || track.artist_display || '').trim().toLowerCase() || '未知歌手';
  for (const cap of [1, 2, 99]) {
    for (const track of sorted) {
      if (selected.length >= count) break;
      if (selected.includes(track)) continue;
      const artist = artistOf(track);
      const countForArtist = used.get(artist) || 0;
      if (countForArtist < cap) {
        selected.push(track);
        used.set(artist, countForArtist + 1);
      }
    }
  }
  return selected.slice(0, count);
}

async function loadDaily(force = false) {
  const d = state.daily;
  const date = dailyDateString();
  if (!force && d.all.length && d.date === date) {
    d.items = dailyPick(d.all, date, d.shuffle);
    renderDaily();
    return;
  }
  d.loading = true;
  renderDaily();
  try {
    const all = [];
    let page = 1;
    while (page <= 8) {
      const data = await api(`/api/tracks?page=${page}&page_size=200&filter=all&sort=artist`);
      const items = data.items || [];
      all.push(...items);
      if (items.length < 200 || all.length >= (data.total || 0)) break;
      page += 1;
    }
    d.all = all;
    d.date = date;
    d.items = dailyPick(all, date, d.shuffle);
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    d.loading = false;
    if (state.route === 'daily') renderDaily();
  }
}

function dailyVisibleItems() {
  const d = state.daily;
  const query = (d.q || '').trim().toLowerCase();
  let rows = d.all || [];
  if (d.tab === 'recommend') rows = d.items || [];
  else if (d.tab === 'recent') rows = [...rows].sort((a, b) => String(b.added_at || '').localeCompare(String(a.added_at || ''))).slice(0, 120);
  else if (d.tab === 'favorite') rows = rows.filter((track) => track.favorite);
  if (query) {
    rows = rows.filter((track) => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(query));
  }
  return rows;
}

function dailyCard(track) {
  return `<button class="daily-card" data-action="daily-play" data-id="${track.id}" title="点击封面直接播放">
    <div class="daily-cover">
      <img src="${esc(track.cover_url)}" alt="" loading="lazy">
      <span class="daily-play-icon">${ICONS.play}</span>
    </div>
    <b>${esc(track.title)}</b>
    <span>${esc(track.artist_display)}${track.album ? ' · ' + esc(track.album) : ''}</span>
  </button>`;
}

function renderDaily() {
  const d = state.daily;
  if (!d.all.length && d.loading) {
    $('#view').innerHTML = `<div class="daily-page"><div class="daily-loading"><div class="boot-orb"></div><p>正在为今天挑选歌曲…</p></div></div>`;
    return;
  }
  const tabs = [
    ['recommend', '每日推荐', (d.items || []).length],
    ['all', '全部歌曲', (d.all || []).length],
    ['recent', '最近添加', Math.min(120, (d.all || []).length)],
    ['favorite', '我的收藏', (d.all || []).filter((track) => track.favorite).length],
  ];
  const rows = dailyVisibleItems();
  const dateText = d.date || dailyDateString();
  const heroes = (d.items || []).slice(0, 3);
  const heroCovers = heroes.map((track, index) => `<img class="daily-hero-cover c${index}" src="${esc(track.cover_url)}" alt="">`).join('');
  $('#view').innerHTML = `
    <div class="daily-page">
      <section class="daily-hero">
        <div class="daily-hero-copy">
          <div class="artist-kicker">DAILY MIX · ${esc(dateText)}</div>
          <h1>每日推荐</h1>
          <p>每天从你的 ${d.all.length} 首曲库里挑选 ${Math.min(12, d.all.length)} 首，点击封面直接播放。</p>
          <div class="daily-hero-actions">
            <button class="btn btn-primary" data-action="daily-play-all">${ICONS.play}<span>播放今日推荐</span></button>
            <button class="btn btn-ghost" data-action="daily-shuffle-all">随机播放全部</button>
            <button class="btn btn-ghost" data-action="daily-refresh">换一批</button>
          </div>
        </div>
        <div class="daily-hero-art">${heroCovers}</div>
      </section>
      <div class="daily-tabs">
        ${tabs.map(([key, label, count]) => `<button class="daily-tab ${d.tab === key ? 'active' : ''}" data-action="daily-tab" data-tab="${key}">${label}<em>${count}</em></button>`).join('')}
        <label class="daily-search"><span>搜索</span><input class="input" id="dailySearch" placeholder="歌名、歌手、专辑" value="${esc(d.q || '')}"></label>
      </div>
      ${d.tab === 'recommend' ? `<div class="daily-section-head"><div><b>${d.shuffle ? '换一批推荐' : '今日推荐'}</b><span>${esc(dateText)} · 每天 0 点自动更新</span></div><span>${rows.length} 首</span></div>` : ''}
      <div class="daily-grid">${rows.map(dailyCard).join('') || '<div class="empty-note">这里还没有歌曲</div>'}</div>
    </div>`;
}

function renderLibrary() {
  const l = state.library;
  const o = state.overview || {};
  const counts = l.counts || {};
  const dupCount = (o.filters && o.filters.duplicates) || 0;
  const filters = [
    ['all', '全部', counts.total || l.total || 0],
    ['missing_lyrics', '缺歌词', counts.missing_lyrics || 0],
    ['missing_cover', '缺封面', counts.missing_cover || 0],
    ['bad_lyrics', '时间轴', counts.timing_issues || 0],
    ['issues', '标签异常', counts.issues || 0],
    ['duplicates', '重复', dupCount],
    ['instrumental', '纯音乐', counts.instrumental || 0],
    ['favorite', '收藏', counts.favorite || 0],
  ];
  const chips = filters.map(([key, label, count]) => `
    <button class="chip ${l.filter === key ? 'active' : ''}" data-action="filter" data-filter="${key}">${label}<span class="count">${count}</span></button>`).join('');

  let body = '';
  if (l.error) {
    body = `<div class="empty"><span class="empty-icon">${ICONS.alert}</span><h3>加载失败</h3><p>${esc(l.error)}</p><button class="btn btn-soft" data-action="refresh">重试</button></div>`;
  } else if (l.loading && !l.loaded) {
    body = skeletonRows(7);
  } else if (!l.items.length) {
    body = `<div class="empty"><span class="empty-icon">${ICONS.list}</span>
      <h3>${l.q ? '没有匹配的歌曲' : '这个筛选下没有歌曲'}</h3>
      <p>${l.q ? `换一个关键词试试，或者清空搜索条件。` : '曲库很干净，没有需要展示的曲目。'}</p>
      ${l.q ? '<button class="btn btn-soft" data-action="clear-search">清空搜索</button>' : ''}</div>`;
  } else {
    body = l.items.map(trackRow).join('');
  }

  const totalPages = Math.max(1, Math.ceil(l.total / l.page_size));
  const selectedCount = state.selected.size;
  const selBar = selectedCount ? `
    <div class="selection-bar">
      <span>已选择 <strong>${selectedCount}</strong> 首</span>
      <button class="btn btn-ghost btn-sm" data-action="batch-repair" data-targets="lyrics">修复歌词</button>
      <button class="btn btn-ghost btn-sm" data-action="batch-repair" data-targets="cover">修复封面</button>
      <button class="btn btn-soft btn-sm" data-action="batch-repair" data-targets="lyrics,cover">一键修复</button>
      <span class="spacer"></span>
      <button class="btn btn-ghost btn-sm" data-action="clear-selection">取消选择</button>
    </div>` : '';

  $('#view').innerHTML = `
    <div class="library">
      <div class="lib-toolbar">
        <div class="chips">${chips}</div>
        <div class="lib-toolbar-right">
          <select class="select input-sm" id="libSort" aria-label="排序">
            <option value="artist" ${l.sort === 'artist' ? 'selected' : ''}>按歌手排序</option>
            <option value="title" ${l.sort === 'title' ? 'selected' : ''}>按标题排序</option>
            <option value="album" ${l.sort === 'album' ? 'selected' : ''}>按专辑排序</option>
            <option value="added" ${l.sort === 'added' ? 'selected' : ''}>最近添加</option>
            <option value="duration" ${l.sort === 'duration' ? 'selected' : ''}>按时长排序</option>
          </select>
          <button class="btn btn-ghost btn-sm" data-action="select-all">${selectedCount ? '取消全选' : '全选本页'}</button>
        </div>
      </div>
      ${l.filter === 'duplicates' ? `<div class="dup-note"><span>按「歌手 + 歌名 + 时长 + 专辑」识别；同一歌名不同歌手不会算重复。若仍误判，点右侧「不是重复」忽略整组。</span><button class="btn btn-ghost btn-xs" data-action="clear-ignored-duplicates">恢复所有忽略（${o.duplicate_ignored || 0}）</button></div>` : ''}
      ${selBar}
      <div class="card track-table">
        <div class="track-head">
          <span></span><span>封面</span><span>歌曲</span><span>专辑</span><span>时长</span><span>格式</span><span>状态</span><span style="text-align:right">操作</span>
        </div>
        ${body}
      </div>
      <div class="pager">
        <span>共 ${l.total} 首${l.q ? ` · 搜索“${esc(l.q)}”` : ''} · 第 ${l.page} / ${totalPages} 页</span>
        <div class="pager-btns">
          <button class="page-btn" data-action="page-prev" ${l.page <= 1 ? 'disabled' : ''}>${ICONS.arrowLeft}</button>
          <button class="page-btn" data-action="page-next" ${l.page >= totalPages ? 'disabled' : ''}>${ICONS.arrowRight}</button>
        </div>
      </div>
    </div>`;
}

/* -------------------------------------------------------------------------
   修复中心
   ------------------------------------------------------------------------- */

function jobStatusText(status) {
  return { queued: '排队中', running: '进行中', done: '已完成', error: '失败', cancelled: '已取消' }[status] || status;
}

function renderJobPanel(job) {
  if (!job) {
    const hint = state.route === 'automation'
      ? '自动任务运行后会在这里显示实时进度'
      : '设置好范围后点击「开始修复」';
    return `<div class="job-empty">
      <span class="empty-icon" style="font-size:38px;opacity:.4">${ICONS.zap}</span>
      <div><strong style="color:var(--text)">当前没有运行中的任务</strong><br>${hint}</div>
      <div class="job-steps">
        <div><b>1</b><span>搜索候选</span></div>
        <div><b>2</b><span>匹配打分</span></div>
        <div><b>3</b><span>备份写入</span></div>
      </div>
      <div class="job-empty-tip">写入前自动备份 · 支持逐首撤销</div>
    </div>`;
  }
  const running = job.status === 'running' || job.status === 'queued';
  const logs = (job.logs || []).slice(-80).map((line) => {
    const cls = /失败|错误|error/i.test(line) ? 'bad' : /完成|修复|成功/i.test(line) ? 'ok' : '';
    return `<div class="${cls}">${esc(line)}</div>`;
  }).join('');
  const items = (job.items || []).slice(-30).reverse().map((item) => {
    const st = ['fixed', 'partial'].includes(item.status) ? 'ok' : ['error'].includes(item.status) ? 'bad' : 'skip';
    return `<div class="job-item"><span class="name">${esc(item.title)}</span><span class="st ${st}">${esc(item.message || jobStatusText(item.status))}</span></div>`;
  }).join('');
  return `
    <div class="job-head">
      <div><div class="job-title">${esc(job.title)}</div><div class="job-sub">${jobStatusText(job.status)}${job.current ? ' · ' + esc(job.current) : ''}</div></div>
      <div style="text-align:right"><div class="job-percent">${job.percent || 0}%</div></div>
    </div>
    <div class="job-bar"><span style="width:${job.percent || 0}%"></span></div>
    <div class="job-meta">
      <span><b>${job.done || 0}</b> / ${job.total || 0}</span>
      <span>成功 <b>${job.succeeded || 0}</b></span>
      <span>跳过 <b>${job.skipped || 0}</b></span>
      <span>失败 <b>${job.failed || 0}</b></span>
      <span>${job.elapsed ? job.elapsed + 's' : ''}</span>
    </div>
    ${running ? `<div style="margin-top:12px"><button class="btn btn-ghost btn-sm" data-action="cancel-job">取消任务</button></div>` : ''}
    <div class="job-log">${logs || '<span class="dim">等待日志…</span>'}</div>
    ${items ? `<div class="job-items">${items}</div>` : ''}`;
}

/* -------------------------------------------------------------------------
   文件管理
   ------------------------------------------------------------------------- */

const FILE_ICONS = {
  folder: ICONS.folder,
  audio: ICONS.play,
  image: ICONS.image,
  text: ICONS.lyrics,
  other: ICONS.duplicate,
};

function fileLabel(kind) {
  return ({ folder: '文件夹', audio: '音频', image: '图片', text: '文本', other: '文件' })[kind] || '文件';
}

function fileSelectedPaths() {
  return Array.from(state.files.selected);
}

function fileEntryRow(entry) {
  const selected = state.files.selected.has(entry.path);
  const isAudio = entry.kind === 'audio';
  const isText = entry.kind === 'text';
  return `<div class="file-row ${selected ? 'selected' : ''}" data-file-path="${esc(entry.path)}">
    <div class="file-check"><input type="checkbox" data-file-select="${esc(entry.path)}" ${selected ? 'checked' : ''} aria-label="选择 ${esc(entry.name)}"></div>
    <div class="file-main">
      <span class="file-ic ${entry.kind}">${FILE_ICONS[entry.kind] || FILE_ICONS.other}</span>
      <div style="min-width:0">
        <button class="file-name" data-action="${entry.is_dir ? 'file-open' : (isAudio && entry.track_id ? 'file-track' : isText ? 'file-edit-text' : 'file-download')}" data-path="${esc(entry.path)}" data-id="${entry.track_id || 0}" title="${esc(entry.name)}">${esc(entry.name)}</button>
        <div class="file-sub">${entry.is_dir ? '文件夹' : (entry.ext || '文件')}${isAudio && entry.track_id ? ' · 已入库' : ''}${entry.writable === false ? ' · 只读' : ''}</div>
      </div>
    </div>
    <div class="file-col file-col-kind">${fileLabel(entry.kind)}</div>
    <div class="file-size file-col-size">${entry.is_dir ? '—' : fmtSize(entry.size)}</div>
    <div class="file-col file-col-modified">${entry.modified ? relativeTime(entry.modified) : ''}</div>
    <div class="file-actions">
      ${entry.is_dir ? `<button class="file-mini" data-action="file-open" data-path="${esc(entry.path)}">打开</button>` : ''}
      ${isAudio && entry.track_id ? `<button class="file-mini" data-action="file-track" data-id="${entry.track_id}">详情</button>` : ''}
      ${isText ? `<button class="file-mini" data-action="file-edit-text" data-path="${esc(entry.path)}">编辑</button>` : ''}
      ${!entry.is_dir ? `<button class="file-mini" data-action="file-download" data-path="${esc(entry.path)}">下载</button>` : ''}
      <button class="file-mini" data-action="file-rename" data-path="${esc(entry.path)}" data-name="${esc(entry.name)}">改名</button>
      <button class="file-mini danger" data-action="file-delete" data-path="${esc(entry.path)}">删除</button>
    </div>
  </div>`;
}

function renderFiles() {
  const f = state.files;
  const root = f.root || state.overview?.music_dir || '';
  const crumbs = (f.breadcrumbs || []).map((crumb, index, list) => {
    const current = index === list.length - 1;
    return `${index ? '<span class="files-crumb-sep">/</span>' : ''}<button class="files-crumb ${current ? 'current' : ''}" data-action="file-open" data-path="${esc(crumb.path)}">${esc(crumb.name)}</button>`;
  }).join('');
  const selected = f.selected.size;
  const entries = f.entries || [];
  const error = f.error ? `<div class="empty" style="padding:20px"><p style="color:var(--red)">${esc(f.error)}</p><button class="btn btn-ghost btn-sm" data-action="file-open" data-path="">回到根目录</button> <button class="btn btn-ghost btn-sm" data-action="file-refresh">重试</button></div>` : '';
  $('#view').innerHTML = `
    <div class="files-page">
      <div class="files-actions">
        <button class="btn btn-primary btn-sm" data-action="file-upload">${ICONS.upload}<span>导入文件</span></button>
        <button class="btn btn-ghost btn-sm" data-action="file-export">导出/转换</button>
        <button class="btn btn-ghost btn-sm" data-action="file-mkdir">新建文件夹</button>
        <button class="btn btn-ghost btn-sm" data-action="file-organize">一键整理</button>
        <button class="btn btn-ghost btn-sm" data-action="file-rename-batch">批量命名</button>
        <button class="btn btn-ghost btn-sm" data-action="file-repair">一键修复</button>
        <button class="btn btn-ghost btn-sm" data-action="file-history">${ICONS.clock}<span>历史</span></button>
        <button class="btn btn-ghost btn-sm" data-action="file-restore-original">${ICONS.shield}<span>恢复原始</span></button>
        <button class="btn btn-ghost btn-sm" data-action="storage-scan">扫描外接存储</button>
      </div>

      <div id="storageDevices"></div>

      <div class="files-root">
        <span class="files-root-icon">${ICONS.folder}</span>
        <div class="files-root-main">
          <div class="files-root-label">音乐目录</div>
          <div class="files-root-path">${esc(root || '未选择')}</div>
          <div class="files-root-meta">${f.disk?.free ? `剩余 ${fmtSize(f.disk.free)} / ${fmtSize(f.disk.total)}` : '正在读取磁盘信息…'}${f.original?.exists ? ` · 原始快照 ${esc(f.original.created_at || '')}` : ' · 尚未修改'}</div>
        </div>
        <div class="files-root-transfer" id="filesRootTransfer" hidden></div>
        <button class="btn btn-ghost btn-sm" data-action="file-refresh">${ICONS.refresh}<span>刷新</span></button>
      </div>

      <div class="files-toolbar card card-pad" style="padding:12px 14px">
        <div class="files-breadcrumbs">${crumbs}</div>
        <div class="file-selection">${selected ? `已选 ${selected} 项` : `共 ${f.entries?.length || 0} 项`}</div>
        <input class="input files-search" id="fileSearch" value="${esc(f.q)}" placeholder="搜索当前文件夹">
        <select class="select files-select" id="fileSort">
          <option value="name" ${f.sort === 'name' ? 'selected' : ''}>名称</option>
          <option value="modified" ${f.sort === 'modified' ? 'selected' : ''}>修改时间</option>
          <option value="size" ${f.sort === 'size' ? 'selected' : ''}>大小</option>
          <option value="type" ${f.sort === 'type' ? 'selected' : ''}>类型</option>
        </select>
        ${selected ? `<button class="btn btn-ghost btn-sm" data-action="file-copy">复制到</button><button class="btn btn-ghost btn-sm" data-action="file-move">移动到</button><button class="btn btn-danger btn-sm" data-action="file-delete-selected">删除</button>` : ''}
        ${f.loading ? '<span class="dim" style="font-size:10px">加载中…</span>' : ''}
      </div>

      ${error || `
      <div class="files-list" id="fileDrop">
        <div class="files-list-head">
          <div class="file-check"><input type="checkbox" id="fileSelectAll" ${entries.length && selected === entries.length ? 'checked' : ''} aria-label="全选"></div>
          <div>名称</div><div class="file-col-kind">类型</div><div class="file-col-size">大小</div><div class="file-col-modified">修改时间</div><div style="text-align:right">操作</div>
        </div>
        ${entries.length ? entries.map(fileEntryRow).join('') : `<div class="file-empty"><span class="empty-icon">${ICONS.folder}</span><div>这个文件夹是空的</div><div style="margin-top:6px">可以导入文件，或新建文件夹。</div></div>`}
      </div>`}

      <div class="file-footer">
        <span>${f.dirs || 0} 个文件夹 · ${f.files || 0} 个文件</span>
        ${f.readonly ? `<span style="color:var(--warn)">⚠ ${f.readonly} 项只读；修复会失败，请先修正文件所有者/权限</span>` : '<span>删除进入应用回收站，可撤销</span>'}
        <span class="spacer"></span>
        <span>${f.original?.exists ? `原始快照：${f.original.file_count} 个文件` : '原始快照将在第一次修改前建立'}</span>
        <span>历史：${f.historyCount || 0} 次</span>
      </div>
    </div>`;
  renderStorageDevices();
  renderTransferPanels();
}

async function loadFiles() {
  const f = state.files;
  const seq = ++f.seq;
  const keepSearch = document.activeElement && document.activeElement.id === 'fileSearch';
  f.loading = true;
  f.error = '';
  if (state.route === 'files') {
    renderFiles();
    if (keepSearch) {
      const input = $('#fileSearch');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
  }
  try {
    const params = new URLSearchParams({ path: f.path || '', q: f.q || '', sort: f.sort || 'name' });
    const data = await api(`/api/files?${params.toString()}`);
    if (seq !== f.seq) return;
    f.root = data.root || '';
    f.path = data.path || '';
    f.breadcrumbs = data.breadcrumbs || [];
    f.entries = data.entries || [];
    f.disk = data.disk || {};
    f.dirs = data.dirs || 0;
    f.files = data.files || 0;
    f.original = data.original || null;
    f.historyCount = data.history_count || 0;
    const existing = new Set(f.entries.map((item) => item.path));
    f.selected = new Set(Array.from(f.selected).filter((path) => existing.has(path)));
  } catch (err) {
    if (seq !== f.seq) return;
    f.error = err.message;
  } finally {
    if (seq === f.seq) f.loading = false;
  }
  if (state.route === 'files') {
    renderFiles();
    if (keepSearch) {
      const input = $('#fileSearch');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
  }
}

/* ---------- 外接存储 ---------- */
async function storageScan(showToast = true) {
  const st = state.storage;
  st.scanning = true;
  renderStorageDevices();
  try {
    const data = await api('/api/storage/devices');
    st.devices = data.devices || [];
    st.scanned = true;
    if (showToast) {
      const mounted = st.devices.filter((item) => item.mounted !== false).length;
      const ejected = st.devices.length - mounted;
      if (!st.devices.length) toast('未检测到外接存储设备', 'err');
      else if (!mounted) toast(`发现 ${ejected} 个已安全弹出的设备，可点击“重新挂载”恢复`, 'ok', 5000);
      else toast(`发现 ${mounted} 个可用外接存储${ejected ? `，另有 ${ejected} 个已弹出` : ''}`, 'ok');
    }
  } catch (err) {
    st.scanned = true;
    st.devices = [];
    if (showToast) toast(err.message, 'err');
  } finally {
    st.scanning = false;
    renderStorageDevices();
  }
  return st.devices;
}

function renderStorageDevices() {
  const box = $('#storageDevices');
  if (!box) return;
  const st = state.storage;
  if (!st.scanned && !st.devices.length && !st.scanning) { box.innerHTML = ''; return; }
  if (!st.devices.length && st.scanning) {
    box.innerHTML = `<div class="storage-empty card card-pad"><b>正在扫描外接存储设备…</b><span>正在检查已挂载的 U 盘和移动硬盘。</span></div>`;
    return;
  }
  if (!st.devices.length) {
    box.innerHTML = `<div class="storage-empty card card-pad"><b>未检测到外接存储设备</b><span>请插入 U 盘 / 移动硬盘后点击“扫描外接存储”。已安全弹出但仍连接着的设备，重新扫描后会出现“重新挂载”。</span><button class="btn btn-ghost btn-sm" data-action="storage-scan">重新扫描</button></div>`;
    return;
  }
  const mountedCount = st.devices.filter((device) => device.mounted !== false).length;
  const ejectedCount = st.devices.length - mountedCount;
  const summary = ejectedCount
    ? (mountedCount ? `${mountedCount} 个可用 · ${ejectedCount} 个已弹出` : `${ejectedCount} 个已安全弹出`)
    : `${mountedCount} 个设备`;
  const cards = st.devices.map((device) => {
    const isMounted = device.mounted !== false;
    const label = storageDeviceLabel(device);
    if (!isMounted) {
      const mounting = st.mounting.has(device.device || '');
      return `<div class="storage-device-card ejected">
        <span class="storage-device-icon">${ICONS.folder}</span>
        <div class="storage-device-main">
          <b>${esc(label)}</b>
          <small>${esc(device.device || '')}${device.filesystem ? ` · ${esc(device.filesystem)}` : ''}</small>
          <small>已安全弹出 · 尚未挂载${device.size ? ` · ${fmtSize(device.size)}` : ''}</small>
        </div>
        <div class="storage-device-btns">
          <button class="btn btn-primary btn-sm" data-action="storage-mount" data-device="${esc(device.device || '')}" ${mounting ? 'disabled' : ''}>${mounting ? '挂载中…' : '重新挂载'}</button>
        </div>
      </div>`;
    }
    const ejecting = st.ejecting.has(device.path);
    return `<div class="storage-device-card">
      <span class="storage-device-icon">${ICONS.folder}</span>
      <div class="storage-device-main">
        <b>${esc(label)}</b>
        <small>${esc(device.path)}</small>
        <small>剩余 ${fmtSize(device.free)} / 共 ${fmtSize(device.size)}</small>
      </div>
      <div class="storage-device-transfer" data-device-transfer="${esc(device.path)}" hidden></div>
      <div class="storage-device-btns">
        <button class="btn btn-primary btn-sm" data-action="storage-open" data-path="${esc(device.path)}">打开</button>
        <button class="btn btn-soft btn-sm" data-action="storage-export" data-path="${esc(device.path)}">复制到外接存储</button>
        ${device.can_eject ? `<button class="btn btn-safe btn-sm" data-action="storage-eject" data-path="${esc(device.path)}" ${ejecting ? 'disabled' : ''}>${ejecting ? '弹出中…' : '安全弹出'}</button>` : ''}
      </div>
    </div>`;
  }).join('');
  box.innerHTML = `<div class="storage-devices-head"><span>外接存储 · ${summary}</span><span class="spacer"></span><button class="btn btn-ghost btn-sm" data-action="storage-scan">${st.scanning ? '扫描中…' : '重新扫描'}</button></div>
    <div class="storage-device-list">${cards}</div>`;
  renderDeviceTransferPanels();
}

async function storageEject(path) {
  const st = state.storage;
  const device = st.devices.find((item) => item.path === path);
  if (!device) return;
  const label = device.label || device.name || path;
  const ok = await confirmDialog(
    '安全弹出存储设备？',
    `将先同步缓存，再安全卸载“${label}”。成功后设备会从列表消失，可以拔出；如果有传输任务或文件正在占用，会提示失败并保留设备。`,
    '安全弹出'
  );
  if (!ok) return;
  st.ejecting.add(path);
  renderStorageDevices();
  try {
    await api('/api/storage/eject', { method: 'POST', body: { path } });
    st.devices = st.devices.filter((item) => item.path !== path);
    const prefix = `${path}/`;
    const prefixWin = `${path}\\`;
    if (st.path === path || String(st.path).startsWith(prefix) || String(st.path).startsWith(prefixWin)) {
      st.path = '';
      st.entries = [];
      st.breadcrumbs = [];
      st.selected.clear();
      st.clipboard = null;
    }
    if ($('#storageBrowser')) closeModal();
    toast(`“${label}”已安全卸载。可拔出设备；若仍插着，重新扫描后点“重新挂载”即可恢复。`, 'ok', 5500);
  } catch (err) {
    toast(err.message, 'err', 5500);
  } finally {
    st.ejecting.delete(path);
    renderStorageDevices();
  }
}

async function storageMount(devicePath) {
  const st = state.storage;
  const device = st.devices.find((item) => item.device === devicePath && item.mounted === false);
  if (!device) return;
  const label = device.label || device.name || devicePath;
  st.mounting.add(devicePath);
  renderStorageDevices();
  try {
    const data = await api('/api/storage/mount', { method: 'POST', body: { device: devicePath } });
    if (Array.isArray(data.devices)) {
      st.devices = data.devices;
      st.scanned = true;
    } else {
      await storageScan(false);
    }
    toast(`“${label}”已重新挂载，可以继续使用。`, 'ok', 4000);
  } catch (err) {
    toast(err.message, 'err', 5500);
  } finally {
    st.mounting.delete(devicePath);
    renderStorageDevices();
  }
}

function storageSelectedPaths() {
  return [...state.storage.selected];
}

function storageBrowserHtml() {
  const st = state.storage;
  const device = st.devices.find((item) => st.path === item.path || String(st.path).startsWith(`${item.path}/`) || String(st.path).startsWith(`${item.path}\\`)) || st.devices[0];
  const crumbs = (st.breadcrumbs || []).map((crumb, index, list) => {
    const current = index === list.length - 1;
    return `${index ? '<span class="files-crumb-sep">/</span>' : ''}<button class="files-crumb ${current ? 'current' : ''}" data-action="storage-open" data-path="${esc(crumb.path)}">${esc(crumb.name)}</button>`;
  }).join('');
  const selected = st.selected.size;
  const clipboard = st.clipboard;
  const rows = (st.entries || []).map((entry) => `<div class="file-row storage-row ${st.selected.has(entry.path) ? 'selected' : ''}">
    <div class="file-check"><input type="checkbox" data-storage-select="${esc(entry.path)}" ${st.selected.has(entry.path) ? 'checked' : ''} aria-label="选择 ${esc(entry.name)}"></div>
    <div class="file-main"><span class="file-ic ${entry.kind}">${FILE_ICONS[entry.kind] || FILE_ICONS.other}</span><div style="min-width:0">
      <button class="file-name" data-action="${entry.is_dir ? 'storage-open' : 'storage-download'}" data-path="${esc(entry.path)}" title="${esc(entry.name)}">${esc(entry.name)}</button>
      <div class="file-sub">${entry.is_dir ? '文件夹' : (entry.ext || '文件')}${entry.writable === false ? ' · 只读' : ''}</div>
    </div></div>
    <div class="file-col file-col-kind">${entry.is_dir ? '文件夹' : fileLabel(entry.kind)}</div>
    <div class="file-size file-col-size">${entry.is_dir ? '—' : fmtSize(entry.size)}</div>
    <div class="file-col file-col-modified">${entry.modified ? relativeTime(entry.modified) : ''}</div>
    <div class="file-actions">
      ${entry.is_dir ? `<button class="file-mini" data-action="storage-open" data-path="${esc(entry.path)}">打开</button>` : ''}
      ${!entry.is_dir ? `<button class="file-mini" data-action="storage-download" data-path="${esc(entry.path)}">下载</button>` : ''}
      <button class="file-mini" data-action="storage-rename" data-path="${esc(entry.path)}" data-name="${esc(entry.name)}">改名</button>
      <button class="file-mini danger" data-action="storage-delete-one" data-path="${esc(entry.path)}">删除</button>
    </div>
  </div>`).join('');
  return `<div id="storageBrowser" class="storage-browser">
    <div class="modal-head"><div><div class="modal-title">${esc(device ? (device.label || device.name) : '外接存储')}</div><div class="modal-sub">${esc(st.path || '')}</div></div><button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button></div>
    <div class="modal-body storage-body">
      <div class="storage-toolbar">
        <div class="files-breadcrumbs">${crumbs}</div><span class="spacer"></span>
        <button class="btn btn-ghost btn-sm" data-action="storage-up">上一级</button>
        <button class="btn btn-ghost btn-sm" data-action="storage-refresh">刷新</button>
        <button class="btn btn-ghost btn-sm" data-action="storage-mkdir">新建文件夹</button>
        <button class="btn btn-ghost btn-sm" data-action="storage-copy" ${selected ? '' : 'disabled'}>复制</button>
        <button class="btn btn-ghost btn-sm" data-action="storage-cut" ${selected ? '' : 'disabled'}>剪切</button>
        <button class="btn btn-ghost btn-sm" data-action="storage-paste" ${clipboard && clipboard.paths.length ? '' : 'disabled'}>粘贴${clipboard && clipboard.paths.length ? `（${clipboard.paths.length}）` : ''}</button>
        <button class="btn btn-ghost btn-sm" data-action="storage-import">导入到音乐库</button>
        <button class="btn btn-danger btn-sm" data-action="storage-delete-selected" ${selected ? '' : 'disabled'}>删除选中</button>
      </div>
      <div class="storage-meta"><span>已选 ${selected} 项 · 当前 ${st.entries.length} 项</span><span>剩余 ${fmtSize(st.disk?.free || 0)} / 共 ${fmtSize(st.disk?.total || 0)}</span><span class="spacer"></span><input class="input files-search" id="storageSearch" value="${esc(st.q)}" placeholder="搜索当前文件夹"><select class="select files-select" id="storageSort"><option value="name" ${st.sort === 'name' ? 'selected' : ''}>名称</option><option value="modified" ${st.sort === 'modified' ? 'selected' : ''}>修改时间</option><option value="size" ${st.sort === 'size' ? 'selected' : ''}>大小</option><option value="type" ${st.sort === 'type' ? 'selected' : ''}>类型</option></select></div>
      <div class="storage-list">
        <div class="files-list-head"><div class="file-check"><input type="checkbox" id="storageSelectAll" ${st.entries.length && selected === st.entries.length ? 'checked' : ''} aria-label="全选"></div><div>名称</div><div class="file-col-kind">类型</div><div class="file-col-size">大小</div><div class="file-col-modified">修改时间</div><div style="text-align:right">操作</div></div>
        ${st.loading ? '<div class="storage-loading">正在读取存储设备…</div>' : (rows || '<div class="empty-note">这个文件夹是空的</div>')}
      </div>
    </div>
    <div class="modal-foot"><span class="modal-note">外接存储直接操作 U 盘文件；删除是永久删除，不进入应用回收站。复制/剪切后可进入目标文件夹点“粘贴”。</span><span class="spacer"></span><button class="btn btn-ghost" data-action="close-modal">关闭</button></div></div>`;
}

function renderStorageBrowser() {
  if (!$('#storageBrowser')) return;
  const scroll = $('.storage-body')?.scrollTop || 0;
  openModal(storageBrowserHtml(), { className: 'modal-xl' });
  const body = $('.storage-body');
  if (body) body.scrollTop = scroll;
}

async function loadStorageDir(path, { quiet = false } = {}) {
  const st = state.storage;
  if (!st.path && !path) path = st.devices[0]?.path || '';
  if (path !== undefined) st.path = path || st.path;
  const seq = ++st.seq;
  const keepSearch = document.activeElement && document.activeElement.id === 'storageSearch';
  st.loading = true;
  if (!keepSearch) renderStorageBrowser();
  try {
    const params = new URLSearchParams({ path: st.path || '', q: st.q || '', sort: st.sort || 'name' });
    const data = await api(`/api/storage/list?${params.toString()}`);
    if (seq !== st.seq) return;
    st.path = data.path || st.path;
    st.entries = data.entries || [];
    st.breadcrumbs = data.breadcrumbs || [];
    st.disk = data.disk || {};
    const existing = new Set(st.entries.map((item) => item.path));
    st.selected = new Set([...st.selected].filter((item) => existing.has(item)));
  } catch (err) {
    if (seq === st.seq && !quiet) toast(err.message, 'err');
  } finally {
    if (seq === st.seq) st.loading = false;
  }
  if ($('#storageBrowser')) renderStorageBrowser();
  if (keepSearch) {
    const input = $('#storageSearch');
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }
}

function openStorageBrowser(path) {
  const st = state.storage;
  st.path = path;
  st.q = '';
  st.selected = new Set();
  st.entries = [];
  st.disk = {};
  openModal(storageBrowserHtml(), { className: 'modal-xl' });
  return loadStorageDir(path);
}

async function storageDeletePaths(paths) {
  if (!paths.length) return;
  const ok = await confirmDialog('永久删除外接存储文件？', `将永久删除 ${paths.length} 项，不会进入应用回收站，无法恢复。`, '永久删除');
  if (!ok) {
    await reopenStorageBrowser();
    return;
  }
  try {
    await api('/api/storage/delete', { method: 'POST', body: { paths } });
    state.storage.selected.clear();
    toast('已永久删除', 'ok');
    await reopenStorageBrowser();
  } catch (err) { toast(err.message, 'err'); }
}

function reopenStorageBrowser() {
  if (!$('#storageBrowser')) openModal(storageBrowserHtml(), { className: 'modal-xl' });
  return loadStorageDir(state.storage.path, { quiet: true });
}

function storageSetClipboard(mode) {
  const st = state.storage;
  const paths = storageSelectedPaths();
  if (!paths.length) { toast('请先选择文件或文件夹', 'err'); return; }
  st.clipboard = { mode, paths };
  toast(mode === 'copy' ? `已复制 ${paths.length} 项，进入目标文件夹后粘贴` : `已剪切 ${paths.length} 项，进入目标文件夹后粘贴`, 'ok', 3000);
  renderStorageBrowser();
}

async function storagePaste() {
  const st = state.storage;
  const clip = st.clipboard;
  if (!clip || !clip.paths.length) return;
  const result = await startStorageTransfer({
    sources: clip.paths.map((path) => ({ scope: 'external', path })),
    dest_scope: 'external', dest_path: st.path, strategy: 'rename', mode: clip.mode,
  }, clip.mode === 'cut' ? '移动外接存储文件' : '复制外接存储文件');
  if (result) st.clipboard = null;
  renderStorageBrowser();
}

function storageNamePrompt(title, value, kind, path) {
  openModal(`<div class="modal-head"><div><div class="modal-title">${esc(title)}</div></div><button class="icon-btn modal-close" data-action="storage-name-cancel">${ICONS.close}</button></div>
    <div class="modal-body"><label class="field"><span>名称</span><input class="input" id="storageNameInput" value="${esc(value || '')}" autofocus></label></div>
    <div class="modal-foot"><span class="spacer"></span><button class="btn btn-ghost" data-action="storage-name-cancel">取消</button><button class="btn btn-primary" data-action="storage-name-submit" data-kind="${esc(kind)}" data-path="${esc(path || '')}">保存</button></div>`);
  setTimeout(() => { const input = $('#storageNameInput'); if (input) { input.focus(); input.select(); } }, 30);
}

async function storageNameSubmit(kind, path) {
  const name = ($('#storageNameInput')?.value || '').trim();
  if (!name) { toast('请输入名称', 'err'); return; }
  try {
    if (kind === 'mkdir') await api('/api/storage/mkdir', { method: 'POST', body: { path: state.storage.path, name } });
    else await api('/api/storage/rename', { method: 'POST', body: { path, name } });
    closeModal();
    await reopenStorageBrowser();
  } catch (err) { toast(err.message, 'err'); }
}

async function storageImportModal() {
  const st = state.storage;
  const selected = storageSelectedPaths();
  try {
    const dirs = (await api('/api/files/dirs')).dirs || [];
    state.dirChoices = dirs;
    const options = dirOptionsHtml('', '音乐库根目录');
    openModal(`<div class="modal-head"><div><div class="modal-title">导入到音乐库</div><div class="modal-sub">把外接存储里的音乐整理到当前曲库</div></div><button class="icon-btn modal-close" data-action="storage-import-cancel">${ICONS.close}</button></div>
      <div class="modal-body storage-transfer-modal">
        <label class="field"><span>导入来源</span><select class="select" id="storageImportSource"><option value="current" ${selected.length ? '' : 'selected'}>当前文件夹（${esc(st.path.split(/[\\/]/).pop() || st.path)}）</option>${selected.length ? `<option value="selected" selected>已选择的 ${selected.length} 项</option>` : ''}</select></label>
        <label class="checkline"><input type="checkbox" id="storageImportAutoClassify" checked> 按歌曲标签自动分类到音乐库</label>
        <div id="storageImportClassifyOptions">
          <label class="field"><span>分类方式</span><select class="select" id="storageImportClassifyMode">
            <option value="artist_album">歌手 / 专辑（推荐）</option>
            <option value="artist">按歌手</option>
            <option value="album">按专辑</option>
            <option value="genre">按流派</option>
            <option value="year">按年份</option>
          </select></label>
          <label class="checkline"><input type="checkbox" id="storageImportOnlyExisting" checked> 只放入已有文件夹，缺失时进入「其他」</label>
        </div>
        <div id="storageImportLegacyOptions" style="display:none">
          <label class="field"><span>放入音乐库文件夹</span><select class="select" id="storageImportDest">${options}</select></label>
          <label class="checkline"><input type="checkbox" id="storageImportAudioOnly"> 只导入音频、歌词和封面，忽略其他文件</label>
        </div>
        <label class="field"><span>遇到已有歌曲</span><select class="select" id="storageImportStrategy"><option value="skip">自动跳过已有歌曲（推荐）</option><option value="rename">保留两份，自动改名</option><option value="overwrite">覆盖已有文件</option></select></label>
        <p class="modal-note" style="margin-top:12px">自动分类会从音乐库根目录按歌手 / 专辑整理，不再复制原来的文件夹结构；已有同名同大小，或同歌手 / 同专辑 / 同名的歌曲会自动跳过。导入完成后会自动扫描曲库。</p>
      </div>
      <div class="modal-foot"><span class="spacer"></span><button class="btn btn-ghost" data-action="storage-import-cancel">取消</button><button class="btn btn-primary" data-action="storage-import-submit">开始导入</button></div>`, { wide: false });
  } catch (err) { toast(err.message, 'err'); }
}

function updateStorageImportOptions() {
  const auto = $('#storageImportAutoClassify');
  if (!auto) return;
  const classify = $('#storageImportClassifyOptions');
  const legacy = $('#storageImportLegacyOptions');
  if (classify) classify.style.display = auto.checked ? '' : 'none';
  if (legacy) legacy.style.display = auto.checked ? 'none' : '';
}

async function storageImportSubmit() {
  const st = state.storage;
  const selected = storageSelectedPaths();
  const mode = $('#storageImportSource')?.value || 'current';
  const autoClassify = Boolean($('#storageImportAutoClassify')?.checked);
  const classifyMode = $('#storageImportClassifyMode')?.value || 'artist_album';
  const onlyExisting = Boolean($('#storageImportOnlyExisting')?.checked);
  const dest = autoClassify ? '' : ($('#storageImportDest')?.value || '');
  const strategy = $('#storageImportStrategy')?.value || 'skip';
  const audioOnly = autoClassify ? false : Boolean($('#storageImportAudioOnly')?.checked);
  const sources = mode === 'selected' && selected.length ? selected.map((path) => ({ scope: 'external', path })) : [{ scope: 'external', path: st.path }];
  const result = await startStorageTransfer({
    sources,
    dest_scope: 'local',
    dest_path: dest,
    strategy,
    mode: 'copy',
    audio_only: audioOnly,
    auto_classify: autoClassify,
    classify_mode: classifyMode,
    only_existing: onlyExisting,
  }, '导入音频到音乐库');
  if (result) closeModal();
}

function storageDeviceLabel(device) {
  return device.label || device.name || device.path || '外接存储';
}

function storageRelativeTarget(devicePath, targetPath) {
  if (!targetPath || targetPath === devicePath) return '设备根目录';
  const base = String(devicePath).replace(/[\\/]+$/, '');
  const separator = String(targetPath).startsWith(`${base}\\`) ? '\\' : '/';
  const prefix = `${base}${separator}`;
  if (String(targetPath).startsWith(prefix)) return String(targetPath).slice(prefix.length) || '设备根目录';
  return String(targetPath);
}

function storageDefaultTarget(devicePath) {
  return `${String(devicePath).replace(/[\\/]+$/, '')}/音乐`;
}

async function storageExportModal(devicePath = '') {
  const devices = (state.storage.devices || []).filter((item) => item.mounted !== false);
  if (!devices.length) {
    toast('没有已挂载的外接存储设备，请先重新挂载或插入设备', 'err');
    return;
  }
  await loadDirChoices();
  const selected = fileSelectedPaths();
  const device = devices.find((item) => item.path === devicePath) || devices[0];
  state.storageExportDraft = {
    sourceMode: selected.length ? 'selected' : 'current',
    localFolder: '',
    devicePath: device.path,
    targetPath: storageDefaultTarget(device.path),
    strategy: 'skip',
    audioOnly: false,
  };
  renderStorageExportModal();
}

function renderStorageExportModal() {
  const draft = state.storageExportDraft;
  if (!draft) return;
  const devices = (state.storage.devices || []).filter((item) => item.mounted !== false);
  if (!devices.length) { state.storageExportDraft = null; closeModal(); return; }
  let device = devices.find((item) => item.path === draft.devicePath);
  if (!device) {
    device = devices[0];
    draft.devicePath = device.path;
    draft.targetPath = storageDefaultTarget(device.path);
  }
  const selected = fileSelectedPaths();
  if (draft.sourceMode === 'selected' && !selected.length) draft.sourceMode = 'current';
  const options = devices.map((item) => `<option value="${esc(item.path)}" ${item.path === draft.devicePath ? 'selected' : ''}>${esc(storageDeviceLabel(item))}（剩余 ${fmtSize(item.free)}）</option>`).join('');
  const folderOptions = dirOptionsHtml(draft.localFolder || '', '音乐库根目录');
  const sourceHint = storageExportSourceHintText(draft);
  openModal(`<div class="modal-head"><div><div class="modal-title">复制到外接存储</div><div class="modal-sub">从本地音乐目录复制到 U 盘 / 移动硬盘</div></div><button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button></div>
    <div class="modal-body storage-transfer-modal storage-export-modal">
      <label class="field"><span>复制范围</span><select class="select" id="storageExportSource"><option value="whole" ${draft.sourceMode === 'whole' ? 'selected' : ''}>整个音乐库</option><option value="current" ${draft.sourceMode === 'current' ? 'selected' : ''}>当前文件夹</option><option value="selected" ${draft.sourceMode === 'selected' ? 'selected' : ''} ${selected.length ? '' : 'disabled'}>已选择的 ${selected.length} 项${selected.length ? '' : '（请先在文件列表勾选）'}</option><option value="folder" ${draft.sourceMode === 'folder' ? 'selected' : ''}>选择音乐库文件夹…</option></select></label>
      <label class="field" id="storageExportLocalFolderWrap" style="${draft.sourceMode === 'folder' ? '' : 'display:none'}"><span>选择音乐库文件夹</span><select class="select" id="storageExportLocalFolder">${folderOptions}</select></label>
      <p class="modal-note storage-source-hint" id="storageExportSourceHint">${esc(sourceHint)}</p>
      <label class="field"><span>目标设备</span><select class="select" id="storageExportDevice">${options}</select></label>
      <label class="field"><span>目标文件夹</span>
        <div class="storage-target-field">
          <div class="storage-target-path" id="storageExportTargetLabel" title="${esc(draft.targetPath)}">${esc(storageRelativeTarget(draft.devicePath, draft.targetPath))}</div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="storage-export-pick">选择文件夹</button>
        </div>
      </label>
      <p class="modal-note storage-target-note">默认“音乐”不存在会自动创建；也可以选择现有目录或新建文件夹。</p>
      <label class="field"><span>遇到重复内容</span><select class="select" id="storageExportStrategy"><option value="skip" ${draft.strategy === 'skip' ? 'selected' : ''}>智能跳过重复歌曲（推荐）</option><option value="rename" ${draft.strategy === 'rename' ? 'selected' : ''}>保留两份，自动改名</option><option value="overwrite" ${draft.strategy === 'overwrite' ? 'selected' : ''}>覆盖已有文件</option></select></label>
      <label class="checkline" style="margin-top:10px"><input type="checkbox" id="storageExportAudioOnly" ${draft.audioOnly ? 'checked' : ''}> 只复制音频、歌词和封面，忽略其他文件</label>
      <p class="modal-note" style="margin-top:12px">文件夹会保留目录结构；复制期间可以继续使用其他页面。</p>
    </div>
    <div class="modal-foot"><span class="spacer"></span><button class="btn btn-ghost" data-action="close-modal">取消</button><button class="btn btn-primary" data-action="storage-export-submit">开始复制</button></div>`, { className: 'modal-export' });
}

function storageExportSourceHintText(draft) {
  if (!draft) return '';
  if (draft.sourceMode === 'folder') return '将复制所选音乐库文件夹及其全部内容。单首歌或多个文件可先在文件列表勾选，再选择“已选择的项目”。';
  if (draft.sourceMode === 'whole') return '将复制整个音乐库中的全部内容。单首歌或多个文件可先在文件列表勾选，再选择“已选择的项目”。';
  if (draft.sourceMode === 'current') return '将复制当前文件夹及其全部内容。单首歌或多个文件可先在文件列表勾选，再选择“已选择的项目”。';
  const selected = fileSelectedPaths();
  if (!selected.length) return '还没有勾选文件，请先关闭弹窗，在文件列表勾选要复制的项目。';
  const names = selected.map((path) => String(path).split(/[\\/]/).pop() || path);
  return `已勾选 ${selected.length} 项：${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}。`;
}

function storageReadExportForm() {
  const draft = state.storageExportDraft;
  if (!draft) return null;
  const source = $('#storageExportSource')?.value;
  if (source) draft.sourceMode = source;
  const device = $('#storageExportDevice')?.value;
  if (device) draft.devicePath = device;
  const folder = $('#storageExportLocalFolder');
  if (folder) draft.localFolder = folder.value || '';
  const strategy = $('#storageExportStrategy')?.value;
  if (strategy) draft.strategy = strategy;
  draft.audioOnly = Boolean($('#storageExportAudioOnly')?.checked);
  return draft;
}

async function storagePickTargetOpen() {
  const draft = storageReadExportForm();
  if (!draft) return;
  const device = (state.storage.devices || []).find((item) => item.path === draft.devicePath && item.mounted !== false);
  if (!device) { toast('目标设备已不在扫描结果中', 'err'); return; }
  await openStorageFolderPicker(device, 'export');
}

async function openStorageFolderPicker(device, returnTo = 'export') {
  state.storage.picker = {
    devicePath: device.path,
    deviceLabel: storageDeviceLabel(device),
    returnTo,
    path: device.path,
    breadcrumbs: [],
    entries: [],
    loading: true,
    seq: 0,
  };
  renderStoragePicker();
  await loadStoragePickerDir(device.path);
}

function storagePickerHtml() {
  const picker = state.storage.picker;
  if (!picker) return '';
  const crumbs = (picker.breadcrumbs || []).map((crumb, index, list) => {
    const current = index === list.length - 1;
    return `${index ? '<span class="files-crumb-sep">/</span>' : ''}<button class="files-crumb ${current ? 'current' : ''}" data-action="storage-picker-open" data-path="${esc(crumb.path)}">${esc(crumb.name)}</button>`;
  }).join('');
  const rows = (picker.entries || []).filter((entry) => entry.is_dir).map((entry) => `<button class="storage-picker-row" data-action="storage-picker-open" data-path="${esc(entry.path)}">
    <span class="file-ic folder">${FILE_ICONS.folder}</span>
    <span class="storage-picker-name">${esc(entry.name)}</span>
    <span class="storage-picker-go">进入 ›</span>
  </button>`).join('');
  return `<div class="storage-picker">
    <div class="modal-head"><div><div class="modal-title">选择目标文件夹</div><div class="modal-sub">${esc(picker.deviceLabel)} · ${esc(picker.path)}</div></div><button class="icon-btn modal-close" data-action="storage-picker-cancel">${ICONS.close}</button></div>
    <div class="modal-body storage-picker-body">
      <div class="storage-toolbar">
        <div class="files-breadcrumbs">${crumbs}</div><span class="spacer"></span>
        <button class="btn btn-ghost btn-sm" data-action="storage-picker-up" ${(picker.breadcrumbs || []).length > 1 ? '' : 'disabled'}>上一级</button>
        <button class="btn btn-ghost btn-sm" data-action="storage-picker-refresh">刷新</button>
      </div>
      ${picker.loading ? '' : `<div class="storage-picker-new">
        <input class="input" id="storagePickerName" placeholder="新建文件夹名称">
        <button class="btn btn-primary btn-sm" data-action="storage-picker-mkdir">新建并进入</button>
      </div>`}
      <div class="storage-picker-list">
        ${picker.loading ? '<div class="storage-loading">正在读取文件夹…</div>' : (rows || '<div class="empty-note">这里没有子文件夹，可以直接选择当前文件夹。</div>')}
      </div>
      <p class="modal-note">进入要写入的位置后，点击“选择当前文件夹”。</p>
    </div>
    <div class="modal-foot"><span class="spacer"></span><button class="btn btn-ghost" data-action="storage-picker-cancel">取消</button><button class="btn btn-primary" data-action="storage-picker-choose">选择当前文件夹</button></div>
  </div>`;
}

function renderStoragePicker() {
  if (!state.storage.picker) return;
  openModal(storagePickerHtml(), { className: 'modal-picker' });
}

async function loadStoragePickerDir(path, { quiet = false } = {}) {
  const picker = state.storage.picker;
  if (!picker) return;
  if (path !== undefined) picker.path = path || picker.path;
  const seq = ++picker.seq;
  picker.loading = true;
  renderStoragePicker();
  try {
    const params = new URLSearchParams({ path: picker.path || '', q: '', sort: 'name' });
    const data = await api(`/api/storage/list?${params.toString()}`);
    if (seq !== picker.seq) return;
    picker.path = data.path || picker.path;
    picker.breadcrumbs = data.breadcrumbs || [];
    picker.entries = data.entries || [];
  } catch (err) {
    if (seq === picker.seq && !quiet) toast(err.message, 'err');
  } finally {
    if (seq === picker.seq) picker.loading = false;
  }
  if (seq === picker.seq) renderStoragePicker();
}

async function storagePickerMkdir() {
  const picker = state.storage.picker;
  if (!picker) return;
  const input = $('#storagePickerName');
  const name = (input?.value || '').trim();
  if (!name) { toast('请输入新建文件夹名称', 'err'); if (input) input.focus(); return; }
  try {
    const created = await api('/api/storage/mkdir', { method: 'POST', body: { path: picker.path, name } });
    toast(`已新建文件夹“${created.name}”`, 'ok', 2600);
    await loadStoragePickerDir(created.path);
  } catch (err) {
    toast(err.message, 'err');
  }
}

function storagePickerChoose() {
  const picker = state.storage.picker;
  if (!picker) return;
  state.storage.picker = null;
  if (picker.returnTo === 'file-transfer') {
    if (!state.files.transferDraft) { closeModal(); return; }
    state.files.transferDraft.destType = 'external';
    state.files.transferDraft.targetPath = picker.path;
    renderFileTransferModal();
    return;
  }
  if (!state.storageExportDraft) { closeModal(); return; }
  state.storageExportDraft.targetPath = picker.path;
  renderStorageExportModal();
}

function storagePickerCancel() {
  const returnTo = state.storage.picker?.returnTo || 'export';
  state.storage.picker = null;
  if (returnTo === 'file-transfer' && state.files.transferDraft) {
    renderFileTransferModal();
    return;
  }
  if (state.storageExportDraft) renderStorageExportModal();
  else closeModal();
}

function storagePickerUp() {
  const picker = state.storage.picker;
  if (!picker) return;
  const crumbs = picker.breadcrumbs || [];
  if (crumbs.length > 1) loadStoragePickerDir(crumbs[crumbs.length - 2].path);
}

async function storageExportSubmit() {
  const draft = storageReadExportForm();
  if (!draft) return;
  const sourceMode = draft.sourceMode || 'whole';
  let paths;
  if (sourceMode === 'selected') paths = fileSelectedPaths();
  else if (sourceMode === 'current') paths = [state.files.path || ''];
  else if (sourceMode === 'folder') paths = [draft.localFolder || ''];
  else paths = [''];
  if (!paths.length) { toast('没有可复制的文件，请先在文件列表勾选', 'err'); return; }
  const result = await startStorageTransfer({
    sources: paths.map((path) => ({ scope: 'local', path })),
    dest_scope: 'external',
    dest_path: draft.targetPath,
    strategy: draft.strategy || 'skip',
    mode: 'copy',
    audio_only: Boolean(draft.audioOnly),
  }, '复制到外接存储');
  if (result) {
    closeModal();
    state.storageExportDraft = null;
  }
}

function fmtEta(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) <= 0) return '计算中…';
  const total = Math.round(Number(seconds));
  return total >= 60 ? `${Math.floor(total / 60)} 分 ${total % 60} 秒` : `${total} 秒`;
}

function transferIsActive(item) {
  return Boolean(item) && ['queued', 'running', 'starting'].includes(item.status);
}

function scheduleTransferPoll(id, delay = 250) {
  if (!id || state.transferTimers.has(id)) return;
  const timer = setTimeout(() => {
    state.transferTimers.delete(id);
    pollStorageTransfer(id);
  }, delay);
  state.transferTimers.set(id, timer);
}

function pathWithinRoot(path, root) {
  const target = String(path || '').replace(/[\\/]+$/, '').toLowerCase();
  const base = String(root || '').replace(/[\\/]+$/, '').toLowerCase();
  if (!target || !base) return false;
  return target === base || target.startsWith(`${base}\\`) || target.startsWith(`${base}/`);
}

function primaryActiveTransfer() {
  const active = state.transfers.filter(transferIsActive);
  return active.find((item) => item.status === 'running' || item.status === 'starting') || active[0] || null;
}

function transferMetrics(item) {
  const p = item.progress || item;
  const active = transferIsActive(item);
  const cancelling = Boolean(item.cancelling) && active;
  const doneBytes = Number(p.done_bytes ?? item.done_bytes ?? 0) || 0;
  const totalBytes = Number(p.total_bytes ?? item.total_bytes ?? 0) || 0;
  const doneFiles = Number(p.done_files ?? item.done_files ?? 0) || 0;
  const totalFiles = Number(p.total_files ?? item.total_files ?? 0) || 0;
  const percent = Number(p.percent ?? item.percent ?? (item.status === 'done' ? 100 : 0)) || 0;
  const speed = Number(p.speed ?? item.speed ?? 0) || 0;
  const eta = Number(p.eta ?? item.eta ?? 0) || 0;
  const remainFiles = Math.max(0, totalFiles - doneFiles);
  const remainBytes = Math.max(0, totalBytes - doneBytes);
  const current = p.current || item.current || '';
  let status = '处理中';
  if (cancelling) status = '正在终止…';
  else if (item.status === 'queued') status = '排队中';
  else if (item.status === 'starting') status = '准备中';
  else if (item.status === 'done_with_errors') status = '完成（有失败）';
  else if (item.status === 'done') status = '已完成';
  else if (item.status === 'error') status = '失败';
  else if (item.status === 'cancelled') status = '已取消';
  else if (active) status = '正在传输';
  const tone = cancelling ? 'warning'
    : item.status === 'error' ? 'error'
    : (item.status === 'done' || item.status === 'done_with_errors') ? 'done'
    : active ? 'running' : 'muted';
  return { p, active, cancelling, doneBytes, totalBytes, doneFiles, totalFiles, percent, speed, eta, remainFiles, remainBytes, current, status, tone };
}

function transferCardHtml(item, { queued = 0, targetDisplay = '' } = {}) {
  const m = transferMetrics(item);
  const dest = item.dest || {};
  const skipped = Number(item.skipped || 0) || 0;
  const errors = Array.isArray(item.errors) ? item.errors.length : 0;
  const etaText = m.active
    ? (item.status === 'queued' ? '等待中' : (m.cancelling ? '正在终止' : `约 ${fmtEta(m.eta)}`))
    : '';
  const target = targetDisplay || (dest.path || '');
  const currentText = m.active && m.current ? `当前：${m.current}` : '';
  return `<div class="transfer-card inline${m.active ? ' active' : ''}">
    <div class="transfer-head">
      <span class="transfer-dot${m.active ? ' live' : ''}"></span>
      <b class="transfer-title">${esc(item.label || '文件传输')}</b>
      <span class="transfer-state ${m.tone}">${esc(m.status)}</span>
      ${queued ? `<span class="transfer-queued">另有 ${queued} 项排队</span>` : ''}
      ${skipped ? `<span class="transfer-skipped">跳过 ${skipped} 项</span>` : ''}
      <span class="transfer-head-spacer"></span>
      <span class="transfer-percent">${m.percent.toFixed(0)}%</span>
      ${m.active ? `<button class="transfer-cancel btn btn-danger btn-sm" data-action="transfer-cancel" data-id="${esc(item.id)}" ${m.cancelling ? 'disabled' : ''}>${m.cancelling ? '终止中…' : '终止'}</button>` : ''}
    </div>
    <div class="transfer-bar"><i style="width:${Math.min(100, Math.max(0, m.percent))}%"></i></div>
    <div class="transfer-inline-stats">
      <span>已传 <b>${fmtSize(m.doneBytes)}</b> / ${fmtSize(m.totalBytes)}</span>
      <span>文件 <b>${m.doneFiles}/${m.totalFiles}</b> · 剩 ${m.remainFiles} 个</span>
      <span>速度 <b>${fmtSize(m.speed)}/s</b></span>
      <span>剩余 <b>${fmtSize(m.remainBytes)}</b>${etaText ? ` · ${etaText}` : ''}</span>
    </div>
    <div class="transfer-inline-foot">
      ${currentText ? `<span class="transfer-inline-current" title="${esc(m.current)}">${esc(currentText)}</span>` : '<span class="transfer-inline-current"></span>'}
      ${target ? `<span class="transfer-inline-target" title="${esc(dest.path || '')}">目标：${esc(target)}</span>` : ''}
    </div>
    ${errors ? `<div class="transfer-errors">失败 ${errors} 项</div>` : ''}
  </div>`;
}

function ensureTransferDevicesVisible() {
  if (state.route !== 'files') return;
  const primary = primaryActiveTransfer();
  if (primary && primary.dest?.scope === 'external' && !state.storage.scanned && !state.storage.scanning) {
    storageScan(false).catch(() => {});
  }
}

function renderDeviceTransferPanels() {
  const panels = $$('.storage-device-transfer');
  if (!panels.length) return;
  const primary = primaryActiveTransfer();
  const activeCount = state.transfers.filter(transferIsActive).length;
  const queued = primary ? Math.max(0, activeCount - 1) : 0;
  for (const panel of panels) {
    const devicePath = panel.dataset.deviceTransfer || '';
    if (primary && primary.dest?.scope === 'external' && pathWithinRoot(primary.dest?.path || '', devicePath)) {
      const relative = storageRelativeTarget(devicePath, primary.dest?.path || '');
      const targetDisplay = relative === '设备根目录' ? '外接存储' : `外接存储 / ${relative}`;
      panel.hidden = false;
      panel.innerHTML = transferCardHtml(primary, { queued, targetDisplay });
    } else {
      panel.hidden = true;
      panel.innerHTML = '';
    }
  }
}

function renderFilesTransferSummary() {
  const box = $('#filesRootTransfer');
  if (!box) return;
  const primary = primaryActiveTransfer();
  const activeCount = state.transfers.filter(transferIsActive).length;
  const queued = primary ? Math.max(0, activeCount - 1) : 0;
  if (!primary || primary.dest?.scope !== 'local') {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  let targetDisplay = '音乐库';
  const root = state.files.root || state.overview?.music_dir || '';
  if (root && primary.dest?.path) {
    const relative = storageRelativeTarget(root, primary.dest.path);
    targetDisplay = relative === '设备根目录' ? '音乐库' : `音乐库 / ${relative}`;
  }
  box.hidden = false;
  box.innerHTML = transferCardHtml(primary, { queued, targetDisplay });
}

function renderTransferPanels() {
  ensureTransferDevicesVisible();
  renderFilesTransferSummary();
  renderDeviceTransferPanels();
}

function scheduleTransferDismiss(id, delay) {
  if (!id || state.transferDismissTimers.has(id)) return;
  const timer = setTimeout(() => {
    state.transferDismissTimers.delete(id);
    const index = state.transfers.findIndex((item) => item.id === id);
    if (index >= 0) {
      state.transfers.splice(index, 1);
      renderTransferPanels();
    }
  }, delay);
  state.transferDismissTimers.set(id, timer);
}

async function pollStorageTransfer(id) {
  if (!id) return;
  try {
    const data = await api(`/api/storage/transfer/${encodeURIComponent(id)}`);
    const record = data.transfer;
    const index = state.transfers.findIndex((item) => item.id === id);
    const existing = index >= 0 ? state.transfers[index] : null;
    const label = record.label || (existing && existing.label) || '文件传输';
    const merged = { ...(existing || {}), ...record, label };
    if (index >= 0) state.transfers[index] = merged; else state.transfers.unshift(merged);
    renderTransferPanels();
    if (transferIsActive(merged)) {
      scheduleTransferPoll(id, 700);
    } else {
      state.transferTimers.delete(id);
      delete merged.cancelling;
      scheduleTransferDismiss(id, merged.status === 'error' ? 9000 : (merged.status === 'done_with_errors' ? 8000 : 4500));
      if (merged.status === 'done') {
        toast(`${label}已完成`, 'ok', 3200);
      } else if (merged.status === 'cancelled') {
        toast(`${label}已终止，已完成的文件会保留`, 'ok', 3600);
      } else if (merged.status === 'done_with_errors') {
        toast(`${label}已完成，${merged.errors?.length || 0} 项失败`, 'err', 4500);
      } else if (merged.status === 'error') {
        toast(`${label}失败，请查看任务提示`, 'err', 4500);
      }
      if (merged.dest?.scope === 'local' || merged.mode === 'move') {
        loadOverview().catch(() => {});
        if (state.route === 'files') loadFiles().catch(() => {});
        if (state.route === 'library') loadLibrary().catch(() => {});
      }
      if ($('#storageBrowser')) loadStorageDir(state.storage.path, { quiet: true }).catch(() => {});
    }
  } catch (err) {
    state.transferTimers.delete(id);
    const index = state.transfers.findIndex((item) => item.id === id);
    if (index >= 0) {
      state.transfers[index].status = 'error';
      delete state.transfers[index].cancelling;
    }
    renderTransferPanels();
    scheduleTransferDismiss(id, 9000);
  }
}

async function hydrateStorageTransfers() {
  let data;
  try {
    data = await api('/api/storage/transfers');
  } catch (err) {
    return;
  }
  const items = Array.isArray(data.items) ? data.items : [];
  const active = items.filter(transferIsActive);
  // 只恢复仍在排队/进行的任务；已完成、已取消的记录不在刷新后重复弹出。
  for (const record of active) {
    if (!record || !record.id) continue;
    const index = state.transfers.findIndex((item) => item.id === record.id);
    const existing = index >= 0 ? state.transfers[index] : null;
    const label = record.label || (existing && existing.label) || '文件传输';
    const merged = { ...(existing || {}), ...record, label };
    if (existing && existing.cancelling) merged.cancelling = true;
    else delete merged.cancelling;
    if (index >= 0) state.transfers[index] = merged; else state.transfers.unshift(merged);
    scheduleTransferPoll(record.id, 120);
  }
  if (state.transfers.length > 20) state.transfers.length = 20;
  renderTransferPanels();
}

async function cancelStorageTransfer(id) {
  if (!id) return;
  const item = state.transfers.find((entry) => entry.id === id);
  if (!transferIsActive(item)) return;
  const ok = await confirmDialog(
    '终止传输？',
    '终止后已经完成复制的文件会保留，未完成的临时文件会自动清理。',
    '终止'
  );
  if (!ok) return;
  item.cancelling = true;
  renderTransferPanels();
  try {
    await api(`/api/storage/transfer/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} });
    toast('正在终止传输…', 'ok', 2200);
    scheduleTransferPoll(id, 120);
  } catch (err) {
    item.cancelling = false;
    renderTransferPanels();
    toast(err.message, 'err');
  }
}

async function startStorageTransfer(payload, label) {
  try {
    const data = await api('/api/storage/transfer', { method: 'POST', body: { ...payload, label: label || '' } });
    if (!data.transfer_id) {
      toast(`没有需要传输的文件${data.plan?.skipped ? `，已跳过 ${data.plan.skipped} 项重复/其他文件` : ''}`, 'ok', 5000);
      return data;
    }
    state.transfers.unshift({ id: data.transfer_id, label: label || '文件传输', status: 'queued', dest: payload.dest_scope ? { scope: payload.dest_scope, path: payload.dest_path } : undefined, mode: payload.mode || 'copy', progress: { percent: 0, done_bytes: 0, total_bytes: data.plan?.bytes || 0, done_files: 0, total_files: data.plan?.files || 0, speed: 0, eta: 0, current: '' }, skipped: data.plan?.skipped || 0 });
    if (state.transfers.length > 20) state.transfers.length = 20;
    renderTransferPanels();
    toast(`已开始：${label || '文件传输'}（跳过重复 ${data.plan?.skipped || 0} 项）`, 'ok', 4000);
    scheduleTransferPoll(data.transfer_id, 250);
    return data;
  } catch (err) {
    toast(err.message, 'err');
    return null;
  }
}

async function fileOpen(path) {
  state.files.path = path || '';
  state.files.selected.clear();
  state.files.q = '';
  await loadFiles();
}

async function fileRefresh() {
  await loadFiles();
  toast('已刷新', 'ok', 1200);
}

function fileAskName(title, value, action) {
  openModal(`
    <div class="modal-head"><div><div class="modal-title">${esc(title)}</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
    <div class="modal-body">
      <label class="field"><span>名称</span><input class="input" id="fileNameInput" value="${esc(value || '')}" autofocus></label>
    </div>
    <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">取消</button><button class="btn btn-primary" data-action="${action}">确定</button></div>`);
}

async function fileMkdir() {
  fileAskName('新建文件夹', '', 'file-mkdir-submit');
}

async function fileRenamePrompt(path, name) {
  state.files.renamePath = path;
  fileAskName('重命名', name, 'file-rename-submit');
}

async function fileMkdirSubmit() {
  const name = ($('#fileNameInput')?.value || '').trim();
  if (!name) { toast('请输入文件夹名称', 'err'); return; }
  try {
    await api('/api/files/mkdir', { method: 'POST', body: { path: state.files.path, name } });
    closeModal(); toast('文件夹已创建', 'ok'); await loadFiles();
  } catch (err) { toast(err.message, 'err'); }
}

async function fileRenameSubmit() {
  const name = ($('#fileNameInput')?.value || '').trim();
  if (!name) { toast('请输入新名称', 'err'); return; }
  try {
    await api('/api/files/rename', { method: 'POST', body: { path: state.files.renamePath, name } });
    closeModal(); toast('已重命名', 'ok'); await loadFiles(); loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

async function fileDelete(paths) {
  if (!paths || !paths.length) return;
  const ok = await confirmDialog('删除到回收站？', `将移动 ${paths.length} 项到应用回收站，可在历史里撤销。`, '删除');
  if (!ok) return;
  try {
    await api('/api/files/delete', { method: 'POST', body: { paths } });
    state.files.selected.clear();
    toast('已移入回收站', 'ok'); await loadFiles(); loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

async function fileTransfer(copy) {
  const paths = fileSelectedPaths();
  if (!paths.length) { toast('请先选择文件', 'err'); return; }
  try {
    const data = await api('/api/files/dirs');
    state.files.dirs = data.dirs || [];
  } catch (err) { toast(err.message, 'err'); return; }
  const devices = await storageScan(false);
  const mounted = (devices || []).filter((item) => item.mounted !== false);
  const first = mounted[0];
  state.files.transferDraft = {
    copy: Boolean(copy),
    destType: 'local',
    destDir: state.files.path || '',
    devicePath: first ? first.path : '',
    targetPath: first ? storageDefaultTarget(first.path) : '',
    strategy: 'rename',
  };
  renderFileTransferModal();
}

function renderFileTransferModal() {
  const draft = state.files.transferDraft;
  if (!draft) return;
  const paths = fileSelectedPaths();
  if (!paths.length) {
    state.files.transferDraft = null;
    closeModal();
    toast('请先在文件列表勾选要处理的文件', 'err');
    return;
  }
  const copy = Boolean(draft.copy);
  const mounted = (state.storage.devices || []).filter((item) => item.mounted !== false);
  let device = mounted.find((item) => item.path === draft.devicePath);
  if (!device && mounted.length) {
    device = mounted[0];
    draft.devicePath = device.path;
    draft.targetPath = storageDefaultTarget(device.path);
  }
  if (!device) draft.destType = 'local';
  const canExternal = mounted.length > 0;
  const localOptions = (state.files.dirs || []).map((item) => `<option value="${esc(item.path)}" ${item.path === draft.destDir ? 'selected' : ''}>${esc(item.name)}</option>`).join('');
  const deviceOptions = mounted.map((item) => `<option value="${esc(item.path)}" ${item.path === draft.devicePath ? 'selected' : ''}>${esc(storageDeviceLabel(item))}（剩余 ${fmtSize(item.free)}）</option>`).join('');
  const targetLabel = device ? storageRelativeTarget(draft.devicePath, draft.targetPath) : '';
  openModal(`
    <div class="modal-head"><div><div class="modal-title">${copy ? '复制到' : '移动到'}</div><div class="modal-sub">${paths.length} 项</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
    <div class="modal-body storage-transfer-modal file-transfer-modal">
      <label class="field"><span>目标位置</span>
        <select class="select" id="fileDestType">
          <option value="local" ${draft.destType === 'local' ? 'selected' : ''}>音乐库文件夹</option>
          <option value="external" ${draft.destType === 'external' ? 'selected' : ''} ${canExternal ? '' : 'disabled'}>外接存储${canExternal ? '' : '（没有已挂载设备）'}</option>
        </select>
      </label>
      <div id="fileDestLocalWrap" style="${draft.destType === 'local' ? '' : 'display:none'}">
        <label class="field"><span>音乐库文件夹</span><select class="select" id="fileDest">${localOptions}</select></label>
        <p class="file-modal-note">目标文件夹必须在当前音乐目录内；同名文件会自动加序号，不会覆盖。</p>
      </div>
      <div id="fileDestExternalWrap" style="${draft.destType === 'external' ? '' : 'display:none'}">
        <label class="field"><span>外接存储设备</span><select class="select" id="fileDestDevice" ${canExternal ? '' : 'disabled'}>${deviceOptions}</select></label>
        <label class="field"><span>目标文件夹</span>
          <div class="storage-target-field">
            <div class="storage-target-path" id="fileDestTargetLabel" title="${esc(draft.targetPath || '')}">${esc(targetLabel || '设备根目录')}</div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="file-transfer-pick" ${canExternal ? '' : 'disabled'}>选择文件夹</button>
          </div>
        </label>
        <p class="file-modal-note">默认写入“音乐”文件夹（不存在会自动创建）；也可以浏览设备目录或新建文件夹。</p>
        <label class="field"><span>遇到重复内容</span>
          <select class="select" id="fileDestStrategy">
            <option value="rename" ${draft.strategy === 'rename' ? 'selected' : ''}>保留两份，自动改名（推荐）</option>
            <option value="skip" ${draft.strategy === 'skip' ? 'selected' : ''}>智能跳过重复歌曲</option>
            <option value="overwrite" ${draft.strategy === 'overwrite' ? 'selected' : ''}>覆盖已有文件</option>
          </select>
        </label>
        <p class="file-modal-note">${copy ? '复制' : '移动'}在后台执行，可以继续浏览其他页面。</p>
      </div>
    </div>
    <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">取消</button><button class="btn btn-primary" data-action="${copy ? 'file-copy-submit' : 'file-move-submit'}">${copy ? '复制' : '移动'}</button></div>`, { className: 'modal-export' });
}

function fileReadTransferForm() {
  const draft = state.files.transferDraft;
  if (!draft) return null;
  const destType = $('#fileDestType')?.value;
  if (destType) draft.destType = destType;
  const dest = $('#fileDest');
  if (dest) draft.destDir = dest.value || '';
  const device = $('#fileDestDevice');
  if (device) draft.devicePath = device.value || '';
  const strategy = $('#fileDestStrategy');
  if (strategy) draft.strategy = strategy.value || 'rename';
  return draft;
}

async function filePickExternalFolder() {
  const draft = fileReadTransferForm();
  if (!draft || draft.destType !== 'external') return;
  const device = (state.storage.devices || []).find((item) => item.path === draft.devicePath && item.mounted !== false);
  if (!device) { toast('请先重新挂载或插入外接存储设备', 'err'); return; }
  await openStorageFolderPicker(device, 'file-transfer');
}

async function fileTransferSubmit(copy) {
  const draft = fileReadTransferForm();
  if (!draft) return;
  const paths = fileSelectedPaths();
  if (!paths.length) { toast('请先选择文件', 'err'); return; }
  if (draft.destType === 'external') {
    if (!draft.devicePath || !draft.targetPath) { toast('请先选择外接存储设备和目标文件夹', 'err'); return; }
    const device = (state.storage.devices || []).find((item) => item.path === draft.devicePath && item.mounted !== false);
    if (!device) { toast('目标外接存储当前不可用，请先重新挂载或重新扫描', 'err'); return; }
    const result = await startStorageTransfer({
      sources: paths.map((path) => ({ scope: 'local', path })),
      dest_scope: 'external',
      dest_path: draft.targetPath,
      strategy: draft.strategy || 'rename',
      mode: copy ? 'copy' : 'move',
      audio_only: false,
    }, copy ? '复制到外接存储' : '移动到外接存储');
    if (!result) return;
    closeModal();
    state.files.transferDraft = null;
    state.files.selected.clear();
    renderFiles();
    if (state.route === 'files') loadFiles().catch(() => {});
    return;
  }
  const dest = $('#fileDest')?.value || '';
  try {
    await api(copy ? '/api/files/copy' : '/api/files/move', { method: 'POST', body: { paths, dest } });
    closeModal();
    state.files.transferDraft = null;
    state.files.selected.clear();
    toast(copy ? '复制完成' : '移动完成', 'ok');
    await loadFiles();
    loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

const CLIENT_FOLDER_AUDIO_EXTS = new Set(['.flac', '.mp3', '.m4a', '.ogg', '.opus', '.wav', '.aiff', '.ape', '.wv']);

function isLocalWebHost() {
  const host = (location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function fileExtLower(name) {
  const match = String(name || '').match(/\.[^.\\/]+$/);
  return match ? match[0].toLowerCase() : '';
}

function resetUploadDraft() {
  state.uploadDraft = { folder: '', autoClassify: true, onlyExisting: true, classifyMode: 'artist_album', strategy: 'skip', picker: null, clientFolder: null };
}

function fileUploadPrompt() {
  const draft = state.uploadDraft || {};
  const folder = draft.folder || '';
  const clientFolder = draft.clientFolder || null;
  const localHost = isLocalWebHost();
  const autoClassify = draft.autoClassify !== false;
  const classifyOptions = [
    ['artist_album', '歌手 / 专辑（推荐）'],
    ['artist', '按歌手'],
    ['album', '按专辑'],
    ['genre', '按流派'],
    ['year', '按年份'],
    ['keep', '保持当前文件夹'],
  ].map(([value, label]) => `<option value="${value}" ${value === (draft.classifyMode || 'artist_album') ? 'selected' : ''}>${label}</option>`).join('');
  const strategies = [
    ['skip', '自动跳过已有歌曲（推荐）'],
    ['rename', '保留两份，自动改名'],
    ['overwrite', '覆盖已有文件'],
  ].map(([value, label]) => `<option value="${value}" ${value === (draft.strategy || 'skip') ? 'selected' : ''}>${label}</option>`).join('');
  const subtitle = clientFolder
    ? `从网页所在电脑上传 · ${esc(clientFolder.name || '')}`
    : folder
      ? (localHost ? '从本机文件夹 / 磁盘直接导入' : '从音乐库所在设备直接导入')
      : `上传到 ${esc(state.files.path || '根目录')}`;
  const submitLabel = folder || clientFolder ? '开始导入' : '开始上传';
  const serverTitle = localHost ? '本机文件夹 / 磁盘' : '音乐库所在设备上的文件夹 / 磁盘';
  const serverHint = localHost
    ? '可直接读取本机的系统盘、数据盘和外接 U 盘 / 移动硬盘，无需上传。'
    : '可直接读取音乐库所在设备上的系统盘和插在该设备上的 U 盘 / 移动硬盘，无需上传。';
  const clientCard = localHost ? '' : `
      <section class="import-box">
        <div class="import-box-head"><span class="import-box-title">网页所在电脑的文件夹</span><span class="import-box-sub">通过浏览器上传到音乐库</span></div>
        <div class="import-pick-row">
          <input type="file" id="clientFolderInput" class="import-file-input" webkitdirectory multiple>
          <label for="clientFolderInput" class="btn btn-ghost import-pick-btn">选择本电脑文件夹</label>
          <span class="import-pick-value ${clientFolder ? '' : 'is-empty'}" id="clientFolderPath" title="${esc(clientFolder ? clientFolder.name : '')}">${esc(clientFolder ? clientFolder.name : '尚未选择文件夹')}</span>
        </div>
        <p class="file-modal-note" id="clientFolderNote">${clientFolder ? `${clientFolder.audioCount} 首音频，共 ${fmtSize(clientFolder.totalSize)}${clientFolder.ignoredCount ? `，已忽略 ${clientFolder.ignoredCount} 个其他文件` : ''}；上传时自动分类并跳过已有歌曲。` : '浏览器不能直接读取你电脑的盘符，选择文件夹后会通过浏览器上传音频文件到音乐库；请保持页面打开。'}</p>
      </section>`;
  openModal(`
    <div class="modal-head"><div><div class="modal-title">导入文件</div><div class="modal-sub" id="uploadModalSub">${subtitle}</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
    <div class="modal-body import-modal-body">
      <section class="import-box">
        <div class="import-box-head"><span class="import-box-title">选择文件</span><span class="import-box-sub">可多选，上传到当前文件夹</span></div>
        <div class="import-pick-row">
          <input type="file" id="fileUploadInput" class="import-file-input" multiple accept="audio/*,.flac,.mp3,.m4a,.ogg,.opus,.wav,.aiff,.ape,.wv,.lrc,.jpg,.jpeg,.png,.webp,.txt,.nfo">
          <label for="fileUploadInput" class="btn btn-ghost import-pick-btn">选择文件</label>
          <span class="import-pick-value is-empty" id="fileUploadNames">未选择任何文件</span>
        </div>
        <p class="file-modal-note">支持音频、封面、.lrc 和文本；上传后会自动进入曲库索引。大文件请保持页面打开。</p>
      </section>
      <section class="import-box">
        <div class="import-box-head"><span class="import-box-title">${serverTitle}</span><span class="import-box-sub">整个文件夹直接导入，无需上传</span></div>
        <div class="import-pick-row">
          <div class="import-pick-value ${folder ? '' : 'is-empty'}" id="uploadFolderPath" title="${esc(folder)}">${esc(folder || '尚未选择文件夹')}</div>
          <button type="button" class="btn btn-ghost import-pick-btn" data-action="upload-pick-folder">选择文件夹</button>
        </div>
        <p class="file-modal-note">${serverHint} 里面的歌曲会按标签自动分类到音乐库，已有歌曲自动跳过。</p>
      </section>
      ${clientCard}
      <div class="import-options">
        <label class="checkline"><input type="checkbox" id="uploadAutoClassify" ${autoClassify ? 'checked' : ''}> 导入音频后自动分类</label>
        <div id="uploadClassifyWrap" style="display:${autoClassify ? '' : 'none'}">
          <label class="checkline"><input type="checkbox" id="uploadOnlyExisting" ${draft.onlyExisting !== false ? 'checked' : ''}> 只放入已有文件夹，缺失时进入「其他」</label>
          <label class="field import-field" style="margin-top:10px"><span>分类方式</span><select class="select" id="uploadClassifyMode">${classifyOptions}</select></label>
        </div>
        <label class="field import-field"><span>遇到已有歌曲</span><select class="select" id="uploadStrategy">${strategies}</select></label>
      </div>
      <div class="file-progress" id="fileUploadProgress" style="display:none"><span></span></div>
      <div id="fileUploadStatus" class="file-modal-note"></div>
    </div>
    <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">取消</button><button class="btn btn-primary" id="fileUploadSubmitBtn" data-action="file-upload-submit">${submitLabel}</button></div>`);
}

function uploadDraftFromForm() {
  const draft = state.uploadDraft || (state.uploadDraft = {});
  if ($('#uploadAutoClassify')) draft.autoClassify = Boolean($('#uploadAutoClassify').checked);
  if ($('#uploadOnlyExisting')) draft.onlyExisting = Boolean($('#uploadOnlyExisting').checked);
  if ($('#uploadClassifyMode')) draft.classifyMode = $('#uploadClassifyMode').value || 'artist_album';
  if ($('#uploadStrategy')) draft.strategy = $('#uploadStrategy').value || 'skip';
  return draft;
}

async function openUploadFolderPicker() {
  const draft = uploadDraftFromForm();
  try {
    const data = await api('/api/fs/list');
    draft.picker = { roots: data.roots || [], disks: data.disks || [], dirs: [], path: '', parent: '', audio_count: 0 };
    if (draft.folder) await uploadFolderLoad(draft.folder);
    else renderUploadFolderPicker();
  } catch (err) { toast(err.message, 'err'); }
}

async function uploadFolderLoad(path) {
  const draft = state.uploadDraft;
  if (!draft) return;
  try {
    const data = await api(`/api/fs/list?path=${encodeURIComponent(path)}`);
    draft.picker = { ...(draft.picker || {}), ...data };
    renderUploadFolderPicker();
  } catch (err) { toast(err.message, 'err'); }
}

function renderUploadFolderPicker() {
  const draft = state.uploadDraft;
  const picker = draft && draft.picker;
  if (!picker) return;
  const localHost = isLocalWebHost();
  const diskIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/><circle cx="7" cy="17" r="1"/></svg>';
  const disks = (picker.disks || []).map((d) => {
    const usage = d.total ? `剩余 ${fmtSize(d.free)} / 共 ${fmtSize(d.total)}` : '';
    const detail = [d.detail || '', usage].filter(Boolean).join(' · ');
    return `<button type="button" class="folder-disk ${esc(d.kind || 'local')}" data-action="upload-folder-enter" data-path="${esc(d.path)}" title="${esc(d.path)}">
      <span class="folder-disk-icon">${diskIcon}</span>
      <span class="folder-disk-main"><b>${esc(d.label || d.path)}</b><small>${esc(detail)}</small></span>
    </button>`;
  }).join('');
  const roots = (picker.roots || []).map((r) => `<button class="folder-root" data-action="upload-folder-root" data-path="${esc(r.path)}">${esc(r.label)}</button>`).join('');
  const dirs = (picker.dirs || []).map((d) => `
    <div class="folder-entry" data-action="upload-folder-enter" data-path="${esc(d.path)}">
      ${ICONS.folder}
      <span class="fname">${esc(d.name)}</span>
      <span class="fcount">${d.audio_count ? d.audio_count + ' 首音乐' : ''}</span>
    </div>`).join('') || '<div class="folder-empty">这里没有子文件夹</div>';
  openModal(`
    <div class="modal-head"><div><div class="modal-title">选择要导入的文件夹 / 磁盘</div><div class="modal-sub">${localHost ? '直接读取本机磁盘' : '直接读取音乐库所在设备上的磁盘'}，整个文件夹自动包含子文件夹，已有歌曲自动跳过</div></div><button class="icon-btn modal-close" data-action="upload-folder-cancel">${ICONS.close}</button></div>
    <div class="modal-body">
      <div class="folder-section-title">磁盘 <span>${localHost ? '系统盘、数据盘与外接 U 盘 / 移动硬盘' : '系统盘与插在音乐库所在设备上的 U 盘 / 移动硬盘'}</span></div>
      <div class="folder-disks">${disks || '<div class="folder-empty">没有检测到可用磁盘</div>'}</div>
      <div class="folder-section-title">快捷位置</div>
      <div class="folder-roots">${roots}</div>
      <div class="folder-current">${esc(picker.path || '请选择上方磁盘 / 快捷位置，或直接输入路径')}</div>
      <div class="folder-list">${dirs}</div>
      <div style="display:flex;gap:8px;align-items:center">
        <input class="input" id="uploadFolderManual" placeholder="也可以直接输入绝对路径，例如 ${localHost ? 'G:\\WU音乐' : '/home/wu/WU/音乐'}" value="${esc(picker.path || '')}">
        <button class="btn btn-ghost btn-sm" data-action="upload-folder-up" ${picker.parent ? '' : 'disabled'}>上级</button>
      </div>
      <div class="modal-note" style="margin-top:12px">当前目录直接包含 <strong style="color:var(--text)">${picker.audio_count || 0}</strong> 首音乐（子文件夹会自动包含）。</div>
    </div>
    <div class="modal-foot"><span class="modal-note">${localHost ? '也可以直接输入盘符根目录，例如 G:\\' : '也可以直接输入路径，例如 /media/wu/你的U盘'}</span><span class="spacer"></span><button class="btn btn-ghost" data-action="upload-folder-cancel">取消</button><button class="btn btn-primary" data-action="upload-folder-use">使用此文件夹</button></div>`, { wide: true });
}

async function uploadFolderUse() {
  const draft = state.uploadDraft;
  if (!draft) return;
  const manual = $('#uploadFolderManual') ? $('#uploadFolderManual').value.trim() : '';
  const path = manual || (draft.picker && draft.picker.path) || '';
  if (!path) { toast('请选择文件夹', 'err'); return; }
  try {
    const data = await api(`/api/fs/list?path=${encodeURIComponent(path)}`);
    draft.folder = data.path || path;
    draft.clientFolder = null;
    closeModal();
    fileUploadPrompt();
  } catch (err) { toast(err.message, 'err'); }
}

function uploadFolderCancel() {
  closeModal();
  fileUploadPrompt();
}

async function fileUploadSubmit() {
  const draft = state.uploadDraft || {};
  if (draft.folder) {
    await submitUploadFolder(draft.folder);
    return;
  }
  if (draft.clientFolder && draft.clientFolder.files && draft.clientFolder.files.length) {
    await submitClientFolderUpload();
    return;
  }
  const input = $('#fileUploadInput');
  if (!input || !input.files || !input.files.length) { toast('请选择文件或文件夹', 'err'); return; }
  const form = new FormData();
  form.append('path', state.files.path || '');
  form.append('auto_classify', $('#uploadAutoClassify')?.checked ? '1' : '0');
  form.append('only_existing', $('#uploadOnlyExisting')?.checked ? '1' : '0');
  form.append('classify_mode', $('#uploadClassifyMode')?.value || 'artist_album');
  form.append('strategy', $('#uploadStrategy')?.value || 'skip');
  Array.from(input.files).forEach((file) => form.append('files', file));
  const bar = $('#fileUploadProgress');
  const status = $('#fileUploadStatus');
  if (bar) bar.style.display = '';
  if (status) status.textContent = '正在上传…';
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/files/upload');
  xhr.upload.onprogress = (event) => {
    if (event.lengthComputable && bar) {
      bar.firstElementChild.style.width = `${Math.round((event.loaded / event.total) * 100)}%`;
    }
  };
  xhr.onload = async () => {
    let data = {};
    try { data = JSON.parse(xhr.responseText || '{}'); } catch (err) { /* ignore */ }
    if (xhr.status >= 200 && xhr.status < 300 && data.ok !== false) {
      const saved = (data.saved || []).length;
      const skipped = (data.skipped || []).length;
      const errors = data.errors || [];
      const warnings = data.warnings || [];
      closeModal();
      toast(`已导入 ${saved} 个文件${skipped ? `，跳过已有 ${skipped} 个` : ''}${errors.length ? `，${errors.length} 个失败` : ''}${warnings.length ? `，${warnings.length} 个未分类` : ''}`, (errors.length || warnings.length) ? 'err' : 'ok');
      await loadFiles(); loadOverview().catch(() => {});
    } else {
      if (status) status.textContent = data.error || '上传失败';
      toast(data.error || '上传失败', 'err');
    }
  };
  xhr.onerror = () => { if (status) status.textContent = '网络错误'; toast('上传失败', 'err'); };
  xhr.send(form);
}

async function submitUploadFolder(folder) {
  const draft = uploadDraftFromForm();
  const autoClassify = draft.autoClassify !== false;
  const classifyMode = draft.classifyMode || 'artist_album';
  const onlyExisting = draft.onlyExisting !== false;
  const strategy = draft.strategy || 'skip';
  const result = await startStorageTransfer({
    sources: [{ scope: 'host', path: folder }],
    dest_scope: 'local',
    dest_path: autoClassify ? '' : (state.files.path || ''),
    strategy,
    mode: 'copy',
    audio_only: true,
    auto_classify: autoClassify,
    classify_mode: classifyMode,
    only_existing: onlyExisting,
  }, autoClassify ? '按标签导入到音乐库' : '导入文件夹到音乐库');
  if (result) {
    closeModal();
    resetUploadDraft();
  }
}

function uploadBatchXhr(form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded, event.total);
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch (err) { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.ok !== false) resolve(data);
      else reject(new Error(data.error || `上传失败（${xhr.status}）`));
    };
    xhr.onerror = () => reject(new Error('网络错误，上传中断'));
    xhr.onabort = () => reject(new Error('上传已停止'));
    xhr.send(form);
  });
}

async function submitClientFolderUpload() {
  const draft = uploadDraftFromForm();
  const clientFolder = draft.clientFolder;
  if (!clientFolder || !clientFolder.files || !clientFolder.files.length) {
    toast('请选择本电脑的文件夹', 'err');
    return;
  }
  if (draft.uploading) return;
  draft.uploading = true;
  const files = clientFolder.files;
  const totalBytes = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  const autoClassify = draft.autoClassify !== false;
  const onlyExisting = draft.onlyExisting !== false;
  const classifyMode = draft.classifyMode || 'artist_album';
  const strategy = draft.strategy || 'skip';
  const bar = $('#fileUploadProgress');
  const status = $('#fileUploadStatus');
  if (bar) {
    bar.style.display = '';
    if (bar.firstElementChild) bar.firstElementChild.style.width = '0%';
  }
  if (status) status.textContent = `准备上传 ${files.length} 个文件…`;
  let saved = 0;
  let skipped = 0;
  let failed = 0;
  let warnings = 0;
  let doneBytes = 0;
  let index = 0;
  const batchFileLimit = 8;
  const batchByteLimit = 128 * 1024 * 1024;
  try {
    while (index < files.length) {
      if (!document.querySelector('#modalRoot')?.classList.contains('open')) {
        toast(`已停止上传：已处理 ${index} / ${files.length} 个文件`, 'ok', 5000);
        await loadFiles();
        loadOverview().catch(() => {});
        return;
      }
      const batch = [];
      let batchBytes = 0;
      while (index < files.length && batch.length < batchFileLimit) {
        const size = Number(files[index].size) || 0;
        if (batch.length && batchBytes + size > batchByteLimit) break;
        batch.push(files[index]);
        batchBytes += size;
        index += 1;
      }
      const form = new FormData();
      form.append('path', state.files.path || '');
      form.append('auto_classify', autoClassify ? '1' : '0');
      form.append('only_existing', onlyExisting ? '1' : '0');
      form.append('classify_mode', classifyMode);
      form.append('strategy', strategy);
      batch.forEach((file) => form.append('files', file, file.name));
      if (status) status.textContent = `正在上传 ${index - batch.length + 1}–${index} / ${files.length} 个文件…`;
      const data = await uploadBatchXhr(form, (loaded) => {
        if (bar && bar.firstElementChild) {
          bar.firstElementChild.style.width = `${totalBytes > 0 ? Math.min(100, Math.round(((doneBytes + loaded) / totalBytes) * 100)) : 100}%`;
        }
      });
      doneBytes += batchBytes;
      saved += (data.saved || []).length;
      skipped += (data.skipped || []).length;
      failed += (data.errors || []).length;
      warnings += (data.warnings || []).length;
      if (bar && bar.firstElementChild) {
        bar.firstElementChild.style.width = `${totalBytes > 0 ? Math.min(100, Math.round((doneBytes / totalBytes) * 100)) : 100}%`;
      }
      if (status) status.textContent = `已上传 ${index} / ${files.length} 个文件，已导入 ${saved} 个，跳过已有 ${skipped} 个…`;
    }
    closeModal();
    resetUploadDraft();
    toast(`已导入 ${saved} 个文件${skipped ? `，跳过已有 ${skipped} 个` : ''}${failed ? `，${failed} 个失败` : ''}${warnings ? `，${warnings} 个未分类` : ''}`, (failed || warnings) ? 'err' : 'ok', 6000);
    await loadFiles();
    loadOverview().catch(() => {});
  } catch (err) {
    if (status) status.textContent = err.message || '上传失败';
    toast(err.message || '上传失败', 'err');
  } finally {
    if (state.uploadDraft) state.uploadDraft.uploading = false;
  }
}

function fileExportModal() {
  const paths = fileSelectedPaths();
  if (!paths.length) { toast('请先选择要导出的音频', 'err'); return; }
  openModal(`
    <div class="modal-head"><div><div class="modal-title">导出 / 转换</div><div class="modal-sub">${paths.length} 个文件 · 源文件不会被修改</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
    <div class="modal-body">
      <label class="field"><span>输出格式</span>
        <select class="select" id="exportFormat">
          <option value="original">保持原格式（复制）</option>
          <option value="flac">FLAC（无损）</option>
          <option value="mp3">MP3</option>
          <option value="m4a">M4A / AAC</option>
          <option value="ogg">OGG Vorbis</option>
          <option value="opus">Opus</option>
          <option value="wav">WAV（体积较大）</option>
        </select>
      </label>
      <label class="field" id="exportBitrateWrap" style="display:none"><span>码率</span>
        <select class="select" id="exportBitrate">
          <option value="128">128 kbps</option>
          <option value="192">192 kbps</option>
          <option value="256">256 kbps</option>
          <option value="320" selected>320 kbps</option>
        </select>
      </label>
      <label class="field"><span>输出文件夹</span><input class="input" id="exportDest" value="导出"></label>
      <p class="file-modal-note">默认「保持原格式」只复制，不转码。FLAC/WAV 为无损；MP3/M4A/OGG/Opus 会重新编码。转换在后台完成，大文件请保持页面打开。</p>
    </div>
    <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">取消</button><button class="btn btn-primary" data-action="file-export-submit">开始导出</button></div>`);
}

async function fileExportSubmit() {
  const format = $('#exportFormat')?.value || 'original';
  const bitrate = $('#exportBitrate')?.value || '320';
  const dest = $('#exportDest')?.value || '导出';
  const paths = fileSelectedPaths();
  if (!paths.length) { toast('请先选择要导出的音频', 'err'); return; }
  try {
    toast('正在导出，请稍候…', 'ok', 3000);
    const data = await api('/api/files/export', { method: 'POST', body: { paths, format, bitrate, dest } });
    closeModal(); state.files.selected.clear();
    toast(`已导出 ${data.saved?.length || 0} 个文件${data.errors?.length ? `，${data.errors.length} 个失败` : ''}`, data.errors?.length ? 'err' : 'ok');
    await loadFiles(); loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

async function fileEditText(path) {
  try {
    const data = await api(`/api/files/text?path=${encodeURIComponent(path)}`);
    openModal(`
      <div class="modal-head"><div><div class="modal-title">编辑 ${esc(path.split('/').pop())}</div><div class="modal-sub">${esc(path)}</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
      <div class="modal-body">
        <textarea class="textarea file-edit-area" id="fileTextArea">${esc(data.text || '')}</textarea>
        <p class="file-modal-note">保存会覆盖原文件；历史里可以撤销。最大 2 MB。</p>
      </div>
      <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">取消</button><button class="btn btn-primary" data-action="file-save-text" data-path="${esc(path)}">保存</button></div>`, { wide: true });
  } catch (err) { toast(err.message, 'err'); }
}

async function fileSaveText(path) {
  const text = $('#fileTextArea')?.value || '';
  try {
    await api('/api/files/text', { method: 'PUT', body: { path, text } });
    closeModal(); toast('文本已保存', 'ok'); await loadFiles();
  } catch (err) { toast(err.message, 'err'); }
}

async function fileOpenHistory() {
  try {
    const data = await api('/api/files/history?limit=30');
    const items = data.items || [];
    const rows = items.map((item) => `<div class="file-history-item ${item.undone ? 'undone' : ''}">
      <div class="file-history-main"><div class="file-history-title">${esc(item.action || '操作')}</div><div class="file-history-sub">${esc(item.summary || '')} · ${esc(item.ts || '')}${item.undone ? ' · 已撤销' : ''}</div></div>
      <div class="file-history-actions">${item.can_undo ? `<button class="file-mini" data-action="file-undo-to" data-id="${esc(item.id)}">撤销到此</button>` : ''}</div>
    </div>`).join('') || '<div class="file-empty" style="padding:24px">还没有操作记录</div>';
    openModal(`
      <div class="modal-head"><div><div class="modal-title">操作历史</div><div class="modal-sub">保留最近 ${data.limit} 次 · 原始快照永久保留</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
      <div class="modal-body">
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <button class="btn btn-soft btn-sm" data-action="file-undo" ${data.undoable ? '' : 'disabled'}>撤销上一步</button>
          <button class="btn btn-danger btn-sm" data-action="file-restore-original">恢复到原始目录</button>
        </div>
        <p class="file-modal-note">原始快照：${data.original?.exists ? `${esc(data.original.created_at)} · ${data.original.file_count} 个文件` : '尚未建立（第一次修改前会自动建立）'}</p>
        <div class="file-history" style="margin-top:12px">${rows}</div>
      </div>
      <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">关闭</button></div>`, { wide: true });
  } catch (err) { toast(err.message, 'err'); }
}

async function fileUndo(operationId = '') {
  try {
    const data = await api('/api/files/undo', { method: 'POST', body: operationId ? { operation_id: operationId } : {} });
    const errors = data.errors || [];
    toast(errors.length ? `已撤销，${errors.length} 项失败` : '已撤销', errors.length ? 'err' : 'ok');
    closeModal(); await loadFiles(); loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

async function fileRestoreOriginal() {
  const ok = await confirmDialog('恢复到原始目录？', '将撤销所有文件操作，并按第一次修改前的快照恢复路径；多余文件会移入回收站。音频内容不会被重新编码。', '恢复');
  if (!ok) return;
  try {
    const data = await api('/api/files/restore-original', { method: 'POST', body: {} });
    closeModal();
    toast(`已恢复 ${data.restored || 0} 个文件${data.missing?.length ? `，${data.missing.length} 个缺失` : ''}`, data.missing?.length ? 'err' : 'ok');
    await loadFiles(); loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

function fileOrganizePreviewHtml(data, kind) {
  const rows = (data.items || []).slice(0, 30).map((item) => `<div class="file-plan-row"><span class="from">${esc(item.source)}</span><span>→</span><span class="to">${esc(item.target || item.reason || '')}</span></div>`).join('');
  return `<div class="file-plan">
    <div class="file-plan-summary"><span>可处理 ${data.planned || 0}</span><span>跳过 ${data.skipped || 0}</span><span>错误 ${data.errors || 0}</span><span>只预览，尚未修改</span></div>
    <div class="file-plan-list">${rows || '<div class="dim" style="font-size:11px">没有需要移动的文件</div>'}${(data.items || []).length > 30 ? '<div class="dim" style="font-size:10px;margin-top:8px">只显示前 30 项…</div>' : ''}</div>
  </div>`;
}

async function fileOrganizeModal() {
  await loadDirChoices();
  openModal(`
    <div class="modal-head"><div><div class="modal-title">一键整理</div><div class="modal-sub">可选择范围、目标根目录、歌手/专辑层级和文件名</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
    <div class="modal-body">
      <div class="form-inline">
        <label class="field"><span>整理范围</span>
          <select class="select" id="organizeScope">
            <option value="all">整个音乐库</option>
            <option value="folder">指定的当前文件夹</option>
            <option value="artist">指定的歌手</option>
          </select>
        </label>
        <label class="field"><span>目标根目录</span>
          <select class="select" id="organizeBaseDir">${dirOptionsHtml('', '音乐库根目录')}</select>
        </label>
      </div>
      <div class="form-row" id="organizeScopeFolderWrap" style="display:none"><div class="form-label">要整理的文件夹 <span class="hint">从当前音乐目录读取</span></div><select class="select" id="organizeScopeFolder">${dirOptionsHtml(state.files.path, '音乐库根目录')}</select></div>
      <div class="form-row" id="organizeScopeArtistWrap" style="display:none"><div class="form-label">要整理的歌手</div><input class="input" id="organizeScopeArtist" placeholder="例如：周杰伦"></div>
      <div class="form-row"><div class="form-label">目录结构</div>
        <select class="select" id="organizeMode">
          <option value="keep" selected>保持当前目录结构（只改文件名）</option>
          <option value="artist_album">歌手 / 专辑</option>
          <option value="artist">歌手</option>
          <option value="album">专辑</option>
          <option value="genre">流派</option>
          <option value="year">年份</option>
          <option value="custom">自定义目录模板</option>
        </select>
      </div>
      <div class="form-row" id="organizeDirWrap"><div class="form-label">目录模板 <span class="hint">例如 {artist}/{album}</span></div><input class="input" id="organizeDirTemplate" value="{artist}/{album}"></div>
      <div class="form-row"><div class="form-label">文件名</div>
        <select class="select" id="organizeFileMode">
          <option value="keep">保持原文件名</option>
          <option value="artist_title">歌手 - 歌名</option>
          <option value="title_artist">歌名 - 歌手</option>
          <option value="track_title">序号 - 歌名</option>
          <option value="title">只使用歌名</option>
          <option value="custom">自定义文件名模板</option>
        </select>
      </div>
      <div class="form-row" id="organizeFileWrap" style="display:none"><div class="form-label">文件名模板</div><input class="input" id="organizeFileTemplate" value="{artist} - {title}"></div>
      <div class="form-row"><div class="form-label">保持不动的歌手 <span class="hint">可选，逗号分隔</span></div><input class="input" id="organizeKeepArtists" placeholder="例如：周杰伦, 陈奕迅"></div>
      <p class="file-modal-note">可用变量：{artist} {album} {title} {track} {year} {genre}。预览确认后才会移动；同名文件会自动加序号。只整理「其他」时可把范围设为当前文件夹、目标根目录设为「其他」。</p>
      <div id="organizePreview"></div>
    </div>
    <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">取消</button><button class="btn btn-soft" data-action="file-organize-preview">预览</button><button class="btn btn-primary" data-action="file-organize-apply" id="organizeApply" disabled>开始整理</button></div>`, { wide: true });
  setTimeout(() => { const wrap = $('#organizeDirWrap'); if (wrap) wrap.style.display = 'none'; }, 0);
}

function fileRenameBatchModal() {
  openModal(`
    <div class="modal-head"><div><div class="modal-title">批量命名</div><div class="modal-sub">只改文件名，不移动文件夹</div></div><button class="icon-btn modal-close" data-action="modal-cancel">${ICONS.close}</button></div>
    <div class="modal-body">
      <div class="form-row"><div class="form-label">命名规则</div>
        <select class="select" id="renameMode">
          <option value="artist_title">歌手 - 歌名</option>
          <option value="title_artist">歌名 - 歌手</option>
          <option value="track_title">序号 - 歌名</option>
          <option value="title">只使用歌名</option>
          <option value="custom">自定义模板</option>
        </select>
      </div>
      <div class="form-row" id="renameTemplateWrap" style="display:none"><div class="form-label">文件名模板</div><input class="input" id="renameTemplate" value="{artist} - {title}"></div>
      <p class="file-modal-note">可用变量：{artist} {album} {title} {track} {year} {genre}。预览确认后才会修改。</p>
      <div id="renamePreview"></div>
    </div>
    <div class="modal-foot"><div class="spacer"></div><button class="btn btn-ghost" data-action="modal-cancel">取消</button><button class="btn btn-soft" data-action="file-rename-preview">预览</button><button class="btn btn-primary" data-action="file-rename-apply" id="renameApply" disabled>开始命名</button></div>`, { wide: true });
  setTimeout(() => { const wrap = $('#renameTemplateWrap'); if (wrap) wrap.style.display = 'none'; }, 0);
}

async function fileOrganizePreview() {
  const mode = $('#organizeMode')?.value || 'keep';
  const fileMode = $('#organizeFileMode')?.value || 'keep';
  const fileTemplates = {
    keep: '',
    artist_title: '{artist} - {title}',
    title_artist: '{title} - {artist}',
    track_title: '{track:02d} - {title}',
    title: '{title}',
  };
  const fileTemplate = fileMode === 'custom' ? ($('#organizeFileTemplate')?.value || '') : (fileTemplates[fileMode] || '');
  try {
    const data = await api('/api/files/organize/preview', {
      method: 'POST',
      body: {
        mode,
        dir_template: $('#organizeDirTemplate')?.value || '',
        file_template: fileTemplate,
        keep_artists: $('#organizeKeepArtists')?.value || '',
        scope: $('#organizeScope')?.value || 'all',
        scope_path: $('#organizeScopeFolder')?.value || '',
        scope_artist: $('#organizeScopeArtist')?.value || '',
        base_dir: $('#organizeBaseDir')?.value || '',
      },
    });
    state.files.plan = data.plan_id;
    $('#organizePreview').innerHTML = fileOrganizePreviewHtml(data, 'organize');
    $('#organizeApply').disabled = !data.planned;
  } catch (err) { toast(err.message, 'err'); }
}

async function fileOrganizeApply() {
  if (!state.files.plan) return;
  const ok = await confirmDialog('开始整理？', '会按预览移动文件；原始目录和这次操作都可以在历史里恢复。', '开始整理');
  if (!ok) return;
  try {
    const data = await api('/api/files/plan/apply', { method: 'POST', body: { plan_id: state.files.plan } });
    state.files.plan = null; closeModal();
    toast(`整理完成：${data.applied || 0} 个文件${data.errors?.length ? `，${data.errors.length} 个失败` : ''}`, data.errors?.length ? 'err' : 'ok');
    await loadFiles(); loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

async function fileRenamePreview() {
  const mode = $('#renameMode')?.value || 'artist_title';
  const template = mode === 'custom' ? ($('#renameTemplate')?.value || '') : '';
  try {
    const data = await api('/api/files/rename/preview', { method: 'POST', body: { mode, file_template: template } });
    state.files.plan = data.plan_id;
    $('#renamePreview').innerHTML = fileOrganizePreviewHtml(data, 'rename');
    $('#renameApply').disabled = !data.planned;
  } catch (err) { toast(err.message, 'err'); }
}

async function fileRenameApply() {
  if (!state.files.plan) return;
  const ok = await confirmDialog('开始批量命名？', '会按预览修改文件名；原始名称可以在历史里恢复。', '开始命名');
  if (!ok) return;
  try {
    const data = await api('/api/files/plan/apply', { method: 'POST', body: { plan_id: state.files.plan } });
    state.files.plan = null; closeModal();
    toast(`命名完成：${data.applied || 0} 个文件${data.errors?.length ? `，${data.errors.length} 个失败` : ''}`, data.errors?.length ? 'err' : 'ok');
    await loadFiles(); loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

async function fileRepairLibrary() {
  try {
    const data = await api('/api/files/repair', { method: 'POST', body: {} });
    if (!data.job_id) { toast(data.reason || '没有需要修复的内容', 'ok'); return; }
    toast(`已提交修复：${data.count || ''} 首`, 'ok');
    watchJob(data.job_id, { onDone: () => { loadFiles().catch(() => {}); loadOverview().catch(() => {}); } });
  } catch (err) { toast(err.message, 'err'); }
}

function fileDownload(path) {
  window.location.href = `/api/files/download?path=${encodeURIComponent(path)}`;
}


function renderRepair() {
  const o = state.overview;
  const s = o.stats || {};
  const status = o.automation.status || {};
  const timingCount = Number(s.timing_issues || 0);
  const job = state.job || (o.jobs || []).find((j) => j.status === 'running' || j.status === 'queued');
  const recentJobs = (o.jobs || []).slice(0, 6).map((j) => `
    <div class="recent-job">
      <span class="jtitle">${esc(j.title)}</span>
      <span class="jtime">${relativeTime(j.finished_at || j.created_at)}</span>
      <span class="jstatus badge ${j.status === 'done' ? 'badge-ok' : j.status === 'error' ? 'badge-bad' : 'badge-accent'}">${jobStatusText(j.status)}</span>
    </div>`).join('') || '<div class="dim" style="font-size:12px">还没有任务记录</div>';

  $('#view').innerHTML = `
    <div class="repair">
      <div class="repair-cards">
        <div class="card repair-stat">
          <div class="top"><span>待补歌词</span><span class="badge badge-bad">待补</span></div>
          <div class="num">${s.missing_lyrics || 0}<small>首</small></div>
          <div class="stat-foot"><div class="mini-bar"><span style="width:${pct((s.total || 0) - (s.missing_lyrics || 0), s.total || 0)}%"></span></div><span class="stat-note">覆盖 ${pct((s.total || 0) - (s.missing_lyrics || 0), s.total || 0)}%</span></div>
        </div>
        <div class="card repair-stat">
          <div class="top"><span>待补封面</span><span class="badge badge-warn">待补</span></div>
          <div class="num">${s.missing_cover || 0}<small>首</small></div>
          <div class="stat-foot"><div class="mini-bar"><span style="width:${pct((s.total || 0) - (s.missing_cover || 0), s.total || 0)}%"></span></div><span class="stat-note">覆盖 ${pct((s.total || 0) - (s.missing_cover || 0), s.total || 0)}%</span></div>
        </div>
        <div class="card repair-stat">
          <div class="top"><span>调度器</span><span class="badge ${status.running ? 'badge-ok' : 'badge'}">${status.running ? '运行中' : '未运行'}</span></div>
          <div class="num" style="font-size:18px;line-height:1.9">${status.next_fix_at ? timeUntil(status.next_fix_at) : '未设置'}<small>下次自动修复</small></div>
          <div class="stat-foot"><span class="stat-note">${status.last_tick ? '上次检查 ' + relativeTime(status.last_tick) : '等待首次检查'}</span></div>
        </div>
      </div>

      ${timingCount ? `<div class="timing-banner">
        <div><b>检测到 ${timingCount} 首歌词时间轴异常</b><span>歌词时间戳与音频时长/位置对不上，可自动重新匹配，不会动音频文件。</span></div>
        <button class="btn btn-soft btn-sm" data-action="fix-timing">自动校准时间轴</button>
      </div>` : ''}

      <div class="repair-grid">
        <section class="card form-card">
          <div class="card-head"><div><div class="card-title">开始修复</div><div class="card-sub">自动搜索最匹配的歌词与封面，并写入音频标签</div></div></div>
          <div class="form-row">
            <div class="form-label">处理范围 <span class="hint">选择要处理的曲目</span></div>
            <div class="segmented" id="scopeChips">
              <button class="seg active" data-scope="missing_any">所有缺失</button>
              <button class="seg" data-scope="missing_lyrics">仅缺歌词</button>
              <button class="seg" data-scope="missing_cover">仅缺封面</button>
              <button class="seg" data-scope="issues">标签异常</button>
              <button class="seg" data-scope="bad_lyrics">时间轴异常</button>
              <button class="seg" data-scope="all">全部重做</button>
            </div>
          </div>
          <div class="form-row">
            <div class="form-label">修复内容</div>
            <div class="segmented">
              <label class="seg active"><input type="checkbox" id="targetLyrics" checked>歌词</label>
              <label class="seg active"><input type="checkbox" id="targetCover" checked>封面</label>
              <label class="seg"><input type="checkbox" id="targetTags">补全标签</label>
            </div>
          </div>
          <div class="form-inline">
            <label class="field"><span>最多处理（0 = 不限制）</span><input class="input" id="repairLimit" type="number" min="0" value="0"></label>
            <div class="form-row" style="margin:0">
              <span class="form-label">选项</span>
              <label class="checkline"><input type="checkbox" id="repairForce">已有内容也重新获取</label>
              <label class="checkline"><input type="checkbox" id="repairDry">只预览，不写入</label>
            </div>
          </div>
          <div style="display:flex;gap:8px;margin-top:20px">
            <button class="btn btn-primary" data-action="start-batch">${ICONS.wrench}<span>开始修复</span></button>
            <button class="btn btn-ghost" data-action="goto-library">先浏览曲库</button>
          </div>
          <p class="modal-note" style="margin-top:14px">修复前会自动备份原标签，可在单曲详情里撤销。数据源按「设置 → 在线数据源」中的顺序依次尝试。</p>
        </section>

        <section class="card job-panel" id="jobPanel">${renderJobPanel(job)}</section>
      </div>

      <div class="dash-grid">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">最近任务</div><div class="card-sub">扫描与批量修复记录</div></div><button class="link-btn" data-action="refresh">刷新</button></div>
          <div class="recent-jobs">${recentJobs}</div>
        </section>
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">操作提示</div><div class="card-sub">关于匹配与写入</div></div></div>
          <div class="auto-summary">
            <div class="auto-summary-row"><span class="label">匹配策略</span><span class="value">标题优先 + 歌手/时长/版本加权，低于 ${state.overview?.stats ? '' : ''}55 分不会自动写入</span></div>
            <div class="auto-summary-row"><span class="label">写入位置</span><span class="value">歌词写入音频内嵌标签；可选同时写同名 .lrc</span></div>
            <div class="auto-summary-row"><span class="label">封面来源</span><span class="value">网易云 / QQ 音乐 / iTunes，自动压缩为 JPEG</span></div>
            <div class="auto-summary-row"><span class="label">Navidrome</span><span class="value">${o.navidrome.enabled ? '已启用联动' : '未启用'}</span></div>
          </div>
        </section>
      </div>
    </div>`;
}

/* -------------------------------------------------------------------------
   自动化
   ------------------------------------------------------------------------- */

function autoSwitch(key, title, desc, checked) {
  return `<div class="switch-row">
    <div class="switch-text"><div class="switch-title">${esc(title)}</div><div class="switch-sub">${esc(desc)}</div></div>
    <label class="toggle"><input type="checkbox" data-auto-key="${key}" ${checked ? 'checked' : ''}><span></span></label>
  </div>`;
}

function conversionRuleHtml(from = 'wav', to = 'flac') {
  const formatOptions = (selected, formats) => formats.map((f) => `<option value="${f}" ${f === selected ? 'selected' : ''}>${f.toUpperCase()}</option>`).join('');
  return `<div class="conv-rule" data-conv-rule>
    <select class="select conv-from">${formatOptions(from, ['flac','mp3','m4a','ogg','opus','wav','aiff','ape','wv'])}</select>
    <span class="conv-arrow">→</span>
    <select class="select conv-to">${formatOptions(to, ['flac','mp3','m4a','ogg','opus','wav'])}</select>
    <button class="icon-btn" data-action="remove-conv-rule" title="删除规则">×</button>
  </div>`;
}

function collectConversion() {
  const rules = $$('#convRules .conv-rule').map((row) => ({
    from: ($('.conv-from', row) || {}).value || '',
    to: ($('.conv-to', row) || {}).value || '',
  })).filter((rule) => rule.from && rule.to && rule.from !== rule.to);
  return {
    enabled: Boolean($('#convEnabled') && $('#convEnabled').checked),
    mode: ($('#convMode') || {}).value || 'preserve',
    target: ($('#convTarget') || {}).value || 'flac',
    rules,
    replace_original: Boolean($('#convReplace') && $('#convReplace').checked),
    keep_backup: Boolean($('#convBackup') && $('#convBackup').checked),
    lossless_only: Boolean($('#convLosslessOnly') && $('#convLosslessOnly').checked),
  };
}

async function saveConversion(showToast = true) {
  const data = await api('/api/settings', { method: 'PUT', body: { config: { conversion: collectConversion() } } });
  if (state.overview) state.overview.conversion = data.config.conversion;
  if (showToast) toast('格式转换设置已保存');
  return data.config.conversion;
}

async function previewConversion() {
  const box = $('#convPreview');
  if (box) box.textContent = '检测中…';
  try {
    const data = await api('/api/convert/preview');
    if (box) box.textContent = `${data.count} 首待转换${data.items && data.items[0] ? ' · ' + data.items[0].title : ''}`;
    toast(data.count ? `检测到 ${data.count} 首待转换` : '没有符合规则的待转换文件', 'ok');
  } catch (err) {
    if (box) box.textContent = '检测失败';
    toast(err.message, 'err');
  }
}

async function runConversion() {
  try {
    await saveConversion(false);
    const data = await api('/api/convert/run', { method: 'POST', body: {} });
    if (!data.job_id) {
      toast('没有符合规则的待转换文件', 'ok');
      return;
    }
    toast('已开始格式转换，进度可在下方任务面板查看');
    watchJob(data.job_id, {
      onDone: async () => {
        await loadOverview();
        renderAutomation();
      },
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function saveOrganization() {
  const org = {
    enabled: Boolean($('#orgEnabled') && $('#orgEnabled').checked),
    mode: ($('#orgMode') || {}).value || 'artist_album',
    base_dir: ($('#orgBaseDir') || {}).value || '',
    file_template: ($('#orgFileTemplate') || {}).value || '{artist} - {title}',
    keep_artists: ($('#orgKeepArtists') || {}).value || '',
  };
  const data = await api('/api/settings', { method: 'PUT', body: { config: { organization: org } } });
  if (state.overview) state.overview.organization = data.config.organization;
  toast('自动整理设置已保存');
}

async function loadDirChoices() {
  try {
    const data = await api('/api/files/dirs');
    state.dirChoices = data.dirs || [];
  } catch (err) {
    state.dirChoices = [];
  }
  return state.dirChoices;
}

function dirOptionsHtml(selected = '', rootLabel = '音乐库根目录') {
  const choices = state.dirChoices || [];
  const options = [`<option value="" ${selected === '' ? 'selected' : ''}>${esc(rootLabel)}</option>`];
  choices.forEach((item) => {
    if (!item.path) return;
    options.push(`<option value="${esc(item.path)}" ${item.path === selected ? 'selected' : ''}>${esc(item.name)}</option>`);
  });
  return options.join('');
}

async function saveDuplicates() {
  const enabled = Boolean($('#dupAutoClean') && $('#dupAutoClean').checked);
  const data = await api('/api/settings', { method: 'PUT', body: { config: { duplicates: { auto_clean: enabled } } } });
  if (state.overview) state.overview.duplicates = data.config.duplicates;
  toast(enabled ? '已开启自动清理确认重复' : '已关闭自动清理');
}

async function autoCleanDuplicates() {
  if (!(await confirmDialog('清理确认重复？', '只会清理高置信重复组，并移入回收站；误判的组请先点「不是重复」。', '开始清理'))) return;
  try {
    const data = await api('/api/duplicates/auto-clean', { method: 'POST' });
    toast(`已清理 ${(data.moved || []).length} 首重复歌曲`);
    await loadOverview();
    if (state.route === 'library') loadLibrary();
    renderAutomation();
  } catch (err) { toast(err.message, 'err'); }
}

async function ignoreDuplicate(trackId) {
  try {
    await api('/api/duplicates/ignore', { method: 'POST', body: { track_id: trackId } });
    toast('已忽略这组误判');
    await loadOverview();
    loadLibrary();
  } catch (err) { toast(err.message, 'err'); }
}

function renderAutomation() {
  const o = state.overview;
  const a = o.automation || {};
  const c = o.conversion || {};
  const org = o.organization || {};
  const dup = o.duplicates || {};
  const status = a.status || {};
  const days = [1, 2, 3, 4, 5, 6, 7];
  const dayNames = ['一', '二', '三', '四', '五', '六', '日'];
  const activeDays = a.schedule_days || days;
  const job = state.job;
  const convMode = c.mode || 'preserve';
  const ruleRows = (c.rules && c.rules.length ? c.rules : [{ from: 'wav', to: 'flac' }]);
  const convFormats = ['flac', 'mp3', 'm4a', 'ogg', 'opus', 'wav'];
  const convOptions = (selected, list) => list.map((f) => `<option value="${f}" ${f === selected ? 'selected' : ''}>${f.toUpperCase()}</option>`).join('');
  $('#view').innerHTML = `
    <div class="automation">
      <div class="auto-grid">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">自动任务开关</div><div class="card-sub">所有任务都在后台执行，不会打断播放</div></div></div>
          <div class="switch-list">
            ${autoSwitch('scan_on_start', '启动时扫描', '服务启动后自动扫描一次音乐目录，发现新歌', a.scan_on_start)}
            ${autoSwitch('watch_enabled', '监听目录变化', '新音乐放进文件夹后，最多 1 分钟内自动扫描', a.watch_enabled)}
            ${autoSwitch('watch_changes', '变化检测', '定期检查文件数量与修改时间，比全量扫描更轻量', a.watch_changes !== false)}
            ${autoSwitch('auto_fix_new', '新歌自动修复', '扫描到新歌且缺少歌词/封面时，自动排队修复', a.auto_fix_new)}
            ${autoSwitch('fix_on_play', '播放时自动修复', '在 Web 播放器里播放缺内容的歌时自动补齐', a.fix_on_play)}
            ${autoSwitch('auto_fix_timing', '时间轴自动校准', '扫描发现歌词与音频时间对不上时自动重新匹配', a.auto_fix_timing !== false)}
            ${autoSwitch('schedule_enabled', '每日自动修复', '每天固定时间批量处理缺失的歌词与封面', a.schedule_enabled)}
          </div>
        </section>

        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">调度参数</div><div class="card-sub">保存后立即生效</div></div></div>
          <div class="form-inline">
            <label class="field"><span>扫描间隔（分钟）</span><input class="input" id="autoInterval" type="number" min="0" max="1440" value="${a.watch_interval_min ?? 30}"></label>
            <label class="field"><span>每日修复时间</span><input class="input" id="autoTime" type="time" value="${esc(a.schedule_time || '03:30')}"></label>
          </div>
          <div class="form-row" style="margin-top:16px">
            <span class="form-label">每周执行日</span>
            <div class="days" id="autoDays">
              ${days.map((d) => `<button class="day-chip ${activeDays.includes(d) ? 'active' : ''}" data-action="day-chip" data-day="${d}">周${dayNames[d - 1]}</button>`).join('')}
            </div>
          </div>
          <div class="form-inline" style="margin-top:16px">
            <label class="field"><span>每轮最多修复</span><input class="input" id="autoMax" type="number" min="1" max="500" value="${a.max_fix_per_run || 40}"></label>
            <label class="field"><span>自动修复内容</span>
              <select class="select" id="autoTargets">
                <option value="lyrics,cover" ${(a.targets || []).includes('lyrics') && (a.targets || []).includes('cover') ? 'selected' : ''}>歌词 + 封面</option>
                <option value="lyrics" ${(a.targets || []).join(',') === 'lyrics' ? 'selected' : ''}>仅歌词</option>
                <option value="cover" ${(a.targets || []).join(',') === 'cover' ? 'selected' : ''}>仅封面</option>
              </select>
            </label>
          </div>
          <div style="display:flex;gap:8px;margin-top:20px">
            <button class="btn btn-primary" data-action="save-automation">${ICONS.check}<span>保存设置</span></button>
            <button class="btn btn-ghost" data-action="auto-scan-now">立即扫描</button>
            <button class="btn btn-ghost" data-action="auto-fix-now">立即修复一轮</button>
          </div>
          <p class="modal-note" style="margin-top:12px">仅用命令行部署时，可运行 <code class="mono">morg auto --daemon</code> 作为常驻调度器。</p>
        </section>
      </div>

      <div class="auto-grid">
        <section class="card auto-status-card">
          <div class="card-head"><div><div class="card-title">调度器状态</div><div class="card-sub">本次 Web 服务运行期间</div></div>
            <span class="status-pill ${status.running ? '' : 'off'}"><span class="dot"></span>${status.running ? '运行中' : '未运行'}</span></div>
          <div class="auto-status-list">
            <div class="auto-status-row"><span class="k">下次扫描</span><span class="v ${status.next_scan_at ? '' : 'dim'}">${status.next_scan_at ? timeUntil(status.next_scan_at) : '未安排'}</span></div>
            <div class="auto-status-row"><span class="k">下次修复</span><span class="v ${status.next_fix_at ? '' : 'dim'}">${status.next_fix_at ? timeUntil(status.next_fix_at) : '未安排'}</span></div>
            <div class="auto-status-row"><span class="k">上次检查</span><span class="v ${status.last_tick ? '' : 'dim'}">${status.last_tick ? relativeTime(status.last_tick) : '等待首次检查'}</span></div>
            <div class="auto-status-row"><span class="k">扫描任务</span><span class="v ${status.scan_running ? '' : 'dim'}">${status.scan_running ? '正在运行' : '空闲'}</span></div>
            <div class="auto-status-row"><span class="k">修复任务</span><span class="v ${status.fix_running ? '' : 'dim'}">${status.fix_running ? '正在运行' : '空闲'}</span></div>
            <div class="auto-status-row"><span class="k">最后错误</span><span class="v ${status.last_error ? '' : 'dim'}">${status.last_error ? esc(status.last_error) : '无'}</span></div>
          </div>
        </section>
        <section class="card job-panel" id="jobPanel">${renderJobPanel(job)}</section>
      </div>

      <div class="auto-grid">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">格式转换自动化</div><div class="card-sub">默认保持原格式；可整库转、按规则转，替换前自动备份</div></div>
            <span class="status-pill ${c.enabled && convMode !== 'preserve' ? '' : 'off'}"><span class="dot"></span>${c.enabled && convMode !== 'preserve' ? '已启用' : '未启用'}</span></div>
          <div class="switch-list">
            <div class="switch-row"><div class="switch-copy"><b>启用自动转换</b><span>扫描到符合规则的文件后自动排队转换</span></div><label class="toggle"><input type="checkbox" id="convEnabled" ${c.enabled ? 'checked' : ''}><span></span></label></div>
            <div class="switch-row"><div class="switch-copy"><b>替换原文件</b><span>关闭时输出到「转换输出」文件夹，不修改原文件</span></div><label class="toggle"><input type="checkbox" id="convReplace" ${c.replace_original ? 'checked' : ''}><span></span></label></div>
            <div class="switch-row"><div class="switch-copy"><b>保留备份</b><span>替换原文件前保存标签、歌词、封面快照</span></div><label class="toggle"><input type="checkbox" id="convBackup" ${c.keep_backup !== false ? 'checked' : ''}><span></span></label></div>
            <div class="switch-row"><div class="switch-copy"><b>无损源优先</b><span>目标为 FLAC/WAV 时，跳过 MP3/M4A/OGG/Opus 等有损源，避免“假无损”</span></div><label class="toggle"><input type="checkbox" id="convLosslessOnly" ${c.lossless_only !== false ? 'checked' : ''}><span></span></label></div>
          </div>
          <div class="form-inline" style="margin-top:16px">
            <label class="field"><span>转换模式</span>
              <select class="select" id="convMode">
                <option value="preserve" ${convMode === 'preserve' ? 'selected' : ''}>保持原格式（默认）</option>
                <option value="all" ${convMode === 'all' ? 'selected' : ''}>全部转为目标格式</option>
                <option value="rules" ${convMode === 'rules' ? 'selected' : ''}>按来源规则转换</option>
              </select>
            </label>
            <label class="field"><span>目标格式</span><select class="select" id="convTarget">${convOptions(c.target || 'flac', convFormats)}</select></label>
          </div>
          <div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap">
            <button class="btn btn-primary" data-action="save-conversion">${ICONS.check}<span>保存转换设置</span></button>
            <button class="btn btn-ghost" data-action="convert-preview">检测待转换</button>
            <button class="btn btn-ghost" data-action="convert-now">立即转换</button>
          </div>
          <p class="modal-note" style="margin-top:12px">FLAC/WAV 为无损；MP3/M4A/OGG/Opus 会重新编码。转换后标签、歌词、封面会复制到新文件。自动转换需开启「替换原文件」；关闭时请手动点「立即转换」输出到转换输出文件夹。「无损源优先」会跳过有损源转 FLAC/WAV，避免假无损。</p>
        </section>

        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">转换规则与状态</div><div class="card-sub">按来源格式决定目标格式</div></div></div>
          <div id="convRules" class="conv-rules">
            ${ruleRows.map((rule) => `<div class="conv-rule" data-conv-rule>
              <select class="select conv-from">${convOptions(rule.from || 'wav', ['flac','mp3','m4a','ogg','opus','wav','aiff','ape','wv'])}</select>
              <span class="conv-arrow">→</span>
              <select class="select conv-to">${convOptions(rule.to || 'flac', convFormats)}</select>
              <button class="icon-btn" data-action="remove-conv-rule" title="删除规则">×</button>
            </div>`).join('')}
          </div>
          <button class="btn btn-ghost btn-sm" data-action="add-conv-rule" style="margin-top:10px">＋ 添加规则</button>
          <div class="auto-status-list" style="margin-top:16px">
            <div class="auto-status-row"><span class="k">上次转换</span><span class="v ${c.last_run_at ? '' : 'dim'}">${c.last_run_at ? relativeTime(c.last_run_at) : '尚未运行'}</span></div>
            <div class="auto-status-row"><span class="k">上次结果</span><span class="v ${c.last_result ? '' : 'dim'}">${c.last_result ? esc(c.last_result) : '—'}</span></div>
            <div class="auto-status-row"><span class="k">待转换</span><span class="v" id="convPreview">点「检测待转换」</span></div>
          </div>
          <p class="modal-note" style="margin-top:12px">规则模式只转换命中的来源格式；保持原格式模式不会做任何转换。</p>
        </section>
      </div>

      <div class="auto-grid">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">新歌自动建文件夹</div><div class="card-sub">默认关闭；新导入歌曲按歌手/专辑自动归档</div></div>
            <span class="status-pill ${org.enabled ? '' : 'off'}"><span class="dot"></span>${org.enabled ? '已启用' : '未启用'}</span></div>
          <div class="switch-list">
            <div class="switch-row"><div class="switch-copy"><b>启用自动整理</b><span>只在扫描到新歌时整理，不动已有歌曲</span></div><label class="toggle"><input type="checkbox" id="orgEnabled" ${org.enabled ? 'checked' : ''}><span></span></label></div>
          </div>
          <div class="form-inline" style="margin-top:16px">
            <label class="field"><span>目录层级</span>
              <select class="select" id="orgMode">
                <option value="artist_album" ${(org.mode || 'artist_album') === 'artist_album' ? 'selected' : ''}>歌手 / 专辑</option>
                <option value="artist" ${org.mode === 'artist' ? 'selected' : ''}>仅歌手</option>
                <option value="album" ${org.mode === 'album' ? 'selected' : ''}>仅专辑</option>
              </select>
            </label>
            <label class="field"><span>目标根目录</span>
              <select class="select" id="orgBaseDir">${dirOptionsHtml(org.base_dir || '其他', '音乐库根目录')}</select>
            </label>
          </div>
          <div class="form-row" style="margin-top:10px"><div class="form-label">文件名模板</div><input class="input" id="orgFileTemplate" value="${esc(org.file_template || '{artist} - {title}')}"></div>
          <div class="form-row"><div class="form-label">保持不动的歌手 <span class="hint">逗号分隔</span></div><input class="input" id="orgKeepArtists" value="${esc(org.keep_artists || '')}" placeholder="例如：周杰伦"></div>
          <div style="display:flex;gap:8px;margin-top:16px"><button class="btn btn-primary" data-action="save-organization">${ICONS.check}<span>保存自动整理</span></button></div>
        </section>

        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">自动整理规则与状态</div><div class="card-sub">新歌扫描后执行一次</div></div></div>
          <div class="about-rows">
            <div>示例：新歌 <code>/其他/某首歌.flac</code> → <code>/其他/歌手/专辑/歌手 - 歌名.flac</code></div>
            <div>侧车歌词、封面会跟随移动；已有歌曲不会被重新整理。</div>
          </div>
          <div class="auto-status-list" style="margin-top:16px">
            <div class="auto-status-row"><span class="k">上次整理</span><span class="v ${org.last_run_at ? '' : 'dim'}">${org.last_run_at ? relativeTime(org.last_run_at) : '尚未运行'}</span></div>
            <div class="auto-status-row"><span class="k">上次结果</span><span class="v ${org.last_result ? '' : 'dim'}">${org.last_result ? esc(org.last_result) : '—'}</span></div>
            <div class="auto-status-row"><span class="k">整理数量</span><span class="v">${org.last_count || 0} 首</span></div>
          </div>
          <p class="modal-note" style="margin-top:12px">默认关闭。开启后只作用于扫描发现的新歌；想手动处理某一文件夹或歌手，用「文件管理 → 一键整理」。</p>
        </section>
      </div>

      <div class="auto-grid">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">重复歌曲清理</div><div class="card-sub">同名不同歌手不再误判；只清理确认重复</div></div>
            <span class="status-pill ${dup.auto_clean ? '' : 'off'}"><span class="dot"></span>${dup.auto_clean ? '自动清理已开启' : '默认关闭'}</span></div>
          <div class="switch-list">
            <div class="switch-row"><div class="switch-copy"><b>扫描后自动清理确认重复</b><span>只处理“内容相同 / 同歌手同专辑同名同时长”的高置信组</span></div><label class="toggle"><input type="checkbox" id="dupAutoClean" ${dup.auto_clean ? 'checked' : ''}><span></span></label></div>
          </div>
          <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
            <button class="btn btn-primary" data-action="save-duplicates">${ICONS.check}<span>保存自动清理</span></button>
            <button class="btn btn-soft" data-action="auto-clean-duplicates">立即清理确认重复</button>
          </div>
          <p class="modal-note" style="margin-top:12px">清理会把重复文件移到回收站，不直接删除；每组保留体积/位深/码率最好的一份。误判请到音乐库「重复」筛选里点「不是重复」。</p>
        </section>

        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">重复识别状态</div><div class="card-sub">按歌手 + 歌名 + 时长 + 专辑判断</div></div></div>
          <div class="auto-status-list">
            <div class="auto-status-row"><span class="k">当前重复组</span><span class="v">${o.duplicate_groups || 0} 组</span></div>
            <div class="auto-status-row"><span class="k">涉及歌曲</span><span class="v">${(o.filters && o.filters.duplicates) || 0} 首</span></div>
            <div class="auto-status-row"><span class="k">已忽略误判</span><span class="v">${o.duplicate_ignored || 0} 组</span></div>
            <div class="auto-status-row"><span class="k">上次清理</span><span class="v ${dup.last_run_at ? '' : 'dim'}">${dup.last_run_at ? relativeTime(dup.last_run_at) : '尚未运行'}</span></div>
            <div class="auto-status-row"><span class="k">上次结果</span><span class="v ${dup.last_result ? '' : 'dim'}">${dup.last_result ? esc(dup.last_result) : '—'}</span></div>
          </div>
          <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
            <button class="btn btn-ghost btn-sm" data-action="clear-ignored-duplicates">恢复所有忽略</button>
          </div>
        </section>
      </div>
    </div>`;
}

/* -------------------------------------------------------------------------
   设置
   ------------------------------------------------------------------------- */

function providerListHtml(kind) {
  const catalog = (state.settings && state.settings.providers) || [];
  const items = catalog.filter((p) => p[kind]);
  const enabled = state.providersDraft[kind] || [];
  const ordered = [...enabled, ...items.map((p) => p.name).filter((n) => !enabled.includes(n))];
  return ordered.map((name) => {
    const info = items.find((p) => p.name === name) || { label: name };
    const on = enabled.includes(name);
    const pos = enabled.indexOf(name);
    return `<div class="provider-item">
      <label class="checkline" style="flex:1;min-width:0;gap:8px"><input type="checkbox" data-provider-toggle="${kind}" value="${esc(name)}" ${on ? 'checked' : ''}><span class="name">${esc(info.label)}</span></label>
      <span class="kind">${on ? '已启用 · 第 ' + (pos + 1) + ' 位' : '未启用'}</span>
      <span class="arrows">
        <button data-action="provider-move" data-kind="${kind}" data-name="${esc(name)}" data-dir="-1" ${!on || pos <= 0 ? 'disabled' : ''} title="上移">↑</button>
        <button data-action="provider-move" data-kind="${kind}" data-name="${esc(name)}" data-dir="1" ${!on || pos >= enabled.length - 1 ? 'disabled' : ''} title="下移">↓</button>
      </span>
    </div>`;
  }).join('');
}

function settingsCard(icon, title, sub, body, full = false) {
  return `<section class="card settings-card ${full ? 'full' : ''}">
    <div class="settings-head"><span class="settings-icon">${ICONS[icon]}</span><div><div class="settings-title">${esc(title)}</div><div class="settings-sub">${esc(sub)}</div></div></div>
    ${body}
  </section>`;
}

function settingRow(name, desc, control) {
  return `<div class="setting-row"><div class="info"><div class="setting-name">${esc(name)}</div><div class="setting-desc">${esc(desc)}</div></div><div class="setting-control">${control}</div></div>`;
}

function integrationSyncHtml(cfg, key) {
  const data = (cfg && cfg[key]) || {};
  if (!data.enabled) return `<div class="integration-sync muted" data-sync-status="${key}">未启用联动</div>`;
  if (!data.last_sync_at) return `<div class="integration-sync muted" data-sync-status="${key}">尚未检查 · 自动检查或点「立即同步」后显示结果</div>`;
  const ok = Boolean(data.last_sync_ok);
  return `<div class="integration-sync ${ok ? 'sync-ok' : 'sync-fail'}" data-sync-status="${key}">
    <span class="sync-dot"></span>
    <div><b>上次同步：${ok ? '成功' : '失败'}</b><span>${esc(relativeTime(data.last_sync_at))} · ${esc(data.last_sync_message || '')}</span></div>
  </div>`;
}

function updateIntegrationSync(key, lastSync) {
  const cfg = state.settings && state.settings.config;
  if (!cfg || !cfg[key] || !lastSync) return;
  cfg[key].last_sync_at = lastSync.at;
  cfg[key].last_sync_ok = lastSync.ok;
  cfg[key].last_sync_message = lastSync.message;
  const old = document.querySelector(`[data-sync-status="${key}"]`);
  if (old) old.outerHTML = integrationSyncHtml(cfg, key);
}

function renderSettings() {
  const s = state.settings;
  if (!s) { $('#view').innerHTML = '<div class="boot"><div class="boot-orb"></div><p>正在读取设置…</p></div>'; return; }
  const cfg = s.config;
  const hasPassword = s.has_password;
  const hasJellyKey = Boolean(s.has_jellyfin_key);
  const stats = (state.overview && state.overview.stats) || {};
  const totalTracks = Number(stats.total || 0);
  const lyricsCoverage = totalTracks ? Math.round(((totalTracks - Number(stats.missing_lyrics || 0)) * 100) / totalTracks) : 0;
  const coverCoverage = totalTracks ? Math.round(((totalTracks - Number(stats.missing_cover || 0)) * 100) / totalTracks) : 0;
  const playbackQualityValue = (cfg.playback && cfg.playback.quality) || 'original';
  const playbackIsOriginal = playbackQualityValue === 'original';
  const playbackLabel = playbackQualityLabel(playbackQualityValue);
  const path = s.music_dir || '';
  const hasPath = Boolean(path);
  $('#view').innerHTML = `
    <div class="settings">
      <div class="settings-grid">
        ${settingsCard('folder', '音乐库', '所有歌曲、歌词与封面都保存在这个目录', `
          <div class="path-box"><span>${esc(path || '尚未选择音乐文件夹')}</span><span class="actions">
            <button class="btn btn-ghost btn-sm" data-action="open-folder">${hasPath ? '更换' : '选择目录'}</button>
            <button class="btn btn-soft btn-sm" data-action="rescan" ${hasPath ? '' : 'disabled'}>增量扫描</button>
            <button class="btn btn-ghost btn-sm" data-action="full-scan" ${hasPath ? '' : 'disabled'}>全量重扫</button>
          </span></div>
          <p class="modal-note" style="margin-top:12px">更换目录会清空当前索引并重新扫描；音频文件本身不会被移动或删除。</p>
          <div class="settings-mini-stats">
            <div><b>${stats.total ?? '—'}</b><span>曲目</span></div>
            <div><b>${stats.albums ?? '—'}</b><span>专辑</span></div>
            <div><b>${stats.health_score ?? '—'}</b><span>健康度</span></div>
          </div>
          <p class="settings-note">启动扫描 + 目录变化监听 + 每 30 分钟增量扫描；曲库变化会自动进入索引。</p>
          <div class="format-grid">
            <span>FLAC</span><span>MP3</span><span>M4A</span><span>OGG</span>
            <span>WAV</span><span>AIFF</span><span>APE</span><span>WV</span>
          </div>`)}

        ${settingsCard('list', '外置歌词清理', '曲库歌词覆盖与 .lrc 文件统计要分开看；这里清理的是外置歌词文件', `
          <div id="lrcSummary" class="lrc-summary"><div class="lrc-loading">正在检查 .lrc 文件…</div></div>
          <div class="lrc-options">
            <label class="checkline"><input type="checkbox" id="lrcStatusRedundant" checked> 已有内嵌歌词的 .lrc（可安全清理）</label>
            <label class="checkline"><input type="checkbox" id="lrcStatusOrphan" checked> 没有对应音频的 .lrc（可安全清理）</label>
            <label class="checkline warn"><input type="checkbox" id="lrcStatusSidecarOnly"> 仅外置 .lrc（删除后该曲将没有歌词）</label>
          </div>
          <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
            <button class="btn btn-ghost btn-sm" data-action="lrc-scan">重新扫描</button>
            <button class="btn btn-soft btn-sm" data-action="lrc-embed">把外置歌词写入内嵌</button>
            <button class="btn btn-ghost btn-sm" data-action="lrc-export">在歌曲旁生成 .lrc</button>
            <button class="btn btn-ghost btn-sm" data-action="lrc-clean">清理选中</button>
          </div>
          <p class="modal-note" style="margin-top:10px">清理会移动到数据目录的 <code class="mono">trash/lrc-*</code>，不是直接删除，可随时找回。</p>
          <p class="settings-note">推荐顺序：重新扫描 → 把外置歌词写入内嵌 → 再清理冗余/失联文件。</p>`)}

        ${settingsCard('lyrics', '歌词', '内嵌优先，可选同时写 .lrc 文件', `
          ${settingRow('繁转简', '把繁体歌词转换为简体中文（需要 zhconv）', `<label class="toggle"><input type="checkbox" data-setting="repair.simplified" ${cfg.repair.simplified ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('允许纯文本歌词', '没有时间轴的歌词也写入（播放器将静态显示）', `<label class="toggle"><input type="checkbox" data-setting="repair.allow_plain_lyrics" ${cfg.repair.allow_plain_lyrics ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('最少字符数', '低于该长度的歌词视为无效', `<input class="input" type="number" min="5" max="500" data-setting="repair.min_lyrics_chars" value="${cfg.repair.min_lyrics_chars}">`)}
          ${settingRow('同时写入 .lrc', '在歌曲旁边生成同名外置歌词；Jellyfin 显示歌词需要（默认开启）', `<label class="toggle"><input type="checkbox" data-setting="repair.write_lrc" ${cfg.repair.write_lrc ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('自动修正占位标题', 'track 04 / Audio 3 等占位标题按候选自动修正', `<label class="toggle"><input type="checkbox" data-setting="repair.fix_placeholder_tags" ${cfg.repair.fix_placeholder_tags ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('覆盖已有歌词', '修复时替换已有歌词（手动修复总是可以覆盖）', `<label class="toggle"><input type="checkbox" data-setting="repair.overwrite_lyrics" ${cfg.repair.overwrite_lyrics ? 'checked' : ''}><span></span></label>`)}
          <p class="settings-note">当前 ${stats.synced_lyrics ?? '—'} 首逐行歌词 · ${lyricsCoverage}% 歌词覆盖；内嵌优先，播放器会直接读取音频标签。</p>`)}

        ${settingsCard('image', '封面', '统一转为 JPEG，兼顾兼容性与体积', `
          ${settingRow('最小尺寸', '低于该尺寸的封面不使用（像素）', `<input class="input" type="number" min="100" max="2000" data-setting="repair.min_cover_size" value="${cfg.repair.min_cover_size}">`)}
          ${settingRow('最大尺寸', '超过后等比缩小（像素）', `<input class="input" type="number" min="200" max="4000" data-setting="repair.max_cover_size" value="${cfg.repair.max_cover_size}">`)}
          ${settingRow('JPEG 质量', '范围 60–100', `<input class="input" type="number" min="60" max="100" data-setting="repair.jpeg_quality" value="${cfg.repair.jpeg_quality}">`)}
          ${settingRow('覆盖已有封面', '修复时替换已有封面', `<label class="toggle"><input type="checkbox" data-setting="repair.overwrite_cover" ${cfg.repair.overwrite_cover ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('同时写入封面文件', '生成与歌曲同名的 .jpg 文件', `<label class="toggle"><input type="checkbox" data-setting="repair.write_cover_file" ${cfg.repair.write_cover_file ? 'checked' : ''}><span></span></label>`)}
          <div class="settings-mini-stats">
            <div><b>${stats.embedded_covers ?? '—'}</b><span>已内嵌</span></div>
            <div><b>${stats.missing_cover ?? '—'}</b><span>缺失</span></div>
            <div><b>${coverCoverage}%</b><span>覆盖率</span></div>
          </div>`)}

        ${settingsCard('zap', '在线数据源', '按顺序尝试，失败会自动降级', `
          <div class="provider-columns">
            <div class="form-row"><div class="form-label">歌词数据源 <span class="hint">拖动顺序即优先级</span></div><div class="provider-order" id="providerLyrics">${providerListHtml('lyrics')}</div></div>
            <div class="form-row"><div class="form-label">封面数据源</div><div class="provider-order" id="providerCover">${providerListHtml('cover')}</div></div>
          </div>
          <div class="form-inline">
            <label class="field"><span>请求超时（秒）</span><input class="input" type="number" min="3" max="30" data-setting="providers.timeout" value="${cfg.providers.timeout}"></label>
            <label class="field"><span>自动应用最低分</span><input class="input" type="number" min="0" max="100" data-setting="providers.min_score" value="${cfg.providers.min_score}"></label>
          </div>
          <div style="display:flex;gap:8px;margin-top:14px"><button class="btn btn-ghost btn-sm" data-action="test-providers">测试连通性</button></div>
          <div id="providerTestResult" class="modal-note" style="margin-top:10px"></div>`)}

        ${settingsCard('shield', '备份与撤销', '每次写入标签前都会保存快照', `
          ${settingRow('自动备份', '关闭后无法从插件内撤销修复', `<label class="toggle"><input type="checkbox" data-setting="repair.backup" ${cfg.repair.backup ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('最多保留备份', '超出后自动清理最旧的快照', `<input class="input" type="number" min="20" max="5000" data-setting="repair.max_backups" value="${cfg.repair.max_backups}">`)}
          <p class="modal-note" style="margin-top:12px">备份位于 <code class="mono">${esc(s.paths.backups)}</code>，按文件哈希分目录保存。</p>
          <div class="settings-bullets">
            <span>每首歌曲独立目录，包含标签、歌词和封面快照</span>
            <span>按时间保留最近 ${cfg.repair.max_backups} 份，自动清理旧快照</span>
            <span>关闭自动备份后，已写入的歌曲将无法从插件内撤销</span>
          </div>`)}

        ${settingsCard('settings', 'Web 访问', '局域网内可直接访问；建议设置访问密码', `
          ${settingRow('访问密码', hasPassword ? '已开启密码保护' : '当前未设置密码，同网段设备可直接打开', `<span class="badge ${hasPassword ? 'badge-ok' : 'badge-warn'}">${hasPassword ? '已启用' : '未启用'}</span>`)}
          <div class="setting-input-row" style="margin-top:10px"><input class="input" id="newPassword" type="password" placeholder="设置新密码（至少 4 位）" autocomplete="new-password"><button class="btn btn-soft btn-sm" data-action="save-password">保存</button></div>
          ${hasPassword ? '<label class="checkline" style="margin-top:10px"><input type="checkbox" id="clearPassword">关闭密码保护</label>' : ''}
          ${settingRow('本设备免密码登录天数', '仅当前浏览器/设备生效；新设备第一次打开仍需密码。0 = 每次刷新都要密码', `<div class="setting-input-row"><input class="input input-wide" id="rememberDays" type="number" min="0" max="365" value="${Number(s.device_remember_days || 0)}"><button class="btn btn-soft btn-sm" data-action="save-remember-days">保存天数</button></div>`)}
          ${settingRow('服务端口', '修改后需要重启 Web 服务', `<input class="input input-wide" type="number" min="1" max="65535" data-setting="web.port" value="${cfg.web.port}">`)}
          <div class="setting-row"><div class="info"><div class="setting-name">访问地址</div><div class="setting-desc">手机 / 平板与树莓派在同一局域网即可</div></div><div class="setting-control"><code class="mono" style="font-size:11px">http://${esc(location.hostname)}:${cfg.web.port}</code></div></div>
          <p class="settings-note">${hasPassword ? `密码保护已开启；${Number(s.device_remember_days || 0) > 0 ? `本设备 ${Number(s.device_remember_days || 0)} 天内免密码登录` : '本设备每次刷新或重新进入都需要输入密码'}。` : '当前无密码，仅建议在可信局域网内使用；如需外网访问请配置 HTTPS 反向代理。'}</p>`)}

        ${settingsCard('play', 'Navidrome 联动', '自动保持曲目同步，数据库损坏时自动备份修复', `
          ${settingRow('启用联动', '通过 Subsonic API 通知 Navidrome', `<label class="toggle"><input type="checkbox" data-setting="navidrome.enabled" ${cfg.navidrome.enabled ? 'checked' : ''}><span></span></label>`)}
          <label class="field" style="margin-bottom:10px"><span>服务器地址</span><input class="input" data-setting="navidrome.url" value="${esc(cfg.navidrome.url || '')}" placeholder="http://192.168.1.100:4533"></label>
          <div class="form-inline">
            <label class="field"><span>用户名</span><input class="input" data-setting="navidrome.username" value="${esc(cfg.navidrome.username || '')}"></label>
            <label class="field"><span>密码</span><input class="input" type="password" data-setting="navidrome.password" value="" placeholder="留空则不修改"></label>
          </div>
          ${settingRow('自动保持同步', '定期比对曲库与 Navidrome 曲目数；发现缺少歌曲时自动重新扫描', `<label class="toggle"><input type="checkbox" data-setting="navidrome.auto_sync" ${cfg.navidrome.auto_sync !== false ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('数据库损坏时自动修复', '扫描报数据库损坏时，自动备份旧库并重建数据库（需要服务用户可以运行 docker）', `<label class="toggle"><input type="checkbox" data-setting="navidrome.auto_repair" ${cfg.navidrome.auto_repair !== false ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('自动补全歌手头像', '把歌手图片写入音乐目录 artist-images 并通知 Navidrome 刷新；新歌手会自动补图', `<label class="toggle"><input type="checkbox" data-setting="navidrome.artist_sync" ${cfg.navidrome.artist_sync !== false ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('修复后自动扫描', '每轮批量修复结束后自动触发一次扫描', `<label class="toggle"><input type="checkbox" data-setting="navidrome.rescan_after_fix" ${cfg.navidrome.rescan_after_fix ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('刷新缺失封面', '通过 docker 调用 Navidrome artwork reprocess；需要服务用户有 docker 权限', `<label class="toggle"><input type="checkbox" data-setting="navidrome.refresh_artwork" ${cfg.navidrome.refresh_artwork ? 'checked' : ''}><span></span></label>`)}
          ${settingRow('清理缺失记录', '自动把移动/改标签后留下的幽灵记录重映射到现有文件', `<label class="toggle"><input type="checkbox" data-setting="navidrome.remap_missing" ${cfg.navidrome.remap_missing ? 'checked' : ''}><span></span></label>`)}
          <div style="display:flex;gap:8px;margin-top:14px"><button class="btn btn-ghost btn-sm" data-action="test-navidrome">测试连接</button><button class="btn btn-ghost btn-sm" data-action="navidrome-rescan">立即同步</button></div>
          <div id="navidromeResult" class="modal-note" style="margin-top:10px"></div>
          ${integrationSyncHtml(cfg, 'navidrome')}
          <div class="modal-note" data-artist-sync-status="navidrome" style="margin-top:8px">${cfg.navidrome.last_artist_sync_message ? `${esc(cfg.navidrome.last_artist_sync_message)}${cfg.navidrome.last_artist_sync_at ? ' · ' + esc(relativeTime(cfg.navidrome.last_artist_sync_at)) : ''}` : '歌手头像：尚未同步（自动或点「立即同步」后补全）'}</div>
          <p class="settings-note">${cfg.navidrome.enabled ? '联动已启用；会自动核对曲目数并补齐歌手头像（含新歌手），数据库损坏时自动备份修复并重扫。' : '当前未启用；保存并测试连接后可开启自动同步、修复与歌手头像补全。'}</p>`)}

        ${settingsCard('play', 'Jellyfin 联动', '修复完成后让 Jellyfin 刷新媒体库', `
          <div class="settings-head" style="margin-bottom:12px"><div><div class="settings-title" style="font-size:13px">API Key 状态</div><div class="settings-sub">在 Jellyfin 控制台 → 高级 → API 密钥中创建</div></div><span class="badge ${hasJellyKey ? 'badge-ok' : 'badge-warn'}" style="margin-left:auto">${hasJellyKey ? '已配置' : '未配置'}</span></div>
          ${settingRow('启用联动', '通过 Jellyfin Web API 刷新媒体库', `<label class="toggle"><input type="checkbox" data-setting="jellyfin.enabled" ${cfg.jellyfin.enabled ? 'checked' : ''}><span></span></label>`)}
          <label class="field" style="margin-bottom:10px"><span>服务器地址</span><input class="input" data-setting="jellyfin.url" value="${esc(cfg.jellyfin.url || '')}" placeholder="http://192.168.1.100:8096"></label>
          <label class="field" style="margin-bottom:10px"><span>API Key</span><input class="input" type="password" data-setting="jellyfin.api_key" value="" placeholder="${hasJellyKey ? '已保存，留空则不修改' : '粘贴 API Key'}"></label>
          ${settingRow('修复后自动刷新', '每轮批量修复结束后自动触发一次刷新', `<label class="toggle"><input type="checkbox" data-setting="jellyfin.refresh_after_fix" ${cfg.jellyfin.refresh_after_fix ? 'checked' : ''}><span></span></label>`)}
          <div style="display:flex;gap:8px;margin-top:14px"><button class="btn btn-ghost btn-sm" data-action="test-jellyfin">测试连接</button><button class="btn btn-ghost btn-sm" data-action="jellyfin-refresh">立即刷新</button></div>
          <div id="jellyfinResult" class="modal-note" style="margin-top:10px"></div>
          ${integrationSyncHtml(cfg, 'jellyfin')}`)}

        ${settingsCard('check', '播放音质', playbackIsOriginal ? '原始文件直通，不做二次编码' : '服务端实时转码，默认仍然直通', `
          ${settingRow('播放模式', '默认原始文件直通；修改后下一首生效', `<select class="select" data-setting="playback.quality" style="width:150px">
            <option value="original" ${playbackIsOriginal ? 'selected' : ''}>原始文件直通</option>
            <option value="flac_48" ${playbackQualityValue === 'flac_48' ? 'selected' : ''}>FLAC 48kHz 兼容</option>
            <option value="mp3_320" ${playbackQualityValue === 'mp3_320' ? 'selected' : ''}>MP3 320 kbps</option>
            <option value="mp3_192" ${playbackQualityValue === 'mp3_192' ? 'selected' : ''}>MP3 192 kbps</option>
            <option value="mp3_128" ${playbackQualityValue === 'mp3_128' ? 'selected' : ''}>MP3 128 kbps</option>
            <option value="aac_256" ${playbackQualityValue === 'aac_256' ? 'selected' : ''}>AAC 256 kbps</option>
            <option value="opus_192" ${playbackQualityValue === 'opus_192' ? 'selected' : ''}>Opus 192 kbps</option>
          </select>`)}
          <div class="about-rows">
            <div>当前模式：<span style="color:${playbackIsOriginal ? 'var(--green)' : 'var(--warn)'}">${esc(playbackLabel)}</span></div>
            <div>传输方式：${playbackIsOriginal ? 'HTTP Range 直读原始文件' : 'HTTP 实时转码流（不支持拖动）'}</div>
            <div>转码 / 降采样：<span style="color:${playbackIsOriginal ? 'var(--green)' : 'var(--warn)'}">${playbackIsOriginal ? '关闭' : '开启'}</span></div>
            <div>支持格式：FLAC / MP3 / M4A / OGG / WAV / AIFF</div>
          </div>
          <div style="display:flex;gap:6px;margin-top:12px;flex-wrap:wrap">
            <span class="badge ${playbackIsOriginal ? 'badge-ok' : 'badge-warn'}">${playbackIsOriginal ? '无损优先' : '服务端转码'}</span>
            <span class="badge badge-accent">${esc(playbackLabel)}</span>
          </div>
          <div class="format-grid">
            <span>FLAC</span><span>MP3</span><span>M4A</span><span>OGG</span>
            <span>WAV</span><span>AIFF</span><span>APE</span><span>WV</span>
          </div>
          <p class="settings-note">${playbackIsOriginal ? '浏览器最终输出受系统音频设备限制；插件不转码、不降采样。' : '转码仅影响浏览器播放，不修改文件；转码流不支持拖动进度。'}</p>`)}

        ${settingsCard('check', '关于', '本地音乐整理小插件', `
          <div class="about-rows">
            <div>版本：<code>v${esc(s.version || '')}</code></div>
            <div>数据目录：<code>${esc(s.paths.home)}</code></div>
            <div>配置文件：<code>${esc(s.paths.config)}</code></div>
            <div>数据库：<code>${esc(s.paths.database)}</code></div>
            <div>命令行：<code>morg --help</code> · Web 与 CLI 共用同一份曲库</div>
          </div>`, true)}

        ${settingsCard('list', '回收站', '删除的歌曲与文件会先保留在这里，可以查看并恢复', `
          <div class="trash-entry">
            <div>
              <b>最近删除的文件</b>
              <p>和电脑回收站一样，支持按文件恢复；恢复后会重新扫描入库。</p>
            </div>
            <button class="btn btn-primary" data-action="open-trash">打开回收站</button>
          </div>`, true)}
      </div>

      <div class="settings-save-bar">
        <span class="text">修改后点击保存，部分设置立即生效</span>
        <span class="spacer"></span>
        <button class="btn btn-ghost" data-action="reload-settings">还原</button>
        <button class="btn btn-primary" data-action="save-settings">${ICONS.check}<span>保存设置</span></button>
      </div>
    </div>`;
  if (state.overview && state.overview.initialized) loadLrcStats();
}

async function openTrash() {
  let data;
  try {
    data = await api('/api/trash');
  } catch (err) {
    toast(err.message, 'err');
    return;
  }
  const items = data.items || [];
  const rows = items.map((item) => `
    <label class="trash-row">
      <input type="checkbox" data-trash-id="${esc(item.id)}">
      <span class="trash-main"><b>${esc(item.name)}</b><small>${esc(item.original_path)}</small></span>
      <span class="trash-size">${fmtSize(item.size)}</span>
      <span class="trash-time">${esc((item.mtime || '').replace('T', ' ').slice(0, 16))}</span>
    </label>`).join('');
  openModal(`
    <div class="modal-head"><div><div class="modal-title">回收站</div><div class="modal-sub">共 ${data.count || 0} 个文件 · ${fmtSize(data.size || 0)}</div></div><button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button></div>
    <div class="modal-body">
      <div class="trash-toolbar"><label class="checkline"><input type="checkbox" id="trashSelectAll"> 全选当前列表</label><span class="trash-info">占用 ${fmtSize(data.size || 0)} · 共 ${data.count || 0} 个文件</span><span class="spacer"></span><button class="btn btn-ghost btn-sm" data-action="trash-restore-all">全部恢复</button><button class="btn btn-danger btn-sm" data-action="trash-delete-selected">永久删除选中</button><button class="btn btn-danger btn-sm" data-action="trash-clear">清空回收站</button></div>
      <div class="trash-list">${rows || '<div class="empty-note">回收站是空的</div>'}</div>
    </div>
    <div class="modal-foot"><span class="modal-note">恢复：移回原音乐目录并重新扫描入库。永久删除：立即删除，不能恢复。</span><span class="spacer"></span><button class="btn btn-ghost" data-action="close-modal">关闭</button><button class="btn btn-primary" data-action="trash-restore">恢复选中</button></div>`, { wide: true });
}

async function restoreTrash(ids) {
  if (!ids.length) { toast('请先选择要恢复的文件', 'err'); return; }
  try {
    const result = await api('/api/trash/restore', { method: 'POST', body: { items: ids } });
    if (result.errors && result.errors.length) {
      toast(`恢复了 ${result.restored.length} 个，失败 ${result.errors.length} 个`, 'err');
    } else {
      toast(`已恢复 ${result.restored.length} 个文件`);
    }
    closeModal();
    state.settings = null;
    await loadSettings();
    renderSettings();
    loadOverview().catch(() => {});
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function permanentlyDeleteTrash(mode) {
  let ids = [];
  if (mode === 'selected') {
    ids = $$('#modalRoot input[data-trash-id]:checked').map((input) => input.dataset.trashId).filter(Boolean);
    if (!ids.length) { toast('请先选择要永久删除的文件', 'err'); return; }
  }
  const ok = await confirmDialog(
    mode === 'all' ? '清空回收站？' : '永久删除选中文件？',
    mode === 'all' ? '将永久删除回收站中的全部文件，无法恢复。' : `将永久删除选中的 ${ids.length} 个文件，无法恢复。`,
    mode === 'all' ? '清空回收站' : '永久删除'
  );
  if (!ok) { await openTrash(); return; }
  try {
    const data = mode === 'all'
      ? await api('/api/trash/clear', { method: 'POST', body: {} })
      : await api('/api/trash/delete', { method: 'POST', body: { items: ids } });
    if (data.errors && data.errors.length) {
      toast(`已处理，仍有 ${data.errors.length} 个文件删除失败`, 'err');
    } else {
      toast(mode === 'all' ? `已清空 ${data.removed || 0} 个文件` : `已永久删除 ${data.removed?.length || 0} 个文件`, 'ok');
    }
    await openTrash();
    loadOverview().catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
}

async function loadSettings() {
  if (state.settings) return;
  const data = await api('/api/settings');
  state.settings = data;
  state.settings.version = state.overview ? state.overview.version : '';
  state.providersDraft = {
    lyrics: [...(data.config.providers.lyrics || [])],
    cover: [...(data.config.providers.cover || [])],
  };
}

function lrcSummaryHtml() {
  if (state.lrcLoading) {
    return '<div class="lrc-loading"><span class="boot-orb" style="width:24px;height:24px;border-width:2px"></span> 正在统计 .lrc 文件…</div>';
  }
  const data = state.lrcStats;
  if (!data) return '<div class="lrc-loading">点击「重新扫描」检查外置歌词</div>';
  const c = data.counts || {};
  const inst = (state.overview && state.overview.stats && state.overview.stats.instrumental) || 0;
  const st = (state.overview && state.overview.stats) || {};
  const embedded = Math.max(0, (st.total || 0) - (st.missing_lyrics || 0));
  return `
    <div class="lrc-stat"><span class="num">${embedded}</span><span class="lbl">内嵌歌词</span><span class="hint">曲库歌曲</span></div>
    <div class="lrc-stat"><span class="num">${c.total || 0}</span><span class="lbl">.lrc 文件总数</span><span class="hint">${fmtSize(c.size)}</span></div>
    <div class="lrc-stat ok"><span class="num">${c.redundant || 0}</span><span class="lbl">冗余 .lrc</span><span class="hint">${inst ? '另有 ' + inst + ' 首纯音乐' : '音频内已有歌词'}</span></div>
    <div class="lrc-stat warn"><span class="num">${c.orphan || 0}</span><span class="lbl">失联 .lrc</span><span class="hint">找不到对应音频文件</span></div>
    <div class="lrc-stat ${c.sidecar_only ? 'danger' : ''}"><span class="num">${c.sidecar_only || 0}</span><span class="lbl">仅外置 .lrc</span><span class="hint">删除后该曲目将没有歌词</span></div>`;
}

function updateLrcSummary() {
  const box = $('#lrcSummary');
  if (box) box.innerHTML = lrcSummaryHtml();
}

async function loadLrcStats() {
  if (state.lrcLoading) return;
  state.lrcLoading = true;
  updateLrcSummary();
  try {
    const data = await api('/api/lrc/scan');
    state.lrcStats = data;
  } catch (err) {
    state.lrcStats = null;
    const box = $('#lrcSummary');
    if (box) box.innerHTML = `<div class="lrc-loading" style="color:var(--red)">${esc(err.message)}</div>`;
  } finally {
    state.lrcLoading = false;
    updateLrcSummary();
  }
}

async function cleanLrc() {
  const statuses = [];
  if ($('#lrcStatusRedundant') && $('#lrcStatusRedundant').checked) statuses.push('redundant');
  if ($('#lrcStatusOrphan') && $('#lrcStatusOrphan').checked) statuses.push('orphan');
  if ($('#lrcStatusSidecarOnly') && $('#lrcStatusSidecarOnly').checked) statuses.push('sidecar_only');
  if (!statuses.length) { toast('请先选择要清理的类型', 'err'); return; }
  const c = (state.lrcStats && state.lrcStats.counts) || {};
  let total = 0;
  if (statuses.includes('redundant')) total += c.redundant || 0;
  if (statuses.includes('orphan')) total += c.orphan || 0;
  if (statuses.includes('sidecar_only')) total += c.sidecar_only || 0;
  if (!total) { toast('当前选择没有可清理的文件', 'ok', 2200); return; }
  const warning = statuses.includes('sidecar_only')
    ? `<br><br><strong style="color:var(--red)">你勾选了「仅外置歌词」：${c.sidecar_only || 0} 首歌删除后将失去歌词。</strong>`
    : '';
  const ok = await confirmDialog(
    '清理外置歌词',
    `将把 <strong>${total}</strong> 个 .lrc 移动到数据目录的回收站（lrc-*），不会直接删除。${warning}`,
    '开始清理'
  );
  if (!ok) return;
  try {
    const res = await api('/api/lrc/clean', { method: 'POST', body: { statuses } });
    const count = (res.moved || []).length;
    toast(`已移动 ${count} 个 .lrc 到回收站`);
    if ((res.errors || []).length) toast(`有 ${res.errors.length} 个文件未能移动`, 'err');
    state.lrcStats = null;
    await loadLrcStats();
    loadOverview().catch(() => {});
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function testJellyfin() {
  const box = $('#jellyfinResult');
  if (box) box.textContent = '正在连接…';
  try {
    const body = {
      enabled: true,
      url: ($('[data-setting="jellyfin.url"]') || {}).value || '',
      api_key: ($('[data-setting="jellyfin.api_key"]') || {}).value || '',
    };
    const res = await api('/api/jellyfin/test', { method: 'POST', body });
    const info = res.info || {};
    if (box) {
      box.innerHTML = res.connected
        ? `<span style="color:var(--green)">连接成功：${esc(info.name || 'Jellyfin')} ${esc(info.version || '')}</span>`
        : `<span style="color:var(--red)">${esc(info.error || '连接失败')}</span>`;
    }
  } catch (err) {
    if (box) box.innerHTML = `<span style="color:var(--red)">${esc(err.message)}</span>`;
  }
}

async function refreshJellyfin() {
  const box = $('#jellyfinResult');
  if (box) box.textContent = '正在通知 Jellyfin…';
  try {
    const body = {
      enabled: true,
      url: ($('[data-setting="jellyfin.url"]') || {}).value || '',
      api_key: ($('[data-setting="jellyfin.api_key"]') || {}).value || '',
    };
    const res = await api('/api/jellyfin/refresh', { method: 'POST', body });
    if (box) {
      box.innerHTML = `<span style="color:${res.refreshed ? 'var(--green)' : 'var(--red)'}">${esc(res.message)}</span>`;
    }
    updateIntegrationSync('jellyfin', res.last_sync);
  } catch (err) {
    if (box) box.innerHTML = `<span style="color:var(--red)">${esc(err.message)}</span>`;
  }
}

function collectSettings() {
  const cfg = clone(state.settings.config);
  $$('[data-setting]').forEach((el) => {
    let value;
    if (el.type === 'checkbox') value = el.checked;
    else if (el.type === 'number') value = Number(el.value || 0);
    else value = el.value;
    setDeep(cfg, el.dataset.setting, value);
  });
  cfg.providers.lyrics = [...state.providersDraft.lyrics];
  cfg.providers.cover = [...state.providersDraft.cover];
  return cfg;
}

async function saveSettings() {
  try {
    const cfg = collectSettings();
    const payload = { config: cfg };
    const password = $('#newPassword') ? $('#newPassword').value.trim() : '';
    if (password) payload.new_password = password;
    const clear = $('#clearPassword') ? $('#clearPassword').checked : false;
    if (clear) payload.clear_password = true;
    const data = await api('/api/settings', { method: 'PUT', body: payload });
    state.settings.config = data.config;
    toast((data.errors && data.errors.length) ? '设置已保存（有提示：' + data.errors[0] + '）' : '设置已保存');
    await loadOverview();
    state.settings = null;
    await loadSettings();
    renderSettings();
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* -------------------------------------------------------------------------
   播放器
   ------------------------------------------------------------------------- */

function updatePlayerShell() {
  const t = state.current;
  if (!t) return;
  $('#pbCover').src = t.cover_url;
  $('#pbTitle').textContent = t.title;
  $('#pbArtist').textContent = t.artist_display + (t.album ? ' · ' + t.album : '');
  const fav = $('#pbFav');
  fav.classList.toggle('active', !!t.favorite);
  $('#pbQuality').textContent = t.quality || (t.ext || '').toUpperCase();
  $('#pbQuality').title = playbackQuality() === 'original'
    ? '原始文件直通，不做转码'
    : `${playbackQualityLabel()} 实时转码，不支持拖动`;
  $$('.track-row').forEach((row) => {
    const isCurrent = Number(row.dataset.trackId) === t.id;
    row.classList.toggle('playing', isCurrent);
  });
}

function renderNowPlaying() {
  const t = state.current;
  if (!t) return;
  $('#npTitle').textContent = t.title;
  $('#npArtist').textContent = t.artist_display + (t.album ? ' · ' + t.album : '');
  $('#npCover').src = t.cover_url;
  syncCoverSpin();
  $('#npGlow').style.backgroundImage = `url("${t.cover_url}")`;
  $('#npBackdrop').style.backgroundImage = `url("${t.cover_url}")`;
  $('#npMeta').innerHTML = `
    <span class="badge badge-accent">${esc(t.quality || t.ext)}</span>
    <span class="badge ${playbackQuality() === 'original' ? 'badge-ok' : 'badge-warn'}">${esc(playbackQualityLabel())}</span>
    ${t.lyrics_synced ? '<span class="badge badge-ok">逐行歌词</span>' : t.has_lyrics ? '<span class="badge">纯文本歌词</span>' : '<span class="badge badge-bad">缺歌词</span>'}
    ${t.has_cover ? '' : '<span class="badge badge-bad">缺封面</span>'}`;
  $('#npDur').textContent = t.duration_text;
  $('#pbDur').textContent = t.duration_text;
  updatePlayIcons();
  updatePlayModeUI();
  updateOffsetLabel();
}

function updatePlayIcons() {
  const playing = !audio.paused && !!state.current;
  document.body.classList.toggle('is-playing', playing);
  const html = playing ? ICONS.pause : ICONS.play;
  const pb = $('#pbPlayIcon');
  const np = $('#npPlayIcon');
  if (pb) pb.outerHTML = html.replace('<svg', '<svg id="pbPlayIcon"');
  if (np) np.outerHTML = html.replace('<svg', '<svg id="npPlayIcon"');
}

function buildEqBars() {
  const make = (root, count) => {
    if (!root) return;
    root.innerHTML = '';
    for (let i = 0; i < count; i += 1) {
      const bar = document.createElement('span');
      bar.style.height = '3px';
      bar.style.opacity = '0.4';
      root.appendChild(bar);
    }
  };
  const count = window.innerWidth < 560 ? 40 : 56;
  make($('#pbEq'), count);
  make($('#npEq'), count);
}

function showPlayerBar() {
  const bar = $('#playerBar');
  if (!bar) return;
  bar.classList.remove('idle-hidden');
  clearTimeout(state.playerHideTimer);
  state.playerHideTimer = null;
}

function schedulePlayerHide() {
  clearTimeout(state.playerHideTimer);
  state.playerHideTimer = setTimeout(() => {
    if (!audio.paused) return;
    const bar = $('#playerBar');
    if (bar) bar.classList.add('idle-hidden');
  }, 3000);
}

function initAudioAnalyser() {
  if (state.audioCtx) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    state.audioCtx = new Ctx();
    state.audioSource = state.audioCtx.createMediaElementSource(audio);
    state.audioAnalyser = state.audioCtx.createAnalyser();
    // 与 Aether-Core 相同的 FFT 与平滑参数
    state.audioAnalyser.fftSize = 256;
    state.audioAnalyser.smoothingTimeConstant = 0.72;
    state.audioSource.connect(state.audioAnalyser);
    state.audioAnalyser.connect(state.audioCtx.destination);
  } catch (err) {
    state.audioCtx = null;
    state.audioAnalyser = null;
    state.audioSource = null;
  }
}

function stopEq() {
  cancelAnimationFrame(state.eqRaf);
  state.eqRaf = 0;
  $$('.eq-bars span').forEach((bar) => {
    bar.style.height = '3px';
    bar.style.opacity = '0.4';
  });
}

function startEq() {
  initAudioAnalyser();
  if (state.audioCtx && state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
  cancelAnimationFrame(state.eqRaf);
  const analyser = state.audioAnalyser;
  const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
  const roots = $$('.eq-bars');
  const mobile = window.innerWidth < 560;
  let frame = 0;
  const tick = () => {
    if (audio.paused) { stopEq(); return; }
    if (analyser && data) analyser.getByteFrequencyData(data);
    const t = performance.now() / 1000;
    frame += 1;
    roots.forEach((root) => {
      const bars = root.querySelectorAll('span');
      if (!bars.length) return;
      const bottom = root.id === 'pbEq';
      const maxH = bottom ? 34 : (mobile ? 27 : 37);
      const center = (bars.length - 1) / 2;
      const recolor = frame % 6 === 0;
      const rawValues = [];
      bars.forEach((bar, i) => {
        const d = center <= 0 ? 0 : Math.abs(i - center) / center;
        const idx = data ? Math.floor(Math.pow(1 - d, 0.7) * (data.length - 1)) : 0;
        const weight = 0.5 + 0.5 * (1 - d);
        rawValues.push(data ? (data[idx] / 255) * weight : 0);
      });
      bars.forEach((bar, i) => {
        const value = rawValues[i];
        bar.style.height = `${(3 + value * maxH).toFixed(1)}px`;
        bar.style.opacity = (0.55 + value * 0.45).toFixed(2);
        if (recolor) {
          const hue = (t * 90 + i * (360 / bars.length)) % 360;
          bar.style.background = `linear-gradient(180deg,hsl(${hue.toFixed(0)},100%,72%),hsl(${((hue + 45) % 360).toFixed(0)},100%,52%))`;
        }
      });
    });
    state.eqRaf = requestAnimationFrame(tick);
  };
  tick();
}

function syncCoverSpin() {
  const wrap = $('#npCoverWrap');
  if (!wrap) return;
  wrap.classList.toggle('spin-cover', Boolean(state.coverSpin));
  wrap.title = state.coverSpin ? '点击恢复方形封面' : '点击切换圆形旋转封面';
}

let desktopLyricsWindow = null;
let desktopLyricsRoot = null;
let desktopLyricsTimer = 0;
let desktopLyricsLocked = false;
let desktopLyricsFadeTimer = 0;

const DESKTOP_LYRICS_STYLE = `
#dltRoot{position:fixed;left:50%;bottom:calc(var(--player-h, 88px) + 18px);transform:translateX(-50%);min-width:300px;max-width:min(620px,88vw);font-size:26px;color:#fff;background:rgba(16,21,38,.92);backdrop-filter:blur(28px) saturate(180%) brightness(1.06);-webkit-backdrop-filter:blur(28px) saturate(180%) brightness(1.06);border:1px solid rgba(255,255,255,.22);border-radius:22px;padding:12px 18px 14px;box-shadow:0 8px 32px rgba(0,0,0,.45),inset 0 1px 1px rgba(255,255,255,.28);user-select:none;z-index:999999;box-sizing:border-box;cursor:grab}
#dltRoot.dragging{cursor:grabbing}
#dltRoot.in-pip{position:static;transform:none;left:auto;bottom:auto;min-width:0;max-width:none;width:100%;height:100%;background:transparent;border:none;border-radius:0;padding:14px 18px;display:flex;flex-direction:column;justify-content:center;cursor:default;box-sizing:border-box}
#dltBar{display:flex;gap:5px;align-items:center;margin-bottom:6px;opacity:0;transition:opacity .25s}
#dltRoot:hover #dltBar,#dltRoot.in-pip #dltBar{opacity:1}
.dlt-btn{width:30px;height:30px;border-radius:9px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.18);color:#fff;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:center;cursor:pointer;line-height:1;padding:0;transition:background .2s}
.dlt-btn:hover{background:rgba(255,255,255,.30)}
.dlt-sep{width:1px;height:20px;background:rgba(255,255,255,.22);margin:0 4px}
#dltNext{font-size:.58em;color:rgba(255,255,255,.62);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:1.1em;margin-bottom:2px}
#dltCur{font-size:1em;font-weight:700;color:#fff;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 10px rgba(0,0,0,.5)}
#dltRoot.in-pip #dltCur{white-space:normal}
#dltHint{font-size:12px;color:#e8edff;margin-top:6px;opacity:.9;line-height:1.4}
#dltRoot.faded{background:transparent !important;border-color:transparent !important;box-shadow:none !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important;padding:6px 10px}
#dltRoot.faded #dltBar{opacity:1}
#dltRoot.faded #dltBar .dlt-btn{opacity:0;pointer-events:none}
#dltRoot.faded #dltClose{opacity:1 !important;pointer-events:auto !important}
#dltRoot.faded #dltCur{text-shadow:0 1px 4px rgba(0,0,0,.9),0 0 12px rgba(0,0,0,.7)}
#dltRoot.faded #dltHint{display:none}
#dltRoot.locked{cursor:default}
`;

function installDesktopLyricsStyle(doc) {
  if (doc.getElementById('dltStyleEl')) return;
  const style = doc.createElement('style');
  style.id = 'dltStyleEl';
  style.textContent = DESKTOP_LYRICS_STYLE;
  (doc.head || doc.documentElement).appendChild(style);
}

function buildDesktopLyricsRoot() {
  if (desktopLyricsRoot) return desktopLyricsRoot;
  const root = document.createElement('div');
  root.id = 'dltRoot';
  root.innerHTML = `
    <div id="dltBar">
      <button class="dlt-btn" id="dltPrev" title="上一首">⏮</button>
      <button class="dlt-btn" id="dltPlay" title="播放/暂停">▶</button>
      <button class="dlt-btn" id="dltNextBtn" title="下一首">⏭</button>
      <span class="dlt-sep"></span>
      <button class="dlt-btn" id="dltLock" title="锁定位置">🔓</button>
      <button class="dlt-btn" id="dltDec" title="减小字号">A-</button>
      <button class="dlt-btn" id="dltInc" title="增大字号">A+</button>
      <button class="dlt-btn" id="dltClose" title="关闭桌面歌词">×</button>
    </div>
    <div id="dltNext"></div>
    <div id="dltCur">♪ 等待播放</div>
    <div id="dltHint"></div>`;
  try { desktopLyricsLocked = localStorage.getItem('morg.dltLocked') === '1'; } catch (err) {}
  root.classList.toggle('locked', desktopLyricsLocked);
  const lockBtn = root.querySelector('#dltLock');
  if (lockBtn) lockBtn.textContent = desktopLyricsLocked ? '🔒' : '🔓';
  let fontSize = 26;
  try { fontSize = parseInt(localStorage.getItem('morg.dltFontSize')) || 26; } catch (err) {}
  const setFont = (px) => {
    fontSize = Math.max(16, Math.min(56, px));
    root.style.fontSize = `${fontSize}px`;
    try { localStorage.setItem('morg.dltFontSize', String(fontSize)); } catch (err) {}
  };
  setFont(fontSize);
  root.querySelector('#dltLock').addEventListener('click', (e) => {
    e.stopPropagation();
    desktopLyricsLocked = !desktopLyricsLocked;
    root.classList.toggle('locked', desktopLyricsLocked);
    root.querySelector('#dltLock').textContent = desktopLyricsLocked ? '🔒' : '🔓';
    try { localStorage.setItem('morg.dltLocked', desktopLyricsLocked ? '1' : '0'); } catch (err) {}
  });
  root.querySelector('#dltPrev').addEventListener('click', (e) => { e.stopPropagation(); prevTrack(); });
  root.querySelector('#dltNextBtn').addEventListener('click', (e) => { e.stopPropagation(); nextTrack(false); });
  root.querySelector('#dltPlay').addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
  root.querySelector('#dltDec').addEventListener('click', (e) => { e.stopPropagation(); setFont(fontSize - 2); });
  root.querySelector('#dltInc').addEventListener('click', (e) => { e.stopPropagation(); setFont(fontSize + 2); });
  root.querySelector('#dltClose').addEventListener('click', (e) => { e.stopPropagation(); closeDesktopLyrics(); });
  let dragging = false, sx = 0, sy = 0, sl = 0, st = 0;
  root.addEventListener('mousedown', (e) => {
    if (e.target.closest('.dlt-btn') || root.classList.contains('in-pip') || desktopLyricsLocked) return;
    dragging = true; root.classList.add('dragging');
    sx = e.clientX; sy = e.clientY;
    const rect = root.getBoundingClientRect(); sl = rect.left; st = rect.top;
    root.style.transform = 'none'; root.style.bottom = 'auto';
    root.style.left = `${sl}px`; root.style.top = `${st}px`;
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    root.style.left = `${Math.max(0, Math.min(window.innerWidth - root.offsetWidth, sl + e.clientX - sx))}px`;
    root.style.top = `${Math.max(0, Math.min(window.innerHeight - root.offsetHeight, st + e.clientY - sy))}px`;
  });
  document.addEventListener('mouseup', () => {
    if (dragging) {
      try { localStorage.setItem('morg.dltPos', JSON.stringify({ left: parseFloat(root.style.left), top: parseFloat(root.style.top) })); } catch (err) {}
    }
    dragging = false; root.classList.remove('dragging');
  });
  root.addEventListener('mouseenter', () => desktopLyricsWake(false));
  root.addEventListener('mouseleave', () => desktopLyricsWake(true));
  desktopLyricsRoot = root;
  return root;
}

function applyDesktopLyricsPosition(root) {
  try {
    const saved = JSON.parse(localStorage.getItem('morg.dltPos') || 'null');
    if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
      root.style.transform = 'none';
      root.style.bottom = 'auto';
      root.style.left = `${Math.min(Math.max(0, saved.left), Math.max(0, window.innerWidth - root.offsetWidth))}px`;
      root.style.top = `${Math.min(Math.max(0, saved.top), Math.max(0, window.innerHeight - root.offsetHeight))}px`;
    }
  } catch (err) {}
}

function desktopLyricsWake(arm) {
  const root = desktopLyricsRoot;
  if (!root) return;
  clearTimeout(desktopLyricsFadeTimer);
  if (!desktopLyricsLocked) root.classList.remove('faded');
  if (arm && !desktopLyricsLocked) {
    desktopLyricsFadeTimer = setTimeout(() => {
      if (!desktopLyricsLocked && desktopLyricsRoot) desktopLyricsRoot.classList.add('faded');
    }, 3000);
  }
}

function updateDesktopLyrics() {
  const root = desktopLyricsRoot;
  if (!root) return;
  const doc = root.ownerDocument;
  const lines = (state.lyrics && state.lyrics.lines) || [];
  const active = (state.lyrics && state.lyrics.active) || -1;
  const currentEl = doc.getElementById('dltCur');
  const nextEl = doc.getElementById('dltNext');
  const playEl = doc.getElementById('dltPlay');
  if (currentEl) {
    currentEl.textContent = active >= 0 && lines[active] ? lines[active].text : (audio.paused ? '♪ 等待播放' : '♪ 欣赏纯音乐');
  }
  if (nextEl) nextEl.textContent = active >= 0 && lines[active + 1] ? lines[active + 1].text : '';
  if (playEl) playEl.textContent = audio.paused ? '▶' : 'Ⅱ';
}

function closeDesktopLyrics() {
  if (desktopLyricsTimer) { clearInterval(desktopLyricsTimer); desktopLyricsTimer = 0; }
  clearTimeout(desktopLyricsFadeTimer);
  if (desktopLyricsWindow) { try { desktopLyricsWindow.close(); } catch (err) {} desktopLyricsWindow = null; }
  if (desktopLyricsRoot) { desktopLyricsRoot.remove(); desktopLyricsRoot = null; }
  const btn = $('#npLyricsBtn');
  if (btn) btn.classList.remove('on');
}

async function toggleDesktopLyrics() {
  if (desktopLyricsRoot) { closeDesktopLyrics(); return; }
  const root = buildDesktopLyricsRoot();
  installDesktopLyricsStyle(document);
  const btn = $('#npLyricsBtn');
  if (btn) btn.classList.add('on');
  if ('documentPictureInPicture' in window) {
    let savedSize = { width: 560, height: 190 };
    try { savedSize = JSON.parse(localStorage.getItem('morg.dltSize') || 'null') || savedSize; } catch (err) {}
    let targetWidth = Math.max(360, Math.min(700, Number(savedSize.width) || 560));
    let targetHeight = Math.max(130, Math.min(360, Number(savedSize.height) || 190));
    try {
      const pip = await documentPictureInPicture.requestWindow({
        width: targetWidth,
        height: targetHeight,
      });
      desktopLyricsWindow = pip;
      try { pip.resizeTo(targetWidth, targetHeight); } catch (err) {}
      installDesktopLyricsStyle(pip.document);
      pip.document.documentElement.style.cssText = 'background:transparent;height:100%;margin:0;color-scheme:dark;';
      pip.document.body.style.cssText = 'margin:0;overflow:hidden;height:100%;background:rgba(10,14,24,.18);';
      root.classList.add('in-pip');
      root.style.background = 'linear-gradient(145deg,rgba(48,58,88,.72),rgba(16,22,38,.72))';
      root.style.backdropFilter = 'blur(28px) saturate(180%) brightness(1.08)';
      root.style.webkitBackdropFilter = 'blur(28px) saturate(180%) brightness(1.08)';
      root.style.border = '1px solid rgba(255,255,255,.24)';
      root.style.borderRadius = '22px';
      root.style.boxShadow = '0 8px 32px rgba(0,0,0,.35), inset 0 1px 1px rgba(255,255,255,.30)';
      pip.document.body.appendChild(root);
      const saveBounds = () => {
        try {
          localStorage.setItem('morg.dltSize', JSON.stringify({
            width: pip.outerWidth || pip.innerWidth || 560,
            height: pip.outerHeight || pip.innerHeight || 190,
          }));
        } catch (err) {}
      };
      pip.addEventListener('pagehide', saveBounds);
      pip.addEventListener('pagehide', () => { if (desktopLyricsWindow === pip) closeDesktopLyrics(); });
      pip.document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeDesktopLyrics(); });
      setTimeout(() => {
        // 某些 Edge 会恢复上一次异常巨大的窗口；发现的分钟级大窗直接回退为页内小浮窗。
        try {
          if (!pip.closed && (pip.outerWidth > 900 || pip.outerHeight > 560)) {
            desktopLyricsWindow = null;
            try { pip.close(); } catch (err) {}
            root.classList.remove('in-pip');
            root.style.cssText = '';
            installDesktopLyricsStyle(document);
            document.body.appendChild(root);
            applyDesktopLyricsPosition(root);
            updateDesktopLyrics();
          }
        } catch (err) {}
      }, 450);
      updateDesktopLyrics();
      desktopLyricsTimer = setInterval(updateDesktopLyrics, 200);
      desktopLyricsWake(true);
      return;
    } catch (err) {
      desktopLyricsWindow = null;
      root.classList.remove('in-pip');
      root.style.cssText = '';
      installDesktopLyricsStyle(document);
    }
  }
  document.body.appendChild(root);
  applyDesktopLyricsPosition(root);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeDesktopLyrics(); });
  updateDesktopLyrics();
  desktopLyricsTimer = setInterval(updateDesktopLyrics, 200);
  desktopLyricsWake(true);
}

let lastNativeLyricsCommand = null;

async function pushNativeLyricsState() {
  if (!new URLSearchParams(location.search).has('desktop')) return;
  const lines = (state.lyrics && state.lyrics.lines) || [];
  const active = (state.lyrics && state.lyrics.active) || -1;
  const current = active >= 0 && lines[active] ? lines[active].text : '';
  const next = active >= 0 && lines[active + 1] ? lines[active + 1].text : '';
  try {
    await api('/api/desktop/lyrics-state', {
      method: 'POST',
      body: {
        current,
        next,
        title: state.current ? state.current.title : '',
        playing: !audio.paused,
      },
    });
  } catch (err) {}
}

async function pollNativeLyricsState() {
  if (!new URLSearchParams(location.search).has('desktop')) return;
  try {
    const data = await api('/api/desktop/lyrics-state');
    const btn = $('#npLyricsBtn');
    if (btn) btn.classList.toggle('on', Boolean(data.visible));
    if (lastNativeLyricsCommand === null) {
      lastNativeLyricsCommand = Number(data.seq) || 0;
    } else if ((Number(data.seq) || 0) > lastNativeLyricsCommand) {
      lastNativeLyricsCommand = Number(data.seq) || 0;
      if (data.command === 'prev') prevTrack();
      else if (data.command === 'next') nextTrack(false);
      else if (data.command === 'toggle') togglePlay();
    }
  } catch (err) {}
}

async function toggleNativeDesktopLyrics() {
  try {
    const data = await api('/api/desktop/lyrics-toggle', { method: 'POST', body: {} });
    const btn = $('#npLyricsBtn');
    if (btn) btn.classList.toggle('on', Boolean(data.visible));
    if (data.visible) await pushNativeLyricsState();
  } catch (err) {
    toast(err.message, 'err');
  }
}

const PLAY_MODE_ICONS = {  shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h3c4 0 5 10 10 10h3"/><path d="M17 4l3 3-3 3"/><path d="M4 17h3c1.2 0 2.2-.4 3-1.1"/><path d="M14 8.1c1-.7 2-1.1 3-1.1h3"/><path d="M17 14l3 3-3 3"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l3 3-3 3"/><path d="M4 8V7a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 16v1a3 3 0 0 1-3 3H4"/></svg>',
  one: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l3 3-3 3"/><path d="M4 8V7a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 16v1a3 3 0 0 1-3 3H4"/><path d="M11 14V9l-1.5 1"/></svg>',
};

function currentPlayMode() {
  if (state.shuffle) return 'shuffle';
  if (state.repeat === 'one') return 'one';
  return 'list';
}

function cyclePlayMode() {
  const order = ['shuffle', 'list', 'one'];
  const next = order[(order.indexOf(currentPlayMode()) + 1) % order.length];
  state.shuffle = next === 'shuffle';
  state.repeat = next === 'one' ? 'one' : 'list';
  localStorage.setItem('morg.shuffle', state.shuffle ? '1' : '0');
  localStorage.setItem('morg.repeat', state.repeat);
  updatePlayModeUI();
  toast(next === 'shuffle' ? '随机播放' : next === 'one' ? '单曲循环' : '列表循环', 'ok', 1500);
}

function updatePlayModeUI() {
  const shuffleBtn = $('#pbShuffle');
  if (shuffleBtn) shuffleBtn.classList.toggle('active', state.shuffle);
  const repeatBtn = $('#pbRepeat');
  if (repeatBtn) {
    repeatBtn.classList.toggle('active', state.repeat !== 'off');
    repeatBtn.title = state.repeat === 'one' ? '单曲循环' : state.repeat === 'off' ? '不循环' : '列表循环';
    repeatBtn.style.opacity = state.repeat === 'off' ? '0.45' : '1';
  }
  const modeBtn = $('#npMode');
  if (modeBtn) {
    const mode = currentPlayMode();
    modeBtn.className = `np-mode-btn np-mode-${mode}`;
    modeBtn.innerHTML = PLAY_MODE_ICONS[mode];
    modeBtn.title = mode === 'shuffle' ? '随机播放（点击切换）' : mode === 'one' ? '单曲循环（点击切换）' : '列表循环（点击切换）';
  }
}

const PLAYBACK_QUALITY_LABELS = {
  original: '原始文件直通',
  flac_48: 'FLAC 48kHz 兼容',
  mp3_320: 'MP3 320 kbps',
  mp3_192: 'MP3 192 kbps',
  mp3_128: 'MP3 128 kbps',
  aac_256: 'AAC 256 kbps',
  opus_192: 'Opus 192 kbps',
};

function playbackQuality() {
  return (state.overview && state.overview.playback && state.overview.playback.quality) || 'original';
}

function playbackQualityLabel(value = playbackQuality()) {
  return PLAYBACK_QUALITY_LABELS[value] || PLAYBACK_QUALITY_LABELS.original;
}

function playbackStreamUrl(track, overrideQuality = '') {
  const base = track.stream_url || `/media/stream/${track.id}`;
  try {
    const url = new URL(base, location.origin);
    const quality = overrideQuality || playbackQuality();
    if (quality !== 'original') url.searchParams.set('quality', quality);
    else url.searchParams.delete('quality');
    return `${url.pathname}${url.search}`;
  } catch (err) {
    return base;
  }
}

async function playTracks(queue, id) {
  const list = (queue || []).filter(Boolean);
  const index = list.findIndex((t) => Number(t.id) === Number(id));
  if (index < 0) return;
  state.queue = list;
  state.queueIndex = index;
  await loadTrack(list[index]);
  renderQueue();
}

async function loadTrack(track) {
  state.sourceMode = Boolean(track.source_token);
  state.current = track;
  state.lyrics = { lines: [], text: '', offset: 0, active: -1, synced: false, source: '' };
  state.playRetry = 0;
  state.retrying = false;
  state.compatFallback = false;
  state.lastPlayTime = 0;
  audio.preload = 'auto';
  updatePlayerShell();
  renderNowPlaying();
  if (track.source_token) {
    audio.src = `/api/source/stream/${track.source_token}`;
    showPlayerBar();
    playAudioSafe();
    document.title = `${track.title} · 音源试听 · 本地音乐整理小插件`;
    startPlayTimer();
    await loadSourceLyricsGlobal(track.source_token);
    renderSourceResults();
    return;
  }
  if (!track.stream_url) {
    track.stream_url = `/media/stream/${track.id}`;
  }
  audio.src = playbackStreamUrl(track);
  showPlayerBar();
  playAudioSafe();
  document.title = `${track.title} · 本地音乐整理小插件`;
  startPlayTimer();
  await loadLyrics(track.id);
  api(`/api/tracks/${track.id}/play`, { method: 'POST' }).catch(() => {});
  updateMediaSession(track);
  // 播放时自动修复
  if ((!track.has_lyrics || !track.has_cover) && state.overview && state.overview.automation
      && state.overview.automation.fix_on_play && !state.autoFixed.has(track.id)) {
    state.autoFixed.add(track.id);
    try {
      const res = await api(`/api/tracks/${track.id}/auto-fix`, { method: 'POST' });
      if (res.queued) {
        toast('正在后台补齐歌词 / 封面…');
        watchJob(res.job_id, { silent: true, onDone: () => refreshCurrentMedia() });
      }
    } catch (err) { /* 忽略播放时自动修复的失败 */ }
  }
}

async function loadSourceLyricsGlobal(token) {
  try {
    const data = await api(`/api/source/lyric/${token}`);
    if (!state.current || state.current.source_token !== token) return;
    state.lyrics = {
      lines: parseSourceLRC(data.lyric || ''),
      text: data.lyric || '',
      offset: 0,
      active: -1,
      synced: true,
      source: 'musicdl',
    };
    renderLyrics();
    updateOffsetLabel();
  } catch (err) {
    state.lyrics = { lines: [], text: '', offset: 0, active: -1, synced: false, source: '' };
    renderLyrics();
  }
}

async function loadLyrics(trackId) {
  try {
    const data = await api(`/api/tracks/${trackId}/lyrics`);
    if (!state.current || state.current.id !== trackId) return;
    state.lyrics = {
      lines: data.lines || [],
      text: data.text || '',
      offset: Number(data.offset_ms) || 0,
      active: -1,
      synced: data.synced,
      source: data.source,
    };
    renderLyrics();
    updateOffsetLabel();
  } catch (err) {
    if (!String(err.message || '').includes('曲目不存在')) {
      toast('读取歌词失败：' + err.message, 'err');
    }
  }
}

function renderLyrics() {
  const box = $('#lyricsScroll');
  if (!box) return;
  const l = state.lyrics;
  if (!l.lines.length) {
    if (l.text.trim()) {
      box.innerHTML = `<div class="lyric-line active" style="white-space:pre-wrap">${esc(l.text)}</div>`;
    } else {
      box.innerHTML = `<div class="lyrics-empty">
        <span class="lyrics-empty-icon">♪</span>
        <p>${state.current ? '这首歌还没有歌词' : '选一首歌开始播放'}</p>
        ${state.current ? '<button class="btn btn-soft btn-sm" data-action="candidates-current">在线搜索歌词</button>' : ''}
      </div>`;
    }
    return;
  }
  box.innerHTML = l.lines.map((line, index) => `
    <div class="lyric-line" data-index="${index}" data-time="${line.time}" data-action="seek-lyric">
      ${esc(line.text)}${line.translation ? `<span class="lyric-trans">${esc(line.translation)}</span>` : ''}
    </div>`).join('');
  l.active = -1;
  box.scrollTop = 0;
  updateActiveLyric();
}

function updateActiveLyric() {
  const l = state.lyrics;
  const box = $('#lyricsScroll');
  if (!box || !l.lines.length) return;
  const t = (audio.currentTime || 0) - (l.offset || 0) / 1000;
  let index = -1;
  for (let i = 0; i < l.lines.length; i += 1) {
    if (l.lines[i].time <= t + 0.05) index = i; else break;
  }
  if (index === l.active) return;
  const prev = box.querySelector('.lyric-line.active');
  if (prev) prev.classList.remove('active');
  l.active = index;
  if (index >= 0) {
    const el = box.querySelector(`.lyric-line[data-index="${index}"]`);
    if (el) {
      el.classList.add('active');
      const boxRect = box.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const elTop = elRect.top - boxRect.top + box.scrollTop;
      const top = elTop - box.clientHeight / 2 + el.clientHeight / 2;
      box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }
}

function updateOffsetLabel() {
  const el = $('#offsetVal');
  if (el) el.textContent = `${(state.lyrics.offset / 1000).toFixed(1)}s`;
}

function updateProgress() {
  const dur = audio.duration || (state.current ? state.current.duration : 0) || 0;
  const cur = audio.currentTime || 0;
  const percent = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
  ['#pbFill', '#npFill'].forEach((sel) => { const el = $(sel); if (el) el.style.width = `${percent}%`; });
  ['#pbCur', '#npCur'].forEach((sel) => { const el = $(sel); if (el) el.textContent = fmtTime(cur); });
  ['#pbDur', '#npDur'].forEach((sel) => { const el = $(sel); if (el) el.textContent = fmtTime(dur); });
  updateActiveLyric();
}

function startPlayTimer() {
  clearInterval(state.playTimer);
  state.playTimer = setInterval(() => { if (!audio.paused) updateProgress(); }, 250);
  updateProgress();
}

function seekFromEvent(event, element) {
  const rect = element.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const dur = audio.duration || (state.current ? state.current.duration : 0) || 0;
  if (dur > 0) {
    audio.currentTime = ratio * dur;
    updateProgress();
  }
}

function nextTrack(auto = false) {
  if (!state.queue.length) return;
  if (auto && state.repeat === 'one') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
    return;
  }
  let index;
  if (state.shuffle && state.queue.length > 1) {
    do { index = Math.floor(Math.random() * state.queue.length); } while (index === state.queueIndex);
  } else {
    index = state.queueIndex + 1;
  }
  if (index >= state.queue.length) {
    if (state.repeat === 'list') index = 0;
    else { audio.pause(); return; }
  }
  state.queueIndex = index;
  loadTrack(state.queue[index]);
  renderQueue();
}

function prevTrack() {
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  if (!state.queue.length) return;
  let index = state.queueIndex - 1;
  if (index < 0) index = state.repeat === 'list' ? state.queue.length - 1 : 0;
  state.queueIndex = index;
  loadTrack(state.queue[index]);
  renderQueue();
}

function togglePlay() {
  if (!state.current) {
    if (state.library.items.length) playTracks(state.library.items, state.library.items[0].id);
    return;
  }
  if (audio.paused) playAudioSafe();
  else audio.pause();
}

function cycleRepeat() {
  state.repeat = state.repeat === 'list' ? 'one' : state.repeat === 'one' ? 'off' : 'list';
  localStorage.setItem('morg.repeat', state.repeat);
  updatePlayModeUI();
  toast(state.repeat === 'one' ? '单曲循环' : state.repeat === 'off' ? '不循环' : '列表循环', 'ok', 1500);
}

function setRepeatMode(mode) {
  state.repeat = state.repeat === mode ? 'off' : mode;
  localStorage.setItem('morg.repeat', state.repeat);
  updatePlayModeUI();
  toast(state.repeat === 'one' ? '单曲循环' : state.repeat === 'off' ? '不循环' : '列表循环', 'ok', 1500);
}

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  localStorage.setItem('morg.shuffle', state.shuffle ? '1' : '0');
  updatePlayModeUI();
  toast(state.shuffle ? '随机播放已开启' : '随机播放已关闭', 'ok', 1500);
}

function updateMediaSession(track) {
  if (!('mediaSession' in navigator) || !track) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist_display,
      album: track.album_display,
      artwork: [{ src: new URL(track.cover_url, location.href).href, sizes: '512x512', type: 'image/jpeg' }],
    });
  } catch (err) { /* 旧浏览器 */ }
}

async function refreshCurrentMedia() {
  if (!state.current) return;
  try {
    const detail = await api(`/api/tracks/${state.current.id}`);
    const updated = { ...state.current, ...detail, cover_url: `${detail.cover_url}&t=${Date.now()}` };
    state.current = updated;
    updatePlayerShell();
    renderNowPlaying();
    await loadLyrics(updated.id);
    if (state.route === 'library') loadLibrary();
    if ($('#trackDrawer').classList.contains('open') && state.trackDetail && state.trackDetail.id === updated.id) {
      openTrack(updated.id);
    }
  } catch (err) { /* 忽略 */ }
}

/* -------------------------------------------------------------------------
   队列 / 正在播放
   ------------------------------------------------------------------------- */

function renderQueue() {
  const list = state.queue;
  $('#queueSub').textContent = `${list.length} 首${state.shuffle ? ' · 随机' : ''}`;
  if (!list.length) {
    $('#queueList').innerHTML = '<div class="empty" style="padding:48px 16px"><span class="empty-icon">♪</span><p>队列是空的，去音乐库点一首歌吧</p></div>';
    return;
  }
  $('#queueList').innerHTML = list.map((t, index) => `
    <div class="queue-item ${state.current && state.current.id === t.id ? 'active' : ''}" data-action="play-queue" data-index="${index}">
      <span class="idx">${index + 1}</span>
      <img src="${esc(t.cover_url)}" alt="" loading="lazy" onerror="this.src='/static/img/icon.svg'">
      <span class="qm"><span class="qt">${esc(t.title)}</span><span class="qa">${esc(t.artist_display)}</span></span>
      <span class="qd">${esc(t.duration_text)}</span>
    </div>`).join('');
}

function syncDrawerBackdrop() {
  const any = $('#queueDrawer').classList.contains('open') || $('#trackDrawer').classList.contains('open');
  $('#drawerBackdrop').classList.toggle('open', any);
}

function openQueue() {
  renderQueue();
  $('#queueDrawer').classList.add('open');
  $('#queueDrawer').setAttribute('aria-hidden', 'false');
  syncDrawerBackdrop();
  document.body.classList.add('no-scroll');
}

function closeQueue() {
  $('#queueDrawer').classList.remove('open');
  $('#queueDrawer').setAttribute('aria-hidden', 'true');
  syncDrawerBackdrop();
  if (!$('#trackDrawer').classList.contains('open') && !$('#nowPlaying').classList.contains('open')) {
    document.body.classList.remove('no-scroll');
  }
}

function openPlayer() {
  $('#nowPlaying').classList.add('open');
  $('#nowPlaying').setAttribute('aria-hidden', 'false');
  syncCoverSpin();
  document.body.classList.add('no-scroll');
  if (state.current) {
    renderNowPlaying();
    renderLyrics();
    updateProgress();
  }
}

function closePlayer() {
  $('#nowPlaying').classList.remove('open');
  $('#nowPlaying').setAttribute('aria-hidden', 'true');
  if (!$('#queueDrawer').classList.contains('open') && !$('#trackDrawer').classList.contains('open')) {
    document.body.classList.remove('no-scroll');
  }
}

/* -------------------------------------------------------------------------
   单曲详情抽屉
   ------------------------------------------------------------------------- */

async function openTrack(id) {
  try {
    const t = await api(`/api/tracks/${id}`);
    state.trackDetail = t;
    const issues = t.tag_issues || [];
    const lyricsText = t.lyrics && t.lyrics.text ? t.lyrics.text : '';
    $('#trackDrawerBody').innerHTML = `
      <div class="td-hero" style="--cover:url('${esc(t.cover_url)}')">
        <div class="td-hero-inner">
          <img class="td-cover" src="${esc(t.cover_url)}" alt="" onerror="this.src='/static/img/icon.svg'">
          <div class="td-hero-meta">
            <div class="td-title">${esc(t.title)}</div>
            <div class="td-artist">${esc(t.artist_display)} · ${esc(t.album_display)}</div>
            <div class="np-meta" style="margin-top:10px">
              <span class="badge badge-accent">${esc(t.quality || t.ext)}</span>
              ${t.has_lyrics ? `<span class="badge ${t.lyrics_synced ? 'badge-ok' : ''}">${t.lyrics_synced ? '逐行歌词' : '纯文本歌词'}</span>` : '<span class="badge badge-bad">缺歌词</span>'}
              ${t.has_cover ? `<span class="badge ${t.cover_source === 'embed' ? 'badge-ok' : ''}">${t.cover_source === 'embed' ? '内嵌封面' : '封面文件'}</span>` : '<span class="badge badge-bad">缺封面</span>'}
            </div>
          </div>
        </div>
      </div>
      <div class="td-body">
        <div class="td-actions">
          <button class="btn btn-primary btn-sm" data-action="play" data-id="${t.id}">${ICONS.play}<span>播放</span></button>
          <button class="btn btn-soft btn-sm" data-action="repair-track" data-id="${t.id}" data-targets="lyrics,cover">${ICONS.wrench}<span>一键修复</span></button>
          <button class="btn btn-ghost btn-sm" data-action="candidates" data-id="${t.id}" data-kind="lyrics">歌词候选</button>
          <button class="btn btn-ghost btn-sm" data-action="candidates" data-id="${t.id}" data-kind="cover">封面候选</button>
          <button class="btn btn-ghost btn-sm" data-action="favorite-track" data-id="${t.id}">${ICONS.heart}<span>${t.favorite ? '取消收藏' : '收藏'}</span></button>
        </div>
        ${issues.length ? `<div class="td-section"><div class="td-section-title">标签问题</div><div style="display:flex;gap:6px;flex-wrap:wrap">${issues.map((i) => `<span class="badge badge-warn">${esc(i.label)}</span>`).join('')}</div></div>` : ''}
        <div class="td-section">
          <div class="td-section-title">文件</div>
          <div class="kv-list">
            <span class="k">路径</span><span class="v mono">${esc(t.path)}</span>
            <span class="k">大小</span><span class="v">${esc(t.size_text)} · ${esc(t.duration_text)}</span>
            <span class="k">规格</span><span class="v">${esc(t.quality || '—')}</span>
            <span class="k">加入时间</span><span class="v">${relativeTime(t.added_at)}</span>
            <span class="k">播放次数</span><span class="v">${t.play_count || 0}</span>
            <span class="k">修复尝试</span><span class="v">${t.repair_attempts || 0} 次${t.last_repair_status ? ' · ' + esc(t.last_repair_status) : ''}</span>
          </div>
        </div>
        <div class="td-section">
          <div class="td-section-title">标签</div>
          <div class="td-tags-form">
            <label class="field"><span>标题</span><input class="input" id="tagTitle" value="${esc(t.title_raw || t.title)}"></label>
            <label class="field"><span>歌手</span><input class="input" id="tagArtist" value="${esc(t.artist)}"></label>
            <label class="field"><span>专辑</span><input class="input" id="tagAlbum" value="${esc(t.album)}"></label>
            <label class="field"><span>年份</span><input class="input" id="tagYear" value="${esc(t.year || '')}"></label>
          </div>
          <button class="btn btn-soft btn-sm" style="margin-top:10px" data-action="save-tags" data-id="${t.id}">保存标签</button>
        </div>
        <div class="td-section">
          <div class="td-section-title">歌词 ${t.lyrics && t.lyrics.source ? '· ' + (t.lyrics.source === 'embed' ? '内嵌标签' : t.lyrics.source === 'lrc' ? '外挂 LRC' : esc(t.lyrics.source)) : ''}</div>
          <div class="td-lyrics">${t.no_lyrics ? '<span class="dim">已标记为纯音乐，不需要歌词</span>' : (lyricsText ? esc(lyricsText.slice(0, 3000)) : '<span class="dim">暂无歌词</span>')}</div>
          ${['broken', 'suspect'].includes(t.lyrics_timing_status) ? `<div class="modal-note" style="color:var(--warn);margin-top:8px">时间轴异常：${esc((t.lyrics_timing_issues || []).map((i) => i.label || '').filter(Boolean).join('；') || '歌词与音频时长不匹配')}</div>` : ''}
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="btn btn-ghost btn-sm" data-action="toggle-no-lyrics" data-id="${t.id}">${t.no_lyrics ? '恢复需要歌词' : '标记为纯音乐'}</button>
            <button class="btn btn-ghost btn-sm" data-action="edit-lyrics" data-id="${t.id}">编辑歌词</button>
            <button class="btn btn-ghost btn-sm" data-action="repair-track" data-targets="lyrics" data-id="${t.id}">重新匹配时间轴</button>
            <button class="btn btn-ghost btn-sm" data-action="offset-reset" data-id="${t.id}">重置偏移</button>
          </div>
        </div>
        <div class="td-section">
          <div class="td-section-title">封面</div>
          <div style="display:flex;align-items:center;gap:14px">
            <img src="${esc(t.cover_url)}" style="width:84px;height:84px;border-radius:10px;object-fit:cover" alt="" onerror="this.src='/static/img/icon.svg'">
            <div>
              <div class="modal-note">${t.cover && t.cover.present ? `${t.cover.width} × ${t.cover.height} 像素 · ${fmtSize(t.cover.bytes)}` : '暂无封面'}</div>
              <div style="display:flex;gap:8px;margin-top:8px">
                <button class="btn btn-ghost btn-sm" data-action="upload-cover" data-id="${t.id}">${ICONS.upload}上传</button>
                <button class="btn btn-ghost btn-sm" data-action="candidates" data-id="${t.id}" data-kind="cover">在线查找</button>
              </div>
            </div>
          </div>
        </div>
        <div class="td-section">
          <div class="td-section-title">危险操作</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-ghost btn-sm" data-action="undo-track" data-id="${t.id}" ${t.backup ? '' : 'disabled'}>撤销最近修复</button>
            <button class="btn btn-danger btn-sm" data-action="trash-track" data-id="${t.id}">移入回收站</button>
          </div>
          <p class="modal-note" style="margin-top:8px">移入回收站不会直接删除，文件会保存在数据目录的 trash 文件夹中。</p>
        </div>
      </div>`;
    $('#trackDrawer').classList.add('open');
    $('#trackDrawer').setAttribute('aria-hidden', 'false');
    syncDrawerBackdrop();
    document.body.classList.add('no-scroll');
  } catch (err) {
    toast(err.message, 'err');
  }
}

function closeTrack() {
  $('#trackDrawer').classList.remove('open');
  $('#trackDrawer').setAttribute('aria-hidden', 'true');
  syncDrawerBackdrop();
  if (!$('#queueDrawer').classList.contains('open') && !$('#nowPlaying').classList.contains('open')) {
    document.body.classList.remove('no-scroll');
  }
}

async function saveTags(id) {
  const tags = {
    title: $('#tagTitle') ? $('#tagTitle').value.trim() : '',
    artist: $('#tagArtist') ? $('#tagArtist').value.trim() : '',
    album: $('#tagAlbum') ? $('#tagAlbum').value.trim() : '',
    year: $('#tagYear') ? $('#tagYear').value.trim() : '',
  };
  try {
    await api(`/api/tracks/${id}/tags`, { method: 'POST', body: { tags } });
    toast('标签已保存');
    await openTrack(id);
    if (state.current && state.current.id === id) refreshCurrentMedia();
    loadOverview().catch(() => {});
    if (state.route === 'library') loadLibrary();
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* -------------------------------------------------------------------------
   候选选择
   ------------------------------------------------------------------------- */

function candidateScoreClass(score) {
  if (score >= 80) return '';
  if (score >= 62) return 'medium';
  return 'low';
}

function renderCandidates() {
  const c = state.candidates;
  const box = $('#candidateBody');
  if (!box) return;
  if (c.loading) {
    box.innerHTML = '<div class="empty" style="padding:36px"><div class="boot-orb" style="width:38px;height:38px"></div><p>正在向在线数据源检索…</p></div>';
    return;
  }
  if (!c.data) { box.innerHTML = ''; return; }
  const data = c.data;
  const hits = data.hits || [];
  const errors = (data.errors || []).map((e) => `<span class="badge badge-warn">${esc(e.label)}：${esc(e.error)}</span>`).join(' ');
  if (!hits.length) {
    box.innerHTML = `<div class="empty" style="padding:34px"><span class="empty-icon">${ICONS.alert}</span><h3>没有找到候选</h3><p>可以换一个数据源，或手动粘贴歌词 / 上传封面。</p><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center">${errors}</div></div>`;
    return;
  }
  box.innerHTML = `
    <div class="candidate-list">
      ${hits.map((hit, index) => c.kind === 'lyrics' ? `
        <div class="candidate">
          <div class="candidate-main">
            <div class="candidate-top"><span class="candidate-title">${esc(hit.title)}</span><span class="badge badge-accent">${esc(hit.provider_label)}</span>${hit.synced ? '<span class="badge badge-ok">逐行</span>' : '<span class="badge">纯文本</span>'}</div>
            <div class="candidate-sub">${esc(hit.artist)}${hit.album ? ' · ' + esc(hit.album) : ''}${hit.duration ? ' · ' + fmtTime(hit.duration) : ''} · ${hit.lines} 行</div>
            <div class="candidate-lyrics">${esc((hit.text || '').slice(0, 220))}</div>
          </div>
          <div class="candidate-side">
            <span class="score ${candidateScoreClass(hit.score)}">${Math.round(hit.score)} 分</span>
            <button class="btn btn-soft btn-sm" data-action="apply-candidate" data-index="${index}">应用</button>
          </div>
        </div>` : `
        <div class="candidate">
          <img class="candidate-cover" src="${esc(hit.preview_url)}" alt="" loading="lazy" onerror="this.src='/static/img/icon.svg'">
          <div class="candidate-main">
            <div class="candidate-top"><span class="candidate-title">${esc(hit.title)}</span><span class="badge badge-accent">${esc(hit.provider_label)}</span></div>
            <div class="candidate-sub">${esc(hit.artist)}${hit.album ? ' · ' + esc(hit.album) : ''}${hit.duration ? ' · ' + fmtTime(hit.duration) : ''}</div>
            <div class="candidate-sub" style="margin-top:6px">点击应用后会下载、压缩并写入音频标签</div>
          </div>
          <div class="candidate-side">
            <span class="score ${candidateScoreClass(hit.score)}">${Math.round(hit.score)} 分</span>
            <button class="btn btn-soft btn-sm" data-action="apply-candidate" data-index="${index}">应用</button>
          </div>
        </div>`).join('')}
    </div>
    <div style="margin-top:12px;display:flex;gap:6px;flex-wrap:wrap">${errors}</div>`;
}

async function openCandidates(kind, trackId = 0) {
  const id = trackId || (state.current ? state.current.id : 0);
  if (!id) { toast('请先选择一首歌', 'err'); return; }
  state.candidates = { data: null, kind, trackId: id, loading: true };
  const title = kind === 'lyrics' ? '选择歌词' : '选择封面';
  openModal(`
    <div class="modal-head">
      <div><div class="modal-title">${title}</div><div class="modal-sub">按匹配度排序，分数越高越可信</div></div>
      <button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button>
    </div>
    <div class="modal-body">
      <div class="tabs" style="margin-bottom:14px">
        <button class="tab ${kind === 'lyrics' ? 'active' : ''}" data-action="candidate-tab" data-kind="lyrics">歌词</button>
        <button class="tab ${kind === 'cover' ? 'active' : ''}" data-action="candidate-tab" data-kind="cover">封面</button>
      </div>
      <div id="candidateBody"></div>
    </div>`, { wide: true });
  renderCandidates();
  await fetchCandidates();
}

async function fetchCandidates() {
  const c = state.candidates;
  try {
    const data = await api(`/api/tracks/${c.trackId}/candidates?kind=${c.kind}`);
    c.data = data;
    c.loading = false;
    renderCandidates();
  } catch (err) {
    c.loading = false;
    const box = $('#candidateBody');
    if (box) box.innerHTML = `<div class="empty" style="padding:30px"><p>${esc(err.message)}</p></div>`;
  }
}

async function applyCandidate(index) {
  const c = state.candidates;
  const hit = c.data && c.data.hits ? c.data.hits[index] : null;
  if (!hit) return;
  try {
    const body = { kind: c.kind, candidate: hit };
    await api(`/api/tracks/${c.trackId}/apply`, { method: 'POST', body });
    closeModal();
    toast(c.kind === 'lyrics' ? '歌词已写入' : '封面已写入');
    if (state.current && state.current.id === c.trackId) await refreshCurrentMedia();
    if ($('#trackDrawer').classList.contains('open')) await openTrack(c.trackId);
    loadOverview().catch(() => {});
    if (state.route === 'library') loadLibrary();
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* -------------------------------------------------------------------------
   歌词编辑 / 封面上传
   ------------------------------------------------------------------------- */

async function openLyricsEditor(trackId = 0) {
  const id = trackId || (state.current ? state.current.id : 0);
  if (!id) return;
  let data = { text: '', offset_ms: 0 };
  try { data = await api(`/api/tracks/${id}/lyrics`); } catch (err) { /* 允许为空 */ }
  openModal(`
    <div class="modal-head">
      <div><div class="modal-title">编辑歌词</div><div class="modal-sub">支持 LRC 时间轴格式，例如 [00:12.34]歌词</div></div>
      <button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button>
    </div>
    <div class="modal-body">
      <textarea class="textarea" id="lyricsEditor" style="min-height:360px" placeholder="[00:00.00]歌词…">${esc(data.text || '')}</textarea>
      <label class="field" style="margin-top:12px;max-width:220px"><span>时间偏移（毫秒，正数表示歌词延后）</span><input class="input" id="lyricsOffsetInput" type="number" value="${Number(data.offset_ms) || 0}"></label>
    </div>
    <div class="modal-foot">
      <span class="modal-note">保存后会重新写入音频内嵌歌词</span>
      <span class="spacer"></span>
      <button class="btn btn-ghost" data-action="close-modal">取消</button>
      <button class="btn btn-primary" data-action="save-lyrics" data-id="${id}">保存歌词</button>
    </div>`, { wide: true });
}

async function saveLyrics(id) {
  const text = $('#lyricsEditor') ? $('#lyricsEditor').value : '';
  const offset = $('#lyricsOffsetInput') ? Number($('#lyricsOffsetInput').value || 0) : 0;
  try {
    await api(`/api/tracks/${id}/lyrics`, { method: 'PUT', body: { text, offset_ms: offset } });
    closeModal();
    toast('歌词已保存');
    if (state.current && state.current.id === id) await refreshCurrentMedia();
    if ($('#trackDrawer').classList.contains('open')) await openTrack(id);
    if (state.route === 'library') loadLibrary();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function openCoverUpload(id) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp';
  input.onchange = async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      await api(`/api/tracks/${id}/cover-upload`, { method: 'POST', body: form });
      toast('封面已更新');
      if (state.current && state.current.id === id) await refreshCurrentMedia();
      await openTrack(id);
      if (state.route === 'library') loadLibrary();
    } catch (err) {
      toast(err.message, 'err');
    }
  };
  input.click();
}

/* -------------------------------------------------------------------------
   文件夹选择
   ------------------------------------------------------------------------- */

async function openFolderPicker(mandatory = false) {
  state.folder.mandatory = mandatory;
  try {
    const data = await api('/api/fs/list');
    state.folder = { ...state.folder, roots: data.roots || [], disks: data.disks || [], dirs: [], path: '', parent: '', audio_count: 0, mandatory };
    renderFolderModal();
    if (state.overview && state.overview.music_dir) {
      await loadFolder(state.overview.music_dir);
    }
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function loadFolder(path) {
  try {
    const data = await api(`/api/fs/list?path=${encodeURIComponent(path)}`);
    state.folder = { ...state.folder, ...data };
    renderFolderModal();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function renderFolderModal() {
  const f = state.folder;
  const existing = state.overview && state.overview.initialized;
  const diskIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/><circle cx="7" cy="17" r="1"/></svg>';
  const disks = (f.disks || []).map((d) => {
    const usage = d.total ? `剩余 ${fmtSize(d.free)} / 共 ${fmtSize(d.total)}` : '';
    const detail = [d.detail || '', usage].filter(Boolean).join(' · ');
    return `<button type="button" class="folder-disk ${esc(d.kind || 'local')}" data-action="folder-enter" data-path="${esc(d.path)}" title="${esc(d.path)}">
      <span class="folder-disk-icon">${diskIcon}</span>
      <span class="folder-disk-main"><b>${esc(d.label || d.path)}</b><small>${esc(detail)}</small></span>
    </button>`;
  }).join('');
  const roots = (f.roots || []).map((r) => `<button class="folder-root" data-action="folder-root" data-path="${esc(r.path)}">${esc(r.label)}</button>`).join('');
  const dirs = (f.dirs || []).map((d) => `
    <div class="folder-entry" data-action="folder-enter" data-path="${esc(d.path)}">
      ${ICONS.folder}
      <span class="fname">${esc(d.name)}</span>
      <span class="fcount">${d.audio_count ? d.audio_count + ' 首音乐' : ''}</span>
    </div>`).join('') || '<div class="folder-empty">这里没有子文件夹</div>';
  openModal(`
    <div class="modal-head">
      <div><div class="modal-title">${existing ? '更换音乐文件夹' : '选择音乐文件夹'}</div><div class="modal-sub">插件会扫描这个目录，并把歌词与封面写入歌曲文件</div></div>
      ${f.mandatory ? '' : `<button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button>`}
    </div>
    <div class="modal-body">
      <div class="folder-section-title">磁盘 <span>${isLocalWebHost() ? '系统盘、数据盘与外接 U 盘 / 移动硬盘' : '系统盘与插在音乐库所在设备上的 U 盘 / 移动硬盘'}</span></div>
      <div class="folder-disks">${disks || '<div class="folder-empty">没有检测到可用磁盘</div>'}</div>
      <div class="folder-section-title">快捷位置</div>
      <div class="folder-current">${esc(f.path || '请选择下方的快捷位置，或直接输入路径')}</div>
      <div class="folder-roots">${roots}</div>
      <div class="folder-list">${dirs}</div>
      <div style="display:flex;gap:8px;align-items:center">
        <input class="input" id="folderManual" placeholder="也可以直接输入绝对路径，例如 /home/pi/Music" value="${esc(f.path || '')}">
        <button class="btn btn-ghost btn-sm" data-action="folder-up" ${f.parent ? '' : 'disabled'}>上级</button>
      </div>
      <div id="setupProgress" class="modal-note" style="margin-top:12px">
        ${f.path ? `当前目录直接包含 <strong style="color:var(--text)">${f.audio_count || 0}</strong> 首音乐（子文件夹需进入查看）。` : ''}
      </div>
    </div>
    <div class="modal-foot">
      <span class="modal-note">${existing ? '更换目录会重建索引，不会动你的音频文件。' : '建议先在树莓派上建好音乐目录，再从这里选择。'}</span>
      <span class="spacer"></span>
      ${f.mandatory ? '' : '<button class="btn btn-ghost" data-action="close-modal">取消</button>'}
      <button class="btn btn-primary" data-action="folder-use" ${f.path ? '' : 'disabled'}>使用此文件夹</button>
    </div>`, { wide: true, closable: !f.mandatory });
}

async function useFolder() {
  const manual = $('#folderManual') ? $('#folderManual').value.trim() : '';
  const path = manual || state.folder.path;
  if (!path) return;
  if (state.folder.mandatory === false && state.overview && state.overview.initialized && state.overview.music_dir !== path) {
    const ok = await confirmDialog('更换音乐文件夹', `将把音乐目录切换为 <strong>${esc(path)}</strong>，并重新建立索引。音频文件不会被移动。`, '切换并扫描');
    if (!ok) return;
  }
  $('#setupProgress').innerHTML = '正在保存并扫描，请稍候…';
  try {
    const res = await api('/api/setup', { method: 'POST', body: { path } });
    state.overview.music_dir = res.music_dir;
    if (res.job_id) {
      watchJob(res.job_id, {
        silent: true,
        onProgress: (job) => {
          const el = $('#setupProgress');
          if (el) el.innerHTML = `扫描中 ${job.percent || 0}% · ${job.done || 0}/${job.total || 0} · ${esc(job.current || '')}`;
        },
        onDone: async (job) => {
          closeModal();
          await loadOverview();
          toast(job.status === 'done' ? '音乐库已就绪' : '扫描结束：' + job.message, job.status === 'done' ? 'ok' : 'err');
          navigate('dashboard');
        },
      });
    } else {
      closeModal();
      await loadOverview();
      navigate('dashboard');
    }
  } catch (err) {
    const el = $('#setupProgress');
    if (el) el.innerHTML = `<span style="color:var(--red)">${esc(err.message)}</span>`;
  }
}

/* -------------------------------------------------------------------------
   任务轮询
   ------------------------------------------------------------------------- */

function isJobDone(job) {
  return ['done', 'error', 'cancelled'].includes(job.status);
}

function watchJob(jobId, { onDone, onProgress, silent = false } = {}) {
  state.jobId = jobId;
  clearInterval(state.jobTimer);
  const tick = async () => {
    try {
      const job = await api(`/api/jobs/${jobId}`);
      state.job = job;
      if (onProgress) onProgress(job);
      updateJobPanel();
      if (isJobDone(job)) {
        clearInterval(state.jobTimer);
        state.jobTimer = null;
        if (!silent) {
          if (job.status === 'done') toast(`任务完成：${job.message}`, 'ok', 5000);
          else if (job.status === 'cancelled') toast('任务已取消', 'ok');
          else toast('任务失败：' + (job.error || job.message), 'err', 6000);
        }
        try { await loadOverview(); } catch (err) { /* 忽略刷新失败 */ }
        if (state.route === 'library') loadLibrary();
        if (!silent) {
          if (state.route === 'dashboard') renderDashboard();
          else if (state.route === 'repair') renderRepair();
          else if (state.route === 'automation') renderAutomation();
        }
        if (onDone) onDone(job);
      }
    } catch (err) {
      clearInterval(state.jobTimer);
      state.jobTimer = null;
      if (!silent) toast(err.message, 'err');
    }
  };
  tick();
  state.jobTimer = setInterval(tick, 900);
}

function updateJobPanel() {
  if (state.route !== 'repair' && state.route !== 'automation') return;
  const panel = $('#jobPanel');
  if (panel) panel.innerHTML = renderJobPanel(state.job);
}

/* -------------------------------------------------------------------------
   批量修复 / 扫描
   ------------------------------------------------------------------------- */

async function startScan(full = false) {
  try {
    const res = await api('/api/scan', { method: 'POST', body: { full } });
    toast(full ? '正在全量扫描…' : '正在扫描曲库…');
    watchJob(res.job_id, { onDone: () => { if (state.route === 'library') loadLibrary(); } });
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function startBatch(filter, targets, { limit = 0, force = false, dryRun = false } = {}) {
  try {
    const res = await api('/api/repair/batch', {
      method: 'POST',
      body: { filter, targets, limit, force, dry_run: dryRun },
    });
    if (state.route !== 'repair') navigate('repair');
    else updateJobPanel();
    toast('修复任务已提交');
    watchJob(res.job_id);
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function startSingleRepair(id, targets) {
  try {
    const res = await api(`/api/tracks/${id}/repair`, { method: 'POST', body: { targets } });
    toast('修复任务已提交');
    watchJob(res.job_id, { silent: false, onDone: () => { if (state.current && state.current.id === id) refreshCurrentMedia(); } });
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* -------------------------------------------------------------------------
   事件处理
   ------------------------------------------------------------------------- */

async function handleAction(action, el, event) {
  const id = Number(el.dataset.id || 0);
  switch (action) {
    case 'refresh':
      await loadOverview();
      await hydrateStorageTransfers();
      if (state.route === 'library') await loadLibrary();
      else route();
      toast('已刷新', 'ok', 1400);
      break;
    case 'scan':
      await startScan(false);
      break;
    case 'full-scan':
      await startScan(true);
      break;
    case 'open-folder':
      await openFolderPicker(false);
      break;
    case 'close-modal':
      closeModal();
      break;
    case 'modal-cancel':
      resolveConfirm(false);
      break;
    case 'modal-ok':
      resolveConfirm(true);
      break;
    case 'goto-repair':
      navigate('repair');
      break;
    case 'goto-library':
      navigate('library');
      break;
    case 'goto-library-filter':
      state.library.filter = el.dataset.filter || 'all';
      state.library.page = 1;
      state.selected.clear();
      navigate('library');
      break;
    case 'goto-automation':
      navigate('automation');
      break;
    case 'quick-fix-filter': {
      const filter = el.dataset.filter || 'missing_any';
      if (filter === 'bad_lyrics') await startBatch('bad_lyrics', ['lyrics'], { force: true });
      else await startBatch(filter, ['lyrics', 'cover']);
      break;
    }
    case 'fix-timing':
      await startBatch('bad_lyrics', ['lyrics'], { force: true });
      break;
    case 'start-quick-fix':
      await startBatch('missing_any', ['lyrics', 'cover']);
      break;
    case 'check-providers':
      await testProviders(true);
      break;
    case 'export-m3u':
      window.open('/api/export/m3u', '_blank');
      break;
    case 'filter':
      state.library.filter = el.dataset.filter || 'all';
      state.library.page = 1;
      state.selected.clear();
      renderLibrary();
      await loadLibrary();
      break;
    case 'clear-search':
      state.library.q = '';
      $('#globalSearch').value = '';
      state.library.page = 1;
      await loadLibrary();
      break;
    case 'page-prev':
      if (state.library.page > 1) { state.library.page -= 1; state.selected.clear(); await loadLibrary(); }
      break;
    case 'page-next':
      state.library.page += 1; state.selected.clear(); await loadLibrary();
      break;
    case 'select-all': {
      const ids = state.library.items.map((t) => t.id);
      const all = ids.every((x) => state.selected.has(x));
      if (all) ids.forEach((x) => state.selected.delete(x));
      else ids.forEach((x) => state.selected.add(x));
      renderLibrary();
      break;
    }
    case 'clear-selection':
      state.selected.clear();
      renderLibrary();
      break;
    case 'batch-repair': {
      const targets = (el.dataset.targets || 'lyrics,cover').split(',');
      const ids = Array.from(state.selected);
      if (!ids.length) return;
      try {
        const res = await api('/api/repair/batch', { method: 'POST', body: { ids, targets } });
        navigate('repair');
        toast('批量修复已提交');
        watchJob(res.job_id);
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'daily-tab':
      state.daily.tab = el.dataset.tab || 'recommend';
      renderDaily();
      break;
    case 'daily-play': {
      const queue = dailyVisibleItems();
      if (queue.length) await playTracks(queue, id);
      break;
    }
    case 'daily-play-all': {
      const queue = dailyVisibleItems();
      if (queue.length) await playTracks(queue, queue[0].id);
      break;
    }
    case 'daily-shuffle-all': {
      const queue = [...(state.daily.all || [])].sort(() => Math.random() - 0.5);
      state.daily.tab = 'all';
      if (queue.length) await playTracks(queue, queue[0].id);
      renderDaily();
      break;
    }
    case 'daily-refresh':
      state.daily.shuffle += 1;
      state.daily.items = dailyPick(state.daily.all, state.daily.date, state.daily.shuffle);
      renderDaily();
      break;
    case 'artist-open':
      await artistOpen(el.dataset.name || '');
      break;
    case 'artist-back':
      state.artists.selected = null;
      state.artists.album = null;
      renderArtists();
      break;
    case 'artist-tab':
      state.artists.tab = el.dataset.tab || 'songs';
      state.artists.album = null;
      renderArtists();
      break;
    case 'artist-album': {
      const artist = state.artists.selected || {};
      const album = (artist.albums || []).find((item) => item.name === el.dataset.album);
      state.artists.album = album || null;
      renderArtists();
      break;
    }
    case 'artist-album-back':
      state.artists.album = null;
      renderArtists();
      break;
    case 'play': {
      if (state.route === 'artists' && state.artists.selected) {
        const artist = state.artists.selected;
        const queue = state.artists.album ? state.artists.album.tracks : artist.tracks;
        if (queue && queue.length) await playTracks(queue, id);
      } else if (state.route === 'library') await playTracks(state.library.items, id);
      else {
        const track = (state.queue || []).find((t) => t.id === id) || (state.library.items || []).find((t) => t.id === id);
        if (track) await playTracks(state.library.items.length ? state.library.items : [track], id);
      }
      break;
    }
    case 'open-track':
      await openTrack(id);
      break;
    case 'close-track':
      closeTrack();
      break;
    case 'toggle-cover-spin':
      state.coverSpin = !state.coverSpin;
      try { localStorage.setItem('morg.coverSpin', state.coverSpin ? '1' : '0'); } catch (err) { /* 忽略 */ }
      syncCoverSpin();
      toast(state.coverSpin ? '圆形旋转封面（已记住）' : '已恢复方形封面（已记住）', 'ok', 1500);
      break;
    case 'open-player':
      openPlayer();
      break;
    case 'close-player':
      closePlayer();
      break;
    case 'toggle-play':
      togglePlay();
      break;
    case 'prev':
      prevTrack();
      break;
    case 'next':
      nextTrack();
      break;
    case 'seek':
      seekFromEvent(event, el);
      break;
    case 'seek-lyric': {
      const time = Number(el.dataset.time || 0);
      audio.currentTime = time + (state.lyrics.offset || 0) / 1000;
      updateProgress();
      break;
    }
    case 'toggle-shuffle':
      toggleShuffle();
      break;
    case 'cycle-repeat':
      cycleRepeat();
      break;
    case 'cycle-play-mode':
      cyclePlayMode();
      break;
    case 'toggle-lyrics':
      if (IS_DESKTOP_SHELL) await toggleNativeDesktopLyrics();
      else await toggleDesktopLyrics();
      break;
    case 'source-toggle': {
      const source = sourceStore();
      const id = el.dataset.source || '';
      if (source.selected.has(id)) source.selected.delete(id);
      else source.selected.add(id);
      if (!source.selected.size) source.selected.add(id);
      saveSourcePrefs();
      el.classList.toggle('on', source.selected.has(id));
      break;
    }
    case 'save-source-edit': {
      const source = sourceStore();
      const id = el.dataset.source || '';
      const labelInput = $('#sourceEditLabel');
      const enabledInput = $('#sourceEditEnabled');
      const codeInput = $('#sourceEditCode');
      const label = labelInput ? labelInput.value.trim() : '';
      const code = codeInput ? codeInput.value : '';
      try {
        await api('/api/source/override', { method: 'POST', body: { source: id, code } });
      } catch (err) {
        toast('音源代码保存失败：' + err.message, 'err', 5000);
        return;
      }
      if (label) source.labels[id] = label;
      else delete source.labels[id];
      if (enabledInput) {
        if (enabledInput.checked) source.selected.add(id);
        else source.selected.delete(id);
      }
      if (!source.selected.size && source.catalog.length) source.selected.add(source.catalog[0].id);
      saveSourcePrefs();
      closeModal();
      renderSourceChips();
      toast('音源已更新，新的代码已生效');
      break;
    }
    case 'reset-source-edit': {
      const source = sourceStore();
      const id = el.dataset.source || '';
      try {
        await api('/api/source/override', { method: 'POST', body: { source: id, code: '' } });
      } catch (err) {
        toast(err.message, 'err');
        return;
      }
      delete source.labels[id];
      const item = source.catalog.find((row) => row.id === id);
      if (item && item.default) source.selected.add(id);
      saveSourcePrefs();
      closeModal();
      renderSourceChips();
      toast('已恢复默认音源设置');
      break;
    }
    case 'source-search':
      sourceSearch();
      break;
    case 'source-quality': {
      const source = sourceStore();
      source.onlyLossless = !source.onlyLossless;
      saveSourcePrefs();
      el.classList.toggle('active', source.onlyLossless);
      renderSourceResults();
      break;
    }
    case 'source-preview':
      sourcePlayItem(el.dataset.token || '');
      break;
    case 'source-toggle':
      sourceToggle();
      break;
    case 'source-prev':
      sourceStep(-1);
      break;
    case 'source-next':
      sourceStep(1);
      break;
    case 'source-lyrics':
      sourceToggleLyrics();
      break;
    case 'source-lyrics-close':
      sourceToggleLyrics(false);
      break;
    case 'source-download':
      sourceDownload(el.dataset.token || '');
      break;
    case 'source-delete-local':
      sourceDeleteLocal(el.dataset.token || '');
      break;
    case 'set-repeat-list':
      setRepeatMode('list');
      break;
    case 'set-repeat-one':
      setRepeatMode('one');
      break;
    case 'day-chip':
      el.classList.toggle('active');
      break;
    case 'open-queue':
      openQueue();
      break;
    case 'close-queue':
      closeQueue();
      break;
    case 'play-queue': {
      const index = Number(el.dataset.index || 0);
      if (state.queue[index]) {
        state.queueIndex = index;
        await loadTrack(state.queue[index]);
        renderQueue();
      }
      break;
    }
    case 'favorite-current':
      if (state.current) await toggleFavorite(state.current.id);
      break;
    case 'favorite-track':
      await toggleFavorite(id);
      if ($('#trackDrawer').classList.contains('open')) await openTrack(id);
      break;
    case 'repair-current':
      if (state.current) await startSingleRepair(state.current.id, ['lyrics', 'cover']);
      break;
    case 'candidates-current':
      if (state.current) await openCandidates('lyrics', state.current.id);
      break;
    case 'open-track-current':
      if (state.current) await openTrack(state.current.id);
      break;
    case 'edit-lyrics-current':
      if (state.current) await openLyricsEditor(state.current.id);
      break;
    case 'offset-up':
    case 'offset-down': {
      if (!state.current) return;
      const delta = action === 'offset-up' ? 500 : -500;
      state.lyrics.offset = Math.max(-60000, Math.min(60000, (state.lyrics.offset || 0) + delta));
      updateOffsetLabel();
      updateActiveLyric();
      const trackId = state.current.id;
      clearTimeout(state.lyricTimer);
      state.lyricTimer = setTimeout(() => {
        api(`/api/tracks/${trackId}`, { method: 'PATCH', body: { offset_ms: state.lyrics.offset } }).catch(() => {});
      }, 700);
      break;
    }
    case 'offset-reset': {
      try {
        await api(`/api/tracks/${id}`, { method: 'PATCH', body: { offset_ms: 0 } });
        if (state.current && state.current.id === id) {
          state.lyrics.offset = 0;
          updateOffsetLabel();
          updateActiveLyric();
        }
        toast('歌词偏移已重置', 'ok', 1600);
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'repair-track':
      await startSingleRepair(id, (el.dataset.targets || 'lyrics,cover').split(','));
      break;
    case 'toggle-no-lyrics': {
      try {
        const value = !(state.trackDetail && state.trackDetail.no_lyrics);
        await api(`/api/tracks/${id}/no-lyrics`, { method: 'POST', body: { value } });
        toast(value ? '已标记为纯音乐' : '已恢复为需要歌词');
        await loadOverview();
        await openTrack(id);
        if (state.route === 'library') loadLibrary();
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'candidates':
      await openCandidates(el.dataset.kind || 'cover', id);
      break;
    case 'apply-candidate':
      await applyCandidate(Number(el.dataset.index || 0));
      break;
    case 'candidate-tab':
      state.candidates.kind = el.dataset.kind || 'lyrics';
      state.candidates.loading = true;
      $$('.tab', $('#modalRoot')).forEach((t) => t.classList.toggle('active', t.dataset.kind === state.candidates.kind));
      renderCandidates();
      await fetchCandidates();
      break;
    case 'edit-lyrics':
      await openLyricsEditor(id);
      break;
    case 'save-lyrics':
      await saveLyrics(id);
      break;
    case 'save-tags':
      await saveTags(id);
      break;
    case 'upload-cover':
      openCoverUpload(id);
      break;
    case 'undo-track': {
      const ok = await confirmDialog('撤销修复', '将把这首歌的标签、歌词和封面恢复到最近一次修复之前的状态。', '撤销');
      if (!ok) return;
      try {
        await api(`/api/tracks/${id}/undo`, { method: 'POST' });
        toast('已撤销');
        await openTrack(id);
        if (state.current && state.current.id === id) refreshCurrentMedia();
        if (state.route === 'library') loadLibrary();
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'trash-track': {
      const ok = await confirmDialog('移入回收站', '文件会移动到数据目录的 trash 文件夹，不会直接删除。确认继续？', '移入回收站');
      if (!ok) return;
      try {
        await api('/api/duplicates/trash', { method: 'POST', body: { remove_ids: [id] } });
        toast('已移入回收站');
        closeTrack();
        await loadOverview();
        if (state.current && state.current.id === id) { audio.pause(); state.current = null; }
        if (state.route === 'library') loadLibrary();
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'cancel-job':
      if (state.jobId) {
        try { await api(`/api/jobs/${state.jobId}/cancel`, { method: 'POST' }); toast('已请求取消'); }
        catch (err) { toast(err.message, 'err'); }
      }
      break;
    case 'start-batch': {
      const scope = ($('#scopeChips .seg.active') || {}).dataset ? $('#scopeChips .seg.active').dataset.scope : 'missing_any';
      const targets = [];
      if ($('#targetLyrics') && $('#targetLyrics').checked) targets.push('lyrics');
      if ($('#targetCover') && $('#targetCover').checked) targets.push('cover');
      if ($('#targetTags') && $('#targetTags').checked) targets.push('tags');
      if (!targets.length) { toast('请至少选择一个修复目标', 'err'); return; }
      const limit = Number($('#repairLimit') ? $('#repairLimit').value : 0) || 0;
      const finalTargets = scope === 'bad_lyrics'
        ? ['lyrics']
        : scope === 'issues'
          ? ['tags']
          : scope === 'all'
            ? ['lyrics', 'cover', 'tags']
            : targets;
      await startBatch(scope, finalTargets, {
        limit,
        force: scope === 'bad_lyrics' || scope === 'all' || ($('#repairForce') ? $('#repairForce').checked : false),
        dryRun: $('#repairDry') ? $('#repairDry').checked : false,
      });
      break;
    }
    case 'save-conversion':
      try { await saveConversion(); } catch (err) { toast(err.message, 'err'); }
      break;
    case 'convert-preview':
      await previewConversion();
      break;
    case 'convert-now':
      await runConversion();
      break;
    case 'add-conv-rule': {
      const box = $('#convRules');
      if (box) box.insertAdjacentHTML('beforeend', conversionRuleHtml('wav', 'flac'));
      break;
    }
    case 'remove-conv-rule': {
      const row = el.closest('[data-conv-rule]');
      if (row) row.remove();
      break;
    }
    case 'save-duplicates':
      try { await saveDuplicates(); } catch (err) { toast(err.message, 'err'); }
      break;
    case 'auto-clean-duplicates':
      await autoCleanDuplicates();
      break;
    case 'ignore-duplicate':
      await ignoreDuplicate(id);
      break;
    case 'clear-ignored-duplicates':
      try {
        await api('/api/duplicates/ignored', { method: 'DELETE' });
        toast('已恢复所有忽略');
        await loadOverview(); loadLibrary();
      } catch (err) { toast(err.message, 'err'); }
      break;
    case 'save-organization':
      try { await saveOrganization(); } catch (err) { toast(err.message, 'err'); }
      break;
    case 'save-automation': {
      const days = $$('#autoDays .day-chip.active').map((el) => Number(el.dataset.day));
      const auto = {
        scan_on_start: $('[data-auto-key="scan_on_start"]').checked,
        watch_enabled: $('[data-auto-key="watch_enabled"]').checked,
        watch_changes: $('[data-auto-key="watch_changes"]').checked,
        auto_fix_new: $('[data-auto-key="auto_fix_new"]').checked,
        fix_on_play: $('[data-auto-key="fix_on_play"]').checked,
        auto_fix_timing: $('[data-auto-key="auto_fix_timing"]').checked,
        schedule_enabled: $('[data-auto-key="schedule_enabled"]').checked,
        watch_interval_min: Number($('#autoInterval').value || 0),
        schedule_time: $('#autoTime').value || '03:30',
        schedule_days: days.length ? days : [1, 2, 3, 4, 5, 6, 7],
        max_fix_per_run: Number($('#autoMax').value || 40),
        targets: ($('#autoTargets').value || 'lyrics,cover').split(','),
      };
      try {
        await api('/api/settings', { method: 'PUT', body: { config: { automation: auto } } });
        toast('自动化设置已保存');
        await loadOverview();
        renderAutomation();
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'auto-scan-now':
      await startScan(false);
      break;
    case 'auto-fix-now': {
      const auto = state.overview.automation || {};
      await startBatch('missing_any', auto.targets || ['lyrics', 'cover'], { limit: auto.max_fix_per_run || 40 });
      break;
    }
    case 'open-trash':
      await openTrash();
      break;
    case 'trash-restore': {
      const ids = $$('#modalRoot input[data-trash-id]:checked').map((input) => input.dataset.trashId).filter(Boolean);
      await restoreTrash(ids);
      break;
    }
    case 'trash-restore-all': {
      const ids = $$('#modalRoot input[data-trash-id]').map((input) => input.dataset.trashId).filter(Boolean);
      await restoreTrash(ids);
      break;
    }
    case 'trash-delete-selected':
      await permanentlyDeleteTrash('selected');
      break;
    case 'trash-clear':
      await permanentlyDeleteTrash('all');
      break;
    case 'save-settings':
      await saveSettings();
      break;
    case 'reload-settings':
      state.settings = null;
      await loadSettings();
      renderSettings();
      toast('已还原未保存的修改', 'ok', 1600);
      break;
    case 'save-remember-days': {
      const input = $('#rememberDays');
      const days = Number(input ? input.value : 0);
      if (!Number.isInteger(days) || days < 0 || days > 365) {
        toast('免密码天数必须是 0-365 的整数', 'err');
        return;
      }
      try {
        await api('/api/settings', { method: 'PUT', body: { web: { remember_days: days } } });
        state.settings = null;
        await loadSettings();
        renderSettings();
        toast(days > 0 ? `已设置 ${days} 天内免密码登录` : '已关闭免密码登录，每次刷新都需要密码');
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'save-password': {
      const input = $('#newPassword');
      const password = input ? input.value.trim() : '';
      const clear = $('#clearPassword') && $('#clearPassword').checked;
      if (!password && !clear) { toast('请输入新密码', 'err'); return; }
      try {
        const res = await api('/api/settings', { method: 'PUT', body: clear ? { clear_password: true } : { new_password: password } });
        state.settings = null;
        await loadSettings();
        renderSettings();
        toast(clear ? '已关闭密码保护' : '密码已更新，下次访问需要登录');
      } catch (err) { toast(err.message, 'err'); }
      break;
    }
    case 'provider-move': {
      const kind = el.dataset.kind;
      const name = el.dataset.name;
      const dir = Number(el.dataset.dir);
      const list = state.providersDraft[kind];
      const index = list.indexOf(name);
      const target = index + dir;
      if (index < 0 || target < 0 || target >= list.length) return;
      [list[index], list[target]] = [list[target], list[index]];
      const container = kind === 'lyrics' ? $('#providerLyrics') : $('#providerCover');
      if (container) container.innerHTML = providerListHtml(kind);
      break;
    }
    case 'test-providers':
      await testProviders(false);
      break;
    case 'test-navidrome': {
      const box = $('#navidromeResult');
      if (box) box.textContent = '正在连接…';
      try {
        const res = await api('/api/navidrome/test', { method: 'POST' });
        if (box) box.innerHTML = res.connected ? '<span style="color:var(--green)">连接成功</span>' : `<span style="color:var(--red)">${esc(res.info && res.info.error ? res.info.error : '连接失败')}</span>`;
      } catch (err) { if (box) box.textContent = err.message; }
      break;
    }
    case 'navidrome-rescan': {
      const box = $('#navidromeResult');
      const button = $('[data-action="navidrome-rescan"]');
      if (button) button.disabled = true;
      if (box) box.textContent = '正在同步；如发现数据库损坏会自动备份并修复，请稍候…';
      try {
        const res = await api('/api/navidrome/rescan', { method: 'POST' });
        if (box) box.innerHTML = `<span style="color:${res.ok ? 'var(--green)' : 'var(--red)'}">${esc(res.message)}</span>`;
        updateIntegrationSync('navidrome', res.last_sync);
      } catch (err) { if (box) box.textContent = err.message; }
      finally { if (button) button.disabled = false; }
      break;
    }
    case 'test-jellyfin':
      await testJellyfin();
      break;
    case 'jellyfin-refresh':
      await refreshJellyfin();
      break;
    case 'lrc-scan':
      state.lrcStats = null;
      await loadLrcStats();
      break;
    case 'lrc-embed':
      try {
        const res = await api('/api/lrc/embed', { method: 'POST' });
        if (!res.job_id) {
          toast(res.reason || '没有需要嵌入的 .lrc', 'ok');
        } else {
          toast('已开始把外置歌词写入音频标签，进度可在修复中心查看');
          watchJob(res.job_id, {
            silent: true,
            onDone: async () => {
              state.lrcStats = null;
              await loadLrcStats();
              loadOverview().catch(() => {});
            },
          });
        }
      } catch (err) { toast(err.message, 'err'); }
      break;
    case 'lrc-export': {
      try {
        const res = await api('/api/lrc/export', { method: 'POST' });
        toast(`已生成 ${res.created || 0} 个 .lrc，跳过 ${res.skipped || 0} 个`, 'ok', 4200);
        await loadLrcStats();
      } catch (err) {
        toast(err.message, 'err');
      }
      break;
    }
    case 'lrc-clean':
      await cleanLrc();
      break;
    case 'rescan':
      await startScan(false);
      break;
    case 'folder-root':
      await loadFolder(el.dataset.path);
      break;
    case 'folder-enter':
      await loadFolder(el.dataset.path);
      break;
    case 'folder-up':
      if (state.folder.parent) await loadFolder(state.folder.parent);
      break;
    case 'folder-use':
      await useFolder();
      break;
    case 'provider-toggle':
      break;
    case 'file-open':
      await fileOpen(el.dataset.path || '');
      break;
    case 'file-refresh':
      await fileRefresh();
      break;
    case 'file-upload':
      resetUploadDraft();
      fileUploadPrompt();
      break;
    case 'file-upload-submit':
      await fileUploadSubmit();
      break;
    case 'upload-pick-folder':
      await openUploadFolderPicker();
      break;
    case 'upload-folder-root':
    case 'upload-folder-enter':
      await uploadFolderLoad(el.dataset.path || '');
      break;
    case 'upload-folder-up':
      if (state.uploadDraft?.picker?.parent) await uploadFolderLoad(state.uploadDraft.picker.parent);
      break;
    case 'upload-folder-use':
      await uploadFolderUse();
      break;
    case 'upload-folder-cancel':
      uploadFolderCancel();
      break;
    case 'file-export':
      fileExportModal();
      break;
    case 'file-export-submit':
      await fileExportSubmit();
      break;
    case 'file-mkdir':
      await fileMkdir();
      break;
    case 'file-mkdir-submit':
      await fileMkdirSubmit();
      break;
    case 'file-rename':
      await fileRenamePrompt(el.dataset.path || '', el.dataset.name || '');
      break;
    case 'file-rename-submit':
      await fileRenameSubmit();
      break;
    case 'file-delete':
      await fileDelete([el.dataset.path || '']);
      break;
    case 'file-delete-selected':
      await fileDelete(fileSelectedPaths());
      break;
    case 'file-copy':
      await fileTransfer(true);
      break;
    case 'file-move':
      await fileTransfer(false);
      break;
    case 'file-copy-submit':
      await fileTransferSubmit(true);
      break;
    case 'file-move-submit':
      await fileTransferSubmit(false);
      break;
    case 'file-transfer-pick':
      await filePickExternalFolder();
      break;
    case 'file-track':
      await openTrack(id);
      break;
    case 'file-download':
      fileDownload(el.dataset.path || '');
      break;
    case 'file-edit-text':
      await fileEditText(el.dataset.path || '');
      break;
    case 'file-save-text':
      await fileSaveText(el.dataset.path || '');
      break;
    case 'file-history':
      await fileOpenHistory();
      break;
    case 'file-undo':
      await fileUndo();
      break;
    case 'file-undo-to':
      await fileUndo(el.dataset.id || '');
      break;
    case 'file-restore-original':
      await fileRestoreOriginal();
      break;
    case 'file-organize':
      await fileOrganizeModal();
      break;
    case 'file-organize-preview':
      await fileOrganizePreview();
      break;
    case 'file-organize-apply':
      await fileOrganizeApply();
      break;
    case 'file-rename-batch':
      fileRenameBatchModal();
      break;
    case 'file-rename-preview':
      await fileRenamePreview();
      break;
    case 'file-rename-apply':
      await fileRenameApply();
      break;
    case 'file-repair':
      await fileRepairLibrary();
      break;
    case 'storage-scan':
      await storageScan();
      break;
    case 'storage-mount':
      await storageMount(el.dataset.device || '');
      break;
    case 'storage-eject':
      await storageEject(el.dataset.path || '');
      break;
    case 'storage-export':
      await storageExportModal(el.dataset.path || '');
      break;
    case 'storage-export-pick':
      await storagePickTargetOpen();
      break;
    case 'storage-picker-open':
      await loadStoragePickerDir(el.dataset.path || '');
      break;
    case 'storage-picker-up':
      storagePickerUp();
      break;
    case 'storage-picker-refresh':
      if (state.storage.picker) await loadStoragePickerDir(state.storage.picker.path);
      break;
    case 'storage-picker-mkdir':
      await storagePickerMkdir();
      break;
    case 'storage-picker-choose':
      storagePickerChoose();
      break;
    case 'storage-picker-cancel':
      storagePickerCancel();
      break;
    case 'storage-open':
      await openStorageBrowser(el.dataset.path || '');
      break;
    case 'storage-up': {
      const crumbs = state.storage.breadcrumbs || [];
      if (crumbs.length > 1) await openStorageBrowser(crumbs[crumbs.length - 2].path);
      break;
    }
    case 'storage-refresh':
      await loadStorageDir(state.storage.path);
      break;
    case 'storage-mkdir':
      storageNamePrompt('新建文件夹', '新建文件夹', 'mkdir', '');
      break;
    case 'storage-copy':
      storageSetClipboard('copy');
      break;
    case 'storage-cut':
      storageSetClipboard('cut');
      break;
    case 'storage-paste':
      await storagePaste();
      break;
    case 'storage-import':
      await storageImportModal();
      break;
    case 'storage-import-submit':
      await storageImportSubmit();
      break;
    case 'storage-export-submit':
      await storageExportSubmit();
      break;
    case 'storage-delete-one':
      await storageDeletePaths([el.dataset.path || '']);
      break;
    case 'storage-delete-selected':
      await storageDeletePaths(storageSelectedPaths());
      break;
    case 'storage-rename':
      storageNamePrompt('重命名', el.dataset.name || '', 'rename', el.dataset.path || '');
      break;
    case 'storage-name-submit':
      await storageNameSubmit(el.dataset.kind || '', el.dataset.path || '');
      break;
    case 'storage-name-cancel':
    case 'storage-import-cancel':
      await reopenStorageBrowser();
      break;
    case 'storage-download': {
      const path = el.dataset.path || '';
      const link = document.createElement('a');
      link.href = `/api/storage/download?path=${encodeURIComponent(path)}`;
      link.download = path.split(/[\\/]/).pop() || 'download';
      document.body.appendChild(link);
      link.click();
      link.remove();
      break;
    }
    case 'transfer-cancel':
      await cancelStorageTransfer(el.dataset.id || '');
      break;
    default:
      break;
  }
}

async function toggleFavorite(id) {
  const track = (state.current && state.current.id === id) ? state.current
    : (state.library.items || []).find((t) => t.id === id);
  if (!track) return;
  const value = !track.favorite;
  try {
    await api(`/api/tracks/${id}`, { method: 'PATCH', body: { favorite: value } });
    track.favorite = value;
    if (state.current && state.current.id === id) {
      state.current.favorite = value;
      $('#pbFav').classList.toggle('active', value);
    }
    toast(value ? '已收藏' : '已取消收藏', 'ok', 1400);
    loadOverview().catch(() => {});
    if (state.route === 'library') loadLibrary();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function testProviders(showModalResult) {
  toast('正在测试数据源，请稍候…', 'ok', 2000);
  try {
    const res = await api('/api/providers/test', { method: 'POST' });
    const rows = (res.results || []).map((r) => `<div class="candidate">
      <div class="candidate-main">
        <div class="candidate-top"><span class="candidate-title">${esc(r.label)}</span><span class="badge ${r.ok ? 'badge-ok' : 'badge-bad'}">${r.ok ? '可用' : '不可用'}</span></div>
        <div class="candidate-sub">${r.count} 条结果 · ${r.elapsed}s ${r.error ? '· ' + esc(r.error) : ''}</div>
      </div>
    </div>`).join('');
    const box = $('#providerTestResult');
    if (box) box.innerHTML = (res.results || []).map((r) => `<div>${r.ok ? '✓' : '✗'} ${esc(r.label)} · ${r.count} 条 · ${r.elapsed}s${r.error ? ' · ' + esc(r.error) : ''}</div>`).join('');
    if (showModalResult) {
      openModal(`
        <div class="modal-head"><div><div class="modal-title">数据源连通性</div><div class="modal-sub">使用《晴天》做一次试搜</div></div><button class="icon-btn modal-close" data-action="close-modal">${ICONS.close}</button></div>
        <div class="modal-body"><div class="candidate-list">${rows}</div></div>
        <div class="modal-foot"><span class="spacer"></span><button class="btn btn-primary" data-action="close-modal">知道了</button></div>`);
    } else {
      const ok = (res.results || []).filter((r) => r.ok).length;
      toast(`数据源测试完成：${ok}/${(res.results || []).length} 个可用`);
    }
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* -------------------------------------------------------------------------
   事件绑定
   ------------------------------------------------------------------------- */

function setBuffering(value) {
  document.body.classList.toggle('buffering', Boolean(value));
}

function playAudioSafe(message = '无法播放这个文件') {
  const promise = audio.play();
  if (!promise || typeof promise.catch !== 'function') return;
  promise.catch((err) => {
    // 切换歌曲/暂停会中断上一个 play()，这不是文件损坏，不要误报。
    if (err && err.name === 'AbortError') return;
    if (err && err.name === 'NotAllowedError') {
      toast('浏览器阻止了自动播放，请再点一次播放', 'err');
      return;
    }
    toast(message, 'err');
  });
}

function handleAudioError() {
  if (!state.current || state.retrying) return;
  setBuffering(false);
  // 24bit/192kHz FLAC 在部分 Chromium/系统音频设备上会解码失败。
  // 仅对这类高解析文件自动降为 48kHz 无损 FLAC，原文件不改。
  const highRes = Number(state.current.sample_rate || 0) > 96000;
  if (highRes && playbackQuality() === 'original' && !state.compatFallback) {
    state.compatFallback = true;
    state.playRetry = 0;
    state.retrying = true;
    setBuffering(true);
    toast('高解析度格式浏览器不支持，正在切换兼容播放…', 'err', 3000);
    audio.src = playbackStreamUrl(state.current, 'flac_48');
    audio.load();
    audio.play().catch(() => {
      state.retrying = false;
      setBuffering(false);
    });
    return;
  }
  const resumeAt = Math.max(audio.currentTime || 0, state.lastPlayTime || 0);
  // 播放到一半断开：自动续播最多两次；开头就失败则直接提示
  if (resumeAt > 1 && state.playRetry < 2) {
    state.playRetry += 1;
    state.retrying = true;
    setBuffering(true);
    toast('播放中断，正在自动续播…', 'err', 2200);
    const recovery = new URL(playbackStreamUrl(state.current), location.origin);
    recovery.searchParams.set('recover', String(Date.now()));
    audio.src = `${recovery.pathname}${recovery.search}`;
    audio.load();
    const timer = setTimeout(() => {
      state.retrying = false;
      setBuffering(false);
    }, 8000);
    audio.addEventListener('loadedmetadata', () => {
      clearTimeout(timer);
      try { audio.currentTime = resumeAt; } catch (err) { /* 忽略 */ }
      audio.play().then(() => {
        state.retrying = false;
        setBuffering(false);
      }).catch(() => {
        state.retrying = false;
        setBuffering(false);
        toast('续播失败，请点击播放重试', 'err');
      });
    }, { once: true });
    return;
  }
  const reason = audio.error && audio.error.code === 4 ? '格式不支持或文件不可用' : '网络或文件读取失败';
  toast(`无法播放：${state.current.title}（${reason}）`, 'err', 5000);
}

function bindEvents() {
  buildEqBars();
  document.addEventListener('dblclick', (event) => {
    const chip = event.target.closest('.source-chip');
    if (chip && state.route === 'sources') {
      event.preventDefault();
      editSource(chip.dataset.source || '');
    }
  });
  document.addEventListener('click', async (event) => {
    if (event.target.matches('input[type="checkbox"]')) return;
    const scope = event.target.closest('#scopeChips .seg');
    if (scope) {
      document.querySelectorAll('#scopeChips .seg').forEach((item) => item.classList.remove('active'));
      scope.classList.add('active');
      return;
    }
    const el = event.target.closest('[data-action]');
    if (state.route === 'sources') {
      const sourceRow = event.target.closest('.source-row');
      if (sourceRow && !event.target.closest('button')) {
        sourcePlay(sourceRow.dataset.token || '');
        return;
      }
    }
    if (!el) return;
    const action = el.dataset.action;
    if (['modal-cancel'].includes(action)) {
      // confirm 取消优先
    }
    handleAction(action, el, event).catch((err) => {
      console.error(err);
      toast(err.message || '操作失败', 'err');
    });
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target.id === 'storageExportDevice') {
      const draft = state.storageExportDraft;
      if (draft) {
        draft.devicePath = target.value;
        draft.targetPath = storageDefaultTarget(target.value);
        const label = $('#storageExportTargetLabel');
        if (label) {
          label.textContent = storageRelativeTarget(draft.devicePath, draft.targetPath);
          label.title = draft.targetPath;
        }
      }
      return;
    }
    if (target.id === 'storageExportSource') {
      const draft = state.storageExportDraft;
      if (draft) {
        draft.sourceMode = target.value;
        const folder = $('#storageExportLocalFolder');
        if (folder) draft.localFolder = folder.value || '';
        const wrap = $('#storageExportLocalFolderWrap');
        if (wrap) wrap.style.display = target.value === 'folder' ? '' : 'none';
        const hint = $('#storageExportSourceHint');
        if (hint) hint.textContent = storageExportSourceHintText(draft);
      }
      return;
    }
    if (target.id === 'storageExportLocalFolder') {
      const draft = state.storageExportDraft;
      if (draft) draft.localFolder = target.value || '';
      return;
    }
    if (target.id === 'fileDestType') {
      const draft = state.files.transferDraft;
      if (draft) draft.destType = target.value;
      const localWrap = $('#fileDestLocalWrap');
      const externalWrap = $('#fileDestExternalWrap');
      if (localWrap) localWrap.style.display = target.value === 'local' ? '' : 'none';
      if (externalWrap) externalWrap.style.display = target.value === 'external' ? '' : 'none';
      return;
    }
    if (target.id === 'fileDestDevice') {
      const draft = state.files.transferDraft;
      if (draft) {
        draft.devicePath = target.value;
        draft.targetPath = storageDefaultTarget(target.value);
        const label = $('#fileDestTargetLabel');
        if (label) {
          label.textContent = storageRelativeTarget(draft.devicePath, draft.targetPath);
          label.title = draft.targetPath;
        }
      }
      return;
    }
    if (target.matches('[data-file-select]')) {
      const path = target.dataset.fileSelect;
      if (target.checked) state.files.selected.add(path); else state.files.selected.delete(path);
      renderFiles();
      return;
    }
    if (target.id === 'fileSelectAll') {
      state.files.selected = target.checked ? new Set(state.files.entries.map((item) => item.path)) : new Set();
      renderFiles();
      return;
    }
    if (target.matches('[data-storage-select]')) {
      const path = target.dataset.storageSelect;
      if (target.checked) state.storage.selected.add(path); else state.storage.selected.delete(path);
      renderStorageBrowser();
      return;
    }
    if (target.id === 'storageSelectAll') {
      state.storage.selected = target.checked ? new Set(state.storage.entries.map((item) => item.path)) : new Set();
      renderStorageBrowser();
      return;
    }
    if (target.id === 'storageSort') {
      state.storage.sort = target.value;
      loadStorageDir(state.storage.path);
      return;
    }
    if (target.id === 'trashSelectAll') {
      $$('#modalRoot input[data-trash-id]').forEach((input) => { input.checked = target.checked; });
      return;
    }
    if (target.id === 'fileSort') {
      state.files.sort = target.value;
      loadFiles();
      return;
    }
    if (target.id === 'artistSongSort') {
      state.artists.sortSongs = target.value;
      renderArtists();
      return;
    }
    if (target.id === 'artistAlbumSort') {
      state.artists.sortAlbums = target.value;
      renderArtists();
      return;
    }
    if (target.id === 'organizeScope') {
      const folder = $('#organizeScopeFolderWrap');
      const artist = $('#organizeScopeArtistWrap');
      if (folder) folder.style.display = target.value === 'folder' ? '' : 'none';
      if (artist) artist.style.display = target.value === 'artist' ? '' : 'none';
      return;
    }
    if (target.id === 'organizeMode') {
      const wrap = $('#organizeDirWrap');
      if (wrap) wrap.style.display = target.value === 'custom' ? '' : 'none';
      return;
    }
    if (target.id === 'organizeFileMode') {
      const wrap = $('#organizeFileWrap');
      if (wrap) wrap.style.display = target.value === 'custom' ? '' : 'none';
      return;
    }
    if (target.id === 'renameMode') {
      const wrap = $('#renameTemplateWrap');
      if (wrap) wrap.style.display = target.value === 'custom' ? '' : 'none';
      return;
    }
    if (target.id === 'uploadAutoClassify') {
      const wrap = $('#uploadClassifyWrap');
      if (wrap) wrap.style.display = target.checked ? '' : 'none';
      return;
    }
    if (target.id === 'storageImportAutoClassify') {
      updateStorageImportOptions();
      return;
    }
    if (target.id === 'fileUploadInput') {
      const files = target.files ? Array.from(target.files) : [];
      if (files.length) {
        if (state.uploadDraft) {
          state.uploadDraft.folder = '';
          state.uploadDraft.clientFolder = null;
        }
        const folderLabel = $('#uploadFolderPath');
        if (folderLabel) {
          folderLabel.textContent = '尚未选择文件夹';
          folderLabel.title = '';
          folderLabel.classList.add('is-empty');
        }
        const clientLabel = $('#clientFolderPath');
        if (clientLabel) {
          clientLabel.textContent = '尚未选择文件夹';
          clientLabel.title = '';
          clientLabel.classList.add('is-empty');
        }
        const clientNote = $('#clientFolderNote');
        if (clientNote) {
          clientNote.textContent = '浏览器不能直接读取你电脑的盘符，选择文件夹后会通过浏览器上传音频文件到音乐库；请保持页面打开。';
        }
        const names = $('#fileUploadNames');
        if (names) {
          names.textContent = files.length === 1 ? files[0].name : `${files[0].name} 等 ${files.length} 个文件`;
          names.title = files.map((file) => file.name).join('\n');
          names.classList.remove('is-empty');
        }
        const button = $('#fileUploadSubmitBtn');
        if (button) button.textContent = '开始上传';
        const sub = $('#uploadModalSub');
        if (sub) sub.textContent = `上传到 ${state.files.path || '根目录'}`;
      } else {
        const names = $('#fileUploadNames');
        if (names) {
          names.textContent = '未选择任何文件';
          names.title = '';
          names.classList.add('is-empty');
        }
      }
      return;
    }
    if (target.id === 'clientFolderInput') {
      const allFiles = target.files ? Array.from(target.files) : [];
      const files = allFiles.filter((file) => {
        const name = file.name || '';
        if (name.startsWith('.')) return false;
        return CLIENT_FOLDER_AUDIO_EXTS.has(fileExtLower(name));
      });
      const audioFiles = files.filter((file) => CLIENT_FOLDER_AUDIO_EXTS.has(fileExtLower(file.name)));
      if (!audioFiles.length) {
        if (allFiles.length) toast('这个文件夹里没有可导入的音频文件', 'err');
        target.value = '';
        return;
      }
      const relative = audioFiles[0].webkitRelativePath || (allFiles[0] && allFiles[0].webkitRelativePath) || audioFiles[0].name || '';
      const name = String(relative).includes('/') ? String(relative).split('/')[0] : '本电脑文件夹';
      const totalSize = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
      const ignoredCount = allFiles.length - files.length;
      const draft = state.uploadDraft || (state.uploadDraft = {});
      draft.clientFolder = { name, files, totalSize, audioCount: audioFiles.length, ignoredCount };
      draft.folder = '';
      const prevInput = $('#fileUploadInput');
      if (prevInput) prevInput.value = '';
      const names = $('#fileUploadNames');
      if (names) {
        names.textContent = '未选择任何文件';
        names.title = '';
        names.classList.add('is-empty');
      }
      const folderLabel = $('#uploadFolderPath');
      if (folderLabel) {
        folderLabel.textContent = '尚未选择文件夹';
        folderLabel.title = '';
        folderLabel.classList.add('is-empty');
      }
      const label = $('#clientFolderPath');
      if (label) {
        label.textContent = name;
        label.title = name;
        label.classList.remove('is-empty');
      }
      const note = $('#clientFolderNote');
      if (note) {
        note.textContent = `${audioFiles.length} 首音频，共 ${fmtSize(totalSize)}${ignoredCount ? `，已忽略 ${ignoredCount} 个其他文件` : ''}；上传时自动分类并跳过已有歌曲。`;
      }
      const button = $('#fileUploadSubmitBtn');
      if (button) button.textContent = '开始导入';
      const sub = $('#uploadModalSub');
      if (sub) sub.textContent = `从网页所在电脑上传 · ${name}`;
      return;
    }
    if (target.id === 'exportFormat') {
      const wrap = $('#exportBitrateWrap');
      if (wrap) wrap.style.display = ['mp3', 'm4a', 'ogg', 'opus'].includes(target.value) ? '' : 'none';
      return;
    }
    if (target.matches('[data-select-id]')) {
      const id = Number(target.dataset.selectId);
      if (target.checked) state.selected.add(id); else state.selected.delete(id);
      renderLibrary();
      return;
    }
    if (target.id === 'libSort') {
      state.library.sort = target.value;
      state.library.page = 1;
      loadLibrary();
      return;
    }
    if (target.matches('#targetLyrics, #targetCover, #targetTags')) {
      const seg = target.closest('.seg');
      if (seg) seg.classList.toggle('active', target.checked);
      return;
    }
    if (target.matches('[data-provider-toggle]')) {
      const kind = target.dataset.providerToggle;
      const name = target.value;
      const list = state.providersDraft[kind];
      if (target.checked) { if (!list.includes(name)) list.push(name); }
      else { const index = list.indexOf(name); if (index >= 0) list.splice(index, 1); }
      const container = kind === 'lyrics' ? $('#providerLyrics') : $('#providerCover');
      if (container) container.innerHTML = providerListHtml(kind);
      return;
    }
    if (target.matches('[data-day]')) {
      target.classList.toggle('active');
      return;
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'dailySearch') {
      state.daily.q = event.target.value;
      renderDaily();
      const input = $('#dailySearch');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
      return;
    }
    if (event.target.id === 'fileSearch') {
      state.files.q = event.target.value;
      clearTimeout(state.files.searchTimer);
      state.files.searchTimer = setTimeout(() => loadFiles(), 260);
      return;
    }
    if (event.target.id === 'storageSearch') {
      state.storage.q = event.target.value;
      clearTimeout(state.storage.searchTimer);
      state.storage.searchTimer = setTimeout(() => loadStorageDir(state.storage.path), 260);
      return;
    }
    if (event.target.id === 'volume' || event.target.id === 'npVolume') {
      const value = Number(event.target.value);
      audio.volume = value / 100;
      localStorage.setItem('morg.volume', String(value));
      const pbVol = $('#volume');
      const npVol = $('#npVolume');
      if (pbVol) pbVol.value = String(value);
      if (npVol) npVol.value = String(value);
    }
  });

  document.addEventListener('keydown', (event) => {
    const tag = (event.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || event.target.isContentEditable;
    if (event.target.id === 'storageNameInput' && event.key === 'Enter') {
      event.preventDefault();
      const button = $('#modalRoot [data-action="storage-name-submit"]');
      if (button) button.click();
      return;
    }
    if (event.target.id === 'storagePickerName' && event.key === 'Enter') {
      event.preventDefault();
      const button = $('#modalRoot [data-action="storage-picker-mkdir"]');
      if (button) button.click();
      return;
    }
    if (event.target.id === 'folderManual' && event.key === 'Enter') {
      event.preventDefault();
      const value = event.target.value.trim();
      if (value) loadFolder(value);
      return;
    }
    if (event.key === 'Escape') {
      if ($('#modalRoot').classList.contains('open')) {
        if (state.confirmResolve) { resolveConfirm(false); return; }
        if (state.storage.picker) { storagePickerCancel(); return; }
        if ($('#modalRoot').dataset.closable !== '0') closeModal();
        return;
      }
      if ($('#queueDrawer').classList.contains('open')) { closeQueue(); return; }
      if ($('#trackDrawer').classList.contains('open')) { closeTrack(); return; }
      if ($('#nowPlaying').classList.contains('open')) { closePlayer(); return; }
    }
    if (typing) return;
    if (event.key === '/') {
      event.preventDefault();
      const input = $('#globalSearch');
      if (input) { input.focus(); input.select(); }
    }
    if (event.key === ' ') {
      event.preventDefault();
      togglePlay();
    }
    if (event.key === 'ArrowRight' && !event.altKey) { audio.currentTime = Math.min((audio.duration || 0), audio.currentTime + 5); }
    if (event.key === 'ArrowLeft' && !event.altKey) { audio.currentTime = Math.max(0, audio.currentTime - 5); }
  });

  // 点击遮罩关闭弹窗 / 抽屉
  $('#modalRoot').addEventListener('mousedown', (event) => {
    if (event.target === $('#modalRoot') && $('#modalRoot').dataset.closable !== '0' && !state.confirmResolve) {
      if (state.storage.picker) storagePickerCancel();
      else closeModal();
    }
  });
  $('#drawerBackdrop').addEventListener('click', () => { closeQueue(); closeTrack(); });

  // 音源页复用底部原有播放器：Alt+←/→ 切歌（空格由原有播放器快捷键处理）
  document.addEventListener('keydown', (event) => {
    if (state.route !== 'sources') return;
    const tag = (event.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target.isContentEditable) return;
    if (event.altKey && event.code === 'ArrowLeft') {
      event.preventDefault();
      prevTrack();
    } else if (event.altKey && event.code === 'ArrowRight') {
      event.preventDefault();
      nextTrack();
    }
  });
  audio.addEventListener('play', () => {
    const player = $('#sourcePreview');
    if (player && !player.paused) player.pause();
  });

  // 顶栏搜索
  const search = $('#globalSearch');
  const doSearch = debounce(() => {
    state.library.q = search.value.trim();
    state.library.page = 1;
    state.selected.clear();
    if (state.route !== 'library') navigate('library');
    else loadLibrary();
  }, 320);
  search.addEventListener('input', doSearch);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); doSearch(); }
  });

  const playerBar = $('#playerBar');
  if (playerBar) {
    playerBar.addEventListener('mouseenter', showPlayerBar);
    playerBar.addEventListener('mouseleave', () => { if (audio.paused) schedulePlayerHide(); });
  }
  const playerReveal = $('#playerReveal');
  if (playerReveal) {
    playerReveal.addEventListener('mouseenter', showPlayerBar);
    playerReveal.addEventListener('mouseleave', () => { if (audio.paused) schedulePlayerHide(); });
    playerReveal.addEventListener('click', showPlayerBar);
  }

  // 播放器
  audio.addEventListener('play', () => { updatePlayIcons(); startPlayTimer(); showPlayerBar(); startEq(); });
  audio.addEventListener('pause', () => { updatePlayIcons(); schedulePlayerHide(); stopEq(); });
  audio.addEventListener('ended', () => nextTrack(true));
  audio.addEventListener('loadedmetadata', () => { updateProgress(); });
  audio.addEventListener('timeupdate', () => {
    state.lastPlayTime = audio.currentTime || 0;
    if (!audio.paused) updateProgress();
  });
  audio.addEventListener('waiting', () => setBuffering(true));
  audio.addEventListener('stalled', () => setBuffering(true));
  audio.addEventListener('canplay', () => setBuffering(false));
  audio.addEventListener('playing', () => { setBuffering(false); state.retrying = false; updatePlayIcons(); });
  audio.addEventListener('error', handleAudioError);
  updatePlayModeUI();
  const volume = localStorage.getItem('morg.volume') || '80';
  $('#volume').value = volume;
  if ($('#npVolume')) $('#npVolume').value = volume;
  audio.volume = Number(volume) / 100;

  // 全局路由
  window.addEventListener('hashchange', () => route());

  // 每日推荐跨天后自动换一批（页面一直开着也能更新）
  setInterval(() => {
    if (state.route !== 'daily' || !state.daily.date) return;
    if (state.daily.date !== dailyDateString()) {
      state.daily.shuffle = 0;
      loadDaily(true);
    }
  }, 60000);

  // 定时刷新概览（每 60 秒）
  setInterval(() => {
    if (document.hidden) return;
    loadOverview().then(() => {
      if (state.route === 'dashboard') renderDashboard();
      if (state.route === 'repair' || state.route === 'automation') updateJobPanel();
    }).catch(() => {});
  }, 60000);
}

/* -------------------------------------------------------------------------
   启动
   ------------------------------------------------------------------------- */

async function init() {
  bindEvents();
  pollLibraryRevision();
  setInterval(pollLibraryRevision, 5000);
  if (new URLSearchParams(location.search).has('desktop')) {
    setInterval(pushNativeLyricsState, 500);
    setInterval(pollNativeLyricsState, 500);
    pushNativeLyricsState();
    pollNativeLyricsState();
  }
  if (new URLSearchParams(location.search).get('desktop') === '1') {
    document.body.classList.add('desktop-shell');
    const closeButton = $('#desktopClose');
    if (closeButton) {
      closeButton.addEventListener('click', async () => {
        try { await api('/api/desktop/close', { method: 'POST' }); } catch (err) { window.close(); }
      });
    }
  }
  try {
    await loadOverview();
    await hydrateStorageTransfers();
  } catch (err) {
    $('#view').innerHTML = `<div class="empty" style="min-height:50vh"><span class="empty-icon">${ICONS.alert}</span><h3>无法连接后端</h3><p>${esc(err.message)}</p><button class="btn btn-soft" data-action="refresh">重试</button></div>`;
    return;
  }
  if (!state.route) state.route = currentRoute();
  await route();
  if (!state.overview.initialized) {
    openFolderPicker(true);
  } else {
    syncCoverSpin();
    schedulePlayerHide();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
