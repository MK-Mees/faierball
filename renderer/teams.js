/* global $, tr, api, ask, flash, focusSide, setFocus, treeEl, rootNodes, renderTree, refreshTree, visible, select, projStatus, markHtml */
// Teams: the window to make one, invite friends and share projects, and the groups in the list on the left. lib/teams.js does the work.
(() => {
  const btn = $('#teams-btn');
  const el = $('#teams');
  const body = $('#teams-body');
  let st = { me: null, teams: [], people: [] };
  let work = new Map(); // team -> what the others are working on
  let icons = {};
  let openId = null; // the team on screen, or null for the list
  let here = {}; // folder -> "owner/repo" on GitHub
  let getting = ''; // the project that is on its way
  let busy = false;
  let drawn = '';

  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const button = (text, cls, onclick, label) => { const b = make('button', cls, text); b.type = 'button'; b.disabled = busy; if (label) { b.title = label; b.setAttribute('aria-label', label); } b.addEventListener('click', onclick); return b; };
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const team = (id) => st.teams.find((t) => t.id === id);
  const joined = () => st.teams.filter((t) => t.joined);
  const nameOf = (t) => t.name || '🔒 ' + tr('Team');
  const dirOf = (repo) => Object.keys(here).find((d) => same(here[d], repo));
  const reason = (ex) => ex.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const manages = (t) => t.role !== 'member';
  const ROLES = { owner: 'Owner', admin: 'Admin', member: 'Member' };

  const error = (text = '') => { $('#teams-error').textContent = text; };
  function problem(r) {
    return Object.values(r.errors || {})[0] || {
      forbidden: tr('Only the owner and admins of the team can do that.'),
      locked: tr('This team opens as soon as someone else in it has fAIerball open.'),
      gone: tr('That is no longer there.'),
      old: tr('The server does not know teams yet. Try again later.'),
      nopictures: tr('The server does not know pictures in a team yet. Try again later.'),
      busy: tr('Too many attempts. Wait a moment.'),
    }[r.reason] || tr("Can't reach the server. Are you online?");
  }
  async function act(action, data) {
    if (busy) return null;
    busy = true;
    error();
    draw(true);
    let r;
    try { r = await api.friends(action, data); } catch (ex) { r = { ok: false, errors: { form: reason(ex) } }; }
    busy = false;
    draw(true);
    if (!r.ok) error(problem(r));
    return r;
  }

  // ---------- The groups on the left ----------
  /** Which projects on this computer are of which repository on GitHub? */
  async function scan() {
    if (!st.me) return;
    here = await api.repoLocal().catch(() => here);
  }
  /** The teams, and one group for everything that is shared with just someone. */
  function groups() {
    const all = joined();
    const loose = all.filter((t) => t.loose);
    return [...all.filter((t) => !t.loose).map((t) => ({ id: t.id, name: nameOf(t), projects: t.projects, teams: [t] })),
      ...(loose.length ? [{ id: 'loose', name: tr('Shared with someone'), projects: [...new Map(loose.flatMap((t) => t.projects).map((r) => [r.toLowerCase(), r])).values()], teams: loose }] : [])];
  }
  /** The group a project is shown under: the first one that has it. */
  function groupOf(path) { return here[path] ? groups().findIndex((t) => t.projects.some((r) => same(r, here[path]))) : -1; }
  const folded = new Set((() => { try { return JSON.parse(localStorage.getItem('folded')) || []; } catch { return []; } })()); // ids of teams, '' for your own
  const idOf = (path) => groups()[groupOf(path)]?.id || '';
  function fold(id, on) {
    if (on) folded.add(id); else folded.delete(id);
    localStorage.setItem('folded', JSON.stringify([...folded]));
    renderTree();
  }
  /** Your own first, then one group per team; without what is folded in. */
  const order = (nodes) => (joined().length ? nodes.map((n, i) => ({ n, i, g: groupOf(n.path) })).sort((a, b) => a.g - b.g || a.i - b.i).map((x) => x.n).filter((n) => !folded.has(idOf(n.path))) : nodes);
  /** Select a project in the list, also when its group is folded in. */
  function reveal(path) {
    if (joined().length && folded.has(idOf(path))) fold(idOf(path), false);
    const i = visible.findIndex((n) => n.path === path);
    if (i >= 0) select(i);
  }
  /** A group that is folded in still shows it when Claude needs you there. */
  function marks() {
    const list = groups();
    for (const [id, h] of heads) {
      const g = list.find((x) => x.id === id);
      if (g) h.querySelector('small').textContent = info(g);
      const m = h.querySelector('.mark');
      if (!m) continue;
      const all = folded.has(id) ? rootNodes.filter((n) => idOf(n.path) === id).map((n) => projStatus(n.path)) : [];
      const now = ['waiting', 'failed', 'done', 'busy'].find((s) => all.includes(s)) || '';
      if (m.className !== 'mark ' + now) m.outerHTML = markHtml(now);
    }
  }

  /** How many people, and how many of them are at work now. */
  function info(g) {
    const names = new Set(g.teams.flatMap((t) => t.members).filter((m) => m.joined).map((m) => m.username));
    const now = new Set(g.teams.flatMap((t) => work.get(t.id) || []).filter((w) => !w.me).map((w) => w.username));
    const unread = folded.has(g.id) ? rootNodes.filter((n) => idOf(n.path) === g.id).reduce((n, x) => n + (window.together?.unread(here[x.path]) || 0), 0) : 0;
    return (unread ? `💬 ${unread}  ` : '') + (now.size ? `🟢 ${now.size}  ` : '') + '👥 ' + names.size;
  }
  let news = new Map(); // team -> what others said, see newsOf() in lib/teams.js
  const heads = new Map(); // kept, so a click survives a redraw
  function head(id, name, info) {
    let h = heads.get(id);
    if (!h) {
      h = make('div', 'tree-group');
      const f = make('button', 'tree-fold');
      f.type = 'button';
      f.append(make('span', 'tw'), make('b'), make('span', 'mark '), make('small'));
      f.addEventListener('click', () => fold(id, !folded.has(id)));
      h.append(f);
      if (id) h.append(button('⋯', 'ghost', () => show(id === 'loose' ? null : id), tr('Open team')));
      heads.set(id, h);
    }
    const shut = folded.has(id);
    h.querySelector('.tw').textContent = shut ? '▸' : '▾';
    h.querySelector('b').textContent = name;
    h.querySelector('small').textContent = info;
    h.firstChild.setAttribute('aria-expanded', String(!shut));
    h.firstChild.title = shut ? tr('Unfold') : tr('Fold in');
    h.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    return h;
  }
  function away(repo) {
    const key = 'away ' + repo.toLowerCase();
    let h = heads.get(key);
    if (!h) {
      h = make('div', 'tree-away');
      h.append(make('span', '', repo.split('/')[1]), button('', 'ghost', () => get(repo)));
      h.title = repo;
      heads.set(key, h);
    }
    h.lastChild.textContent = getting === repo ? tr('Getting it…') : tr('Get');
    h.lastChild.disabled = !!getting;
    return h;
  }
  /** Put the names of the groups, and projects that are not on this computer yet, between the rows of the list. */
  function group(nodes, rows) {
    const all = groups();
    if (!all.length) return rows;
    const parts = [[], ...all.map(() => [])];
    let g = 0;
    nodes.forEach((n, i) => { if (n.depth === 0) g = groupOf(n.path) + 1; parts[g].push(rows[i]); });
    const own = rootNodes.filter((n) => !idOf(n.path)).length;
    setTimeout(marks);
    return parts.flatMap((list, i) => {
      if (!i) return own ? [head('', tr('My projects'), folded.has('') ? '📁 ' + own : ''), ...list] : [];
      const t = all[i - 1];
      return [head(t.id, t.name, info(t)), ...list, ...(folded.has(t.id) ? [] : t.projects.filter((r) => !dirOf(r)).map(away))];
    });
  }

  async function get(repo) {
    if (getting) return;
    getting = repo;
    error();
    renderTree();
    draw(true);
    try {
      await api.repoGet(repo);
      await refreshTree();
      flash(tr('{name} is on this computer now 🔥', { name: repo.split('/')[1] }));
    } catch (ex) { if (el.hidden) flash(reason(ex)); else error(reason(ex)); } finally { getting = ''; renderTree(); draw(true); }
  }

  // ---------- The window ----------
  const row = (icon, name, info, ...buttons) => {
    const r = make('div', 'team-row');
    const text = make('span', 'team-text');
    text.append(make('b', '', name), make('small', '', info));
    if (icon) r.append(make('span', 'avatar', icon));
    r.append(text, ...buttons);
    return r;
  };
  /** A choice with a button next to it. */
  function picker(name, label, options, action, onpick) {
    const f = make('form', 'row-input');
    const s = make('select');
    s.name = name;
    s.setAttribute('aria-label', label);
    s.append(new Option(label, ''), ...options.map(([value, text]) => new Option(text, value)));
    const b = make('button', 'primary', action);
    b.disabled = busy;
    f.append(s, b);
    f.addEventListener('submit', (e) => { e.preventDefault(); if (s.value) onpick(s.value); else s.focus(); });
    return f;
  }
  let opening = null; // a new team that isn't in the list yet: it opens as soon as it is
  let joining = null; // what you chose in the invitation that is open
  function nameForm(value, action, onsave) {
    const f = make('form', 'row-input');
    const i = make('input');
    Object.assign(i, { name: 'name', maxLength: 40, value, placeholder: tr('Name of the team'), spellcheck: false });
    i.setAttribute('aria-label', tr('Name of the team'));
    const b = make('button', value ? '' : 'primary', action);
    b.disabled = busy;
    f.append(i, b);
    f.addEventListener('submit', (e) => { e.preventDefault(); if (i.value.trim()) onsave(i.value); });
    return f;
  }

  /** The choices of the Together tab, for all projects of a team at once. */
  function choices(prefs, onchange) {
    const [tell, consult] = window.together.texts();
    return [['tell', tell], ['counter', consult]].map(([key, text]) => {
      const l = make('label', 'check team-check');
      const i = make('input');
      Object.assign(i, { type: 'checkbox', checked: prefs[key], disabled: busy });
      i.dataset.pref = key;
      i.addEventListener('change', () => { prefs[key] = i.checked; onchange?.(prefs); });
      l.append(i, make('span', '', text));
      return l;
    });
  }
  /** You were invited: choose once what you share, then join. */
  function joinParts(t) {
    const me = t.members.find((m) => m.me);
    const end = make('div', 'team-end');
    end.append(button(tr('No thanks'), 'ghost', () => act('teamRemove', { id: t.id, member: me.id })), button(tr('Join'), 'primary', async () => {
      await window.together.setTeamPrefs(t.id, joining); // before you are in, so nothing is told that you didn't want
      const r = await act('teamAccept', { id: t.id });
      if (r?.ok) show(t.id);
    }));
    return [make('p', '', tr('{name} invites you', { name: t.members.find((m) => m.role === 'owner')?.username || '' }) + '. ' + tr('Choose once what you do in this team. It counts for all its projects, also new ones. You can change it later under Teams.')),
      ...choices(joining), end];
  }

  function listParts() {
    const parts = [];
    for (const t of st.teams) {
      const n = t.members.filter((m) => m.joined).length;
      if (t.joined) {
        const r = button('', 'team-row', () => show(t.id));
        r.dataset.id = t.id;
        const text = make('span', 'team-text');
        text.append(make('b', '', nameOf(t)), make('small', '', `👥 ${n} · 📁 ${t.projects.length}`));
        r.append(text, make('span', 'muted', '›'));
        parts.push(r);
      } else {
        const me = t.members.find((m) => m.me);
        const r = row('', nameOf(t), tr('{name} invites you', { name: t.members.find((m) => m.role === 'owner')?.username || '' }),
          button(tr('Join'), 'primary', () => { joining = { tell: true, counter: false }; show(t.id); }), button(tr('No thanks'), 'ghost', () => act('teamRemove', { id: t.id, member: me.id })));
        r.classList.add('invited');
        parts.push(r);
      }
    }
    if (!st.teams.length) parts.push(make('p', 'muted', tr('With a team you share projects: everyone sees them on the left and can get them with one click.')));
    parts.push(make('h4', '', tr('New team')), nameForm('', tr('Create'), async (name) => { const r = await act('teamCreate', { name }); if (r?.ok) { if (team(r.id)?.joined) show(r.id); else opening = r.id; } }));
    parts.push(make('small', 'muted', tr('🔒 The names of teams and projects are end-to-end encrypted. Our server only knows who is in a team.')));
    return parts;
  }

  /** Let someone into the code of all projects of the team, after asking. */
  async function access(t, name) {
    if (busy) return;
    busy = true;
    error();
    draw(true);
    let problemText = '';
    try {
      const login = await window.teams.github(name);
      if (!login) { flash(tr('{name} has no GitHub name in their profile yet. Ask them to fill it in, or give access on GitHub.', { name })); return; }
      const missing = [];
      for (const repo of t.projects) if (!(await api.ghAccess(repo, login))) missing.push(repo);
      if (!missing.length) { flash(tr('{name} can already reach the code ✓', { name })); return; }
      if (!(await ask({ title: tr('Give {name} access on GitHub?', { name }), body: tr('{login} can then read and change the code of {repo}. Check that this is the right GitHub account.', { login: '@' + login, repo: missing.join(', ') }), ok: tr('Give access') }))) return;
      for (const repo of missing) await api.ghGive(repo, login);
      flash(tr('{name} has access now, as soon as they get the project ✓', { name }));
    } catch (ex) { problemText = reason(ex); } finally { busy = false; draw(true); if (problemText) error(problemText); }
  }

  function teamParts(t) {
    const parts = [];
    const me = t.members.find((m) => m.me);
    if (t.locked) parts.push(make('p', 'fr-note', tr('This team opens as soon as someone else in it has fAIerball open.')));
    if (t.fresh.length) {
      const note = make('div', 'fr-note', tr('{names} uses a new device. Not expected? Then ask about it, outside this app.', { names: t.fresh.join(', ') }));
      note.append(button(tr('OK'), '', () => api.friends('teamSeen', { id: t.id })));
      parts.push(note);
    }
    if (manages(t) && !t.locked) parts.push(nameForm(t.name, tr('Rename'), (name) => act('teamRename', { id: t.id, name })));

    parts.push(make('h4', '', tr('Projects')));
    for (const repo of t.projects) {
      const dir = dirOf(repo);
      const b = button(getting === repo ? tr('Getting it…') : dir ? tr('Open') : tr('Get'), dir ? '' : 'primary', () => (dir ? go(dir) : get(repo)));
      b.disabled ||= !!getting;
      parts.push(row('', repo.split('/')[1], repo.split('/')[0], b, button('✕', 'ghost', async () => {
        if (await ask({ title: tr('Stop sharing {name}?', { name: repo.split('/')[1] }), body: tr('It leaves the list of this team. Nothing is deleted from anyone\'s computer or from GitHub.'), ok: tr('Stop sharing') })) act('teamUnshare', { id: t.id, repo });
      }, tr('Stop sharing'))));
    }
    if (!t.projects.length && !t.locked) parts.push(make('p', 'muted', tr('Nothing shared yet.')));
    if (!t.locked) {
      const mine = [...new Set(Object.values(here))].filter((r) => !t.projects.some((x) => same(x, r))).sort((a, b) => a.split('/')[1].localeCompare(b.split('/')[1]));
      if (mine.length) parts.push(picker('repo', tr('Choose a project on this computer'), mine.map((r) => [r, `${r.split('/')[1]}  (${r.split('/')[0]})`]), tr('Share'), (repo) => act('teamShare', { id: t.id, repo })));
      parts.push(make('small', 'muted', tr('Only projects on GitHub can be shared. GitHub decides who can reach the code: give your team access there too.')));
    }

    parts.push(make('h4', '', tr('For all projects of this team')), ...choices(window.together.teamPrefs(t.id), (prefs) => window.together.setTeamPrefs(t.id, prefs)));

    parts.push(make('h4', '', tr('People')));
    for (const m of t.members) {
      const controls = [];
      if (!m.me && m.joined && t.projects.length) controls.push(button('🔑 GitHub', 'ghost', () => access(t, m.username), tr('Give access to the code on GitHub')));
      if (t.role === 'owner' && !m.me && m.joined) {
        const s = make('select');
        s.setAttribute('aria-label', tr('Role of {name}', { name: m.username }));
        s.append(...['member', 'admin'].map((r) => new Option(tr(ROLES[r]), r, false, m.role === r)));
        s.disabled = busy;
        s.addEventListener('change', () => act('teamRole', { id: t.id, member: m.id, role: s.value }));
        controls.push(s);
      }
      if (!m.me && (t.role === 'owner' || (t.role === 'admin' && m.role === 'member'))) {
        controls.push(button('✕', 'ghost', async () => {
          if (await ask({ title: tr('Take {name} out of the team?', { name: m.username }), body: tr('They keep what is on their computer. Access on GitHub is something you take away there.'), ok: tr('Take out') })) act('teamRemove', { id: t.id, member: m.id });
        }, tr('Take {name} out of the team', { name: m.username })));
      }
      parts.push(row(icons[m.icon] || '👤', m.username + (m.me ? ` (${tr('you')})` : ''), m.joined ? tr(ROLES[m.role]) : tr('Invited'), ...controls));
    }
    if (manages(t) && !t.locked) {
      const friends = st.people.filter((p) => p.status === 'friends' && !t.members.some((m) => same(m.username, p.username)));
      if (friends.length) parts.push(picker('friend', tr('Choose a friend'), friends.map((p) => [p.id, p.username]), tr('Invite'), (friend) => act('teamInvite', { id: t.id, friend })));
      else parts.push(make('small', 'muted', tr('You can invite friends. Add them first, under Friends.')));
    }

    const end = make('div', 'team-end');
    end.append(button(tr('Leave team'), 'ghost', async () => {
      if (await ask({ title: tr('Leave {name}?', { name: nameOf(t) }), body: tr('The shared projects stay on this computer.'), ok: tr('Leave team') })) act('teamRemove', { id: t.id, member: me.id });
    }));
    if (t.role === 'owner') {
      end.append(button(tr('Delete team'), 'ghost', async () => {
        if (await ask({ title: tr('Delete {name}?', { name: nameOf(t) }), body: tr('The team is gone for everyone. The projects stay on GitHub and on your computers.'), ok: tr('Delete team') })) act('teamDelete', { id: t.id });
      }));
    }
    parts.push(end);
    return parts;
  }

  function draw(force = false) {
    btn.hidden = !st.me;
    const invites = st.teams.filter((t) => !t.joined).length;
    btn.replaceChildren(tr('🧑‍🍳 Teams'), ...(invites ? [make('span', 'fr-count', String(invites))] : []));
    if (el.hidden) return;
    if (!st.me) { close(false); return; }
    if (opening && team(opening)?.joined) { show(opening); return; }
    if (openId && !team(openId)?.joined && !(team(openId) && joining)) openId = null;
    const t = team(openId);
    const now = JSON.stringify([openId, st.teams, t && st.people.map((p) => [p.id, p.username, p.status]), here, getting, document.documentElement.lang]);
    if (now === drawn && !force) return;
    drawn = now;
    $('#teams-back').hidden = !t;
    $('#teams-title').textContent = t ? nameOf(t) : tr('Teams');
    // What you were filling in stays
    const fields = [...body.querySelectorAll('form input, form select')].map((x) => [x.name, x.value, x.defaultValue]);
    const at = document.activeElement?.name;
    const top = body.scrollTop;
    const kept = body.dataset.id === (openId || '');
    body.dataset.id = openId || '';
    body.replaceChildren(...(!t ? listParts() : t.joined ? teamParts(t) : joinParts(t)));
    if (!kept) { body.scrollTop = 0; return; }
    for (const [name, value, was] of fields) {
      const f = body.querySelector(`form [name="${name}"]`);
      if (!f || value === was || (f.options && ![...f.options].some((o) => o.value === value))) continue;
      if (!f.options || value) f.value = value;
    }
    body.scrollTop = top;
    if (at) body.querySelector(`form [name="${at}"]`)?.focus();
  }

  async function show(id = null) {
    const was = openId;
    openId = id;
    opening = null;
    if (!id || team(id)?.joined) joining = null;
    el.hidden = false;
    error();
    draw(true);
    (id ? $('#teams-close') : body.querySelector(`[data-id="${CSS.escape(was || '')}"]`) || body.querySelector('button, input') || $('#teams-close')).focus();
    here = await api.repoLocal().catch(() => here);
    draw();
  }
  function close(focus = true) {
    if (el.hidden) return;
    el.hidden = true;
    openId = opening = null;
    drawn = '';
    body.replaceChildren();
    if (focus) setFocus(focusSide);
  }
  function go(dir) {
    close(false);
    reveal(dir);
    setFocus('tree');
  }

  btn.addEventListener('click', () => show());
  $('#teams-back').addEventListener('click', () => show());
  $('#teams-close').addEventListener('click', () => close());
  el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !$('#ask').hidden) return;
    e.preventDefault();
    e.stopPropagation();
    if (openId) show(); else close();
  });
  document.addEventListener('langchange', () => { heads.clear(); draw(true); renderTree(); });

  let shown = '';
  let told = '';
  async function update(next) {
    const all = next.me ? next.teams || [] : [];
    work = new Map(all.map((t) => [t.id, t.work || []]));
    news = new Map(all.map((t) => [t.id, t.news || {}]));
    st = { ...next, teams: all.map(({ work: _, said: __, news: ___, ...t }) => t) }; // what people do changes all the time, and isn't about the team
    draw();
    const now = JSON.stringify(st.teams);
    const doing = JSON.stringify([[...work], all.map((t) => t.said)]);
    if (now === shown) { if (doing !== told) { told = doing; marks(); document.dispatchEvent(new Event('teamschange')); } return; }
    told = doing;
    shown = now;
    await scan();
    renderTree();
    document.dispatchEvent(new Event('teamschange'));
  }
  api.onFriends(update);
  api.onTeamInvite((open) => { if (open) show(); else flash(tr('You are invited to a team. Click your name, then Teams.')); });
  window.teams = {
    order, group, scan, reveal, marks, problem, open: (id) => show(id),
    /** Those you are in, with what the others are working on. */
    all: () => joined().map((t) => ({ ...t, work: work.get(t.id) || [], news: news.get(t.id) || {} })),
    here: () => here,
    on: () => !!st.me,
    icon: (name) => icons[name] || '👤',
    friends: () => st.people.filter((p) => p.status === 'friends'),
    /** Their name on GitHub, if it is in their profile. */
    github: async (username) => { const p = st.people.find((x) => x.status === 'friends' && same(x.username, username)); return (p && (await api.friends('profile', { id: p.id }))?.github) || ''; },
  };
  api.account('state').then((r) => { icons = r.icons; return api.friends('state'); }).then(update);
})();
