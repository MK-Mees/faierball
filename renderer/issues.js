/* global api, $, tr, I18N, fadeIn, tabs, activeTab, visible, selIdx, focusSide, ROOT, SETTINGS, projectOf, openTerminal, activateTab, setFocus */
// Issues / PR panel: live GitHub issues for the project in context.
(() => {
  const POLL_MS = 20000;
  const panel = $('#issues');
  const splitter2 = $('#splitter2');
  const listEl = $('#iss-list');
  const detailEl = $('#iss-detail');
  const statusEl = $('#iss-status');
  const repoEl = $('#iss-repo');
  const liveEl = $('#iss-live');
  const searchEl = $('#iss-search');
  const stateEl = $('#iss-state');
  const mineEl = $('#iss-mine');
  const toggleBtn = $('#iss-toggle');

  const st = {
    project: null, repo: null, items: [], loaded: false, error: null,
    kind: 'issues', sel: 0, detail: null, me: null, lastUpdated: null,
    seen: new Map(), // repo|state -> Map(number -> updated)
    fresh: new Set(), // numbers changed since previous poll
  };
  let seq = 0;

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const avatar = (url, size = 20) => url ? `<img class="av" src="${esc(url)}${url.includes('?') ? '&' : '?'}s=${size * 2}" alt="" />` : '';
  const labelHtml = (l) => {
    const c = /^[0-9a-f]{6}$/i.test(l.color) ? l.color : '888888';
    return `<span class="lbl"><i style="background:#${c}"></i>${esc(l.name)}</span>`;
  };
  function ago(iso) {
    const s = (Date.now() - new Date(iso)) / 1000;
    if (s < 60) return tr('just now');
    const m = Math.floor(s / 60); if (m < 60) return tr('{n} min ago', { n: m });
    const h = Math.floor(m / 60); if (h < 24) return tr('{n} hr ago', { n: h });
    const d = Math.floor(h / 24); if (d < 30) return d === 1 ? tr('{n} day ago', { n: d }) : tr('{n} days ago', { n: d });
    return new Date(iso).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const pickLabel = (it) => (it.isPR ? tr('Review with Claude') : tr('Pick up with Claude'));
  const stateBadge = (it) => {
    if (it.isPR && it.merged) return '<span class="badge merged">merged</span>';
    if (it.isPR && it.draft && it.state === 'open') return '<span class="badge draft">draft</span>';
    return `<span class="badge ${it.state}">${it.state === 'open' ? 'open' : tr('closed')}</span>`;
  };

  // Small, safe markdown renderer (everything is escaped first).
  function md(src) {
    const blocks = [];
    let s = String(src || '').replace(/\r\n/g, '\n');
    s = s.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, c) => { blocks.push(`<pre><code>${esc(c.replace(/\n$/, ''))}</code></pre>`); return `\u0000${blocks.length - 1}\u0000`; });
    let h = esc(s);
    h = h.replace(/&lt;!--[\s\S]*?--&gt;/g, '');
    h = h.replace(/&lt;img[^&]*?src=&quot;(https?:[^&]+?)&quot;[\s\S]*?&gt;/gi, `<a data-href="$1">🖼 ${tr('image')}</a>`);
    h = h.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    h = h.replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<a data-href="$2">🖼 $1</a>');
    h = h.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a data-href="$2">$1</a>');
    h = h.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a data-href="$2">$2</a>');
    h = h.replace(/(^|[\s(])#(\d+)\b/g, '$1<a data-issue="$2">#$2</a>');
    h = h.replace(/(?:^\|.*\|[ \t]*(?:\n|$))+/gm, (blk) => {
      const rows = blk.trim().split('\n').filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim()));
      return '<table>' + rows.map((r, i) => '<tr>' + r.trim().replace(/^\||\|$/g, '').split('|')
        .map((c) => (i === 0 ? `<th>${c.trim()}</th>` : `<td>${c.trim()}</td>`)).join('') + '</tr>').join('') + '</table>\n\n';
    });
    h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    h = h.replace(/^#{1,6}\s+(.+)$/gm, '<h5>$1</h5>');
    h = h.replace(/^\s*[-*]\s+\[ \]\s+/gm, '☐ ').replace(/^\s*[-*]\s+\[x\]\s+/gim, '☑ ');
    h = h.replace(/^(\s*)[-*]\s+/gm, '$1• ');
    h = h.replace(/^&gt;\s?(.*)$/gm, '<blockquote>$1</blockquote>');
    h = h.split(/\n{2,}/).map((p) => p.trim() ? `<p>${p.replace(/\n/g, '<br>')}</p>` : '').join('');
    h = h.replace(/<br>(<\/?(h5|blockquote)>)/g, '$1').replace(/(<\/(h5|blockquote)>)<br>/g, '$1');
    h = h.replace(/<p>(<table>[\s\S]*?<\/table>)<\/p>/g, '$1');
    return h.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[+i]) || `<p class="muted">${tr('No description.')}</p>`;
  }

  // ---------- context ----------
  function contextProject() {
    if (focusSide === 'issues') return st.project;
    let p = null;
    if (focusSide === 'tree' || !activeTab) { const n = visible[selIdx]; p = n ? projectOf(n.path) : null; }
    else p = projectOf(activeTab.path);
    return p && p !== ROOT ? p : null;
  }

  let ctxTimer;
  document.addEventListener('ctxchange', () => {
    clearTimeout(ctxTimer);
    ctxTimer = setTimeout(() => { const p = contextProject(); if (p !== st.project) setProject(p); }, 250);
  });

  async function setProject(p) {
    const my = ++seq;
    Object.assign(st, { project: p, repo: null, repoChecked: false, items: [], loaded: false, error: null, sel: 0, detail: null, fresh: new Set(), lastUpdated: null });
    detailEl.hidden = true; listEl.hidden = false;
    window.changesPanel?.refresh();
    if (!p) { repoEl.textContent = 'Issues'; render(); return; }
    repoEl.textContent = p.slice(p.lastIndexOf('\\') + 1);
    render();
    const repo = await api.ghRepo(p);
    if (my !== seq) return;
    st.repo = repo;
    st.repoChecked = true;
    if (repo) { repoEl.textContent = repo.full; repoEl.title = tr('Open on GitHub'); }
    render();
    if (repo) loadList();
  }

  // ---------- data ----------
  async function loadList() {
    if (!st.repo || panel.hidden) return;
    const my = seq;
    const key = st.repo.full + '|' + stateEl.value;
    try {
      const { items, changed } = await api.ghList(st.repo.full, stateEl.value);
      if (my !== seq || key !== st.repo.full + '|' + stateEl.value) return;
      st.error = null;
      st.lastUpdated = new Date();
      if (changed || !st.loaded) {
        const prev = st.seen.get(key);
        st.fresh = new Set();
        if (prev) items.forEach((it) => { if (prev.get(it.number) !== it.updated) st.fresh.add(it.number); });
        st.seen.set(key, new Map(items.map((it) => [it.number, it.updated])));
        st.items = items;
        st.loaded = true;
        render();
      } else renderStatus();
    } catch (e) {
      if (my !== seq) return;
      st.error = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      st.loaded = true;
      render();
    }
  }

  async function loadDetail(number, silent) {
    if (!st.repo) return;
    const my = seq;
    if (!silent) { detailEl.innerHTML = `<div class="iss-empty muted">${tr('Loading…')}</div>`; showDetail(); }
    try {
      const d = await api.ghIssue(st.repo.full, number);
      if (my !== seq || (st.detail && st.detail.number !== number && silent)) return;
      if (silent && st.detail && !d.changed) return;
      const scroll = detailEl.scrollTop;
      st.detail = d;
      renderDetail();
      if (silent) detailEl.scrollTop = scroll;
    } catch (e) {
      if (!silent) detailEl.innerHTML = `<div class="iss-empty err">${esc(e.message)}</div>`;
    }
  }

  // ---------- rendering ----------
  function filtered() {
    const q = searchEl.value.trim().toLowerCase();
    return st.items.filter((it) =>
      (st.kind === 'pulls') === it.isPR &&
      (!mineEl.checked || (st.me && it.assignees.some((a) => a.login === st.me))) &&
      (!q || it.title.toLowerCase().includes(q) || String(it.number) === q.replace('#', '') ||
        it.labels.some((l) => l.name.toLowerCase().includes(q))));
  }

  function render() {
    $('#cnt-issues').textContent = st.loaded ? st.items.filter((i) => !i.isPR).length : '';
    $('#cnt-pulls').textContent = st.loaded ? st.items.filter((i) => i.isPR).length : '';
    renderStatus();
    let msg = null;
    if (!st.project) msg = tr('Select a project to see its issues.');
    else if (st.repoChecked && !st.repo) msg = tr('No GitHub remote linked to this project.');
    else if (st.error) msg = `<span class="err">${esc(st.error)}</span>`;
    if (msg) { listEl.innerHTML = `<div class="iss-empty muted">${msg}</div>`; return; }
    if (!st.loaded) { listEl.innerHTML = `<div class="iss-empty muted">${tr('Loading…')}</div>`; return; }
    const items = filtered();
    st.sel = Math.max(0, Math.min(st.sel, items.length - 1));
    if (!items.length) {
      listEl.innerHTML = `<div class="iss-empty muted">${st.kind === 'pulls' ? tr('No pull requests found.') : tr('No issues found.')}</div>`;
      return;
    }
    listEl.innerHTML = items.map((it, i) => `
      <div class="iss ${i === st.sel ? 'sel' : ''} ${st.fresh.has(it.number) ? 'fresh' : ''} ${it.state}" data-n="${it.number}" data-i="${i}">
        <div class="iss-top">
          <span class="num">#${it.number}</span>
          <span class="ttl">${esc(it.title)}</span>
        </div>
        ${it.labels.length ? `<div class="lbls">${it.labels.map(labelHtml).join('')}</div>` : ''}
        <div class="iss-meta">
          ${it.state !== 'open' || it.isPR ? stateBadge(it) : ''}
          <span>${esc(it.user)} · ${ago(it.updated)}</span>
          ${it.comments ? `<span>💬 ${it.comments}</span>` : ''}
          <span class="avs">${it.assignees.map((a) => avatar(a.avatar, 16)).join('')}</span>
          <button class="go" data-act="pick" title="${pickLabel(it)} (O)">▶</button>
        </div>
      </div>`).join('');
    listEl.querySelector('.iss.sel')?.scrollIntoView({ block: 'nearest' });
  }

  function renderStatus() {
    const live = st.repo && !st.error && st.lastUpdated;
    liveEl.className = 'live' + (live ? ' on' : st.error ? ' bad' : '');
    if (!st.repo) { statusEl.textContent = ''; return; }
    statusEl.innerHTML = st.error ? `<span class="err">${tr('Connection failed, retrying in 20s')}</span>`
      : st.lastUpdated ? tr('Live · updated {time}', { time: st.lastUpdated.toLocaleTimeString(I18N.locale()) }) : tr('Connecting…');
  }

  function renderDetail() {
    const d = st.detail;
    if (!d) return;
    detailEl.innerHTML = `
      <div class="d-bar">
        <button data-act="back" title="${tr('Back (Esc)')}">${tr('← Back')}</button>
        <span class="spacer"></span>
        <button data-act="github" title="${tr('Open on GitHub (G)')}">GitHub ↗</button>
        <button data-act="pick" class="primary" title="(O)">▶ ${pickLabel(d)}</button>
      </div>
      <div class="d-head">
        <h3><span class="num">#${d.number}</span> ${esc(d.title)}</h3>
        <div class="iss-meta">${stateBadge(d)} ${avatar(d.avatar)} <span><b>${esc(d.user)}</b> · ${ago(d.created)}</span></div>
        ${d.labels.length ? `<div class="lbls">${d.labels.map(labelHtml).join('')}</div>` : ''}
        ${d.assignees.length ? `<div class="iss-meta">${tr('Assigned to:')} ${d.assignees.map((a) => `${avatar(a.avatar)} ${esc(a.login)}`).join(', ')}</div>` : ''}
      </div>
      <div class="md">${md(d.body)}</div>
      ${d.commentList.map((c) => `
        <div class="cmt">
          <div class="cmt-head">${avatar(c.avatar)} <b>${esc(c.user)}</b> <span class="muted">${ago(c.created)}</span></div>
          <div class="md">${md(c.body)}</div>
        </div>`).join('')}`;
  }

  function showDetail() { listEl.hidden = true; detailEl.hidden = false; detailEl.focus(); }
  function showList() {
    st.detail = null; detailEl.hidden = true; listEl.hidden = false; listEl.focus(); render();
  }

  // ---------- actions ----------
  const findClaudeTab = (p) => tabs.find((t) => t.kind === 'term' && t.path === p && t.command === undefined && !t.dead);

  function waitIdle(t) {
    const start = Date.now();
    return new Promise((resolve) => {
      const iv = setInterval(() => {
        const el = Date.now() - start;
        const idle = t.lastData && Date.now() - t.lastData > 1500;
        if ((idle && el > 3000) || el > 30000 || t.dead) { clearInterval(iv); resolve(); }
      }, 200);
    });
  }

  async function pickUp(it) {
    if (!it || !st.project) return;
    const fill = (tpl) => tpl
      .replace(/\{number\}/g, it.number).replace(/\{title\}/g, it.title.replace(/"/g, "'"))
      .replace(/\{url\}/g, it.url).replace(/\{repo\}/g, st.repo.full);
    const prompt = fill(it.isPR
      ? tr('Review pull request #{number}: "{title}". Look at it with `gh pr view {number} --comments` and `gh pr diff {number}` and give a thorough review.')
      : (SETTINGS.issuePrompt || '')).replace(/\s*\r?\n\s*/g, ' ');
    const project = st.project;
    let t = findClaudeTab(project);
    if (!t) {
      await openTerminal(project);
      t = findClaudeTab(project);
      if (!t) return;
      statusEl.textContent = tr('Starting Claude…');
      await waitIdle(t);
      renderStatus();
    } else activateTab(t);
    setFocus('term');
    api.ptyWrite(t.id, '\x1b[200~' + prompt + '\x1b[201~');
    setTimeout(() => api.ptyWrite(t.id, '\r'), 250);
  }

  // ---------- events ----------
  listEl.addEventListener('click', (e) => {
    const row = e.target.closest('.iss');
    if (!row) return;
    st.sel = +row.dataset.i;
    const it = filtered()[st.sel];
    if (e.target.closest('[data-act="pick"]')) return pickUp(it);
    loadDetail(it.number);
  });

  detailEl.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-href]');
    if (a) { e.preventDefault(); return api.openExternal(a.getAttribute('data-href')); }
    const ref = e.target.closest('a[data-issue]');
    if (ref) { e.preventDefault(); return loadDetail(+ref.dataset.issue); }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'back') showList();
    else if (act === 'github') api.openExternal(st.detail.url);
    else if (act === 'pick') pickUp(st.detail);
  });

  function selectRow(i) {
    const n = filtered().length;
    if (!n) return;
    st.sel = Math.max(0, Math.min(i, n - 1));
    listEl.querySelectorAll('.iss.sel').forEach((r) => r.classList.remove('sel'));
    listEl.querySelector(`.iss[data-i="${st.sel}"]`)?.classList.add('sel');
    listEl.querySelector('.iss.sel')?.scrollIntoView({ block: 'nearest' });
  }

  listEl.addEventListener('keydown', (e) => {
    const it = filtered()[st.sel];
    switch (e.key) {
      case 'ArrowDown': selectRow(st.sel + 1); break;
      case 'ArrowUp': selectRow(st.sel - 1); break;
      case 'Home': selectRow(0); break;
      case 'End': selectRow(1e9); break;
      case 'Enter': if (it) loadDetail(it.number); break;
      case 'o': case 'O': pickUp(it); break;
      case 'g': case 'G': if (it) api.openExternal(it.url); break;
      case 'r': case 'R': loadList(); break;
      case '/': searchEl.focus(); break;
      case 'ArrowLeft': case 'ArrowRight': switchKind(e.key === 'ArrowLeft' ? (st.kind === 'pulls' ? 'issues' : 'changes') : (st.kind === 'issues' ? 'pulls' : 'changes')); break;
      default: return;
    }
    e.preventDefault();
  });

  detailEl.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'Escape': case 'Backspace': showList(); break;
      case 'o': case 'O': pickUp(st.detail); break;
      case 'g': case 'G': api.openExternal(st.detail.url); break;
      case 'ArrowDown': detailEl.scrollTop += 40; break;
      case 'ArrowUp': detailEl.scrollTop -= 40; break;
      default: return;
    }
    e.preventDefault();
  });

  searchEl.addEventListener('input', () => { st.sel = 0; render(); });
  searchEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); listEl.focus(); }
  });
  stateEl.addEventListener('change', () => { st.loaded = false; st.sel = 0; render(); loadList(); });
  mineEl.addEventListener('change', async () => {
    if (mineEl.checked && !st.me) { try { st.me = await api.ghMe(); } catch {} }
    st.sel = 0; render();
  });
  function switchKind(kind) {
    st.kind = kind; st.sel = 0;
    panel.classList.toggle('changes', kind === 'changes');
    panel.querySelectorAll('.iss-kinds button').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));
    if (kind === 'changes') { window.changesPanel.refresh(); window.changesPanel.focus(); return; }
    if (!detailEl.hidden) showList(); else { render(); fadeIn(listEl, 'none'); }
  }
  panel.querySelectorAll('.iss-kinds button').forEach((b) => b.addEventListener('click', () => switchKind(b.dataset.kind)));
  $('#iss-refresh').addEventListener('click', () => { loadList(); if (st.detail) loadDetail(st.detail.number, true); });
  repoEl.addEventListener('click', () => st.repo && api.openExternal(`https://github.com/${st.repo.full}/${st.kind === 'pulls' ? 'pulls' : 'issues'}`));

  // ---------- show / hide / resize ----------
  function setVisible(v) {
    panel.hidden = !v; splitter2.hidden = !v;
    toggleBtn.classList.toggle('on', v);
    localStorage.setItem('issuesOpen', v ? '1' : '0');
    if (v) { const p = contextProject(); if (p !== st.project) setProject(p); else loadList(); window.changesPanel?.refresh(); }
  }
  toggleBtn.addEventListener('click', () => {
    setVisible(panel.hidden);
    if (panel.hidden && focusSide === 'issues') setFocus('term');
  });
  const savedW = +localStorage.getItem('issuesW');
  if (savedW) panel.style.width = savedW + 'px';
  splitter2.addEventListener('mousedown', (e) => {
    e.preventDefault();
    splitter2.classList.add('drag');
    const move = (ev) => { panel.style.width = Math.max(260, Math.min(window.innerWidth - ev.clientX, 800)) + 'px'; };
    const up = () => {
      splitter2.classList.remove('drag');
      localStorage.setItem('issuesW', parseInt(panel.style.width, 10));
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  // ---------- live polling ----------
  function tick() {
    if (panel.hidden || document.hidden || !st.repo) return;
    loadList();
    if (st.detail && !detailEl.hidden) loadDetail(st.detail.number, true);
  }
  setInterval(tick, POLL_MS);
  window.addEventListener('focus', tick);
  setInterval(() => { if (!panel.hidden && st.loaded && detailEl.hidden && !listEl.matches(':hover')) render(); }, 60000); // refresh "x min geleden"

  document.addEventListener('langchange', () => { render(); if (st.detail) renderDetail(); if (st.repo) repoEl.title = tr('Open on GitHub'); });

  // public hooks for renderer.js
  window.issuesPanel = {
    show: () => { if (panel.hidden) setVisible(true); },
    project: () => (panel.hidden ? null : st.project),
    kind: () => st.kind,
    switchKind,
    focus: () => (st.kind === 'changes' ? window.changesPanel : detailEl.hidden ? listEl : detailEl).focus(),
  };

  setVisible(localStorage.getItem('issuesOpen') !== '0');
})();
