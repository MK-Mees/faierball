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
  const TELL = () => tr('Let them see what I am working on: issue, branch, names of changed files and whether Claude is busy. Never the conversation.');
  const CONSULT = () => tr('Let our Claudes consult each other. A separate Claude answers questions of the others: it can read this project, but not change or run anything, and no secrets such as .env. That uses your tokens.');
  let talk = []; // what was said about the project on screen
  let counter = { on: false, answers: 0, max: 0, tokens: 0, busy: false };
  let about = null; // the project they are about

  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const stored = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; } };
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const teamsOf = (repo) => (repo ? window.teams.all().filter((t) => t.projects.some((r) => same(r, repo))) : []);
  const keep = (key, x, on) => localStorage.setItem(key, JSON.stringify([...stored(key, []).filter((y) => y !== x), ...(on ? [x] : [])]));
  /** Don't tell what you do here? What you chose for the project itself goes first, then what you chose for the team. */
  function quiet(p, team) {
    if (stored('quietProjects', []).includes(p)) return true;
    if (stored('loudProjects', []).includes(p)) return false;
    const off = stored('quietTeams', []);
    return team ? off.includes(team) : teamsOf(window.teams.here()[p]).every((t) => off.includes(t.id)) && off.length > 0;
  }
  // The same two choices for all projects of a team, also those that come later
  let counterTeams = [];
  api.counterTeams().then((x) => { counterTeams = x; });
  const teamPrefs = (id) => ({ tell: !stored('quietTeams', []).includes(id), counter: counterTeams.includes(id) });
  async function setTeamPrefs(id, { tell, counter: on }) {
    const was = teamPrefs(id);
    if (tell !== was.tell) {
      keep('quietTeams', id, !tell);
      for (const [p, repo] of Object.entries(window.teams.here())) if (teamsOf(repo).some((t) => t.id === id)) { keep('quietProjects', p, false); keep('loudProjects', p, false); }
    }
    if (on !== was.counter) { await api.counterSetTeam(id, on); counterTeams = await api.counterTeams(); }
    look();
    hear();
  }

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
    if (all[p]?.number === it.number) all[p].at = Date.now();
    else all[p] = { number: it.number, title: it.title, at: Date.now() };
    localStorage.setItem('picked', JSON.stringify(all));
    look();
  }
  /** The issue that Claude works on: what he was given last, until the work moves to another branch; else the number in the branch. */
  function issueOf(p, branch, claude) {
    const n = +/(?:^|[-_/#])(\d{1,6})(?=[-_/]|$)/.exec(branch || '')?.[1] || 0;
    const all = stored('picked', {});
    const it = all[p];
    if (it) {
      if (it.from === undefined) it.from = branch;
      else if (branch !== it.from && !it.on) it.on = branch; // the branch he made for it
      if (claude === 'busy') it.at = Date.now();
      const over = (it.on && branch !== it.on) || (it.on && n && n !== it.number) || !(Date.now() - it.at < 12 * 3600e3);
      if (over) delete all[p];
      localStorage.setItem('picked', JSON.stringify(all));
      if (!over) return it;
    }
    return n ? { number: n, title: '' } : null;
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
        if (!open || quiet(p)) continue; // quiet for one team only: see below
        const it = issueOf(p, g.branch, projStatus(p));
        work.set(p, { repo, branch: g.branch, files: g.files, claude: projStatus(p), issue: it?.number || null, title: it?.title || '' });
      }
      for (const t of teams) await api.friends('teamStatus', { id: t.id, projects: [...work].filter(([p, w]) => !quiet(p, t.id) && t.projects.some((r) => same(r, w.repo))).map(([, w]) => w) });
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

  // ---------- Above the issues ----------
  const SIGN = { busy: '🔥', waiting: '✋', done: '✓', failed: '⚠', live: '●' };
  const sign = (w) => SIGN[w.claude] || '🧑‍🍳';
  const strip = $('#iss-team');
  /** Who is on which branch now, and with which issue. */
  function bar() {
    const p = window.issuesPanel?.project();
    const list = others(p && window.teams.here()[p]).filter((w) => !w.me);
    strip.hidden = !list.length;
    strip.replaceChildren(...list.map((w) => {
      const title = w.title || window.issuesPanel.titleOf(w.issue);
      const b = make(w.issue ? 'button' : 'div', 'it-row');
      if (w.issue) { b.type = 'button'; b.addEventListener('click', () => window.issuesPanel.open(w.issue)); }
      b.title = [w.claude && tr(SAYS[w.claude]), w.issue && `#${w.issue} ${title}`, w.branch].filter(Boolean).join('\n');
      b.append(make('span', '', sign(w)), make('b', '', w.username), ...(w.issue ? [make('span', 'it-what', `#${w.issue}${title ? ' ' + title : ''}`)] : []), make('span', 'it-branch', '⎇ ' + (w.branch || '?')));
      return b;
    }));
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

  // ---------- Claudes that talk to each other ----------
  async function hear() {
    const p = window.issuesPanel?.project() || null;
    const repo = p && window.teams.here()[p];
    const [t, c] = teamsOf(repo).length ? await Promise.all([api.friends('teamTalk', { repo }), api.counterInfo(p)]) : [[], { on: false }];
    if (p !== (window.issuesPanel?.project() || null)) return;
    [talk, counter, about] = [t, c, p];
    render();
  }
  const NAMES = { ask: '❓', answer: '💬', tell: '📣', request: '💡', reply: '↩' };
  const nameOf = (x) => (x.claude ? (x.me ? tr('Your Claude') : tr("{name}'s Claude", { name: x.username })) : x.me ? tr('You') : x.username);
  function said(p, repo, x) {
    const b = make('div', 'tg-say' + (x.me ? ' own' : ''));
    const to = x.kind !== 'answer' && x.to && teamsOf(repo).flatMap((t) => t.members).find((m) => m.id === x.to);
    const top = make('small', '', `${NAMES[x.kind]} ${nameOf(x)}${to ? ' → ' + (to.me ? tr('you') : to.username) : ''} · ${new Date(x.at).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' })}${x.tokens ? ` · ${x.tokens.toLocaleString(document.documentElement.lang)} tokens` : ''}`);
    b.append(top, make('div', 'tg-text', x.text));
    if (x.kind === 'ask' && !talk.some((y) => y.re === x.id && y.kind === 'answer')) {
      b.append(make('small', 'tg-wait', talk.some((y) => y.re === x.id && y.kind === 'taking') ? tr('Claude is looking it up…') : !x.me && !counter.on ? tr('Waits until you turn on answering.') : tr('Waits until fAIerball is open there, and answering is on.')));
    }
    if (x.kind === 'request' && !x.me && teamsOf(repo).some((t) => t.members.some((m) => m.me && m.id === x.to))) {
      const done = talk.find((y) => y.re === x.id && y.kind === 'reply');
      if (!done) {
        const r = make('div', 'tg-do');
        const reply = (ok, text) => run(async () => { const a = await api.friends('teamSay', { id: x.team, repo, kind: 'reply', re: x.id, to: x.member, ok, text }); if (!a.ok) throw new Error(window.teams.problem(a)); await hear(); });
        const yes = make('button', 'primary', tr('Give to Claude'));
        const no = make('button', 'ghost', tr('No thanks'));
        yes.type = no.type = 'button';
        yes.disabled = no.disabled = busy;
        yes.addEventListener('click', async () => {
          await reply(true, tr('I am on it 👍'));
          await window.issuesPanel.toClaude(p, tr('{name} proposes this for our project. Look at it critically first, and tell me your plan before you change anything:', { name: x.username }) + ' ' + x.text.replace(/\s*\n\s*/g, ' '), false);
          flash(tr('It is ready in Claude. Read it, and press Enter to send it.'));
        });
        no.addEventListener('click', () => reply(false, tr('Not now.')));
        r.append(yes, no);
        b.append(r);
      }
    }
    return b;
  }
  const form = make('form', 'tg-ask');
  const who = make('select');
  const question = make('textarea');
  const send = make('button', 'primary', '➤');
  question.rows = 1;
  question.maxLength = 2000;
  form.append(who, question, send);
  question.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = question.value.trim();
    const [id, to] = who.value.split(' ');
    const repo = window.teams.here()[window.issuesPanel.project()];
    if (!text || !to || busy) return;
    run(async () => {
      const r = await api.friends('teamSay', { id, repo, kind: 'ask', to, text });
      if (!r.ok) throw new Error(window.teams.problem(r));
      question.value = '';
      await hear();
    });
  });
  function claudes(p, repo, teams) {
    const parts = [make('h4', '', tr('Our Claudes'))];
    const l = make('label', 'check');
    const i = make('input');
    i.type = 'checkbox';
    i.id = 'tg-counter';
    i.checked = counter.on;
    i.disabled = busy;
    i.addEventListener('change', () => run(async () => { await api.counterSet(p, i.checked); await hear(); }));
    l.append(i, ' ' + CONSULT());
    parts.push(l);
    if (counter.on) {
      const old = tabsOf(p).filter((t) => isClaude(t) && !t.dead && !counter.tabs.includes(t.id));
      if (old.length) {
        const r = make('div', 'tg-person');
        const b = make('button', 'primary', tr('Restart'));
        b.type = 'button';
        b.disabled = busy;
        b.addEventListener('click', () => run(async () => { for (const t of old) await restartClaude(t); await hear(); }));
        r.append(make('span', ''), make('span', '', tr('Restart your Claude once, so he can ask questions too. The conversation stays.')), b);
        parts.push(r);
      } else parts.push(make('small', 'muted', tr('Just ask it in the chat: "Ask {name}\'s Claude which branch he is on." You see it here too.', { name: teams.flatMap((t) => t.members).find((m) => m.joined && !m.me)?.username || '' })));
    }
    if (counter.answers) parts.push(make('small', 'muted', tr('Today: {n} of at most {max} answers, {tokens} tokens.', { n: counter.answers, max: counter.max, tokens: counter.tokens.toLocaleString(document.documentElement.lang) })));
    const list = talk.filter((x) => x.kind !== 'taking').slice(-30);
    if (list.length) { const box = make('div', 'tg-talk'); box.append(...list.map((x) => said(p, repo, x))); parts.push(box); }
    const people = teams.flatMap((t) => t.members.filter((m) => m.joined && !m.me).map((m) => [`${t.id} ${m.id}`, m.username])).filter(([, n], k, a) => a.findIndex(([, x]) => x === n) === k);
    if (people.length) {
      const was = who.value;
      who.replaceChildren(...people.map(([v, n]) => new Option(n, v)));
      if (people.some(([v]) => v === was)) who.value = was;
      who.hidden = people.length < 2;
      who.setAttribute('aria-label', tr('Whose Claude?'));
      question.placeholder = people.length < 2 ? tr("Ask {name}'s Claude something", { name: people[0][1] }) : tr('Ask their Claude something');
      question.setAttribute('aria-label', question.placeholder);
      send.title = tr('Send (Enter)');
      send.setAttribute('aria-label', send.title);
      send.disabled = busy;
      parts.push(form);
    }
    return parts;
  }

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
    const key = JSON.stringify([p, repo, now, people, mine.get(p), busy, quiet(p), document.documentElement.lang, window.teams.all().map((t) => [t.id, t.name]), window.teams.friends().map((x) => x.id), window.teams.on(), about === p && [talk, counter]]);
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
          keep('quietProjects', p, !i.checked);
          keep('loudProjects', p, i.checked);
          look();
        });
        l.append(i, ' ' + TELL());
        parts.push(l);
        if (!people.some((m) => m.joined)) note(tr('As soon as someone else is in the team, your Claudes can consult each other here.'));
        else if (about === p) parts.push(...claudes(p, repo, teams));
        const all = make('button', 'tg-all', tr('Set this for all projects of the team'));
        all.type = 'button';
        all.addEventListener('click', () => window.teams.open(teams[0].id));
        parts.push(all);
      }
    }
    const top = el.scrollTop;
    const typing = document.activeElement === question && [question.selectionStart, question.selectionEnd];
    const box = el.querySelector('.tg-talk');
    const low = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    const at = box?.scrollTop || 0;
    el.replaceChildren(...parts);
    const now2 = el.querySelector('.tg-talk');
    if (now2) now2.scrollTop = low ? now2.scrollHeight : at;
    el.scrollTop = top;
    if (typing) { question.focus({ preventScroll: true }); question.setSelectionRange(...typing); }
  }

  document.addEventListener('teamschange', () => { warn(); render(); bar(); hear(); window.issuesPanel?.redraw(); });
  document.addEventListener('ctxchange', () => setTimeout(() => { render(); bar(); hear(); if (window.issuesPanel?.kind() === 'together') look(); }, 300));
  document.addEventListener('claudedone', look);
  document.addEventListener('langchange', () => { render(true); bar(); });
  setInterval(look, LOOK);
  window.together = {
    picked, render: () => { render(true); fadeIn(el, 'none'); look(); hear(); }, focus: () => el.focus(),
    /** Who works on this issue? */
    who: (repo, number) => [...new Set(others(repo).filter((w) => w.issue === number && !w.me).map((w) => `${sign(w)} ${w.username} ⎇ ${w.branch || '?'}`))],
    bar, teamPrefs, setTeamPrefs, texts: () => [TELL(), CONSULT()],
  };
  api.onCounterNote((text) => { flash(text); hear(); });
  api.onCounterOpen((repo) => {
    const p = Object.keys(window.teams.here()).find((d) => same(window.teams.here()[d], repo));
    if (!p) return;
    window.teams.reveal(p);
    window.issuesPanel.show();
    window.issuesPanel.switchKind('together');
  });
  setTimeout(look, 1500);
})();
