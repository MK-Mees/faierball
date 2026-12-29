/* global api, $, tr, ask, flash, I18N, fadeIn, tabs, activeTab, visible, selIdx, focusSide, ROOT, SETTINGS, projectOf, openTerminal, activateTab, setFocus */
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
    merge: null, // {number, data?, error?, busy?} of the pull request in view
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
    window.previewPanel?.setProject(p);
    if (!p) { repoEl.textContent = 'Issues'; render(); return; }
    repoEl.textContent = p.slice(p.lastIndexOf(sep) + 1);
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
      if (st.merge?.number !== d.number) st.merge = null;
      renderDetail();
      if (silent) detailEl.scrollTop = scroll;
      else loadMerge();
    } catch (e) {
      if (!silent) detailEl.innerHTML = `<div class="iss-empty err">${esc(e.message)}</div>`;
    }
  }

  // ---------- merging ----------
  const METHODS = { merge: 'Merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge' };
  const clean = (e) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const mergeMethod = (d) => { const m = localStorage.getItem('mergeMethod'); return d.methods.includes(m) ? m : d.methods[0]; };
  const mergeDelete = (d) => d.canDelete && localStorage.getItem('mergeDelete') === '1';

  async function loadMerge(tries = 0) {
    const d = st.detail;
    if (!d?.isPR || d.state !== 'open' || st.merge?.busy) return;
    const my = seq;
    const still = () => my === seq && st.detail?.number === d.number && !st.merge?.busy;
    try {
      const data = await api.ghPull(st.repo.full, d.number);
      if (!still()) return;
      st.merge = { number: d.number, data };
      if (data.open && data.mergeable === null && tries < 5) setTimeout(() => still() && loadMerge(tries + 1), 2000);
    } catch (e) {
      if (!still()) return;
      st.merge = { number: d.number, error: clean(e) };
    }
    renderMerge();
  }

  /** What stands in the way of merging? '' = nothing. */
  function mergeBlock(d) {
    if (!d.canPush) return tr('You do not have permission to merge in this repo.');
    if (d.draft) return tr('This is still a draft.');
    if (d.mergeable === null) return tr('GitHub is checking whether this can be merged…');
    if (!d.mergeable || d.state === 'dirty') return tr('There are conflicts with {base}. Resolve those first.', { base: d.base });
    if (d.state === 'behind') return tr('The branch is behind {base}. Update it first.', { base: d.base });
    if (d.state === 'blocked') return tr('The rules of this repo do not allow merging yet, for example because a review or check is missing.');
    return '';
  }
  function checksText({ total, ok, failed, pending }) {
    if (!total) return '';
    if (failed) return `<span class="err">✗ ${tr('{n} of {total} checks failed', { n: failed, total })}</span>`;
    if (pending) return `<span>⏳ ${tr('{n} of {total} checks still running', { n: pending, total })}</span>`;
    return `<span class="good">✓ ${tr('All {n} checks passed', { n: ok })}</span>`;
  }

  function renderMerge() {
    const el = detailEl.querySelector('.d-merge');
    if (!el) return;
    const { data: d, error, busy } = st.merge || {};
    let html;
    if (error) html = `<span class="err">${esc(error)}</span>`;
    else if (!d) html = `<span class="muted">${tr('Loading…')}</span>`;
    else if (!d.open) html = '';
    else {
      const block = mergeBlock(d);
      const method = mergeMethod(d);
      html = `<div class="m-info"><span><code>${esc(d.head)}</code> → <code>${esc(d.base)}</code></span>${checksText(d.checks)}</div>
        ${block ? `<div class="muted">${esc(block)}</div>` : ''}
        ${d.canPush && !d.draft ? `<div class="m-row">
          <select data-m="method" ${busy ? 'disabled' : ''}>${d.methods.map((m) => `<option value="${m}" ${m === method ? 'selected' : ''}>${tr(METHODS[m])}</option>`).join('')}</select>
          ${d.canDelete ? `<label class="mine"><input type="checkbox" data-m="delete" ${mergeDelete(d) ? 'checked' : ''} ${busy ? 'disabled' : ''} /> ${tr('Delete branch')}</label>` : ''}
          <span class="spacer"></span>
          <button data-act="merge" class="merge" title="(M)" ${block || busy ? 'disabled' : ''}>${busy ? tr('Merging…') : 'Merge'}</button>
        </div>` : ''}`;
    }
    if (el.dataset.html === html) return; // keeps an open dropdown open while polling
    el.dataset.html = html;
    el.innerHTML = html;
    el.hidden = !html;
  }

  async function merge() {
    const m = st.merge;
    const d = m?.data;
    const pr = st.detail;
    if (!d?.open || m.busy || m.number !== pr?.number || mergeBlock(d)) return;
    const full = st.repo.full;
    const project = st.project;
    const my = seq;
    const opts = { method: mergeMethod(d), sha: d.sha, deleteBranch: mergeDelete(d) };
    const body = [
      pr.title,
      `${d.head} → ${d.base} · ${tr(METHODS[opts.method])}`,
      d.checks.failed && '⚠ ' + tr('{n} of {total} checks failed', { n: d.checks.failed, total: d.checks.total }),
      d.checks.pending && '⚠ ' + tr('{n} of {total} checks still running', { n: d.checks.pending, total: d.checks.total }),
      opts.deleteBranch && tr('The branch {name} will be deleted from GitHub.', { name: d.head }),
    ].filter(Boolean).join('\n');
    if (!(await ask({ title: tr('Merge pull request #{number}?', { number: pr.number }), body, ok: 'Merge' }))) return;
    m.busy = true;
    if (st.merge !== m && st.merge?.number === m.number) st.merge = m; // polled while the question was open
    renderMerge();
    let error = '';
    try {
      const { warning } = await api.ghMerge(full, pr.number, opts);
      flash(warning || tr('Pull request #{number} has been merged 🎉', { number: pr.number }));
      window.together?.event(project, 'merged', pr.number, pr.title);
      api.gitFetch(project).then(() => window.changesPanel.refresh(), () => {}); // so "to pull" is right
    } catch (e) { error = clean(e); }
    m.busy = false;
    if (my !== seq) return; // another project by now
    if (st.detail?.number === pr.number) {
      if (error) { st.merge = { number: pr.number, error }; renderMerge(); return; } // the next poll brings the button back
      await loadDetail(pr.number);
    }
    if (!error) loadList();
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
    window.together?.bar(); // now the titles are known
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
          ${(window.together?.who(st.repo.full, it.number) || []).map((n) => `<span class="iss-who" title="${esc(tr('{name} is working on this', { name: n.split(' ')[1] }))}">${esc(n)}</span>`).join('')}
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
        ${(window.together?.who(st.repo.full, d.number) || []).map((n) => `<div class="iss-meta iss-who">${esc(n)}</div>`).join('')}
        <div class="iss-meta">${stateBadge(d)} ${avatar(d.avatar)} <span><b>${esc(d.user)}</b> · ${ago(d.created)}</span></div>
        ${d.labels.length ? `<div class="lbls">${d.labels.map(labelHtml).join('')}</div>` : ''}
        ${d.assignees.length ? `<div class="iss-meta">${tr('Assigned to:')} ${d.assignees.map((a) => `${avatar(a.avatar)} ${esc(a.login)}`).join(', ')}</div>` : ''}
      </div>
      ${d.isPR && d.state === 'open' ? '<div class="d-merge"></div>' : ''}
      <div class="md">${md(d.body)}</div>
      ${d.commentList.map((c) => `
        <div class="cmt">
          <div class="cmt-head">${avatar(c.avatar)} <b>${esc(c.user)}</b> <span class="muted">${ago(c.created)}</span></div>
          <div class="md">${md(c.body)}</div>
        </div>`).join('')}`;
    renderMerge();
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

  async function pickUp(it, file = null) {
    if (!it || !st.project) return;
    const fill = (tpl) => tpl
      .replace(/\{number\}/g, it.number).replace(/\{title\}/g, it.title.replace(/"/g, "'"))
      .replace(/\{url\}/g, it.url).replace(/\{repo\}/g, st.repo.full);
    const prompt = fill(it.isPR
      ? tr('Review pull request #{number}: "{title}". Look at it with `gh pr view {number} --comments` and `gh pr diff {number}` and give a thorough review.')
      : (SETTINGS.issuePrompt || '')).replace(/\s*\r?\n\s*/g, ' ');
    const project = st.project;
    if (!it.isPR) window.together?.picked(project, it);
    await toClaude(project, prompt, true, file);
  }
  /** Type something in the Claude of a project; without `enter` the user still has to send it. */
  /** `file`: a picture that goes with it. */
  async function toClaude(project, prompt, enter = true, file = null) {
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
    if (file) { // on its own, so Claude attaches it as a picture
      api.ptyWrite(t.id, '\x1b[200~' + file + '\x1b[201~');
      await new Promise((r) => setTimeout(r, 600));
      prompt = ' ' + prompt;
    }
    api.ptyWrite(t.id, '\x1b[200~' + prompt + '\x1b[201~');
    if (enter) setTimeout(() => api.ptyWrite(t.id, '\r'), 250);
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
    else if (act === 'merge') merge();
  });
  detailEl.addEventListener('change', (e) => {
    if (e.target.dataset.m === 'method') localStorage.setItem('mergeMethod', e.target.value);
    else if (e.target.dataset.m === 'delete') localStorage.setItem('mergeDelete', e.target.checked ? '1' : '0');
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
      case 'ArrowLeft': case 'ArrowRight': switchKind(KINDS.at((KINDS.indexOf(st.kind) + (e.key === 'ArrowLeft' ? -1 : 1)) % KINDS.length)); break;
      default: return;
    }
    e.preventDefault();
  });

  detailEl.addEventListener('keydown', (e) => {
    if (e.target.closest('select, input') || e.ctrlKey || e.metaKey) return;
    switch (e.key) {
      case 'Escape': case 'Backspace': showList(); break;
      case 'o': case 'O': pickUp(st.detail); break;
      case 'g': case 'G': api.openExternal(st.detail.url); break;
      case 'm': case 'M': merge(); break;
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
  const KINDS = ['issues', 'pulls', 'changes', 'together'];
  function switchKind(kind) {
    st.kind = kind; st.sel = 0;
    panel.classList.toggle('changes', kind === 'changes');
    panel.querySelectorAll('.iss-kinds button').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));
    panel.classList.toggle('together', kind === 'together');
    if (kind === 'together') { window.together.render(); window.together.focus(); return; }
    if (kind === 'changes') { window.changesPanel.refresh(); window.changesPanel.focus(); return; }
    if (!detailEl.hidden) showList(); else { render(); fadeIn(listEl, 'none'); }
  }
  panel.querySelectorAll('.iss-kinds button').forEach((b) => b.addEventListener('click', () => switchKind(b.dataset.kind)));
  $('#iss-refresh').addEventListener('click', () => { loadList(); if (st.detail) { loadDetail(st.detail.number, true); loadMerge(); } });
  repoEl.addEventListener('click', () => st.repo && api.openExternal(`https://github.com/${st.repo.full}/${st.kind === 'pulls' ? 'pulls' : 'issues'}`));

  // ---------- show / hide / resize ----------
  function setVisible(v) {
    panel.hidden = !v; splitter2.hidden = !v;
    toggleBtn.classList.toggle('on', v);
    localStorage.setItem('issuesOpen', v ? '1' : '0');
    if (v) { const p = contextProject(); if (p !== st.project) setProject(p); else loadList(); window.changesPanel?.refresh(); }
    window.previewPanel?.setProject(st.project);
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
    if (st.detail && !detailEl.hidden) { loadDetail(st.detail.number, true); loadMerge(); }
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
    toClaude,
    follow: (p) => { if (p !== st.project) setProject(p); },
    pickUp,
    refresh: () => { if (st.repo) loadList(); },
    md,
    titleOf: (number) => st.items.find((i) => i.number === number)?.title || '',
    /** Someone started on an issue, or stopped. */
    redraw: () => { if (!panel.hidden && st.loaded && detailEl.hidden && !listEl.matches(':hover')) render(); },
    open: (number) => { switchKind('issues'); loadDetail(number); },
    switchKind,
    focus: () => (st.kind === 'changes' ? window.changesPanel : st.kind === 'together' ? window.together : detailEl.hidden ? listEl : detailEl).focus(),
  };

  setVisible(localStorage.getItem('issuesOpen') !== '0');
})();
