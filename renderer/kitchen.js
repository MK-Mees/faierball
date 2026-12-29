/* global $, tr, api, tabs, tabById, activeTab, rootNodes, treeEl, projOrder, projStatus, renderTree, isClaude, markHtml, shownTabs, activateTab, setFocus, settingsOpen, closeSettings, flash */
// The kitchen: every project on the left as a block with its own colored ball in the pan, showing what Claude and its agents do there.
// Who needs you comes first; a click (or F4) takes you there. The events come from lib/activity.js.
// The blocks are the project rows of the tree (renderTree in renderer.js); "Files" folds out the folders.
(() => {
  const ORDER = ['waiting', 'failed', 'done', 'busy', ''];
  const NEEDS_YOU = ['waiting', 'failed', 'done'];
  const MAX_SUBS = 4;
  const LINGER = 2500; // a finished tool stays this long, so quick ones can be read
  const cards = new Map(); // project path -> element

  const worker = () => ({ tools: new Map(), last: null, doneAt: 0 });
  /** What we know of a session. Goes with the process: startPty() clears t.cook. */
  const cookOf = (t) => (t.cook ||= { ...worker(), subs: new Map(), orders: [], prompt: '', said: '', answered: false, ask: null });

  function startTool(w, a) { w.tools.set(a.id, a); w.last = a; w.doneAt = 0; }
  function endTool(w, id) {
    const a = w.tools.get(id);
    if (!a) return;
    w.tools.delete(id);
    w.last = a;
    w.doneAt = Date.now();
  }
  /** The newest tool still running, or one that has only just finished. */
  function doing(w) {
    const running = [...w.tools.values()].filter((a) => !a.spawns).pop();
    if (running) return running;
    return w.last && !w.last.spawns && w.doneAt && Date.now() - w.doneAt < LINGER ? w.last : null;
  }

  function addSub(c, id, type) {
    // The start of a subagent doesn't say what it is for; the tool call just before it does.
    const i = c.orders.findIndex((o) => o.type === type);
    const [order] = i >= 0 ? c.orders.splice(i, 1) : [];
    const sub = { ...worker(), type, name: order?.name || '' };
    c.subs.set(id, sub);
    return sub;
  }

  function onActivity(id, a) {
    const t = tabById.get(id);
    if (!t || t.dead) return;
    const c = cookOf(t);
    switch (a.kind) {
      case 'prompt':
        c.tools.clear(); c.last = null; c.orders = []; c.ask = null;
        c.answered = false;
        if (a.text) c.prompt = a.text;
        break;
      case 'tool':
        if (a.spawns) c.orders.push({ type: a.spawns, name: a.text });
        startTool(a.agent ? c.subs.get(a.agent) || addSub(c, a.agent, a.type) : c, a);
        break;
      case 'tool-done': {
        const w = a.agent ? c.subs.get(a.agent) : c;
        if (w) endTool(w, a.id);
        c.ask = null;
        break;
      }
      case 'ask': c.ask = a; break;
      case 'agent': if (!c.subs.has(a.agent)) addSub(c, a.agent, a.type); break;
      case 'agent-done': c.subs.delete(a.agent); break;
      case 'stop':
        c.tools.clear(); c.last = null; c.orders = []; c.ask = null;
        c.said = a.text;
        c.answered = !!a.text && a.agents.length > 0; // already said something, agents still at work
        for (const k of [...c.subs.keys()]) if (!a.agents.some((x) => x.id === k)) c.subs.delete(k);
        for (const x of a.agents) (c.subs.get(x.id) || addSub(c, x.id, x.type)).name = x.name;
        break;
    }
    render();
  }

  /** The user interrupted Claude: no event tells what was cut off. */
  function interrupted(t) {
    if (!t.cook) return;
    t.cook.tools.clear();
    t.cook.last = null;
    t.cook.subs.clear();
  }

  const toolText = (a) => (a.icon ? a.icon + ' ' : '') + a.text;
  function lineOf(t, c) {
    switch (t.status) {
      case 'waiting': {
        const a = c.ask;
        if (a?.plan) return { text: tr('The plan is ready: is it good?') };
        if (a?.permission) return { text: tr('May I? {what}', { what: toolText(a) }), full: a.full };
        return { text: a?.text || tr('Claude needs your answer.') };
      }
      case 'failed': return { text: c.said || tr('Something went wrong with Claude.') };
      case 'busy': {
        const a = doing(c);
        if (a) return { text: toolText(a), full: a.full };
        if (c.answered) return { text: '💬 ' + c.said, full: c.said };
        if (c.subs.size) return { text: c.subs.size === 1 ? tr('{n} agent at work', { n: 1 }) : tr('{n} agents at work', { n: c.subs.size }) };
        return { text: tr('Thinking…') };
      }
      default: return { text: c.said || tr('Ready for an order') };
    }
  }

  function ago(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    return tr('{h}h {m}m', { h: Math.floor(m / 60), m: m % 60 });
  }

  const cooks = () => tabs.filter((t) => isClaude(t) && !t.dead);
  function sorted() {
    const rank = (t) => ORDER.indexOf(t.status || '');
    return cooks().map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t)
      || (NEEDS_YOU.includes(a.t.status) ? (a.t.since || 0) - (b.t.since || 0) : 0) || a.i - b.i).map((x) => x.t);
  }

  const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  /** Make `box` hold exactly `n` children, made by `make`. */
  function fill(box, n, make) {
    while (box.children.length > n) box.lastChild.remove();
    while (box.children.length < n) box.append(make());
    return [...box.children];
  }
  const elem = (cls, html = '') => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; return e; };

  /** my-web-shop → MW, webShop → WS, website → WE */
  function initials(name) {
    const words = name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').match(/[\p{L}\p{N}]+/gu) || ['?'];
    const two = words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...words[0]].slice(0, 2).join('');
    return two.toUpperCase();
  }
  /** A color that belongs to the name, so it is the same every time. */
  function hue(name) {
    let h = 2166136261;
    for (const ch of name.toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    return ((h ^ (h >>> 13)) >>> 0) % 24 * 15;
  }

  /** The block of a project; kept, so animations and clicks survive a redraw. */
  function card(node) {
    let e = cards.get(node.path);
    if (!e) {
      e = elem('row project cook', '<span class="ball"><i></i><i></i><i></i><span class="disc"></span></span>'
        + '<div class="cook-main"><div class="cook-top"><b></b><button type="button" class="cook-news" tabindex="-1" hidden></button><span class="mark "></span><time></time><span class="play">▶</span></div><div class="cook-list"></div><div class="files"><span class="tw"></span><span></span></div></div>');
      const disc = e.querySelector('.disc');
      disc.textContent = initials(node.name);
      disc.style.setProperty('--hue', hue(node.name));
      const news = e.querySelector('.cook-news'); // straight to the chat of the team
      for (const x of ['mousedown', 'dblclick']) news.addEventListener(x, (ev) => ev.stopPropagation());
      news.addEventListener('click', (ev) => { ev.stopPropagation(); window.together.open(node.path); });
      cards.set(node.path, e);
    }
    draw(node, e);
    return e;
  }

  function draw(node, e) {
    const mine = sorted().filter((t) => t.project === node.path);
    const first = mine[0]; // the one that needs you most
    const st = first ? first.status || 'idle' : 'off';
    const cls = `row project cook ${st}${activeTab?.project === node.path ? ' shown' : ''}${node.expanded ? ' open' : ''}${e.classList.contains('sel') ? ' sel' : ''}`;
    if (e.className !== cls) e.className = cls;
    put(e.querySelector('b'), node.name);
    const mark = e.querySelector('.mark');
    const status = projStatus(node.path);
    if (mark.className !== 'mark ' + status) mark.outerHTML = markHtml(status);
    const n = window.together?.unread(window.teams.here()[node.path]) || 0;
    const news = e.querySelector('.cook-news');
    news.hidden = !n;
    put(news, `💬 ${n}`);
    if (n) news.title = n === 1 ? tr('1 new message in Together') : tr('{n} new messages in Together', { n });
    put(e.querySelector('time'), first?.since ? ago(Date.now() - first.since) : '');
    const play = e.querySelector('.play');
    play.hidden = !!first;
    play.title = tr('Start Claude');
    put(e.querySelector('.files .tw'), node.expanded ? '▾' : '▸');
    put(e.querySelector('.files').lastChild, tr('Files'));
    fill(e.querySelector('.cook-list'), mine.length, () => elem('cook-ses', '<small></small><div class="cook-line"></div><div class="cook-subs"></div>'))
      .forEach((box, i) => drawSession(mine[i], box));
  }

  function drawSession(t, box) {
    const c = cookOf(t);
    box.dataset.tab = t.id;
    put(box.querySelector('small'), t.path === t.project ? '' : t.path.slice(t.project.length + 1));
    const line = lineOf(t, c);
    const lineEl = box.querySelector('.cook-line');
    put(lineEl, line.text);
    lineEl.classList.toggle('asks', t.status === 'waiting');
    const title = [c.prompt && '› ' + c.prompt, line.full || line.text].filter(Boolean).join('\n\n');
    if (box.title !== title) box.title = title;
    const subs = [...c.subs.values()];
    const texts = subs.slice(0, MAX_SUBS).map((s) => {
      const a = doing(s);
      return `🍤 ${s.name || s.type}${a ? ' · ' + toolText(a) : ''}`;
    });
    if (subs.length > MAX_SUBS) texts.push(tr('+{n} more', { n: subs.length - MAX_SUBS }));
    fill(box.querySelector('.cook-subs'), texts.length, () => document.createElement('span')).forEach((x, i) => put(x, texts[i]));
  }

  // ---------- order: who needs you, who is busy, what is open, the rest ----------
  let shownOrder = []; // paths
  /** Nothing moves under the mouse, or while you walk through the list with the keyboard. */
  const held = () => treeEl.matches(':hover') || document.activeElement === treeEl;
  function order(nodes) {
    const first = new Map();
    sorted().forEach((t, i) => { if (!first.has(t.project)) first.set(t.project, i); });
    const rank = (n) => (first.has(n.path) ? first.get(n.path) : projOrder.includes(n.path) ? 1e4 : n.dir ? 2e4 : 3e4);
    let list = nodes.map((n, i) => ({ n, i, r: rank(n) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.n);
    if (held() && shownOrder.length) {
      const at = (n) => { const i = shownOrder.indexOf(n.path); return i < 0 ? 1e4 : i; };
      list = list.map((n, i) => ({ n, i })).sort((a, b) => at(a.n) - at(b.n) || a.i - b.i).map((x) => x.n);
    }
    return window.teams?.order(list) || list;
  }
  /** Called by renderTree() with what it is going to show. */
  function placed(nodes) {
    shownOrder = nodes.map((n) => n.path);
    cards.forEach((_e, p) => { if (!shownOrder.includes(p)) cards.delete(p); });
  }

  let queued = false;
  /** Many events can come at once. Not requestAnimationFrame: that pauses while the window is covered. */
  function render() {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; renderNow(); }, 40);
  }
  function renderNow() {
    const all = cooks();
    const count = (st) => all.filter((t) => t.status === st).length;
    const counts = [['waiting', '✋'], ['failed', '⚠'], ['done', '✓'], ['busy', '🔥']].filter(([st]) => count(st)).map(([st, icon]) => `${icon} ${count(st)}`).join('  ');
    put($('#next-waiting'), counts);
    $('#next-waiting').hidden = !counts;
    if (order(rootNodes).some((n, i) => n.path !== shownOrder[i])) { renderTree(); return; }
    rootNodes.forEach((n) => { const e = cards.get(n.path); if (e) draw(n, e); });
    window.teams?.marks();
  }

  function go(t) {
    if (!t || !tabById.has(t.id)) return;
    if (settingsOpen()) closeSettings(false);
    activateTab(t);
    setFocus('term');
  }
  /** F4: the next session that needs you. */
  function next() {
    const needy = sorted().filter((t) => NEEDS_YOU.includes(t.status));
    const here = needy.findIndex((t) => shownTabs().includes(t));
    const t = needy[(here + 1) % needy.length];
    if (!t || needy.indexOf(t) === here) { flash(tr('Nobody else is waiting for you')); return; }
    go(t);
  }

  $('#next-waiting').addEventListener('click', next);
  treeEl.addEventListener('mouseleave', render);
  treeEl.addEventListener('blur', render);
  document.addEventListener('langchange', () => { cards.clear(); renderTree(); });
  api.onClaudeActivity(onActivity);
  setInterval(() => { if (cooks().length && !document.hidden) render(); }, 1000); // times, and tools that have finished

  window.kitchen = { render, next, interrupted, card, order, placed, go };
})();
