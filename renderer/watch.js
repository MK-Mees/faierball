/* global $, tr, api, flash */
// Watching along with the Claude of a teammate (lib/watch.js): the bar for who is being watched, and what you see when you watch.
(() => {
  const bar = $('#watch-bar');
  let st = { watchers: [], watching: [] };
  let view = null; // { sid, username, repo, team, member, state, feed }: what we watch, or watched last
  const MAX = 400; // on screen
  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const button = (text, cls, f) => { const b = make('button', cls, text); b.type = 'button'; b.addEventListener('click', f); return b; };
  const nameOf = (repo) => repo.split('/')[1];
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  // ---------- You are watched ----------
  let drawn = '';
  function drawBar() {
    const key = JSON.stringify([st.watchers, document.documentElement.lang]);
    if (key === drawn) return;
    drawn = key;
    bar.hidden = !st.watchers.length;
    bar.replaceChildren(...st.watchers.map((w) => {
      const line = make('div', 'watch-line' + (w.on ? ' on' : ''));
      const text = make('span', 'watch-text');
      if (w.on) {
        text.append(make('b', '', tr('👁 {name} is watching along', { name: w.username })), ` · ${nameOf(w.repo)}`);
        line.append(text, button(tr('Stop'), 'primary', () => api.watch('stop', { sid: w.sid })));
      } else {
        text.append(make('b', '', tr('👁 {name} wants to watch along with your Claude in {project}', { name: w.username, project: nameOf(w.repo) })),
          make('small', '', tr('From now on they see what you ask, what Claude says, his commands and the lines he changes. Not the output of commands, and nothing from before. Be careful with passwords in your messages. They can\'t type along, and you can stop at any moment.')));
        line.append(text, button(tr('Allow'), 'primary', () => api.watch('answer', { sid: w.sid, yes: true })), button(tr('No'), 'ghost', () => api.watch('answer', { sid: w.sid, yes: false })));
      }
      return line;
    }));
  }

  // ---------- You watch ----------
  const rows = new Map(); // tool call -> its row
  const START = { run: '$', edit: '✎' };
  function row(x) {
    if (x.k === 'ok' || x.k === 'bad') { const r = rows.get(x.id); if (r) { r.classList.add(x.k); r.querySelector('.w-mark').textContent = x.k === 'ok' ? '✓' : '✗'; } return null; }
    const r = make('div', 'w-row w-' + x.k);
    if (x.agent) r.append(make('small', 'w-agent', '🍤 ' + x.agent));
    if (x.k === 'you') r.append(make('b', '', view.username), make('div', 'w-text', x.text));
    else if (x.k === 'say') r.append(make('b', '', '✳ Claude'), make('div', 'w-text', x.text));
    else if (x.k === 'ask') r.append(make('b', '', tr('✋ Claude asks {name}', { name: view.username })), make('div', 'w-text', x.text));
    else if (x.k === 'wait') r.append(tr('✋ Claude waits for {name}', { name: view.username }));
    else if (x.k === 'done') r.append(tr('✓ Claude is ready'));
    else if (x.k === 'failed') r.append(tr('✗ Something went wrong with Claude'));
    else if (x.k === 'gap') r.append(tr('… you missed something here'));
    else {
      const top = make('div', 'w-top');
      top.append(make('span', 'w-icon', START[x.k] || x.icon || '⚙'), make('span', 'w-what', x.k === 'edit' ? x.file.split('/').pop() : x.text), make('span', 'w-mark', '…'));
      top.title = x.file || x.text || '';
      r.append(top);
      if (x.note) r.append(make('small', 'muted', x.note));
      if (x.hidden) r.append(make('small', 'muted', tr('Not shown: this file is outside the project or can hold secrets.')));
      if (x.lines?.length) {
        const d = make('div', 'w-diff');
        d.append(...x.lines.map((l) => make('div', l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '', l)));
        r.append(d);
      }
      if (x.more) r.append(make('small', 'muted', tr('and {n} more lines', { n: x.more })));
      if (x.id) rows.set(x.id, r);
    }
    return r;
  }
  const low = (f) => f.scrollHeight - f.scrollTop - f.clientHeight < 60;
  function add(items) {
    const f = view.feed;
    const follow = low(f);
    f.querySelector('.w-empty')?.remove();
    f.append(...items.map(row).filter(Boolean));
    while (f.children.length > MAX) f.firstChild.remove();
    if (follow) f.scrollTop = f.scrollHeight;
  }
  const WHY = {
    no: () => tr('{name} would rather not have you watch now.', { name: view.username }), silent: () => tr('{name} did not answer.', { name: view.username }),
    lost: () => tr('The connection with {name} is gone.', { name: view.username }), ended: () => tr('{name} stopped sharing.', { name: view.username }), stopped: () => tr('You stopped watching.'),
  };
  async function ask(t, w) {
    rows.clear();
    view = { username: w.username, repo: w.repo, team: t.id, member: w.member, state: 'asking', feed: make('div', 'w-feed') };
    view.feed.tabIndex = 0;
    const r = await api.watch('ask', { team: t.id, member: w.member, key: w.key, username: w.username, repo: w.repo });
    if (r.ok) { if (view) view.sid = r.sid; } else {
      view = null;
      flash(r.reason === 'gone' ? tr('Watching along does not work now. Do you both have the newest version, and are you online?') : window.teams.problem(r));
    }
    window.together.redraw();
  }
  const close = () => { if (view?.sid) api.watch('stop', { sid: view.sid }); view = null; window.together.redraw(); };

  api.onWatch((s) => {
    st = s;
    const x = view && s.watching.find((y) => y.sid === view.sid || (!view.sid && y.team === view.team && y.member === view.member));
    if (x) {
      view.sid = x.sid;
      if (x.state === 'on' && view.state !== 'on') view.feed.append(make('div', 'w-empty muted', tr('You are watching along. As soon as Claude does something, you see it here.')));
      view.state = x.state;
    }
    drawBar();
    window.together.redraw();
  });
  api.onWatchItems((sid, items) => { if (view?.sid === sid) add(items); });
  api.onWatchEnd((x) => {
    if (view?.sid !== x.sid) return;
    if (view.state === 'asking' && x.why !== 'stopped') { flash(WHY[x.why]()); view = null; } else view.state = x.why;
    window.together.redraw();
  });
  document.addEventListener('langchange', drawBar);
  api.watch('state').then((s) => { st = s; drawBar(); });

  window.watching = {
    /** The button on someone's card, or null. */
    button(t, w) {
      if (w.me || !w.watch || !w.claude) return null;
      if (view?.state === 'asking' && view.member === w.member) {
        const b = button(tr('👁 Asked, waiting for a yes… ✕'), 'ghost tg-watch', close);
        b.title = tr('Withdraw');
        return b;
      }
      const b = button(tr('👁 Watch along'), 'ghost tg-watch', () => ask(t, w));
      b.title = tr('See live what this Claude does. {name} has to say yes first.', { name: w.username });
      return b;
    },
    /** What you watch in this project, instead of the chat; or null. */
    parts(repo) {
      if (!view || view.state === 'asking' || !same(view.repo, repo)) return null;
      const top = make('div', 'watch-top');
      const on = view.state === 'on';
      top.append(make('b', '', '👁 ' + view.username), make('span', on ? 'w-live' : 'muted', on ? tr('live') : WHY[view.state]?.() || ''), button(on ? tr('Stop') : tr('Close'), on ? 'primary' : '', close));
      return [top, view.feed];
    },
    key: () => (view ? `${view.sid} ${view.state}` : ''),
  };
})();
