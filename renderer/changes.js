/* global api, $, tr, flash, sep, openFile, setFocus */
// Changes panel: what is different from the last commit in the project in context.
(() => {
  const POLL_MS = 4000;
  const headEl = $('#chg-head');
  const listEl = $('#chg-list');
  const diffEl = $('#chg-diff');
  const cntEl = $('#cnt-changes');
  const KIND = { M: 'Modified', A: 'Added', N: 'New', D: 'Deleted', R: 'Renamed', U: 'Conflict' };
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const clean = (e) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  let project = null;
  let data = null;
  let shown = ''; // what is rendered now, to skip needless re-renders
  let sel = 0;
  let open = null; // file whose diff is shown
  let openText = null;
  let busy = false;
  let again = false;
  const pulling = new Set(); // projects

  async function refresh() {
    if (busy) { again = true; return; }
    const p = window.issuesPanel?.project() || null;
    if (p !== project) { project = p; data = null; sel = 0; shown = ''; closeDiff(false); render(); }
    if (!p) return;
    busy = true;
    try {
      const d = await api.gitStatus(p);
      if (p === project) data = d;
    } catch (e) {
      if (p === project) data = { error: clean(e) };
    }
    busy = false;
    render();
    if (open) await loadDiff(true);
    if (again) { again = false; refresh(); }
  }

  function render() {
    const key = JSON.stringify([project, data, pulling.has(project)]);
    if (key === shown) return;
    shown = key;
    const files = data?.files || [];
    cntEl.textContent = files.length || '';
    headEl.innerHTML = data?.repo ? `<span>Branch <b>${esc(data.branch)}</b>${data.sync ? ` · ${esc(data.sync.replace('ahead', tr('to push:')).replace('behind', tr('to pull:')))}` : ''}</span>${data.upstream ? `<button data-act="pull" class="${/behind/.test(data.sync) ? 'primary' : ''}" title="${tr('Get the latest commits from GitHub')} (P)" ${pulling.has(project) ? 'disabled' : ''}>${pulling.has(project) ? tr('Pulling…') : '↓ Pull'}</button>` : ''}` : '';
    let msg = null;
    if (!project) msg = tr('Select a project to see its changes.');
    else if (!data) msg = tr('Loading…');
    else if (data.error) msg = `<span class="err">${esc(data.error)}</span>`;
    else if (!data.repo) msg = tr('This project does not use git yet.');
    else if (!files.length) msg = tr('No changes since the last commit. ✨');
    if (msg) { listEl.innerHTML = `<div class="iss-empty muted">${msg}</div>`; return; }
    sel = Math.max(0, Math.min(sel, files.length - 1));
    listEl.innerHTML = files.map((f, i) => {
      const cut = f.path.lastIndexOf('/');
      return `<div class="chg ${i === sel ? 'sel' : ''}" data-i="${i}" title="${tr(KIND[f.kind])}: ${esc(f.path)}">
        <span class="k ${f.kind}">${f.kind}</span><span class="p">${esc(f.path.slice(cut + 1))}<small>${esc(f.path.slice(0, Math.max(cut, 0)))}</small></span></div>`;
    }).join('');
  }

  async function pull() {
    const p = project;
    if (!p || !data?.upstream || pulling.has(p)) return;
    pulling.add(p);
    render();
    try {
      const n = await api.gitPull(p);
      flash(!n ? tr('Already up to date ✓') : n === 1 ? tr('{n} new commit pulled ✓', { n }) : tr('{n} new commits pulled ✓', { n }));
    } catch (e) { flash(clean(e)); }
    pulling.delete(p);
    render();
    refresh();
  }

  function select(i) {
    const n = data?.files?.length || 0;
    if (!n) return;
    sel = Math.max(0, Math.min(i, n - 1));
    listEl.querySelectorAll('.chg').forEach((r) => r.classList.toggle('sel', +r.dataset.i === sel));
    listEl.querySelector('.chg.sel')?.scrollIntoView({ block: 'nearest' });
  }

  function showDiff(f) {
    if (!f) return;
    open = f;
    openText = null;
    diffEl.innerHTML = `<div class="iss-empty muted">${tr('Loading…')}</div>`;
    listEl.hidden = true;
    diffEl.hidden = false;
    diffEl.focus();
    loadDiff(false);
  }
  function closeDiff(focus = true) {
    open = null;
    diffEl.hidden = true;
    listEl.hidden = false;
    if (focus) listEl.focus();
  }

  async function loadDiff(silent) {
    const f = open;
    const p = project;
    let d;
    try { d = await api.gitDiff(p, f.path, f.old); } catch (e) {
      if (silent) return;
      d = { text: '', note: clean(e) };
    }
    if (open !== f || p !== project) return;
    const key = JSON.stringify(d);
    if (key === openText) return;
    openText = key;
    const top = diffEl.scrollTop;
    let inHunk = false;
    const rows = d.text.split('\n').map((l) => {
      if (l.startsWith('diff --git')) inHunk = false;
      if (l.startsWith('@@')) { inHunk = true; return `<div class="hunk">${esc(l)}</div>`; }
      if (!inHunk) return /^(Binary|rename|old mode|new mode)/.test(l) ? `<div class="muted">${esc(l)}</div>` : '';
      return `<div class="${l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}">${esc(l)}</div>`;
    }).join('');
    diffEl.innerHTML = `
      <div class="d-bar">
        <button data-act="back" title="${tr('Back (Esc)')}">${tr('← Back')}</button><span class="spacer"></span>
        ${f.kind === 'D' ? '' : `<button data-act="open" title="(E)">${tr('Open file')}</button>`}
      </div>
      <div class="chg-name">${esc(f.old ? `${f.old} → ${f.path}` : f.path)}</div>
      ${rows ? `<div class="diff">${rows}</div>` : `<div class="iss-empty muted">${esc(d.note || tr('No longer different from the last commit.'))}</div>`}
      ${d.cut ? `<div class="iss-empty muted">${tr('The rest is too long to show.')}</div>` : ''}`;
    diffEl.scrollTop = silent ? top : 0;
  }

  const openCurrent = () => open && open.kind !== 'D' && openFile(data.top + sep + open.path.replace(/\//g, sep));

  headEl.addEventListener('click', (e) => { if (e.target.closest('[data-act="pull"]')) pull(); });
  listEl.addEventListener('click', (e) => {
    const row = e.target.closest('.chg');
    if (row) { select(+row.dataset.i); showDiff(data.files[sel]); }
  });
  listEl.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowDown': select(sel + 1); break;
      case 'ArrowUp': select(sel - 1); break;
      case 'Home': select(0); break;
      case 'End': select(1e9); break;
      case 'Enter': showDiff(data?.files?.[sel]); break;
      case 'r': case 'R': refresh(); break;
      case 'p': case 'P': if (e.ctrlKey || e.metaKey) return; pull(); break;
      case 'ArrowLeft': window.issuesPanel.switchKind('pulls'); setFocus('issues'); break;
      case 'ArrowRight': window.issuesPanel.switchKind('together'); setFocus('issues'); break;
      default: return;
    }
    e.preventDefault();
  });
  diffEl.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'back') closeDiff();
    else if (act === 'open') openCurrent();
  });
  diffEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Backspace') closeDiff();
    else if (e.key === 'e' || e.key === 'E') openCurrent();
    else return;
    e.preventDefault();
  });

  $('#iss-refresh').addEventListener('click', refresh);
  document.addEventListener('claudedone', refresh);
  document.addEventListener('langchange', () => { shown = ''; render(); openText = null; if (open) loadDiff(true); });
  window.addEventListener('focus', refresh);
  setInterval(() => { if (!document.hidden && window.issuesPanel?.kind() === 'changes') refresh(); }, POLL_MS);

  window.changesPanel = { refresh, focus: () => (open ? diffEl : listEl).focus() };
})();
