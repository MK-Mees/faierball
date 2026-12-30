/* global $, tr, api, flash, setFocus, tabsOf, isClaude, restartClaude, projStatus, fadeIn */
// The Together tab: a line per person with what they do now, and the chat of the team, with cards in between when someone
// picks up, opens or merges something. In it @claude calls the shared Claude (lib/counter.js). Tells the team the same about you.
(() => {
  const el = $('#together');
  const cnt = $('#cnt-together');
  const LOOK = 10000; // how often we look at what changed here
  const mine = new Map(); // project -> { branch, files } on this computer
  const doing = new Map(); // project -> what you do there, as the others see it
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
  /** Don't tell this team what you do? You choose that per team. */
  const quiet = (team) => stored('quietTeams', []).includes(team);
  // Your two choices for a team, for all its projects, also those that come later
  let counterTeams = [];
  api.counterTeams().then((x) => { counterTeams = x; });
  const teamPrefs = (id) => ({ tell: !quiet(id), counter: counterTeams.includes(id) });
  async function setTeamPrefs(id, { tell, counter: on }) {
    const was = teamPrefs(id);
    if (tell !== was.tell) keep('quietTeams', id, !tell);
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
  // ---------- The timeline ----------
  /** Tell the teams of this project what your Claude did: 'start', 'pr', 'merged' or 'task'. */
  async function event(p, what, number, title = '', re = null) {
    const repo = window.teams.here()[p];
    for (const t of teamsOf(repo)) if (!quiet(t.id)) await api.friends('teamSay', { id: t.id, repo, kind: 'event', text: what, number, title: title || window.issuesPanel.titleOf(number), re, claude: true });
    hear();
  }
  /** He started on an issue: say it once. `number`: 0 when there is none, null when it doesn't matter now. */
  function began(p, number, title) {
    const all = stored('began', {});
    if (number === null || (all[p] || 0) === number) return;
    all[p] = number;
    localStorage.setItem('began', JSON.stringify(all));
    if (number) event(p, 'start', number, title);
  }
  api.onTeamPull((p, { what, number, repo }) => { const own = window.teams.here()[p]; if (own && (!repo || same(repo, own))) event(p, what, number); });

  const pulls = new Map(); // project -> { at, list }: opened and merged on GitHub, also outside fAIerball
  /** Look there now and then, only while you look at the chat. */
  async function github() {
    const p = window.issuesPanel?.project();
    if (!p || window.issuesPanel.kind() !== 'together' || !teamsOf(window.teams.here()[p]).length || Date.now() - (pulls.get(p)?.at || 0) < 60e3) return;
    const had = pulls.get(p)?.list || [];
    pulls.set(p, { at: Date.now(), list: had });
    const list = await api.teamPulls(p).catch(() => null); // no internet: keep what we had
    if (list) pulls.set(p, { at: Date.now(), list });
    render();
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
        if (!open) continue;
        const it = issueOf(p, g.branch, projStatus(p));
        began(p, projStatus(p) === 'busy' ? it?.number || 0 : it ? null : 0, it?.title);
        work.set(p, { repo, branch: g.branch, files: g.files, claude: projStatus(p), issue: it?.number || null, title: it?.title || '' });
      }
      doing.clear();
      for (const [p, w] of work) doing.set(p, w);
      github();
      for (const t of teams) await api.friends('teamStatus', { id: t.id, projects: [...work].filter(([, w]) => !quiet(t.id) && t.projects.some((r) => same(r, w.repo))).map(([, w]) => ({ ...w, answers: counterTeams.includes(t.id) })) });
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
  const SAYS = { busy: 'Claude is busy', waiting: 'Claude is waiting for an answer', done: 'Claude is done', failed: 'Claude stopped because of an error', live: 'Claude is open' };
  const opened = new Set(); // whose files you unfolded
  /** What someone does now, behind their name. */
  function doingText(w, me) {
    if (!w) return me ? tr('are not working here now') : tr('is not working here now');
    const title = w.issue ? w.title || window.issuesPanel.titleOf(w.issue) : '';
    const what = w.issue ? `#${w.issue}${title ? ' ' + title : ''}` : '';
    if (w.claude === 'busy') return what ? tr(me ? 'are working on {what}…' : 'is working on {what}…', { what }) : tr(me ? 'are busy…' : 'is busy…');
    const says = w.claude === 'waiting' ? tr(me ? "are answering Claude's questions…" : "is answering Claude's questions…") : w.claude ? tr(SAYS[w.claude]) : tr(me ? 'are looking around' : 'is looking around');
    return (w.claude === 'waiting' ? '' : w.claude ? '· ' : '') + says + (what ? ' · ' + what : '');
  }
  /** One line per person; unfold it for the branch and the files. `w`: what they do, if anything. */
  function person(p, m, w, own) {
    const c = make('div', 'tg-card');
    const top = make('span', 'tg-line');
    const text = make('span', 'tg-status');
    text.append(make('b', '', !m.me ? m.username : own ? tr('You') : tr('You, on another computer')), ' ', make('span', 'tg-claude ' + (w?.claude || ''), doingText(w, m.me && own)));
    text.title = text.textContent;
    top.append(make('span', 'avatar' + (w ? ' online' : ''), window.teams.icon(m.icon)), text);
    if (!w) { c.classList.add('idle'); c.append(top); return c; }
    const both = m.me ? [] : clash(p, w);
    const d = make('details');
    const s = make('summary');
    const key = `who ${m.id} ${own ? '' : w.branch}`;
    d.open = opened.has(key);
    d.addEventListener('toggle', () => opened[d.open ? 'add' : 'delete'](key));
    s.append(top);
    d.append(s);
    c.append(d);
    const what = make('div', 'tg-what');
    if (w.issue) {
      const b = make('button', 'tg-issue', tr('Open #{number}', { number: w.issue }));
      b.type = 'button';
      b.addEventListener('click', () => window.issuesPanel.open(w.issue));
      what.append(b);
    }
    what.append(make('span', 'tg-branch', '⎇ ' + (w.branch || '?')));
    what.lastChild.title = w.branch;
    d.append(what);
    if (own && quiet(teamOf(p, w.repo).id)) d.append(make('small', 'muted', tr('The others do not see this: that is off for this team.')));
    if (both.length) c.append(make('div', 'tg-warn', '⚠ ' + (both.length === 1 ? tr('You are both working in this file. Agree on who does what.') : tr('You are both working in {n} files. Agree on who does what.', { n: both.length })) + ' ' + both.slice(0, 3).map((f) => f.split('/').pop()).join(', ') + (both.length > 3 ? ' …' : '')));
    if (w.files.length) d.append(make('small', 'muted', w.files.length === 1 ? tr('{n} changed file', { n: 1 }) : tr('{n} changed files', { n: w.files.length })));
    for (const f of [...both, ...w.files.filter((x) => !both.includes(x))]) {
      const r = make('div', 'tg-file' + (both.includes(f) ? ' both' : ''), f.split('/').pop());
      r.append(make('small', '', f.split('/').slice(0, -1).join('/')));
      r.title = f;
      d.append(r);
    }
    return c;
  }
  /** Everyone in the team: who is busy first, you last. */
  function people(p, repo, t) {
    const box = make('div', 'tg-now');
    const now = t.work.filter((w) => same(w.repo, repo));
    const rows = [];
    for (const m of t.members.filter((x) => x.joined || x.me)) {
      const its = now.filter((w) => w.member === m.id);
      if (m.me) rows.push([3, person(p, m, doing.get(p), true)]);
      its.forEach((w) => rows.push([m.me ? 4 : 1, person(p, m, w, false)]));
      if (!m.me && !its.length) rows.push([2, person(p, m, null, false)]);
    }
    box.append(...rows.sort((a, b) => a[0] - b[0]).map((x) => x[1]));
    if (!t.members.some((m) => !m.me && m.joined)) box.append(make('small', 'muted', tr('You are the only one here. Invite someone with ⚙.')));
    return box;
  }

  async function run(f) {
    if (busy) return;
    busy = true;
    render(true);
    try { await f(); } catch (ex) { flash(ex.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } finally { busy = false; render(true); }
  }
  // ---------- Claudes that talk to each other ----------
  async function hear() {
    const p = window.issuesPanel?.project() || null;
    const repo = p && window.teams.here()[p];
    const [t, c] = teamsOf(repo).length ? await Promise.all([api.friends('teamTalk', { repo }), api.counterInfo(p)]) : [[], { on: false }];
    if (p !== (window.issuesPanel?.project() || null)) return;
    [talk, counter, about] = [t, c, p];
    render();
  }
  const chosen = new Map(); // project -> the team whose chat you see, when it is in more than one
  const teamOf = (p, repo) => { const list = teamsOf(repo); return list.find((t) => t.id === chosen.get(p)) || list[0]; };
  const num = (n) => n.toLocaleString(document.documentElement.lang);
  const time = (at) => { const d = new Date(at); const today = d.toDateString() === new Date().toDateString(); return d.toLocaleString(document.documentElement.lang, { ...(!today && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' }); };
  const clock = (at) => new Date(at).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' });
  function dayOf(at) {
    const ago = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400e3);
    return ago < 1 ? tr('Today') : ago === 1 ? tr('Yesterday') : new Date(at).toLocaleDateString(document.documentElement.lang, { weekday: 'long', day: 'numeric', month: 'long' });
  }
  const nameOf = (x) => (x.claude ? (x.me ? tr('Your Claude') : tr("{name}'s Claude", { name: x.username })) : x.me ? tr('You') : x.username);
  const memberOf = (t, id) => t.members.find((m) => m.id === id);
  const answerTo = (x) => talk.find((y) => y.re === x.id && y.kind === 'answer');
  const taken = (x) => talk.some((y) => y.re === x.id && y.kind === 'taking' && Date.now() - y.at < 10 * 60e3); // later than that: the app was closed

  /** One Claude that asked another something: a line that you can unfold. */
  function consult(t, x) {
    const d = make('details', 'tg-consult');
    d.open = opened.has(x.id);
    d.addEventListener('toggle', () => opened[d.open ? 'add' : 'delete'](x.id));
    const to = memberOf(t, x.to);
    const a = answerTo(x);
    d.append(make('summary', '', `🤝 ${nameOf(x)} → ${to ? (to.me ? tr('Your Claude') : tr("{name}'s Claude", { name: to.username })) : '?'}${a ? (a.ok ? ' ✓' : ' ✕') : ' …'}`), make('div', 'tg-text', '❓ ' + x.text));
    if (a) d.append(rich(a.text), make('small', 'muted', `${time(a.at)}${a.tokens ? ` · ${num(a.tokens)} tokens` : ''}`));
    else d.append(make('small', 'tg-wait', taken(x) ? tr('Claude is looking it up…') : !x.me && !counter.on ? tr('Waits until you turn on answering.') : tr('Waits until fAIerball is open there, and answering is on.')));
    return d;
  }
  /** What a Claude wrote: with lists, code and links. md() leaves no html of others in it. */
  function rich(text) {
    const x = make('div', 'md tg-md');
    x.innerHTML = window.issuesPanel.md(text);
    return x;
  }
  /** What someone wrote, with @claude and the names of members in colour. */
  function plain(t, text) {
    const x = make('div', 'tg-text');
    const names = ['claude', ...t.members.map((m) => m.username)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    for (const part of text.split(new RegExp(`(@(?:${names.join('|')})(?![\\w-]))`, 'gi'))) x.append(part.startsWith('@') ? make('b', 'tg-at', part) : part);
    return x;
  }
  /** The shared Claude: his answer, or that he is thinking. `q`: the message that called him. */
  function shared(p, t, q, a) {
    const b = make('div', 'tg-say claude');
    const top = make('div', 'tg-by');
    top.append(make('span', '', '✨'), make('b', '', 'Claude'), make('small', '', a ? `${clock(a.at)}${a.tokens ? ` · ${num(a.tokens)} tokens` : ''}` : tr('is thinking…')));
    b.append(top);
    if (a) b.append(rich(a.text));
    const its = talk.filter((x) => q && x.re === q.id);
    b.append(...its.filter((x) => x.kind === 'ask').map((x) => consult(t, x)), ...its.map((x) => (x.kind === 'issue' ? issueCard(p, t, x) : x.kind === 'rule' ? ruleCard(t, x) : x.kind === 'plan' ? planCard(p, t, x) : null)).filter(Boolean));
    if (!a && q.me && q.here) {
      const stop = make('button', 'ghost', tr('Stop'));
      stop.type = 'button';
      stop.addEventListener('click', () => { stop.disabled = true; api.counterStop(p); });
      b.append(stop);
    }
    return b;
  }
  // What happened, said of someone else, and of you
  const EVENTS = {
    start: ['🔥', '{name} picked up {what}', 'You picked up {what}'], pr: ['🔀', '{name} opened {what}', 'You opened {what}'],
    merged: ['🎉', '{name} merged {what}', 'You merged {what}'], task: ['🚀', '{name} started on: {what}', 'You started on: {what}'],
    landed: ['🎉', '{what} by {name} was merged', 'Your {what} was merged'], // seen on GitHub, which doesn't tell who pressed the button
  };
  /** A card in the chat; a click opens the issue or pull request here. */
  function eventCard(x) {
    const [icon, theirs, yours] = EVENTS[x.text];
    const b = make(x.number ? 'button' : 'div', 'tg-event ' + x.text);
    const line = make('span', 'tg-happened');
    const [before, after] = tr(x.me ? yours : theirs, { name: x.username, what: '\n' }).split('\n');
    line.append(before, make('span', x.number ? 'tg-link' : '', [x.number && (x.text === 'pr' ? 'PR #' : '#') + x.number, x.title].filter(Boolean).join(' ')), after);
    b.append(make('span', '', icon), line, make('small', '', clock(x.at)));
    if (x.number) { b.type = 'button'; b.addEventListener('click', () => window.issuesPanel.open(x.number)); }
    return b;
  }
  const button = (text, cls, f) => { const b = make('button', cls, text); b.type = 'button'; b.disabled = busy; b.addEventListener('click', f); return b; };

  /** Something to remember, until someone pins it. */
  function ruleCard(t, x) {
    const c = make('div', 'tg-new');
    c.append(make('div', 'tg-text', '📌 ' + x.text));
    const list = t.rules[x.repo.toLowerCase()] || [];
    if (list.some((y) => same(y.text, x.text))) c.append(make('small', 'muted', tr('✓ Pinned: every Claude in this project knows it')));
    else {
      const box = make('div', 'tg-do');
      box.append(button(tr('Pin'), 'primary', () => pin(t, x.repo, x.text)));
      c.append(box);
    }
    return c;
  }
  const pin = (t, repo, text) => run(async () => {
    const a = await api.friends('teamRule', { id: t.id, repo, add: text });
    if (!a.ok) throw new Error(window.teams.problem(a));
    if (ruleInput.value.trim() === text) ruleInput.value = '';
  });
  const ruleForm = make('form', 'row-input');
  const ruleInput = make('input');
  const ruleAdd = make('button', '', '+');
  ruleInput.maxLength = 300;
  ruleForm.append(ruleInput, ruleAdd);
  ruleForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = window.issuesPanel.project();
    const repo = window.teams.here()[p];
    const t = teamOf(p, repo);
    if (t && ruleInput.value.trim().length > 2) pin(t, repo, ruleInput.value.trim());
  });
  function rules(t, repo) {
    const list = t.rules[repo.toLowerCase()] || [];
    const d = make('details', 'tg-rules');
    d.open = opened.has('rules');
    d.addEventListener('toggle', () => opened[d.open ? 'add' : 'delete']('rules'));
    d.append(make('summary', '', '📌 ' + (list.length === 1 ? tr('1 agreement') : tr('{n} agreements', { n: list.length }))));
    for (const x of list) {
      const l = make('div', 'tg-rule');
      const b = button('✕', 'ghost', () => run(async () => { const a = await api.friends('teamRule', { id: t.id, repo, remove: x.id }); if (!a.ok) throw new Error(window.teams.problem(a)); }));
      b.title = tr('Remove');
      b.setAttribute('aria-label', b.title);
      l.append(make('span', '', x.text), b);
      d.append(l);
    }
    ruleInput.placeholder = tr('Every Claude in this project follows it…');
    ruleInput.setAttribute('aria-label', tr('New agreement'));
    ruleAdd.title = tr('Pin');
    ruleAdd.disabled = busy;
    d.append(ruleForm);
    return d;
  }

  /** An idea, divided: everyone agrees, and then starts their own Claude. */
  function planCard(p, t, x) {
    const c = make('div', 'tg-new');
    let tasks = [];
    try { tasks = JSON.parse(x.text).filter((y) => y && memberOf(t, y.to)); } catch {}
    c.append(make('b', '', '🧩 ' + x.title));
    const people = [...new Set(tasks.map((y) => y.to))];
    const vote = (id) => talk.findLast((y) => y.kind === 'agree' && y.re === x.id && y.member === id);
    const started = (id) => talk.some((y) => y.kind === 'event' && y.text === 'task' && y.re === x.id && y.member === id);
    const me = t.members.find((m) => m.me).id;
    for (const id of people) {
      const m = memberOf(t, id);
      const v = vote(id);
      c.append(make('div', 'tg-part', `${started(id) ? '🚀' : v ? (v.ok ? '✅' : '✋') : '⏳'} ${m.me ? tr('You') : m.username}`));
      for (const y of tasks.filter((z) => z.to === id)) {
        const d = make('details');
        const key = x.id + y.title;
        d.open = opened.has(key);
        d.addEventListener('toggle', () => opened[d.open ? 'add' : 'delete'](key));
        d.append(make('summary', '', String(y.title)), rich(String(y.task)));
        c.append(d);
      }
    }
    const box = make('div', 'tg-do');
    const agree = (ok) => run(async () => { const a = await api.friends('teamSay', { id: t.id, repo: x.repo, kind: 'agree', re: x.id, ok, text: '' }); if (!a.ok) throw new Error(window.teams.problem(a)); await hear(); });
    const all = people.length > 0 && people.every((id) => vote(id)?.ok);
    if (people.includes(me) && !started(me)) {
      if (all) box.append(button('▶ ' + tr('Start my part'), 'primary', () => run(async () => {
        const own = tasks.filter((y) => y.to === me);
        const rest = tasks.filter((y) => y.to !== me).map((y) => `${memberOf(t, y.to).username}: ${y.title}`).join('; ');
        const text = tr('Our team divided "{title}". Everyone agreed. This is my part: {part} The others do: {rest}. Make a new branch for it from the latest main branch, stay out of the files of the others, and use ask_teammate when you need to know something about their part. Open a pull request when it is done.', { title: x.title, part: own.map((y) => `${y.title}. ${y.task}`).join(' '), rest: rest || '-' });
        await window.issuesPanel.toClaude(p, text.replace(/\s*\n\s*/g, ' '));
        await api.friends('teamSay', { id: t.id, repo: x.repo, kind: 'event', text: 'task', title: own.map((y) => y.title).join(', ').slice(0, 200), re: x.id, claude: true });
        await hear();
      })));
      else if (!vote(me)?.ok) {
        box.append(button(tr('Agreed'), 'primary', () => agree(true)));
        if (!vote(me)) box.append(button(tr('Rather not'), 'ghost', () => agree(false)));
      } else box.append(button(tr('Withdraw'), 'ghost', () => agree(false)));
    }
    if (box.children.length) c.append(box);
    if (!all) c.append(make('small', 'muted', people.some((id) => vote(id) && !vote(id).ok) ? tr('Not everyone agrees. Say what should change, and @claude makes a new plan.') : tr('Waits for: {names}', { names: people.filter((id) => !vote(id)?.ok).map((id) => (id === me ? tr('you') : memberOf(t, id).username)).join(', ') })));
    return c;
  }

  /** An issue that Claude wrote: one click puts it on GitHub. */
  function issueCard(p, t, x) {
    const c = make('div', 'tg-new');
    const about = talk.filter((y) => y.re === x.id);
    const made = about.find((y) => y.kind === 'made' && y.ok);
    const failed = about.findLast((y) => y.kind === 'made')?.n || 0;
    const going = about.some((y) => y.kind === 'taking' && y.n > failed && Date.now() - y.at < 60e3);
    const no = about.some((y) => y.kind === 'reply');
    const d = make('details');
    d.open = opened.has(x.id);
    d.addEventListener('toggle', () => opened[d.open ? 'add' : 'delete'](x.id));
    d.append(make('summary', '', '📋 ' + (made ? `#${made.number} ` : '') + x.title), rich(x.text));
    c.append(d);
    const box = make('div', 'tg-do');
    const add = (text, cls, f) => { const b = make('button', cls, text); b.type = 'button'; b.disabled = busy; b.addEventListener('click', f); box.append(b); };
    const create = (pick) => run(async () => {
      const it = await api.counterIssue(p, t.id, x.id);
      await hear();
      if (!it) { flash(tr('Someone else was just ahead of you.')); return; }
      flash(tr('Issue #{number} is on GitHub ✓', { number: it.number }));
      window.issuesPanel.refresh();
      if (pick) await window.issuesPanel.pickUp({ ...it, isPR: false }, await pictureFile(t, x));
    });
    if (made) {
      c.append(make('small', 'muted', made.me ? tr('✓ Created by you') : tr('✓ Created by {name}', { name: made.username })));
      add(tr('Open'), 'ghost', () => window.issuesPanel.open(made.number));
      const repo = window.teams.here()[p];
      if (!others(repo).some((w) => w.issue === made.number)) add('▶ ' + tr('Pick up with Claude'), 'ghost', async () => window.issuesPanel.pickUp({ number: made.number, title: x.title, url: `https://github.com/${repo}/issues/${made.number}`, isPR: false }, await pictureFile(t, x)));
    } else if (going) c.append(make('small', 'tg-wait', tr('Being created…')));
    else if (no) c.append(make('small', 'muted', tr('Not needed')));
    else {
      add(tr('Create issue'), 'primary', () => create(false));
      add(tr('Create and pick up'), '', () => create(true));
      add('✕', 'ghost', () => run(async () => { await api.friends('teamSay', { id: t.id, repo: x.repo, kind: 'reply', re: x.id, ok: false, text: tr('Not needed') }); await hear(); }));
      box.lastChild.title = tr('Not needed');
      box.lastChild.setAttribute('aria-label', box.lastChild.title);
    }
    if (box.children.length) c.append(box);
    return c;
  }
  // ---------- Pictures ----------
  const pictures = new Map(); // post -> its address on this page
  function picture(t, x) {
    if (x.photo.gone) return make('small', 'muted', tr('📷 This photo is no longer available'));
    const b = make('button', 'tg-pic');
    b.type = 'button';
    b.title = tr('Enlarge');
    b.setAttribute('aria-label', b.title);
    b.style.aspectRatio = Math.min(2.5, Math.max(0.6, x.photo.w / x.photo.h));
    b.style.width = Math.max(120, Math.min(280, x.photo.w)) + 'px';
    const img = make('img');
    img.alt = x.text || tr('Photo');
    if (!pictures.has(x.id)) {
      const found = api.friends('teamPhoto', { id: t.id, post: x.id }).then((p) => (p ? URL.createObjectURL(new Blob([p.bytes], { type: p.type })) : null));
      pictures.set(x.id, found);
      found.then((src) => { if (!src) pictures.delete(x.id); }, () => pictures.delete(x.id)); // later again
    }
    const src = pictures.get(x.id);
    Promise.resolve(src).then((s) => { if (s) { img.src = s; pictures.set(x.id, s); } }, () => {});
    if (typeof src === 'string') img.src = src;
    b.append(img);
    b.addEventListener('click', () => { if (img.src) window.enlargePhoto(img.src); });
    return b;
  }
  /** The picture that a post is about, as a file for your own Claude, or null. */
  async function pictureFile(t, x) {
    const post = x.photo ? x : talk.find((y) => y.id === x.pic && y.photo);
    return post ? api.teamPicture(t.id, post.id) : null;
  }
  /** Under a picture: what you can do with it. */
  function pictureDo(p, t, x) {
    const box = make('div', 'tg-do');
    box.append(button(tr('✨ Make an issue'), 'ghost', () => run(async () => {
      const r = await api.counterChat(p, t.id, tr('@claude make an issue of this picture'), { pic: x.id });
      if (!r.ok) throw new Error(window.teams.problem(r));
      low = true;
      await hear();
    })), button('▶ ' + tr('Give to Claude'), 'ghost', () => run(async () => {
      const file = await pictureFile(t, x);
      if (!file) throw new Error(tr('📷 This photo is no longer available'));
      await window.issuesPanel.toClaude(p, (x.text || tr('Look at this picture.')).replace(/\s*\n\s*/g, ' '), false, file);
      flash(tr('It is ready in Claude. Read it, and press Enter to send it.'));
    })));
    return box;
  }

  function said(p, repo, t, x) {
    if (x.kind === 'ask') return consult(t, x);
    const m = memberOf(t, x.member);
    const b = make('div', 'tg-say' + (x.me ? ' own' : ''));
    const top = make('div', 'tg-by');
    const to = x.to && memberOf(t, x.to);
    top.append(make('span', '', x.claude ? '✳' : window.teams.icon(m?.icon)), make('b', '', nameOf(x) + (to ? ' → ' + (to.me ? tr('you') : to.username) : '')), make('small', '', ({ tell: '📣 ', request: '💡 ', reply: '↩ ' }[x.kind] || '') + clock(x.at)));
    b.append(top);
    if (x.photo) b.append(picture(t, x));
    if (x.text) b.append(x.claude ? rich(x.text) : plain(t, x.text));
    if (x.photo && !x.photo.gone && x.kind === 'chat') b.append(pictureDo(p, t, x));
    if (x.kind === 'request' && to?.me && (!x.me || x.re) && !talk.some((y) => y.re === x.id && y.kind === 'reply')) {
      const box = make('div', 'tg-do');
      const reply = (ok, text) => run(async () => { const a = await api.friends('teamSay', { id: x.team, repo, kind: 'reply', re: x.id, to: x.member, ok, text }); if (!a.ok) throw new Error(window.teams.problem(a)); await hear(); });
      const yes = make('button', 'primary', tr('Give to Claude'));
      const no = make('button', 'ghost', tr('No thanks'));
      yes.type = no.type = 'button';
      yes.disabled = no.disabled = busy;
      yes.addEventListener('click', async () => {
        await reply(true, tr('I am on it 👍'));
        await window.issuesPanel.toClaude(p, (x.me ? tr('Claude proposes this in the chat of our team. Look at it critically first, and tell me your plan before you change anything:') : tr('{name} proposes this for our project. Look at it critically first, and tell me your plan before you change anything:', { name: x.username })) + ' ' + x.text.replace(/\s*\n\s*/g, ' '), false, await pictureFile(t, x));
        flash(tr('It is ready in Claude. Read it, and press Enter to send it.'));
      });
      no.addEventListener('click', () => reply(false, tr('Not now.')));
      box.append(yes, no);
      b.append(box);
    }
    return b;
  }
  function chat(p, repo, t) {
    const box = make('div', 'tg-talk');
    const list = talk.filter((x) => x.team === t.id);
    const byId = new Map(list.map((x) => [x.id, x]));
    const parts = []; // [when, element]
    const add = (x, e) => parts.push([x.at, e]);
    const known = new Set(list.filter((x) => x.kind === 'event' && x.number).map((x) => `${x.text} ${x.number}`));
    for (const x of pulls.get(p)?.list || []) if (!known.has(`${x.what} ${x.number}`)) add(x, eventCard({ ...x, text: x.what === 'merged' ? 'landed' : x.what }));
    for (const x of list) {
      const q = byId.get(x.re);
      if (x.kind === 'event') { if (Object.hasOwn(EVENTS, x.text)) add(x, eventCard(x)); continue; }
      if (['taking', 'issue', 'made', 'rule', 'plan', 'agree'].includes(x.kind) || q?.kind === 'issue' || (q && q.kind === 'ask') || (x.kind === 'ask' && q)) continue; // shown with what it belongs to
      if (x.kind === 'answer') { if (!x.to) add(x, shared(p, t, q, x)); continue; }
      add(x, said(p, repo, t, x));
    }
    parts.sort((a, b) => a[0] - b[0]);
    const shownNow = [];
    let day = '';
    for (const [at, e] of parts.slice(-80)) {
      if (dayOf(at) !== day) { day = dayOf(at); shownNow.push(make('div', 'tg-day', day)); }
      shownNow.push(e);
    }
    for (const q of list) if (q.kind === 'chat' && taken(q) && !answerTo(q)) shownNow.push(shared(p, t, q));
    if (!shownNow.length) {
      const hello = make('div', 'tg-hello');
      hello.append(make('b', '', tr('Here you see what happens in this project')), make('span', '', tr('Who picks something up, opens a pull request or merges one. You can also type something for {team}. Call Claude with @claude: he sees who works on what, and can ask everyone\'s Claude.', { team: t.name })));
      for (const text of [tr('@claude who is on which branch now?'), tr('@claude what did I miss today?'), tr('@claude divide this over us: ')]) {
        const b = make('button', 'ghost', text);
        b.type = 'button';
        b.addEventListener('click', () => { input.value = text; input.focus(); });
        hello.append(b);
      }
      shownNow.push(hello);
    }
    box.append(...shownNow);
    return box;
  }

  const form = make('form', 'tg-ask');
  const input = make('textarea');
  const at = make('button', 'ghost', '✨');
  const send = make('button', 'primary', '➤');
  const drafts = new Map(); // project and team -> what you were typing
  let draft = '';
  input.rows = 1;
  input.maxLength = 4000;
  at.type = 'button';
  form.append(at, input, send);
  // A picture that goes with the next message: pasted or dropped
  let photo = null; // { bytes, w, h, src, draft }
  const photoStrip = make('div', 'tg-strip');
  const stripImg = make('img');
  const stripX = make('button', 'ghost', '✕');
  stripX.type = 'button';
  photoStrip.hidden = true;
  stripImg.alt = '';
  photoStrip.append(stripImg, stripX);
  function setPhoto(next) {
    if (photo) URL.revokeObjectURL(photo.src);
    photo = next;
    photoStrip.hidden = !next;
    if (next) stripImg.src = next.src; else stripImg.removeAttribute('src');
  }
  stripX.addEventListener('click', () => { setPhoto(null); input.focus(); });
  async function attach(file) {
    const d = draft;
    try {
      const s = await window.shrinkPhoto(file);
      if (d === draft) { setPhoto({ bytes: s.bytes, w: s.w, h: s.h, src: URL.createObjectURL(s.blob) }); input.focus(); }
    } catch { flash(tr('This file is not a photo that can be sent.')); }
  }
  const imageOf = (files) => [...(files || [])].find((f) => f.type.startsWith('image/'));
  form.addEventListener('paste', (e) => { const f = imageOf(e.clipboardData?.files); if (f) { e.preventDefault(); attach(f); } });
  el.addEventListener('dragover', (e) => { if (draft && e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  el.addEventListener('drop', (e) => { if (!draft || !e.dataTransfer?.files.length) return; e.preventDefault(); e.stopPropagation(); attach(imageOf(e.dataTransfer.files) || e.dataTransfer.files[0]); });
  at.addEventListener('click', () => { if (!/@claude\b/i.test(input.value)) input.value = '@claude ' + input.value; input.focus(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    const p = window.issuesPanel.project();
    const t = teamOf(p, window.teams.here()[p]);
    const pic = photo;
    if ((!text && !pic) || !t || busy) return;
    run(async () => {
      const r = await api.counterChat(p, t.id, text, pic ? { photo: { bytes: pic.bytes, w: pic.w, h: pic.h } } : {});
      if (!r.ok) throw new Error(window.teams.problem(r));
      if (input.value.trim() === text) input.value = '';
      if (photo === pic) setPhoto(null);
      drafts.delete(`${p} ${t.id}`);
      low = true;
      await hear();
    });
  });
  el.addEventListener('click', (e) => {
    const a = e.target.closest('.tg-md a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.href) api.openExternal(a.dataset.href);
    else if (a.dataset.issue) window.issuesPanel.open(+a.dataset.issue);
  });
  let low = true; // the chat is scrolled to the end

  /** What others said since you last looked. */
  const seenKey = (t, repo) => `${t.id} ${repo.toLowerCase()}`;
  function unread(repo) {
    const seen = stored('talkSeen', {});
    return teamsOf(repo).reduce((n, t) => n + (t.news[repo.toLowerCase()] || []).filter((x) => x > (seen[seenKey(t, repo)] || 0)).length, 0);
  }
  function read(t, repo) {
    const last = talk.filter((x) => x.team === t.id).at(-1)?.n || 0;
    const seen = stored('talkSeen', {});
    if (last <= (seen[seenKey(t, repo)] || 0)) return;
    seen[seenKey(t, repo)] = last;
    localStorage.setItem('talkSeen', JSON.stringify(seen));
    window.teams.marks();
    window.kitchen.render();
  }

  function share(p, repo) {
    const f = make('form', 'row-input');
    const s = make('select');
    s.setAttribute('aria-label', tr('Share with…'));
    s.append(new Option(tr('Share with…'), ''));
    const group = (label, list) => { if (!list.length) return; const g = make('optgroup'); g.label = label; g.append(...list); s.append(g); };
    group(tr('Teams'), window.teams.all().filter((t) => !t.loose && !t.locked).map((t) => new Option(t.name, 'team ' + t.id)));
    group(tr('Friends'), window.teams.friends().map((x) => new Option(x.username, 'friend ' + x.id)));
    if (s.options.length === 1) return null;
    const b = make('button', 'primary', tr('Share'));
    b.disabled = busy;
    f.append(s, b);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const [kind, id] = s.value.split(' ');
      if (!id) { s.focus(); return; }
      run(async () => {
        let r;
        if (kind === 'team') r = await api.friends('teamShare', { id, repo });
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
    const team = teamOf(p, repo);
    const open = window.issuesPanel?.kind() === 'together';
    if (open && team && about === p && document.hasFocus()) read(team, repo);
    const all = others(repo);
    const news = unread(repo);
    cnt.textContent = news ? `💬 ${news}` : all.length || '';
    cnt.classList.toggle('warn', news > 0 || all.some((w) => !w.me && clash(p, w).length));
    if (!open) return;
    const old = counter.on && about === p ? tabsOf(p).filter((t) => isClaude(t) && !t.dead && !t.lazy && !counter.tabs.includes(t.id)) : [];
    const waits = talk.some((x) => taken(x) && !answerTo(x)); // so that "thinking" ends, also when no answer comes
    const key = JSON.stringify([p, repo, team, doing.get(p), pulls.get(p)?.list, mine.get(p), busy, document.documentElement.lang, window.teams.all().map((t) => [t.id, t.name]), window.teams.friends().map((x) => x.id), window.teams.on(), about === p && [talk, counter], old.length, waits, new Date().toDateString()]);
    if ((key === shown || el.contains(document.activeElement?.closest?.('select'))) && !force) return;
    shown = key;
    const box = el.querySelector('.tg-talk');
    if (box) low = low || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    const was = box?.scrollTop || 0;
    const field = [input, ruleInput].find((x) => x === document.activeElement);
    const typing = field && [field.selectionStart, field.selectionEnd];
    const d = team ? `${p} ${team.id}` : '';
    if (d !== draft) { if (draft) drafts.set(draft, input.value); input.value = drafts.get(d) || ''; draft = d; low = true; setPhoto(null); }
    const parts = [];
    const note = (text) => parts.push(make('p', 'muted', text));
    if (!p) note(tr('Select a project to see who else works on it.'));
    else if (!window.teams.on()) note(tr('Log in to work together with others.'));
    else if (!repo) note(tr('Only projects on GitHub can be shared.'));
    else if (!team) {
      note(tr('This project is only yours. Share it, and you see live who works on what.'));
      const s = share(p, repo);
      if (s) parts.push(s); else note(tr('You can share with friends and teams. Click your name to add them.'));
    } else {
      const head = make('div', 'tg-head');
      const list = teamsOf(repo);
      if (list.length > 1) {
        const s = make('select');
        s.setAttribute('aria-label', tr('Team'));
        s.append(...list.map((t) => new Option(t.loose ? '🤝 ' + t.members.filter((m) => !m.me).map((m) => m.username).join(', ') : t.name, t.id, false, t === team)));
        s.addEventListener('change', () => { chosen.set(p, s.value); s.blur(); render(true); });
        head.append(s);
      } else head.append(make('b', '', team.loose ? team.members.filter((m) => !m.me).map((m) => m.username).join(', ') || team.name : team.name));
      const gear = make('button', 'ghost', '⚙');
      gear.type = 'button';
      gear.title = tr('People and settings of this team');
      gear.setAttribute('aria-label', gear.title);
      gear.addEventListener('click', () => window.teams.open(team.id));
      head.append(gear);
      parts.push(head, people(p, repo, team), rules(team, repo), chat(p, repo, team));
      if (old.length) {
        const line = make('div', 'tg-person');
        const b = make('button', 'primary', tr('Restart'));
        b.type = 'button';
        b.disabled = busy;
        b.addEventListener('click', () => run(async () => { for (const t of old) await restartClaude(t); await hear(); }));
        line.append(make('span', '', '↻'), make('span', '', tr('Restart your Claude once, so he can ask questions too. The conversation stays.')), b);
        parts.push(line);
      }
      input.placeholder = tr('Message to {team}, or @claude…', { team: team.loose ? tr('your friend') : team.name });
      input.setAttribute('aria-label', input.placeholder);
      at.title = tr('Call Claude: he sees who works on what, and can ask everyone\'s Claude. That uses your tokens.');
      at.setAttribute('aria-label', at.title);
      send.title = tr('Send (Enter)');
      send.setAttribute('aria-label', send.title);
      send.disabled = busy;
      parts.push(photoStrip, form);
      if (counter.answers) parts.push(make('small', 'muted tg-used', tr('Today your Claude answered {n} of at most {max} questions of others, {tokens} tokens.', { n: counter.answers, max: counter.max, tokens: num(counter.tokens) })));
    }
    el.replaceChildren(...parts);
    const next = el.querySelector('.tg-talk');
    if (next) {
      next.scrollTop = low ? next.scrollHeight : was;
      next.addEventListener('scroll', () => { low = next.scrollHeight - next.scrollTop - next.clientHeight < 40; });
    }
    if (typing) { field.focus({ preventScroll: true }); field.setSelectionRange(...typing); }
  }

  document.addEventListener('teamschange', () => { warn(); render(); bar(); hear(); window.kitchen.render(); window.issuesPanel?.redraw(); });
  document.addEventListener('ctxchange', () => setTimeout(() => { render(); bar(); hear(); if (window.issuesPanel?.kind() === 'together') look(); }, 300));
  document.addEventListener('claudedone', look);
  document.addEventListener('langchange', () => { render(true); bar(); });
  setInterval(look, LOOK);
  window.together = {
    picked, render: () => { render(true); fadeIn(el, 'none'); look(); hear(); }, focus: () => (el.contains(input) ? input : el).focus(),
    /** Who works on this issue? */
    who: (repo, number) => [...new Set(others(repo).filter((w) => w.issue === number && !w.me).map((w) => `${sign(w)} ${w.username} ⎇ ${w.branch || '?'}`))],
    bar, unread, event, open: (p) => open(p), teamPrefs, setTeamPrefs, texts: () => [TELL(), CONSULT()],
  };
  api.onCounterNote((text, repo) => {
    const p = window.issuesPanel?.project();
    if (!(window.issuesPanel?.kind() === 'together' && p && same(window.teams.here()[p] || '', repo))) flash(text); // you are looking at it
    hear();
  });
  window.addEventListener('focus', () => render());
  /** The chat of this project. */
  function open(p) {
    setFocus('tree'); // the panel follows what is selected there
    window.teams.reveal(p);
    window.issuesPanel.show();
    window.issuesPanel.follow(p);
    window.issuesPanel.switchKind('together');
  }
  api.onCounterOpen((repo) => {
    const p = Object.keys(window.teams.here()).find((d) => same(window.teams.here()[d], repo));
    if (p) open(p);
  });
  setTimeout(look, 1500);
})();
