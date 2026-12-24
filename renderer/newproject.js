/* global api, $, tr, ROOT, focusSide, refreshTree, visible, select, openTerminal, setFocus, flash */
// New project dialog: an empty folder (optionally with git), a fresh Laravel app, or a project from GitHub.
(() => {
  const el = $('#newproj');
  const f = $('#newproj-form');
  const err = $('#np-error');
  let back = 'tree';
  let working = false;

  const isLaravel = () => f.elements.type.value === 'laravel';
  const isGithub = () => f.elements.type.value === 'github';
  function sync() {
    $('#np-git').hidden = isLaravel() || isGithub();
    $('#np-name').hidden = $('#np-create').hidden = isGithub();
    $('#np-github').hidden = !isGithub();
    $('#np-hint').hidden = !isLaravel();
  }

  // ---------- From GitHub ----------
  const list = $('#np-repos');
  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const reason = (ex) => ex.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  let repos = null; // null: not asked yet
  let getting = null; // the one that is on its way
  const say = (text) => list.replaceChildren(make('p', 'muted', text));
  function draw() {
    if (!repos) return;
    const words = f.elements.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = repos.filter((r) => words.every((w) => (r.full + ' ' + r.about).toLowerCase().includes(w)));
    if (!found.length) { say(repos.length ? tr('Nothing found') : tr('There are no projects on your GitHub account yet.')); return; }
    const parts = [];
    for (const owner of new Set(found.map((r) => r.owner))) { // the most recently used owner first
      parts.push(make('h4', '', owner));
      for (const r of found.filter((x) => x.owner === owner)) {
        const row = make('div', 'np-repo');
        const text = make('span');
        text.append(make('b', '', (r.private ? '🔒 ' : '') + r.name), make('small', '', r.about));
        const b = make('button', r.dir ? 'ghost' : 'primary', getting === r ? tr('Getting it…') : r.dir ? tr('Open') : tr('Get'));
        b.type = 'button';
        b.disabled = !!getting;
        b.setAttribute('aria-label', b.textContent + ' ' + r.name);
        b.addEventListener('click', () => (r.dir ? go(r.dir) : get(r)));
        row.append(text, b);
        parts.push(row);
      }
    }
    const top = list.scrollTop;
    list.replaceChildren(...parts);
    list.scrollTop = top;
  }
  async function load() {
    say('…');
    try { repos = await api.repoList(); draw(); } catch (ex) { repos = null; say(reason(ex)); }
  }
  async function get(r) {
    getting = r;
    err.textContent = '';
    draw();
    try {
      r.dir = await api.repoGet(r.full);
      await refreshTree();
      flash(tr('{name} is on this computer now 🔥', { name: r.name }));
    } catch (ex) { err.textContent = reason(ex); if (el.hidden) flash(reason(ex)); } finally { getting = null; draw(); }
  }
  function go(dir) {
    el.hidden = true;
    const i = visible.findIndex((n) => n.path === dir);
    if (i >= 0) select(i);
    setFocus('tree');
  }
  f.elements.search.addEventListener('input', draw);
  f.elements.search.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  f.addEventListener('change', (e) => {
    if (e.target.name !== 'type') return;
    err.textContent = '';
    if (!isGithub()) return;
    if (!getting) load();
    f.elements.search.focus();
  });

  async function show() {
    back = focusSide;
    f.reset();
    err.textContent = '';
    $('#np-laravel').hidden = true;
    sync();
    el.hidden = false;
    f.elements.name.focus();
    $('#np-laravel').hidden = !(await api.hasLaravel());
  }
  function close() { el.hidden = true; setFocus(back); }

  f.addEventListener('change', sync);
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
  el.querySelectorAll('[data-np-close]').forEach((b) => b.addEventListener('click', close));

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (working || isGithub()) return;
    working = true;
    const name = f.elements.name.value.trim();
    try {
      if (isLaravel()) {
        await api.projectCheck(name);
        el.hidden = true;
        await openTerminal(ROOT, `laravel new ${name}`, { title: `laravel new ${name}` });
      } else {
        const { dir, warning } = await api.projectCreate(name, f.elements.git.checked);
        el.hidden = true;
        await refreshTree();
        const i = visible.findIndex((n) => n.path === dir);
        if (i >= 0) select(i);
        await openTerminal(dir);
        flash(warning || tr('{name} has been created 🔥', { name }));
      }
    } catch (ex) {
      err.textContent = ex.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    } finally { working = false; }
  });

  $('#newproj-btn').addEventListener('click', show);
  window.showNewProject = show;
  window.newProjectOpen = () => !el.hidden;
})();
