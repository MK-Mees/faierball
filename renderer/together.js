/* global $, tr, api, ask, flash, tabsOf, projStatus, fadeIn */
// The Together tab: who else is working on this project, on what, and in which files. Tells the team the same about you.
(() => {
  const el = $('#together');
  const cnt = $('#cnt-together');
  const LOOK = 10000; // how often we look at what changed here
  const mine = new Map(); // project -> { branch, files } on this computer
  const warned = new Set();
  let shown = '';
  let looking = false;
  let again = false;
  let busy = false;

  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const stored = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; } };
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const quiet = (p) => stored('quietProjects', []).includes(p);
  const teamsOf = (repo) => (repo ? window.teams.all().filter((t) => t.projects.some((r) => same(r, repo))) : []);
  /** What others do in this repository now; someone in two of your teams counts once. */
  function others(repo) {
    const list = teamsOf(repo).flatMap((t) => t.work).filter((w) => same(w.repo, repo));
    return list.filter((w, i) => list.findIndex((x) => x.username === w.username && x.branch === w.branch && x.files.join() === w.files.join()) === i);
  }
  /** The files that you both changed. */
  const clash = (p, w) => { const own = new Set((mine.get(p)?.files || []).map((f) => f.toLowerCase())); return w.files.filter((f) => own.has(f.toLowerCase())); };

  // ---------- What we tell ----------
  function picked(p, it) {
    const all = stored('picked', {});
    all[p] = { number: it.number, title: it.title };
    localStorage.setItem('picked', JSON.stringify(all));
    look();
  }
  function issueOf(p, branch) {
    const n = /(?:^|[-_/#])(\d{1,6})(?=[-_/]|$)/.exec(branch || '');
    const it = stored('picked', {})[p];
    return it && (!n || +n[1] === it.number) ? it : n ? { number: +n[1], title: '' } : null;
  }
  async function look() {
    if (looking) { again = true; return; }
    looking = true;
    try {
      const teams = window.teams.all();
      const work = new Map(); // project -> what we tell
      for (const [p, repo] of Object.entries(teams.length ? window.teams.here() : {})) {
        if (!teamsOf(repo).length) continue;
        const open = tabsOf(p).length > 0;
        if (!open && p !== window.issuesPanel.project()) { mine.delete(p); continue; }
        const g = await api.gitWork(p).catch(() => null);
        if (!g) continue;
        mine.set(p, g);
        if (!open || quiet(p)) continue;
        const it = issueOf(p, g.branch);
        work.set(p, { repo, branch: g.branch, files: g.files, claude: projStatus(p), issue: it?.number || null, title: it?.title || '' });
      }
      for (const t of teams) await api.friends('teamStatus', { id: t.id, projects: [...work.values()].filter((w) => t.projects.some((r) => same(r, w.repo))) });
      warn();
      render();
    } catch {} finally { looking = false; }
    if (again) { again = false; look(); }
  }

  /** Once per person and file; Claude hears it when it is about to change that file. */
  function warn() {
    const map = {};
    for (const p of mine.keys()) {
      for (const w of others(window.teams.here()[p])) {
        if (w.me) continue;
        for (const f of w.files) (((map[p] ||= {})[f.toLowerCase()]) ||= []).push(w.username);
        const files = clash(p, w).filter((f) => !warned.has([p, w.username, f].join('|')));
        if (!files.length) continue;
        files.forEach((f) => warned.add([p, w.username, f].join('|')));
        flash(tr('⚠ {name} is also working in {files}', { name: w.username, files: files.slice(0, 3).map((f) => f.split('/').pop()).join(', ') + (files.length > 3 ? ' …' : '') }));
      }
    }
    api.teamFiles(map);
  }

  // ---------- The tab ----------
  const CLAUDE = { busy: '🔥 {t}', waiting: '✋ {t}', done: '✓ {t}', failed: '⚠ {t}', live: '● {t}' };
  const SAYS = { busy: 'Claude is busy', waiting: 'Claude is waiting for an answer', done: 'Claude is done', failed: 'Claude stopped because of an error', live: 'Claude is open' };
  function card(p, w) {
    const c = make('div', 'tg-card');
    const top = make('div', 'tg-top');
    top.append(make('span', 'avatar online', window.teams.icon(w.icon)), make('b', '', w.me ? tr('You, on another computer') : w.username));
    if (w.claude) top.append(make('span', 'tg-claude ' + w.claude, CLAUDE[w.claude].replace('{t}', tr(SAYS[w.claude]))));
    c.append(top);
    if (w.issue) {
      const b = make('button', 'tg-issue', `#${w.issue}${w.title ? ' ' + w.title : ''}`);
      b.type = 'button';
      b.addEventListener('click', () => window.issuesPanel.open(w.issue));
      c.append(b);
    }
    c.append(make('div', 'tg-branch', '⎇ ' + (w.branch || '?')));
    const both = w.me ? [] : clash(p, w);
    if (both.length) c.append(make('div', 'tg-warn', '⚠ ' + (both.length === 1 ? tr('You are both working in this file. Agree on who does what.') : tr('You are both working in {n} files. Agree on who does what.', { n: both.length }))));
    if (w.files.length) {
      const d = make('details');
      d.open = w.files.length <= 6 || both.length > 0;
      d.append(make('summary', '', w.files.length === 1 ? tr('{n} changed file', { n: 1 }) : tr('{n} changed files', { n: w.files.length })));
      for (const f of [...both, ...w.files.filter((x) => !both.includes(x))]) {
        const r = make('div', 'tg-file' + (both.includes(f) ? ' both' : ''), f.split('/').pop());
        r.append(make('small', '', f.split('/').slice(0, -1).join('/')));
        r.title = f;
        d.append(r);
      }
      c.append(d);
    }
    return c;
  }

  async function run(f) {
    if (busy) return;
    busy = true;
    render(true);
    try { await f(); } catch (ex) { flash(ex.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } finally { busy = false; render(true); }
  }
  /** Let someone into the repository, after asking. */
  const access = (repo, name) => run(async () => {
    const login = await window.teams.github(name);
    if (!login) { flash(tr('{name} has no GitHub name in their profile yet. Ask them to fill it in, or give access on GitHub.', { name })); return; }
    if (await api.ghAccess(repo, login)) { flash(tr('{name} can already reach the code ✓', { name })); return; }
    if (!(await ask({ title: tr('Give {name} access on GitHub?', { name }), body: tr('{login} can then read and change the code of {repo}. Check that this is the right GitHub account.', { login: '@' + login, repo }), ok: tr('Give access') }))) return;
    await api.ghGive(repo, login);
    flash(tr('{name} has access now, as soon as they get the project ✓', { name }));
  });

  function share(p, repo) {
    const f = make('form', 'row-input');
    const s = make('select');
    s.setAttribute('aria-label', tr('Share with…'));
    s.append(new Option(tr('Share with…'), ''));
    const shared = teamsOf(repo);
    const group = (label, list) => { if (!list.length) return; const g = make('optgroup'); g.label = label; g.append(...list); s.append(g); };
    group(tr('Teams'), window.teams.all().filter((t) => !t.loose && !t.locked && !shared.includes(t)).map((t) => new Option(t.name, 'team ' + t.id)));
    group(tr('Friends'), window.teams.friends().filter((x) => !shared.some((t) => t.members.some((m) => same(m.username, x.username)))).map((x) => new Option(x.username, 'friend ' + x.id)));
    if (s.options.length === 1) return null;
    const b = make('button', 'primary', tr('Share'));
    b.disabled = busy;
    f.append(s, b);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const [kind, id] = s.value.split(' ');
      if (!id) { s.focus(); return; }
      run(async () => {
        const loose = shared.find((t) => t.loose && t.role !== 'member' && t.projects.length === 1);
        let r;
        if (kind === 'team') r = await api.friends('teamShare', { id, repo });
        else if (loose) r = await api.friends('teamInvite', { id: loose.id, friend: id });
        else {
          r = await api.friends('teamCreate', { name: repo.split('/')[1], loose: true, repo });
          if (r.ok) r = await api.friends('teamInvite', { id: r.id, friend: id });
        }
        flash(r.ok ? tr('Shared ✓') : window.teams.problem(r));
        look();
      });
    });
    return f;
  }

  function render(force = false) {
    const p = window.issuesPanel?.project() || null;
    const repo = p && window.teams.here()[p];
    const now = others(repo);
    cnt.textContent = now.length || '';
    cnt.classList.toggle('warn', now.some((w) => !w.me && clash(p, w).length));
    if (window.issuesPanel?.kind() !== 'together') return;
    const teams = teamsOf(repo);
    const people = [...new Map(teams.flatMap((t) => t.members).filter((m) => !m.me).map((m) => [m.username, m])).values()];
    const key = JSON.stringify([p, repo, now, people, mine.get(p), busy, quiet(p), document.documentElement.lang, window.teams.all().map((t) => [t.id, t.name]), window.teams.friends().map((x) => x.id), window.teams.on()]);
    if ((key === shown || el.contains(document.activeElement?.closest?.('select'))) && !force) return;
    shown = key;
    const parts = [];
    const note = (text) => parts.push(make('p', 'muted', text));
    if (!p) note(tr('Select a project to see who else works on it.'));
    else if (!window.teams.on()) note(tr('Log in to work together with others.'));
    else if (!repo) note(tr('Only projects on GitHub can be shared.'));
    else {
      if (!teams.length) note(tr('This project is only yours. Share it, and you see live who works on what.'));
      parts.push(...now.map((w) => card(p, w)));
      const rest = people.filter((m) => !now.some((w) => w.username === m.username));
      if (teams.length && !now.length) note(tr('Nobody else is working on this now.'));
      if (people.length) parts.push(make('h4', '', tr('Shared with')));
      for (const m of people) {
        const r = make('div', 'tg-person');
        r.append(make('span', 'avatar', window.teams.icon(m.icon)), make('span', '', m.username + (m.joined ? '' : ` (${tr('Invited').toLowerCase()})`)));
        if (rest.includes(m)) r.classList.add('away');
        const b = make('button', 'ghost', '🔑 GitHub');
        b.type = 'button';
        b.disabled = busy;
        b.title = tr('Give access to the code on GitHub');
        b.addEventListener('click', () => access(repo, m.username));
        r.append(b);
        parts.push(r);
      }
      const s = share(p, repo);
      if (s) parts.push(s);
      else if (!teams.length) note(tr('You can share with friends and teams. Click your name to add them.'));
      if (teams.length) {
        const l = make('label', 'check');
        const i = make('input');
        i.type = 'checkbox';
        i.checked = !quiet(p);
        i.addEventListener('change', () => {
          localStorage.setItem('quietProjects', JSON.stringify(i.checked ? stored('quietProjects', []).filter((x) => x !== p) : [...stored('quietProjects', []), p]));
          look();
        });
        l.append(i, ' ' + tr('Let them see what I am working on: issue, branch, names of changed files and whether Claude is busy. Never the conversation.'));
        parts.push(l);
      }
    }
    const top = el.scrollTop;
    el.replaceChildren(...parts);
    el.scrollTop = top;
  }

  document.addEventListener('teamschange', () => { warn(); render(); window.issuesPanel?.redraw(); });
  document.addEventListener('ctxchange', () => setTimeout(() => { render(); if (window.issuesPanel?.kind() === 'together') look(); }, 300));
  document.addEventListener('claudedone', look);
  document.addEventListener('langchange', () => render(true));
  setInterval(look, LOOK);
  window.together = {
    picked, render: () => { render(true); fadeIn(el, 'none'); look(); }, focus: () => el.focus(),
    /** Who works on this issue? */
    who: (repo, number) => [...new Set(others(repo).filter((w) => w.issue === number && !w.me).map((w) => w.username))],
  };
  setTimeout(look, 1500);
})();
