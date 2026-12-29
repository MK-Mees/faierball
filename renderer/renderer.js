/* global Terminal, FitAddon, WebLinksAddon, api, tr, I18N */
const $ = (s) => document.querySelector(s);
const treeEl = $('#tree');
const sidebar = $('#sidebar');
const mainEl = $('#main');
const viewsEl = $('#views');
const emptyEl = $('#empty');

let ROOT = '';
let rootNodes = [];
let visible = [];
let selIdx = 0;
let focusSide = 'tree';

const tabs = []; // {id, kind, title, path, view, tabEl, term?, fit?, dead?, command?, textarea?, modified?}
const tabById = new Map();
let activeTab = null;
let nextId = 1;

const isMac = api.platform === 'darwin';
const sep = api.platform === 'win32' ? '\\' : '/';
const modKey = (e) => (isMac ? e.metaKey : e.ctrlKey); // Cmd on a Mac, Ctrl elsewhere
const rel = (p) => p.slice(ROOT.length + 1);
const projectOf = (p) => (p.length > ROOT.length ? ROOT + sep + rel(p).split(sep)[0] : ROOT);
const parentDir = (p) => p.slice(0, p.lastIndexOf(sep));

// ---------------- Small animations & confirmation dialog (the rest is CSS, see "Motion" in styles.css) ----------------
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function fadeIn(el, from = 'translateY(-4px)') {
  if (el && !calm.matches) el.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 150, easing: 'ease-out' });
}

const askEl = $('#ask');
let askDone = null; // answers the open question
/** In-app confirm(): resolves to true or false, or to 'settings' with the `settings` button. `body`: text or an element. */
function ask({ title, body = '', ok, settings = false }) {
  askDone?.(false);
  const prev = document.activeElement;
  $('#ask-title').textContent = title;
  $('#ask-body').replaceChildren(body);
  $('#ask-settings').hidden = !settings;
  $('#ask-ok').textContent = ok;
  askEl.hidden = false;
  $('#ask-ok').focus();
  return new Promise((resolve) => {
    askDone = (answer) => {
      askDone = null;
      askEl.hidden = true;
      if (prev?.closest('.modal-bg')) prev.focus(); else setFocus(focusSide);
      resolve(answer);
    };
  });
}
$('#ask-ok').addEventListener('click', () => askDone?.(true));
$('#ask-cancel').addEventListener('click', () => askDone?.(false));
$('#ask-settings').addEventListener('click', () => askDone?.('settings'));
askEl.addEventListener('mousedown', (e) => { if (e.target === askEl) askDone?.(false); });
window.addEventListener('keydown', (e) => {
  if (!askDone) return;
  if (e.key === 'Escape') askDone(false);
  else if (e.key === 'Tab') {
    const btns = [...askEl.querySelectorAll('button:not([hidden])')];
    btns[(Math.max(0, btns.indexOf(document.activeElement)) + (e.shiftKey ? -1 : 1) + btns.length) % btns.length].focus();
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

/** A link clicked in a chat or terminal. Its text can differ from where it goes, so show the real address, with the site in bold. */
async function openLink(uri) {
  let url;
  try { url = new URL(uri); } catch { return; }
  if (!/^https?:$/.test(url.protocol)) return;
  if (SETTINGS.confirmLinks !== false) {
    const body = document.createElement('div');
    body.className = 'ask-link';
    const host = document.createElement('b');
    host.textContent = url.host;
    url.username = url.password = ''; // only there to make an address look like another site
    body.append(url.protocol + '//', host, url.href.slice(url.origin.length));
    const answer = await ask({ title: tr('Open this link?'), body, ok: tr('Open link'), settings: true });
    if (answer === 'settings') return openSettings('confirmLinks');
    if (!answer) return;
  }
  window.open(url.href);
}

// ---------------- Tree ----------------
function makeNode(e, depth) {
  return { ...e, depth, expanded: false, loaded: false, children: [], project: e.dir && depth === 0 };
}

async function loadChildren(node) {
  const list = await api.list(node ? node.path : ROOT);
  const old = new Map((node ? node.children : rootNodes).map((n) => [n.path, n]));
  const depth = node ? node.depth + 1 : 0;
  const fresh = list.map((e) => old.get(e.path) || makeNode(e, depth));
  if (node) { node.children = fresh; node.loaded = true; } else rootNodes = fresh;
}

async function refreshTree() {
  const selPath = visible[selIdx]?.path;
  const walk = async (nodes) => {
    for (const n of nodes) {
      if (n.dir && n.expanded) { await loadChildren(n).catch(() => {}); await walk(n.children); }
      else if (n.dir) n.loaded = false;
    }
  };
  await loadChildren(null);
  await walk(rootNodes);
  await window.teams?.scan();
  renderTree(selPath);
}

function flatten() {
  const out = [];
  const walk = (nodes) => nodes.forEach((n) => { out.push(n); if (n.dir && n.expanded) walk(n.children); });
  walk(window.kitchen.order(rootNodes));
  return out;
}

// ---------------- Session status: 🔥 busy, ✋ waiting for you, ✓ done, ● session open ----------------
const MARKS = {
  waiting: ['✋', 'Claude is waiting for you'],
  failed: ['⚠', 'Claude stopped because of an error'],
  busy: ['🔥', 'Claude is busy'],
  done: ['✓', 'Claude is done'],
  live: ['', 'Session active'],
};
const markHtml = (st) => `<span class="mark ${st}" title="${tr(MARKS[st]?.[1] || '')}">${MARKS[st]?.[0] || ''}</span>`;

function projStatus(p) {
  const list = tabs.filter((t) => t.project === p && t.kind === 'term' && !t.dead);
  if (!list.length) return '';
  return Object.keys(MARKS).find((k) => list.some((t) => t.status === k)) || 'live';
}

/** Swap only the marks; the blocks on the left follow in kitchen.js. */
function updateMarks() {
  const swap = (el, st) => { if (el && el.className !== ('mark ' + st)) el.outerHTML = markHtml(st); };
  projtabsEl.querySelectorAll('.ptab').forEach((el) => swap(el.querySelector('.mark'), projStatus(el.dataset.p)));
  tabs.forEach((t) => swap(t.tabEl.querySelector('.mark'), t.dead ? '' : t.status || ''));
  window.kitchen?.render();
}

function setStatus(t, st) {
  if (st === 'done' && shownTabs().includes(t) && document.hasFocus()) st = ''; // you're already looking at it
  const was = t.status || '';
  if (was === st) return;
  t.status = st;
  // since when: a question in between doesn't restart the clock of the task, and having seen a result doesn't either
  if (st === 'busy') t.since = t.turn = was === 'waiting' && t.turn ? t.turn : Date.now();
  else if (!['done', 'failed'].includes(was)) t.since = Date.now();
  t.quietCheck = 0;
  updateMarks();
}
const markSeen = () => shownTabs().forEach((t) => { if (['done', 'failed'].includes(t.status)) setStatus(t, ''); });
window.addEventListener('focus', markSeen);

api.onClaudeStatus((id, { status, sessionId, issue }) => {
  const t = tabById.get(id);
  if (!t || t.dead) return;
  if (sessionId && t.sessionId !== sessionId) { t.sessionId = sessionId; saveSession(); }
  if (issue) window.together?.picked(t.project, { number: issue, title: '' });
  if (status === 'resumed') { if (t.status === 'waiting') setStatus(t, 'busy'); } else setStatus(t, status === 'answered' ? 'busy' : status);
  if (status !== 'busy') document.dispatchEvent(new CustomEvent('claudedone', { detail: { project: t.project } }));
});
api.onClaudeOpen((id) => {
  const t = tabById.get(id);
  if (!t || window.accountOpen()) return;
  askDone?.(false);
  if (settingsOpen()) closeSettings(false);
  activateTab(t);
  setFocus('term');
});

/** Interrupting with Esc/Ctrl+C sends no event, but then Claude's spinner stops too: no output = no longer busy. */
function noteInput(t, d) {
  if (!t.status) return;
  if (t.status === 'waiting' && (d === '\r' || /^[0-9]$/.test(d))) { setStatus(t, 'busy'); t.quietCheck = Date.now(); }
  else if (d === '\x1b' || d === '\x03') t.quietCheck = Date.now();
}
setInterval(() => {
  const now = Date.now();
  tabs.forEach((t) => {
    if (t.quietCheck && now - t.quietCheck > 3000 && now - (t.lastData || 0) > 3000) { window.kitchen?.interrupted(t); setStatus(t, ''); }
  });
}, 1000);

/** Projects are blocks (kitchen.js), with their folders and files below them when "Files" is open. */
function renderTree(keepPath = visible[selIdx]?.path) {
  visible = flatten();
  if (keepPath) {
    const i = visible.findIndex((n) => n.path === keepPath);
    if (i >= 0) selIdx = i;
  }
  selIdx = Math.max(0, Math.min(selIdx, visible.length - 1));
  window.kitchen.placed(visible.filter((n) => n.depth === 0));
  let rows = visible.map((n, i) => {
    if (n.project) {
      const card = window.kitchen.card(n);
      card.dataset.i = i;
      card.classList.toggle('sel', i === selIdx);
      card.classList.toggle('has-files', visible[i + 1]?.depth > 0);
      return card;
    }
    const row = document.createElement('div');
    row.className = 'row' + (n.dir ? ' dir' : '') +
      (!n.dir && n.name.startsWith('.env') ? ' env' : '') + (i === selIdx ? ' sel' : '') +
      (n.depth ? ' in' + (visible[i + 1]?.depth > 0 ? '' : ' end') : '');
    row.style.paddingLeft = 6 + n.depth * 14 + 'px';
    row.dataset.i = i;
    row.innerHTML = `<span class="tw">${n.dir ? (n.expanded ? '▾' : '▸') : ''}</span><span class="name"></span>`;
    row.querySelector('.name').textContent = n.name;
    return row;
  });
  rows = window.teams?.group(visible, rows) || rows; // with the names of the teams in between
  // Blocks that stay where they are must not leave the page: that would restart their animation.
  const top = treeEl.scrollTop;
  const keep = new Set(rows);
  [...treeEl.children].forEach((el) => { if (!keep.has(el)) el.remove(); });
  rows.forEach((el, i) => { if (treeEl.children[i] !== el) treeEl.insertBefore(el, treeEl.children[i] || null); });
  treeEl.scrollTop = top;
}

function scrollSelIntoView() {
  treeEl.querySelector('.row.sel')?.scrollIntoView({ block: 'nearest' });
}

function select(i) {
  selIdx = Math.max(0, Math.min(i, visible.length - 1));
  treeEl.querySelectorAll('.row.sel').forEach((r) => r.classList.remove('sel'));
  treeEl.querySelector(`.row[data-i="${selIdx}"]`)?.classList.add('sel');
  scrollSelIntoView();
  document.dispatchEvent(new Event('ctxchange'));
}

async function toggle(node, open = !node.expanded) {
  if (!node.dir) return;
  if (open && !node.loaded) {
    try { await loadChildren(node); } catch (e) { flash(e.message); return; }
  }
  node.expanded = open;
  renderTree(node.path);
  if (!open) return;
  const at = visible.indexOf(node);
  const rows = treeEl.querySelectorAll('.row');
  for (let i = at + 1; i < visible.length && i < at + 60 && visible[i].depth > node.depth; i++) fadeIn(rows[i]);
}

async function activate(node, ctrl) {
  if (!node) return;
  if (ctrl) return openTerminal(node.dir ? node.path : parentDir(node.path));
  if (node.project) return openProject(node.path);
  if (node.dir) return toggle(node);
  return openFile(node.path);
}

treeEl.addEventListener('keydown', async (e) => {
  if (e.target !== treeEl) return; // a button of a team
  const n = visible[selIdx];
  const page = Math.max(1, Math.floor(treeEl.clientHeight / (treeEl.scrollHeight / Math.max(1, visible.length))) - 1);
  switch (e.key) {
    case 'ArrowDown': select(selIdx + 1); break;
    case 'ArrowUp': select(selIdx - 1); break;
    case 'PageDown': select(selIdx + page); break;
    case 'PageUp': select(selIdx - page); break;
    case 'Home': select(0); break;
    case 'End': select(visible.length - 1); break;
    case 'ArrowRight':
      if (n?.dir && !n.expanded) await toggle(n, true);
      else if (n?.dir && n.children.length) select(selIdx + 1);
      break;
    case 'ArrowLeft':
      if (n?.dir && n.expanded) await toggle(n, false);
      else if (n && n.depth > 0) {
        for (let i = selIdx - 1; i >= 0; i--) if (visible[i].depth === n.depth - 1) { select(i); break; }
      }
      break;
    case 'Enter': await activate(n, modKey(e)); break;
    case ' ': if (n?.dir) await toggle(n); else if (n) openFile(n.path); break;
    case 't': case 'T': if (n) openTerminal(n.dir ? n.path : parentDir(n.path), ''); break;
    case 'e': case 'E': if (n) openEnv(n); break;
    default: {
      // type-ahead: jump to next entry starting with this letter (except t/e shortcuts)
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const ch = e.key.toLowerCase();
        for (let k = 1; k <= visible.length; k++) {
          const i = (selIdx + k) % visible.length;
          if (visible[i].name.toLowerCase().startsWith(ch)) { select(i); break; }
        }
      } else return;
    }
  }
  e.preventDefault();
});

treeEl.addEventListener('click', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  const i = +row.dataset.i;
  select(i);
  const n = visible[i];
  if (e.target.classList.contains('play')) return openProject(n.path);
  if (n.project && !e.target.closest('.files')) { // a project that isn't open yet takes a double-click
    const ses = e.target.closest('.cook-ses');
    if (ses) window.kitchen.go(tabById.get(ses.dataset.tab));
    else if (tabsOf(n.path).length) openProject(n.path);
    return;
  }
  if (n.dir) toggle(n);
  else openFile(n.path, false);
});
treeEl.addEventListener('dblclick', (e) => {
  const row = e.target.closest('.row');
  if (!row || e.target.closest('.play, .files')) return;
  const n = visible[+row.dataset.i];
  if (n.project) openProject(n.path);
});

async function openEnv(node) {
  const file = projectOf(node.path) + sep + '.env';
  if (await api.exists(file)) openFile(file);
  else flash(tr('No .env in {name}', { name: rel(projectOf(node.path)) }));
}

// ---------------- Tabs: projects (top row) → tabs per project (second row) ----------------
const projtabsEl = $('#projtabs');
const subtabsEl = $('#subtabs');
const projOrder = []; // open projects, in the order they were opened
const projMru = []; // open projects, most recently used first
const lastTab = new Map(); // project -> last active tab in that project
const splits = new Map(); // project -> {left, right, focus: 'left'|'right', ratio}: two tabs side by side
let useSeq = 0;

const projName = (p) => (p === ROOT ? ROOT.slice(ROOT.lastIndexOf(sep) + 1) : rel(p));
const tabsOf = (p) => tabs.filter((t) => t.project === p);
const isClaude = (t) => t.kind === 'term' && t.command === undefined;
const TAB_ICON = { claude: '✳', shell: '›_', file: '≡' };

function addTab(t) {
  t.project = projectOf(t.path);
  if (!projOrder.includes(t.project)) projOrder.push(t.project);
  const kind = t.kind === 'file' ? 'file' : isClaude(t) ? 'claude' : 'shell';
  t.tabEl = document.createElement('div');
  t.tabEl.className = 'tab ' + kind;
  t.tabEl.innerHTML = `<span class="ico">${TAB_ICON[kind]}</span><span class="label"></span><span class="mark "></span><span class="mod"></span><span class="x" title="${tr('Close (Ctrl+F4)')}">✕</span>`;
  t.tabEl.querySelector('.label').textContent = t.title;
  t.tabEl.title = t.path;
  t.tabEl.addEventListener('mousedown', (e) => {
    if (e.button === 1) { e.preventDefault(); closeTab(t); }
  });
  t.tabEl.addEventListener('click', (e) => {
    if (e.target.classList.contains('x')) closeTab(t);
    else { activateTab(t); setFocus('term'); }
  });
  subtabsEl.appendChild(t.tabEl);
  t.view.classList.add('view');
  viewsEl.appendChild(t.view);
  tabs.push(t);
  tabById.set(t.id, t);
}

const projEls = new Map(); // project -> element in the top row (kept, so it can animate)
function projEl(p) {
  const el = document.createElement('div');
  el.className = 'ptab';
  el.title = p;
  el.dataset.p = p;
  el.innerHTML = `${markHtml('')}<span class="label"></span><span class="n"></span><span class="x"></span>`;
  el.querySelector('.label').textContent = projName(p);
  el.querySelector('.x').textContent = '✕';
  el.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); closeProject(p); } });
  el.addEventListener('click', (e) => {
    if (e.target.classList.contains('x')) closeProject(p);
    else { activateProject(p); setFocus('term'); }
  });
  projEls.set(p, el);
  projtabsEl.appendChild(el);
  return el;
}

function renderBars() {
  const cur = activeTab?.project;
  projEls.forEach((el, p) => { if (!projOrder.includes(p)) { el.remove(); projEls.delete(p); } });
  projOrder.forEach((p) => {
    const el = projEls.get(p) || projEl(p);
    const n = tabsOf(p).length;
    el.classList.toggle('active', p === cur);
    el.querySelector('.mark').outerHTML = markHtml(projStatus(p));
    el.querySelector('.n').textContent = n;
    el.querySelector('.n').hidden = n < 2;
    el.querySelector('.x').title = tr('Close project');
  });
  tabs.forEach((t) => { t.tabEl.hidden = t.project !== cur; });
  window.kitchen?.render();
  $('#tabs').hidden = !cur;
  $('#new-claude').hidden = !cur || tabsOf(cur).some((t) => isClaude(t) && t.path === cur && (!t.dead || t.lazy));
}

// ---------------- Split view: at most two tabs of a project side by side ----------------
const viewSplitter = $('#view-splitter');
const splitBtn = $('#split-btn');
const curSplit = () => (activeTab && splits.get(activeTab.project)) || null;
/** The tabs on screen: one, or two when the project is split. */
function shownTabs() {
  const s = curSplit();
  return s ? [s.left, s.right] : activeTab ? [activeTab] : [];
}

let fitQueued = false;
function fitShown() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    shownTabs().forEach((t) => { try { t.fit?.fit(); } catch {} });
  });
}

function layoutViews() {
  const s = curSplit();
  const shown = shownTabs();
  tabs.forEach((x) => {
    x.tabEl.classList.toggle('active', x === activeTab);
    x.tabEl.classList.toggle('shown', shown.includes(x));
    x.view.classList.toggle('active', shown.includes(x));
    x.view.classList.toggle('left', x === s?.left);
    x.view.classList.toggle('right', x === s?.right);
    x.view.classList.toggle('current', x === activeTab);
  });
  viewSplitter.hidden = !s;
  if (s) viewsEl.style.setProperty('--split', s.ratio * 100 + '%');
  splitBtn.classList.toggle('on', !!s);
  splitBtn.title = s ? tr('Undo split (Ctrl+\\)') : tr('Two tabs side by side (Ctrl+\\)');
  fitShown();
}

function toggleSplit() {
  if (!activeTab) return;
  const p = activeTab.project;
  if (splits.delete(p)) { activateTab(activeTab); setFocus('term'); return; }
  const other = tabsOf(p).filter((t) => t !== activeTab).sort((a, b) => (b.used || 0) - (a.used || 0))[0];
  if (!other) { openTerminal(p, '', { split: true }); return; }
  splits.set(p, { left: activeTab, right: other, focus: 'right', ratio: 0.5 });
  activateTab(other); // focus right, so the next tab you click lands there
  setFocus('term');
}
splitBtn.addEventListener('click', toggleSplit);

viewSplitter.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const s = curSplit();
  if (!s) return;
  viewSplitter.classList.add('drag');
  const move = (ev) => {
    const r = viewsEl.getBoundingClientRect();
    s.ratio = Math.max(0.2, Math.min((ev.clientX - r.left) / r.width, 0.8));
    if (curSplit() === s) layoutViews();
  };
  const up = () => {
    viewSplitter.classList.remove('drag');
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    saveSession();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});

function activateTab(t) {
  activeTab = t;
  if (t) {
    lastTab.set(t.project, t);
    t.used = ++useSeq;
    const s = splits.get(t.project);
    if (s) { // already on screen: focus that half, otherwise show it in the focused half
      if (t === s.left) s.focus = 'left';
      else if (t === s.right) s.focus = 'right';
      else s[s.focus] = t;
    }
  }
  layoutViews();
  emptyEl.style.display = t ? 'none' : '';
  renderBars();
  if (focusSide === 'term') focusActive();
  if (t) {
    const i = projMru.indexOf(t.project);
    if (i >= 0) projMru.splice(i, 1);
    projMru.unshift(t.project);
    shownTabs().forEach((x) => { if (x.lazy) wake(x); });
  }
  markSeen();
  updateHerdBar();
  saveSession();
  document.dispatchEvent(new Event('ctxchange'));
}

/** Restored tabs only start their process when you look at them. */
function wake(t) {
  t.lazy = false;
  t.tabEl.classList.remove('lazy');
  t.starting = new Promise((resolve) => setTimeout(async () => { // not requestAnimationFrame: that pauses while the window is covered
    try { t.fit.fit(); } catch {}
    if (tabById.has(t.id)) await startPty(t, t.sessionId);
    renderBars();
    updateMarks();
    resolve();
  }, 30));
}

function activateProject(p) {
  const list = tabsOf(p);
  if (!list.length) return;
  const last = lastTab.get(p);
  activateTab(list.includes(last) ? last : list[0]);
}

/** Enter/▶ on a project: go to it when it's open, otherwise start Claude there. */
function openProject(p) {
  if (tabsOf(p).length) { activateProject(p); setFocus('term'); return; }
  openTerminal(p);
}

async function closeTab(t, { skipConfirm = false } = {}) {
  if (!skipConfirm && t.kind === 'file' && t.modified) {
    if (!(await ask({ title: tr('Close {name}?', { name: t.title }), body: tr('Your unsaved changes will be lost.'), ok: tr('Close') }))) return;
    if (!tabById.has(t.id)) return;
  }
  if (t.kind === 'term') { api.ptyKill(t.id); t.term.dispose(); }
  const siblings = tabsOf(t.project);
  const si = siblings.indexOf(t);
  tabs.splice(tabs.indexOf(t), 1);
  tabById.delete(t.id);
  t.tabEl.remove();
  t.view.remove();
  if (lastTab.get(t.project) === t) lastTab.delete(t.project);
  const s = splits.get(t.project);
  const partner = s && (s.left === t ? s.right : s.right === t ? s.left : null);
  if (partner) splits.delete(t.project); // the other half gets the full width
  const rest = tabsOf(t.project);
  if (!rest.length) {
    const pi = projOrder.indexOf(t.project);
    projOrder.splice(pi, 1);
    if (projMru.includes(t.project)) projMru.splice(projMru.indexOf(t.project), 1);
    if (activeTab === t) {
      const next = projOrder[Math.min(pi, projOrder.length - 1)];
      activeTab = null;
      if (next) activateProject(next); else activateTab(null);
    }
  } else if (activeTab === t) {
    activateTab(partner || rest[Math.min(si, rest.length - 1)]);
  } else if (partner) layoutViews();
  renderBars();
  renderTree();
  if (!tabs.length) { showTree(true, false); setFocus('tree'); } // you need it to pick the next project
  saveSession();
}

const stopText = (n) => (n === 1 ? tr('{n} active session will be stopped.', { n }) : tr('{n} active sessions will be stopped.', { n }));

async function closeProject(p) {
  const list = tabsOf(p);
  const live = list.filter((t) => t.kind === 'term' && !t.dead).length;
  const dirty = list.filter((t) => t.modified).length;
  if (live || dirty) {
    const parts = [];
    if (live) parts.push(stopText(live));
    if (dirty) parts.push(dirty === 1 ? tr('{n} file has not been saved.', { n: dirty }) : tr('{n} files have not been saved.', { n: dirty }));
    if (!(await ask({ title: tr('Close {name}?', { name: projName(p) }), body: parts.join('\n'), ok: tr('Close') }))) return;
  }
  tabsOf(p).forEach((t) => closeTab(t, { skipConfirm: true }));
}

function cycleTab(dir) {
  const list = activeTab ? tabsOf(activeTab.project) : [];
  if (list.length < 2) return;
  const i = list.indexOf(activeTab);
  activateTab(list[(i + dir + list.length) % list.length]);
}

function newShell() {
  const p = activeTab?.project || (visible[selIdx] && projectOf(visible[selIdx].path));
  if (p) openTerminal(p, '');
}
$('#new-term').addEventListener('click', newShell);
$('#new-claude').addEventListener('click', () => activeTab && openTerminal(activeTab.project));

// ---------------- Terminals ----------------
// terminal colors come from the active theme (themes.js → termTheme)

async function openTerminal(cwd, command, opts = {}) {
  // Re-use an existing live Claude tab for this folder
  if (command === undefined) {
    const existing = tabs.find((t) => t.kind === 'term' && t.path === cwd && t.command === undefined && (!t.dead || t.lazy));
    if (existing) { activateTab(existing); setFocus('term'); await existing.starting; return; }
  }
  const id = 't' + nextId++;
  const view = document.createElement('div');
  const wrap = document.createElement('div');
  wrap.className = 'term-wrap';
  if (command === undefined) view.appendChild(chatBackground());
  view.appendChild(wrap);
  const project = projectOf(cwd);
  const sub = cwd.length > project.length ? cwd.slice(project.length + 1) : '';
  let title;
  if (opts.title) title = opts.title;
  else if (command === undefined) title = sub ? `Claude · ${sub}` : 'Claude';
  else {
    const n = tabs.filter((x) => x.project === project && x.kind === 'term' && x.command === '').length + 1;
    title = (sub ? `${sub} · ` : '') + `Terminal ${n}`;
  }
  const t = { id, kind: 'term', title, path: cwd, view, command, sessionId: opts.sessionId };
  if (opts.lazy) { t.dead = true; t.lazy = true; }
  addTab(t);
  if (t.lazy) t.tabEl.classList.add('lazy');
  else {
    if (opts.split && activeTab?.project === t.project) splits.set(t.project, { left: activeTab, right: t, focus: 'right', ratio: 0.5 });
    activateTab(t);
  }

  let overLink = false;
  const hoverLink = { hover: () => { overLink = true; }, leave: () => { overLink = false; } };
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, Menlo, monospace',
    fontSize: SETTINGS.fontSize || 13, lineHeight: 1.1, cursorBlink: true, scrollback: 10000, theme: termTheme(undefined, command === undefined),
    allowTransparency: command === undefined, allowProposedApi: true,
    linkHandler: { activate: (_e, uri) => openLink(uri), ...hoverLink }, // links with their own text; without this xterm asks with a system dialog
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, uri) => openLink(uri), hoverLink));
  term.open(wrap);
  // Claude opens a link itself on Ctrl+click. We already do that (and ask first), so don't pass that click on.
  // On the screen element: xterm's own links listen there, the reporting to the program is one level up.
  term.element.querySelector('.xterm-screen').addEventListener('mousedown', (e) => {
    if (!overLink || e.button !== 0 || !(e.ctrlKey || e.metaKey) || term.modes.mouseTrackingMode === 'none') return;
    e.preventDefault();
    e.stopPropagation();
    term.focus();
  });
  t.term = term; t.fit = fit;
  try { fit.fit(); } catch {}

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    const k = e.key.toLowerCase();
    if (modKey(e) && k === 'v') {
      e.preventDefault();
      api.clipRead().then((txt) => txt && term.paste(txt));
      return false;
    }
    if (modKey(e) && k === 'c' && term.hasSelection()) {
      e.preventDefault();
      api.clipWrite(term.getSelection()); term.clearSelection();
      return false;
    }
    if (e.shiftKey && e.key === 'Enter') { // newline in Claude prompt
      api.ptyWrite(id, '\x1b\r');
      return false;
    }
    return true;
  });
  wrap.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (term.hasSelection()) { api.clipWrite(term.getSelection()); term.clearSelection(); }
    else api.clipRead().then((txt) => txt && term.paste(txt));
  });

  term.onData((d) => {
    if (t.dead) { if (d === '\r' && !t.lazy) restartTerminal(t); return; }
    noteInput(t, d);
    api.ptyWrite(id, d);
  });
  term.onResize(({ cols, rows }) => !t.dead && api.ptyResize(id, cols, rows));

  if (t.lazy) return;
  await startPty(t);
  setFocus('term');
  renderBars();
  renderTree();
}

async function startPty(t, resume) {
  t.status = '';
  t.cook = null;
  t.since = t.turn = 0;
  try {
    await api.ptyCreate({ id: t.id, cwd: t.path, cols: t.term.cols, rows: t.term.rows, command: t.command, resume });
    t.dead = false;
    t.tabEl.classList.remove('dead');
  } catch (e) {
    t.term.write(`\x1b[31m${tr('Could not start terminal: {error}', { error: e.message })}\x1b[0m\r\n`);
    t.dead = true;
  }
}

function restartTerminal(t) {
  t.term.reset();
  startPty(t).then(() => { renderTree(); renderBars(); });
}

/** Start a running Claude again in the same tab, with the same conversation. */
async function restartClaude(t) {
  if (!t.dead) {
    if (t.status === 'busy' && !(await ask({ title: tr('Restart Claude?'), body: tr('He is busy. What he is doing now stops; the conversation stays.'), ok: tr('Restart') }))) return;
    api.ptyKill(t.id);
    for (let i = 0; i < 50 && !t.dead; i++) await new Promise((r) => setTimeout(r, 100));
    if (!t.dead || !tabById.has(t.id)) return;
  }
  t.term.reset();
  await startPty(t, t.sessionId);
  renderTree();
  renderBars();
  updateMarks();
}

api.onPtyData((id, data) => {
  const t = tabById.get(id);
  if (!t?.term) return;
  t.lastData = Date.now();
  t.term.write(data);
});
api.onPtyExit((id) => {
  const t = tabById.get(id);
  if (!t) return;
  t.dead = true;
  t.status = '';
  t.tabEl.classList.add('dead');
  renderBars();
  updateMarks();
  t.term.write(`\r\n\x1b[90m[${tr('process ended — Enter = restart · Ctrl+F4 = close tab')}]\x1b[0m\r\n`);
  renderTree();
});

// ---------------- Herd/Laravel buttons ----------------
const herdEl = $('#herdbar');
let herdSeq = 0;
async function updateHerdBar() {
  const p = activeTab?.project;
  const my = ++herdSeq;
  const info = p && p !== ROOT ? await api.projectInfo(p).catch(() => null) : null;
  if (my !== herdSeq) return;
  herdEl.hidden = !info;
  if (!info) return;
  $('#herd-open').textContent = '↗ ' + info.host;
  $('#herd-open').title = tr('Open {url} in your browser', { url: info.url });
  $('#herd-dev').hidden = !info.dev;
}

function runInProject(command, title, once) {
  const p = activeTab?.project;
  if (!p) return;
  const t = tabs.find((x) => x.project === p && x.command === command && !x.dead);
  if (!t) { openTerminal(p, command, { title }); return; }
  activateTab(t);
  setFocus('term');
  if (!once) api.ptyWrite(t.id, command + '\r');
}
$('#herd-open').addEventListener('click', () => activeTab && api.projectOpen(activeTab.project));
$('#herd-migrate').addEventListener('click', () => runInProject('php artisan migrate', 'migrate'));
$('#herd-dev').addEventListener('click', () => runInProject('npm run dev', 'npm run dev', true));

// ---------------- Remember open tabs ----------------
let restoring = true; // nothing is saved until the previous session has been read
function saveSession() {
  if (restoring) return;
  const list = tabs.filter(isRestorable);
  localStorage.setItem('session', JSON.stringify({
    root: ROOT,
    active: list.indexOf(activeTab),
    splits: [...splits.values()].map((s) => ({ left: list.indexOf(s.left), right: list.indexOf(s.right), focus: s.focus, ratio: s.ratio })),
    tabs: list.map((t) => ({ kind: t.kind, path: t.path, command: t.command, sessionId: t.sessionId })),
  }));
}
// not the Herd buttons: those would run a command again
function isRestorable(t) { return t.kind === 'file' || !t.command; }

async function restoreSession() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem('session')); } catch {}
  try {
    if (SETTINGS.restore === false || !s || s.root !== ROOT) return;
    const made = [];
    for (const x of s.tabs) {
      const before = tabs.length;
      if (await api.exists(x.path)) {
        if (x.kind === 'file') await openFile(x.path, false);
        else await openTerminal(x.path, x.command, { lazy: true, sessionId: x.sessionId });
      }
      made.push(tabs.length > before ? tabs[tabs.length - 1] : null);
    }
    for (const x of s.splits || []) {
      const left = made[x.left];
      const right = made[x.right];
      if (!left || !right) continue;
      const split = { left, right, focus: x.focus, ratio: x.ratio };
      splits.set(left.project, split);
      lastTab.set(left.project, split[split.focus]);
    }
    const t = made[s.active] || made.find(Boolean);
    if (t) { activateTab(t); setFocus('term'); }
  } finally {
    restoring = false;
    saveSession();
  }
}

new ResizeObserver(fitShown).observe(viewsEl);

// ---------------- File editor ----------------
async function openFile(file, focus = true) {
  const existing = tabs.find((t) => t.kind === 'file' && t.path === file);
  if (existing) { activateTab(existing); if (focus) setFocus('term'); return; }
  let content;
  try { content = await api.read(file); } catch (e) { flash(e.message); return; }
  const view = document.createElement('div');
  view.innerHTML = `<div class="editor-bar"><span class="muted"></span><span class="status muted">${tr('Ctrl+S to save · Esc back to folders')}</span></div>`;
  view.querySelector('.editor-bar .muted').textContent = rel(file);
  const ta = document.createElement('textarea');
  ta.className = 'editor';
  ta.spellcheck = false;
  ta.value = content;
  view.appendChild(ta);
  const t = { id: 'f' + nextId++, kind: 'file', title: file.slice(file.lastIndexOf(sep) + 1), path: file, view, textarea: ta, modified: false };
  addTab(t);
  const status = view.querySelector('.status');
  const setMod = (m) => { t.modified = m; t.tabEl.querySelector('.mod').textContent = m ? '●' : ''; };
  ta.addEventListener('input', () => setMod(true));
  ta.addEventListener('keydown', async (e) => {
    if (modKey(e) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      try {
        await api.write(file, ta.value);
        setMod(false);
        status.textContent = tr('Saved ✓') + ' ' + new Date().toLocaleTimeString(I18N.locale());
      } catch (err) { status.textContent = tr('Error: {error}', { error: err.message }); }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      ta.setRangeText('\t', ta.selectionStart, ta.selectionEnd, 'end');
      setMod(true);
    } else if (e.key === 'Escape') {
      showTree(true);
      setFocus('tree');
    }
  });
  activateTab(t);
  if (focus) setFocus('term');
}

// ---------------- Focus & shortcuts ----------------
function focusActive() {
  if (!activeTab) return;
  if (activeTab.term) activeTab.term.focus();
  else activeTab.textarea?.focus();
}

function setFocus(side) {
  if (side === 'tree' && sidebar.hidden && activeTab) side = 'term';
  if (side === 'term' && !activeTab) side = 'tree';
  focusSide = side;
  if (side === 'tree') treeEl.focus();
  else if (side === 'issues') window.issuesPanel?.focus();
  else focusActive();
  updateFocusClass();
}

const issuesEl = $('#issues');
function updateFocusClass() {
  sidebar.classList.toggle('focused', focusSide === 'tree');
  mainEl.classList.toggle('focused', focusSide === 'term');
  issuesEl.classList.toggle('focused', focusSide === 'issues');
}

document.addEventListener('focusin', (e) => {
  focusSide = sidebar.contains(e.target) ? 'tree' : mainEl.contains(e.target) ? 'term'
    : issuesEl.contains(e.target) ? 'issues' : focusSide;
  updateFocusClass();
  const t = shownTabs().find((x) => x.view.contains(e.target)); // clicked in the other half
  if (t && t !== activeTab) activateTab(t);
});

api.onFsChanged(() => { if (ROOT && !window.welcomeOpen?.()) refreshTree().catch(() => {}); });

function runShortcut(action) {
  if (askDone) return;
  if (window.welcomeOpen?.() || window.newProjectOpen?.() || window.accountOpen?.()) return;
  if (action === 'switch-commit') { window.switcher.commit(); return; }
  if (action === 'settings') return settingsOpen() ? closeSettings() : openSettings();
  const inTerm = focusSide === 'term' && !settingsOpen();
  if (settingsOpen()) {
    if (!action.startsWith('focus-') && action !== 'next-waiting') return;
    closeSettings(false);
  }
  switch (action) {
    case 'focus-tree': showTree(true); setFocus('tree'); break;
    case 'focus-term': { // F2 again = other half
      const s = curSplit();
      if (inTerm && s) activateTab(s.focus === 'left' ? s.right : s.left);
      setFocus('term');
      break;
    }
    case 'next-waiting': window.kitchen?.next(); break;
    case 'split': toggleSplit(); break;
    case 'focus-issues': window.issuesPanel?.show(); setFocus('issues'); break;
    case 'next-tab': cycleTab(1); break;
    case 'prev-tab': cycleTab(-1); break;
    case 'close-tab': if (activeTab) closeTab(activeTab); break;
    case 'new-term': newShell(); break;
    case 'switch-next': window.switcher.cycle(1); break;
    case 'switch-prev': window.switcher.cycle(-1); break;
    case 'find-project': window.switcher.search(); break;
    case 'new-project': window.showNewProject(); break;
    case 'refresh-tree': refreshTree(); break;
  }
}
api.onShortcut(runShortcut);

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || !e.ctrlKey || e.altKey) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  runShortcut(e.shiftKey ? 'switch-prev' : 'switch-next');
}, true);
window.addEventListener('keyup', (e) => { if (e.key === 'Control') runShortcut('switch-commit'); }, true);

let flashTimer;
function flash(msg) {
  const el = $('#flash');
  el.textContent = msg;
  el.hidden = false;
  fadeIn(el, 'none');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------------- Sidebar show/hide & resize ----------------
const splitter = $('#splitter');
const treeToggle = $('#tree-toggle');
/** `remember`: also for the next start; not when the app itself opens it. */
function showTree(v, remember = true) {
  sidebar.hidden = splitter.hidden = !v;
  treeToggle.classList.toggle('on', v);
  if (remember) localStorage.setItem('treeOpen', v ? '1' : '0');
}
treeToggle.addEventListener('click', () => {
  showTree(sidebar.hidden);
  setFocus(sidebar.hidden ? 'term' : 'tree');
});
showTree(localStorage.getItem('treeOpen') !== '0', false);
const savedW = +localStorage.getItem('sidebarW');
if (savedW) sidebar.style.width = savedW + 'px';
splitter.addEventListener('mousedown', (e) => {
  e.preventDefault();
  splitter.classList.add('drag');
  const move = (ev) => { sidebar.style.width = Math.max(180, Math.min(ev.clientX, 700)) + 'px'; };
  const up = () => {
    splitter.classList.remove('drag');
    localStorage.setItem('sidebarW', parseInt(sidebar.style.width, 10));
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});

let allowClose = false;
window.addEventListener('beforeunload', (e) => {
  if (allowClose || !tabs.some((t) => t.modified)) return;
  e.returnValue = false;
  setTimeout(async () => {
    if (await ask({ title: tr('Quit fAIerball?'), body: tr('There are unsaved files.'), ok: tr('Quit') })) { allowClose = true; window.close(); }
  });
});

// ---------------- Settings ----------------
let SETTINGS = { fontSize: 13 };
const settingsEl = $('#settings');
const form = $('#settings-form');
const settingsErr = $('#settings-error');
let focusBeforeSettings = 'tree';

const settingsOpen = () => !settingsEl.hidden;

function fillForm(s) {
  form.language.value = s.language;
  form.root.value = s.root;
  form.claudeCmd.value = s.claudeCmd;
  form.fontSize.value = s.fontSize;
  form.hideHeavy.checked = !!s.hideHeavy;
  form.issuePrompt.value = s.issuePrompt || '';
  form.splash.checked = s.splash !== false;
  form.notify.checked = s.notify !== false;
  form.notifyOnline.checked = s.notifyOnline !== false;
  form.aboutApp.checked = s.aboutApp !== false;
  form.confirmLinks.checked = s.confirmLinks !== false;
  form.restore.checked = s.restore !== false;
  formTheme = { preset: s.theme?.preset || 'nacht', colors: resolveColors(s.theme) };
  if (!PRESETS[formTheme.preset]) formTheme.preset = 'nacht';
  formTheme.custom = presetFor(formTheme.colors) === 'eigen';
  renderThemeForm();
  applyTheme(formTheme);
  fillBgForm(s.background);
}

// ----- color editor (live preview) -----
let formTheme = { preset: 'nacht', colors: {} };
const presetsEl = $('#presets');
const colorsEl = $('#colors');

function buildThemeForm() {
  presetsEl.innerHTML = Object.entries(PRESETS).map(([name, p]) => `
  <button type="button" class="preset" data-preset="${name}" title="${tr(p.label)}">
    <span class="sw" style="background:${p.c.panel}">
      <i style="background:${p.c.accent}"></i><i style="background:${p.c.blue}"></i><i style="background:${p.c.purple}"></i><i style="background:${p.c.fg}"></i>
    </span>
    <span class="pl">${tr(p.label)}</span>
  </button>`).join('') + `<span class="preset custom" data-preset="eigen"><span class="sw">🎨</span><span class="pl">${tr('Custom')}</span></span>`;

  colorsEl.innerHTML = THEME_KEYS.map(([k, label]) => `
  <label class="color"><input type="color" data-key="${k}" /><span>${tr(label)}<small data-hex="${k}"></small></span></label>`).join('');
}
buildThemeForm();

function renderThemeForm() {
  const active = formTheme.custom ? 'eigen' : formTheme.preset;
  presetsEl.querySelectorAll('.preset').forEach((b) => b.classList.toggle('on', b.dataset.preset === active));
  colorsEl.querySelectorAll('input[type=color]').forEach((inp) => {
    inp.value = formTheme.colors[inp.dataset.key];
    colorsEl.querySelector(`[data-hex="${inp.dataset.key}"]`).textContent = inp.value;
  });
}

presetsEl.addEventListener('click', (e) => {
  const b = e.target.closest('button.preset');
  if (!b) return;
  formTheme = { preset: b.dataset.preset, colors: { ...PRESETS[b.dataset.preset].c } };
  renderThemeForm();
  applyTheme(formTheme);
});
colorsEl.addEventListener('input', (e) => {
  const k = e.target.dataset.key;
  if (!k) return;
  formTheme.colors[k] = e.target.value;
  const p = presetFor(formTheme.colors);
  // keep the base preset's terminal palette when going custom
  formTheme.preset = p === 'eigen' ? (PRESETS[formTheme.preset] ? formTheme.preset : 'nacht') : p;
  formTheme.custom = p === 'eigen';
  renderThemeForm();
  applyTheme(formTheme);
});

/** `field`: the setting to go to. */
async function openSettings(field = 'root') {
  focusBeforeSettings = focusSide;
  SETTINGS = await api.getSettings();
  fillForm(SETTINGS);
  settingsErr.textContent = '';
  settingsEl.hidden = false;
  form[field].focus();
  form[field].scrollIntoView({ block: 'center' });
}

function closeSettings(restoreFocus = true, revertTheme = true) {
  settingsEl.hidden = true;
  if (revertTheme) { applyTheme(SETTINGS.theme); applyBackground(SETTINGS.background); } // undo live preview
  if (restoreFocus) setFocus(focusBeforeSettings);
}

/** Switch language without restarting: the static HTML goes by itself, the rest is drawn again. */
function applyLanguage(lang) {
  if (lang === I18N.lang()) return;
  I18N.setLang(lang);
  buildThemeForm();
  tabs.forEach((t) => {
    t.tabEl.querySelector('.x').title = tr('Close (Ctrl+F4)');
    t.tabEl.querySelector('.mark').outerHTML = markHtml(t.dead ? '' : t.status || '');
    if (t.kind === 'file') t.view.querySelector('.status').textContent = tr('Ctrl+S to save · Esc back to folders');
  });
  renderBars();
  renderTree();
  layoutViews();
  updateHerdBar();
  document.dispatchEvent(new Event('langchange'));
}

async function applySettings(s, prev) {
  SETTINGS = s;
  applyLanguage(s.language);
  applyTheme(s.theme);
  applyBackground(s.background);
  tabs.forEach((t) => {
    if (t.term && t.term.options.fontSize !== s.fontSize) {
      t.term.options.fontSize = s.fontSize;
    }
  });
  fitShown();
  if (!prev || prev.root !== s.root) {
    ROOT = s.root;
    rootNodes = [];
    selIdx = 0;
    await loadChildren(null);
    renderTree();
  } else if (prev.hideHeavy !== s.hideHeavy) {
    await refreshTree();
  }
}

$('#settings-btn').addEventListener('click', () => openSettings());
settingsEl.addEventListener('mousedown', (e) => { if (e.target === settingsEl) closeSettings(); });
form.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeSettings()));
form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeSettings(); } });
$('#pick-root').addEventListener('click', async () => {
  const dir = await api.pickDir(form.root.value);
  if (dir) form.root.value = dir;
});
$('#settings-reset').addEventListener('click', () => fillForm({ ...SETTINGS.defaults }));
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const prev = SETTINGS;
  try {
    const s = await api.setSettings({
      language: form.language.value,
      root: form.root.value,
      claudeCmd: form.claudeCmd.value,
      fontSize: form.fontSize.value,
      hideHeavy: form.hideHeavy.checked,
      issuePrompt: form.issuePrompt.value,
      splash: form.splash.checked,
      notify: form.notify.checked,
      notifyOnline: form.notifyOnline.checked,
      restore: form.restore.checked,
      aboutApp: form.aboutApp.checked,
      confirmLinks: form.confirmLinks.checked,
      theme: { preset: formTheme.preset, custom: !!formTheme.custom, colors: formTheme.colors },
      background: formBg,
    });
    closeSettings(true, false);
    await applySettings({ ...s, defaults: prev.defaults }, prev);
    flash(tr('Settings saved ✓'));
  } catch (err) {
    settingsErr.textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
});

// ---------------- Init ----------------
async function startWorkspace() {
  ROOT = await api.root();
  rootNodes = [];
  selIdx = 0;
  await loadChildren(null);
  renderTree();
  setFocus('tree');
  await restoreSession();
  if (!tabs.length) { showTree(true, false); setFocus('tree'); }
}

(async () => {
  // wait until every script (issues.js, welcome.js) has run
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  SETTINGS = await api.getSettings();
  applyLanguage(SETTINGS.language);
  applyTheme(SETTINGS.theme);
  await applyBackground(SETTINGS.background);
  api.version().then((v) => { $('#app-version').textContent = 'fAIerball v' + v; $('#empty-version').textContent = 'v' + v; });
  ROOT = await api.root();
  await window.accountGate();
  if (!SETTINGS.onboarded || !ROOT) { window.showWelcome(); return; }
  await startWorkspace();
})();

// ---------------- Auto-update toast ----------------
(() => {
  const toast = $('#update-toast');
  let ready = null;
  const label = () => {
    if (ready) $('#update-version').textContent = tr(ready.link ? 'fAIerball v{v} is available.' : 'fAIerball v{v} has been downloaded.', { v: ready.v });
    $('#update-now').textContent = tr(ready?.link ? 'Download' : 'Restart');
  };
  const show = (v) => { ready = v; label(); toast.hidden = false; };
  document.addEventListener('langchange', label);
  api.onUpdateReady(show);
  api.updatePending().then((v) => v && show(v));
  $('#update-later').addEventListener('click', () => { toast.hidden = true; if (!ready.link) flash(tr('The update will be installed when you close fAIerball')); });
  $('#update-now').addEventListener('click', async () => {
    if (ready.link) { toast.hidden = true; api.installUpdate(); return; } // opens the download
    const live = tabs.filter((t) => t.kind === 'term' && !t.dead).length;
    const dirty = tabs.some((t) => t.modified);
    const body = [live && stopText(live), dirty && tr('There are unsaved files.')].filter(Boolean).join('\n');
    if (body && !(await ask({ title: tr('Restart to update?'), body, ok: tr('Restart') }))) return;
    allowClose = true;
    api.installUpdate();
  });
})();
