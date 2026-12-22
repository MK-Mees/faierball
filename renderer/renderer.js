/* global Terminal, FitAddon, WebLinksAddon, api */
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

const sep = '\\';
const rel = (p) => p.slice(ROOT.length + 1);
const projectOf = (p) => (p.length > ROOT.length ? ROOT + sep + rel(p).split(sep)[0] : ROOT);
const parentDir = (p) => p.slice(0, p.lastIndexOf(sep));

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
  renderTree(selPath);
}

function flatten() {
  const out = [];
  const walk = (nodes) => nodes.forEach((n) => { out.push(n); if (n.dir && n.expanded) walk(n.children); });
  walk(rootNodes);
  return out;
}

function runningProjects() {
  const s = new Set();
  tabs.forEach((t) => t.kind === 'term' && !t.dead && s.add(projectOf(t.path)));
  return s;
}

function renderTree(keepPath) {
  visible = flatten();
  if (keepPath) {
    const i = visible.findIndex((n) => n.path === keepPath);
    if (i >= 0) selIdx = i;
  }
  selIdx = Math.max(0, Math.min(selIdx, visible.length - 1));
  const running = runningProjects();
  const frag = document.createDocumentFragment();
  visible.forEach((n, i) => {
    const row = document.createElement('div');
    row.className = 'row' + (n.dir ? ' dir' : '') + (n.project ? ' project' : '') +
      (!n.dir && n.name.startsWith('.env') ? ' env' : '') + (i === selIdx ? ' sel' : '');
    row.style.paddingLeft = 6 + n.depth * 14 + 'px';
    row.dataset.i = i;
    row.innerHTML = `<span class="tw">${n.dir ? (n.expanded ? '▾' : '▸') : ''}</span><span class="name"></span>`;
    row.querySelector('.name').textContent = n.name;
    if (n.project && running.has(n.path)) row.insertAdjacentHTML('beforeend', '<span class="dot" title="Sessie actief"></span>');
    if (n.project) row.insertAdjacentHTML('beforeend', '<span class="play" title="Claude starten">▶</span>');
    frag.appendChild(row);
  });
  treeEl.replaceChildren(frag);
  scrollSelIntoView();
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
}

async function activate(node, ctrl) {
  if (!node) return;
  if (ctrl) return openTerminal(node.dir ? node.path : parentDir(node.path));
  if (node.project) return openProject(node.path);
  if (node.dir) return toggle(node);
  return openFile(node.path);
}

treeEl.addEventListener('keydown', async (e) => {
  const n = visible[selIdx];
  const page = Math.floor(treeEl.clientHeight / 22) - 1;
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
    case 'Enter': await activate(n, e.ctrlKey); break;
    case ' ': if (n?.dir) await toggle(n); else if (n) openFile(n.path); break;
    case 't': case 'T': if (n) openTerminal(n.dir ? n.path : parentDir(n.path), ''); break;
    case 'e': case 'E': if (n) openEnv(n); break;
    default: {
      // type-ahead: jump to next entry starting with this letter (except t/e shortcuts)
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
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
  if (n.dir) toggle(n);
  else openFile(n.path, false);
});
treeEl.addEventListener('dblclick', (e) => {
  const row = e.target.closest('.row');
  if (!row || e.target.classList.contains('play')) return;
  const n = visible[+row.dataset.i];
  if (n.project) openProject(n.path);
});

async function openEnv(node) {
  const file = projectOf(node.path) + sep + '.env';
  if (await api.exists(file)) openFile(file);
  else flash('Geen .env in ' + rel(projectOf(node.path)));
}

// ---------------- Tabs: projects (top row) → tabs per project (second row) ----------------
const projtabsEl = $('#projtabs');
const subtabsEl = $('#subtabs');
const projOrder = []; // open projects, in the order they were opened
const lastTab = new Map(); // project -> last active tab in that project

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
  t.tabEl.innerHTML = `<span class="ico">${TAB_ICON[kind]}</span><span class="label"></span><span class="mod"></span><span class="x" title="Sluiten (Ctrl+F4)">✕</span>`;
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

function renderBars() {
  const cur = activeTab?.project;
  projtabsEl.replaceChildren(...projOrder.map((p) => {
    const el = document.createElement('div');
    const live = tabsOf(p).some((t) => t.kind === 'term' && !t.dead);
    const n = tabsOf(p).length;
    el.className = 'ptab' + (p === cur ? ' active' : '');
    el.title = p;
    el.innerHTML = `${live ? '<span class="dot"></span>' : ''}<span class="label"></span>${n > 1 ? `<span class="n">${n}</span>` : ''}<span class="x" title="Project sluiten">✕</span>`;
    el.querySelector('.label').textContent = projName(p);
    el.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); closeProject(p); } });
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('x')) closeProject(p);
      else { activateProject(p); setFocus('term'); }
    });
    return el;
  }));
  tabs.forEach((t) => { t.tabEl.hidden = t.project !== cur; });
  $('#tabs').hidden = !cur;
  $('#new-claude').hidden = !cur || tabsOf(cur).some((t) => isClaude(t) && t.path === cur && !t.dead);
}

function activateTab(t) {
  activeTab = t;
  if (t) lastTab.set(t.project, t);
  tabs.forEach((x) => {
    x.tabEl.classList.toggle('active', x === t);
    x.view.classList.toggle('active', x === t);
  });
  emptyEl.style.display = t ? 'none' : '';
  renderBars();
  if (t?.fit) requestAnimationFrame(() => { try { t.fit.fit(); } catch {} });
  if (focusSide === 'term') focusActive();
  document.dispatchEvent(new Event('ctxchange'));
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

function closeTab(t, { skipConfirm = false } = {}) {
  if (!skipConfirm && t.kind === 'file' && t.modified && !confirm(`${t.title} heeft niet-opgeslagen wijzigingen. Toch sluiten?`)) return false;
  if (t.kind === 'term') { api.ptyKill(t.id); t.term.dispose(); }
  const siblings = tabsOf(t.project);
  const si = siblings.indexOf(t);
  tabs.splice(tabs.indexOf(t), 1);
  tabById.delete(t.id);
  t.tabEl.remove();
  t.view.remove();
  if (lastTab.get(t.project) === t) lastTab.delete(t.project);
  const rest = tabsOf(t.project);
  if (!rest.length) {
    const pi = projOrder.indexOf(t.project);
    projOrder.splice(pi, 1);
    if (activeTab === t) {
      const next = projOrder[Math.min(pi, projOrder.length - 1)];
      activeTab = null;
      if (next) activateProject(next); else activateTab(null);
    }
  } else if (activeTab === t) {
    activateTab(rest[Math.min(si, rest.length - 1)]);
  }
  renderBars();
  renderTree();
  if (!tabs.length) setFocus('tree');
  return true;
}

function closeProject(p) {
  const list = tabsOf(p);
  const live = list.filter((t) => t.kind === 'term' && !t.dead).length;
  const dirty = list.filter((t) => t.modified).length;
  if (live || dirty) {
    const parts = [];
    if (live) parts.push(`${live} actieve ${live === 1 ? 'sessie' : 'sessies'} worden gestopt`);
    if (dirty) parts.push(`${dirty} ${dirty === 1 ? 'bestand is' : 'bestanden zijn'} niet opgeslagen`);
    if (!confirm(`${projName(p)} sluiten?\n\n${parts.join('\n')}`)) return;
  }
  list.forEach((t) => closeTab(t, { skipConfirm: true }));
}

function cycleTab(dir) {
  const list = activeTab ? tabsOf(activeTab.project) : [];
  if (list.length < 2) return;
  const i = list.indexOf(activeTab);
  activateTab(list[(i + dir + list.length) % list.length]);
}

function cycleProject(dir) {
  if (projOrder.length < 2 || !activeTab) return;
  const i = projOrder.indexOf(activeTab.project);
  activateProject(projOrder[(i + dir + projOrder.length) % projOrder.length]);
}

function newShell() {
  const p = activeTab?.project || (visible[selIdx] && projectOf(visible[selIdx].path));
  if (p) openTerminal(p, '');
}
$('#new-term').addEventListener('click', newShell);
$('#new-claude').addEventListener('click', () => activeTab && openTerminal(activeTab.project));

// ---------------- Terminals ----------------
// terminal colors come from the active theme (themes.js → termTheme)

async function openTerminal(cwd, command) {
  // Re-use an existing live Claude tab for this folder
  if (command === undefined) {
    const existing = tabs.find((t) => t.kind === 'term' && t.path === cwd && t.command === undefined && !t.dead);
    if (existing) { activateTab(existing); setFocus('term'); return; }
  }
  const id = 't' + nextId++;
  const view = document.createElement('div');
  const wrap = document.createElement('div');
  wrap.className = 'term-wrap';
  view.appendChild(wrap);
  const project = projectOf(cwd);
  const sub = cwd.length > project.length ? cwd.slice(project.length + 1) : '';
  let title;
  if (command === undefined) title = sub ? `Claude · ${sub}` : 'Claude';
  else {
    const n = tabs.filter((x) => x.project === project && x.kind === 'term' && x.command !== undefined).length + 1;
    title = (sub ? `${sub} · ` : '') + `Terminal ${n}`;
  }
  const t = { id, kind: 'term', title, path: cwd, view, command };
  addTab(t);
  activateTab(t);

  const term = new Terminal({
    fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
    fontSize: SETTINGS.fontSize || 13, lineHeight: 1.1, cursorBlink: true, scrollback: 10000, theme: termTheme(), allowProposedApi: true,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, uri) => window.open(uri)));
  term.open(wrap);
  t.term = term; t.fit = fit;
  try { fit.fit(); } catch {}

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'v') {
      e.preventDefault();
      api.clipRead().then((txt) => txt && term.paste(txt));
      return false;
    }
    if (e.ctrlKey && k === 'c' && term.hasSelection()) {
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
    if (t.dead) { if (d === '\r') restartTerminal(t); return; }
    api.ptyWrite(id, d);
  });
  term.onResize(({ cols, rows }) => !t.dead && api.ptyResize(id, cols, rows));

  await startPty(t);
  setFocus('term');
  renderTree();
}

async function startPty(t) {
  try {
    await api.ptyCreate({ id: t.id, cwd: t.path, cols: t.term.cols, rows: t.term.rows, command: t.command });
    t.dead = false;
    t.tabEl.classList.remove('dead');
  } catch (e) {
    t.term.write(`\x1b[31mKon terminal niet starten: ${e.message}\x1b[0m\r\n`);
    t.dead = true;
  }
}

function restartTerminal(t) {
  t.term.reset();
  startPty(t).then(() => { renderTree(); renderBars(); });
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
  t.tabEl.classList.add('dead');
  renderBars();
  t.term.write('\r\n\x1b[90m[proces beëindigd — Enter = opnieuw starten · Ctrl+F4 = tab sluiten]\x1b[0m\r\n');
  renderTree();
});

new ResizeObserver(() => {
  if (activeTab?.fit) requestAnimationFrame(() => { try { activeTab.fit.fit(); } catch {} });
}).observe(viewsEl);

// ---------------- File editor ----------------
async function openFile(file, focus = true) {
  const existing = tabs.find((t) => t.kind === 'file' && t.path === file);
  if (existing) { activateTab(existing); if (focus) setFocus('term'); return; }
  let content;
  try { content = await api.read(file); } catch (e) { flash(e.message); return; }
  const view = document.createElement('div');
  view.innerHTML = `<div class="editor-bar"><span class="muted"></span><span class="status muted">Ctrl+S opslaan · Esc terug naar mappen</span></div>`;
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
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      try {
        await api.write(file, ta.value);
        setMod(false);
        status.textContent = 'Opgeslagen ✓ ' + new Date().toLocaleTimeString();
      } catch (err) { status.textContent = 'Fout: ' + err.message; }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      ta.setRangeText('\t', ta.selectionStart, ta.selectionEnd, 'end');
      setMod(true);
    } else if (e.key === 'Escape') {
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
});

api.onShortcut((action) => {
  if (window.welcomeOpen?.()) return;
  if (action === 'settings') return settingsOpen() ? closeSettings() : openSettings();
  if (settingsOpen()) {
    if (!action.startsWith('focus-')) return;
    closeSettings(false);
  }
  switch (action) {
    case 'focus-tree': setFocus('tree'); break;
    case 'focus-term': setFocus('term'); break;
    case 'focus-issues': window.issuesPanel?.show(); setFocus('issues'); break;
    case 'next-tab': cycleTab(1); break;
    case 'prev-tab': cycleTab(-1); break;
    case 'close-tab': if (activeTab) closeTab(activeTab); break;
    case 'new-term': newShell(); break;
    case 'prev-project': cycleProject(-1); break;
    case 'next-project': cycleProject(1); break;
    case 'refresh-tree': refreshTree(); break;
  }
});

let flashTimer;
function flash(msg) {
  const el = $('#root-path');
  el.textContent = msg;
  el.style.color = 'var(--accent)';
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { el.textContent = ROOT; el.style.color = ''; }, 2500);
}

// ---------------- Sidebar resize ----------------
const splitter = $('#splitter');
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
  setTimeout(() => {
    if (confirm('Er zijn niet-opgeslagen bestanden. Toch afsluiten?')) { allowClose = true; window.close(); }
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
  form.root.value = s.root;
  form.claudeCmd.value = s.claudeCmd;
  form.fontSize.value = s.fontSize;
  form.hideHeavy.checked = !!s.hideHeavy;
  form.issuePrompt.value = s.issuePrompt || '';
  form.splash.checked = s.splash !== false;
  formTheme = { preset: s.theme?.preset || 'nacht', colors: resolveColors(s.theme) };
  if (!PRESETS[formTheme.preset]) formTheme.preset = 'nacht';
  formTheme.custom = presetFor(formTheme.colors) === 'eigen';
  renderThemeForm();
  applyTheme(formTheme);
}

// ----- color editor (live preview) -----
let formTheme = { preset: 'nacht', colors: {} };
const presetsEl = $('#presets');
const colorsEl = $('#colors');

presetsEl.innerHTML = Object.entries(PRESETS).map(([name, p]) => `
  <button type="button" class="preset" data-preset="${name}" title="${p.label}">
    <span class="sw" style="background:${p.c.panel}">
      <i style="background:${p.c.accent}"></i><i style="background:${p.c.blue}"></i><i style="background:${p.c.purple}"></i><i style="background:${p.c.fg}"></i>
    </span>
    <span class="pl">${p.label}</span>
  </button>`).join('') + '<span class="preset custom" data-preset="eigen"><span class="sw">🎨</span><span class="pl">Eigen</span></span>';

colorsEl.innerHTML = THEME_KEYS.map(([k, label]) => `
  <label class="color"><input type="color" data-key="${k}" /><span>${label}<small data-hex="${k}"></small></span></label>`).join('');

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

async function openSettings() {
  focusBeforeSettings = focusSide;
  SETTINGS = await api.getSettings();
  fillForm(SETTINGS);
  settingsErr.textContent = '';
  settingsEl.hidden = false;
  form.root.focus();
}

function closeSettings(restoreFocus = true, revertTheme = true) {
  settingsEl.hidden = true;
  if (revertTheme) applyTheme(SETTINGS.theme); // undo live preview
  if (restoreFocus) setFocus(focusBeforeSettings);
}

async function applySettings(s, prev) {
  SETTINGS = s;
  applyTheme(s.theme);
  tabs.forEach((t) => {
    if (t.term && t.term.options.fontSize !== s.fontSize) {
      t.term.options.fontSize = s.fontSize;
      if (t === activeTab) try { t.fit.fit(); } catch {}
    }
  });
  if (!prev || prev.root !== s.root) {
    ROOT = s.root;
    $('#root-path').textContent = ROOT;
    rootNodes = [];
    selIdx = 0;
    await loadChildren(null);
    renderTree();
  } else if (prev.hideHeavy !== s.hideHeavy) {
    await refreshTree();
  }
}

$('#settings-btn').addEventListener('click', openSettings);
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
      root: form.root.value,
      claudeCmd: form.claudeCmd.value,
      fontSize: form.fontSize.value,
      hideHeavy: form.hideHeavy.checked,
      issuePrompt: form.issuePrompt.value,
      splash: form.splash.checked,
      theme: { preset: formTheme.preset, custom: !!formTheme.custom, colors: formTheme.colors },
    });
    closeSettings(true, false);
    await applySettings({ ...s, defaults: prev.defaults }, prev);
    flash('Instellingen opgeslagen ✓');
  } catch (err) {
    settingsErr.textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
});

// ---------------- Init ----------------
async function startWorkspace() {
  ROOT = await api.root();
  $('#root-path').textContent = ROOT;
  rootNodes = [];
  selIdx = 0;
  await loadChildren(null);
  renderTree();
  setFocus('tree');
}

(async () => {
  // wait until every script (issues.js, welcome.js) has run
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  SETTINGS = await api.getSettings();
  applyTheme(SETTINGS.theme);
  api.version().then((v) => { $('#app-version').textContent = 'fAIerball v' + v; });
  ROOT = await api.root();
  if (!SETTINGS.onboarded || !ROOT) { window.showWelcome(); return; }
  await startWorkspace();
})();

// ---------------- Auto-update toast ----------------
(() => {
  const toast = $('#update-toast');
  const show = (v) => { $('#update-version').textContent = `fAIerball v${v} is gedownload.`; toast.hidden = false; };
  api.onUpdateReady(show);
  api.updatePending().then((v) => v && show(v));
  $('#update-later').addEventListener('click', () => { toast.hidden = true; flash('De update wordt geïnstalleerd als je fAIerball afsluit'); });
  $('#update-now').addEventListener('click', () => {
    const live = tabs.filter((t) => t.kind === 'term' && !t.dead).length;
    const dirty = tabs.some((t) => t.modified);
    if ((live || dirty) && !confirm(`Herstarten om bij te werken?${live ? `\n\n${live} actieve ${live === 1 ? 'sessie wordt' : 'sessies worden'} gestopt.` : ''}${dirty ? '\nEr zijn niet-opgeslagen bestanden.' : ''}`)) return;
    allowClose = true;
    api.installUpdate();
  });
})();
