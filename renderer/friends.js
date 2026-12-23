/* global $, tr, api, ask, flash, focusSide, setFocus */
// Friends: requests and end-to-end encrypted messages, in a panel that stays open while you work. lib/friends.js does the work.
(() => {
  const btn = $('#friends-btn');
  const el = $('#friends');
  const list = $('#fr-list');
  const log = $('#fr-log');
  const addForm = $('#fr-add');
  const form = $('#fr-form');
  const input = form.elements.text;
  let st = { me: null, people: [], ownNote: false, online: false, ready: false };
  let icons = {};
  let openId = null; // the conversation on screen
  let drawn = ''; // what the conversation looked like last time
  const drafts = new Map();

  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const avatar = (p) => make('span', 'avatar' + (p.online ? ' online' : ''), icons[p.icon] || '👤');
  const person = (id) => st.people.find((p) => p.id === id);
  const lang = () => document.documentElement.lang || 'en';
  const day = (t) => new Date(t).toDateString();
  const time = (t) => new Date(t).toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' });
  const date = (t) => new Date(t).toLocaleDateString(lang(), { weekday: 'long', day: 'numeric', month: 'long' });
  /** "online", or when they last were; nothing if we don't know. */
  function presence(p) {
    if (p.status !== 'friends' || (!p.online && !p.seen)) return '';
    if (p.online) return tr('online');
    const ago = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(p.seen).setHours(0, 0, 0, 0)) / 86400e3);
    const when = ago < 1 ? time(p.seen) : ago === 1 ? tr('yesterday') : new Date(p.seen).toLocaleDateString(lang(), { day: 'numeric', month: 'short' });
    return tr('last online {when}', { when });
  }
  const problem = (r) => Object.values(r.errors || {})[0] || {
    busy: tr('Too many attempts. Wait a while and try again.'),
    gone: tr('That is no longer possible.'),
    away: tr('Your friend isn\'t logged in on any device now, so messages can\'t be delivered.'),
  }[r.reason] || tr('The fAIerball server can\'t be reached. Try again later.');

  // ---------- The list ----------
  function button(text, title, run, cls = '') {
    const b = make('button', cls, text);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', async (e) => { e.stopPropagation(); b.disabled = true; try { await run(); } finally { b.disabled = false; } });
    return b;
  }
  const act = async (action, p) => { const r = await api.friends(action, { id: p.id }); if (!r.ok) flash(problem(r)); return r.ok; };

  function row(p) {
    const open = p.status === 'friends' || p.status === 'gone';
    const r = make(open ? 'button' : 'div', 'fr-row');
    if (open) { r.type = 'button'; r.addEventListener('click', () => show(p.id)); }
    r.dataset.id = p.id;
    const text = make('span', 'fr-who');
    const last = p.status === 'gone' ? tr('No longer friends') : p.status === 'incoming' ? tr('wants to be friends') : p.status === 'outgoing' ? tr('Request sent')
      : p.last ? (p.last.mine ? tr('You: {text}', { text: p.last.text }) : p.last.text) : tr('Say hello 👋');
    const top = make('span', 'fr-top');
    top.append(make('b', '', p.username), make('small', 'fr-when', presence(p)));
    text.append(top, make('small', '', last));
    r.append(avatar(p), text);
    if (p.status === 'incoming') r.append(button('✓', tr('Accept'), async () => { if (await act('accept', p)) flash(tr('You and {name} are friends now 🔥', { name: p.username })); }, 'primary'), button('✕', tr('Decline'), () => act('decline', p)));
    if (p.status === 'outgoing') r.append(button('✕', tr('Cancel request'), () => act('remove', p), 'ghost'));
    if (open && p.unread) r.append(make('span', 'fr-count', String(p.unread)));
    return r;
  }
  function drawList() {
    const focused = document.activeElement?.closest?.('#fr-list .fr-row')?.dataset.id;
    const parts = [];
    if (st.ownNote) {
      const note = make('div', 'fr-note');
      note.append(tr('Someone logged in to your account on another device. Wasn\'t that you? Then change your password: that logs out every other device.'), button('OK', 'OK', () => api.friends('seen')));
      parts.push(note);
    }
    const newest = (a, b) => (b.last?.at || 0) - (a.last?.at || 0) || a.username.localeCompare(b.username);
    const groups = [
      [tr('Requests'), st.people.filter((p) => p.status === 'incoming')],
      [tr('Friends'), st.people.filter((p) => p.status === 'friends' || p.status === 'gone').sort(newest)],
      [tr('Sent'), st.people.filter((p) => p.status === 'outgoing')],
    ];
    for (const [title, people] of groups) if (people.length) parts.push(make('h4', '', title), ...people.map(row));
    if (!st.people.length) parts.push(make('p', 'muted fr-empty', st.ready ? tr('No friends yet. Send someone a request with their username.') : st.online ? '…' : tr('No connection to the server.')));
    list.replaceChildren(...parts);
    if (focused) list.querySelector(`button.fr-row[data-id="${CSS.escape(focused)}"]`)?.focus();
  }

  // ---------- A conversation ----------
  function bubble(m, id) {
    if (m.note) return make('div', 'fr-sys', m.note === 'device' ? tr('🔑 {name} uses a new device. To be sure it is really them, compare the safety code again.', { name: person(id).username }) : tr('⚠ A message could not be decrypted.'));
    const b = make('div', 'fr-msg' + (m.mine ? ' own' : '') + (m.state ? ' ' + m.state : ''));
    b.append(make('span', '', m.text), make('small', '', m.state === 'sending' ? '…' : time(m.at)));
    if (m.state !== 'failed') return b;
    const wrap = make('div', 'fr-failed');
    const known = ['offline', 'busy', 'gone', 'away'].includes(m.error);
    wrap.append(b, make('small', 'error', m.error && !known ? m.error : problem({ reason: m.error })), button('↻', tr('Try again'), () => api.friends('retry', { id, message: m.id }), 'ghost'));
    return wrap;
  }
  async function drawChat() {
    const id = openId;
    const p = person(id);
    if (!p) { show(null); return; }
    const t = await api.friends('thread', { id });
    if (openId !== id || !person(id)) return;
    $('#fr-title').replaceChildren(avatar(p), make('span', 'fr-name', p.username), make('small', 'fr-when', presence(p)));
    $('#fr-safe').hidden = !t?.code;
    $('#fr-code').textContent = t?.code || '';
    form.hidden = p.status !== 'friends';
    const now = JSON.stringify([id, lang(), t?.items]);
    if (now === drawn) return;
    const bottom = !drawn.startsWith(`["${id}"`) || log.scrollHeight - log.scrollTop - log.clientHeight < 60 || t?.items.at(-1)?.state === 'sending';
    drawn = now;
    const parts = [make('div', 'fr-sys', tr('🔒 End-to-end encrypted: only you and {name} can read this.', { name: p.username }))];
    let last = '';
    for (const m of t?.items || []) {
      if (day(m.at) !== last) { last = day(m.at); parts.push(make('div', 'fr-day', date(m.at))); }
      parts.push(bubble(m, id));
    }
    log.replaceChildren(...parts);
    if (bottom) log.scrollTop = log.scrollHeight;
  }

  function draw() {
    const waiting = st.people.reduce((n, p) => n + (p.status === 'incoming' ? 1 : p.unread), 0);
    btn.hidden = !st.me;
    btn.replaceChildren(tr('👥 Friends'), ...(waiting ? [make('span', 'fr-count', String(waiting))] : []));
    $('#me-count').hidden = !waiting; // also visible while the menu is closed
    $('#me-count').textContent = waiting || '';
    if (!st.me) { close(false); forget(); return; }
    if (el.hidden) return;
    const chat = !!openId;
    list.hidden = addForm.hidden = chat;
    $('#fr-chat').hidden = $('#fr-back').hidden = $('#fr-remove').hidden = !chat;
    if (chat) { drawChat(); return; }
    $('#fr-title').textContent = tr('Friends');
    drawList();
  }
  const watch = () => api.friends('watch', { id: el.hidden ? null : openId, focused: document.hasFocus() });

  /** A conversation, or the list with null. */
  function show(id) {
    if (openId) drafts.set(openId, input.value);
    const was = openId;
    openId = id;
    drawn = '';
    $('#fr-safety').open = false;
    log.replaceChildren();
    el.hidden = false;
    input.value = drafts.get(id) || '';
    size();
    draw();
    watch();
    if (id) (person(id)?.status === 'friends' ? input : $('#fr-back')).focus();
    else (list.querySelector(`button.fr-row[data-id="${CSS.escape(was || '')}"]`) || addForm.elements.username).focus();
  }
  /** Logged out: nothing stays behind in the page, also if the panel was already closed. */
  function forget() { drafts.clear(); input.value = ''; [log, list, $('#fr-title'), $('#fr-code'), $('#msg-open')].forEach((x) => x.replaceChildren()); }
  function close(focus = true) {
    if (el.hidden) return;
    if (openId) drafts.set(openId, input.value);
    el.hidden = true;
    openId = null;
    watch();
    if (focus) setFocus(focusSide);
  }

  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const field = addForm.elements.username;
    const name = field.value.trim();
    const send = addForm.querySelector('button');
    if (!name || send.disabled) return;
    send.disabled = true;
    try {
      const r = await api.friends('add', { username: name });
      addForm.querySelector('.error').textContent = r.ok ? '' : problem(r);
      if (r.ok) { field.value = ''; flash(tr('Request sent to {name}', { name })); }
    } finally { send.disabled = false; }
  });
  function size() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight + 2, 120) + 'px'; }
  input.addEventListener('input', size);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value;
    if (!text.trim() || !openId) return;
    const id = openId;
    input.value = '';
    drafts.delete(id);
    size();
    if (!(await api.friends('send', { id, text })) && openId === id && !input.value) input.value = text;
  });
  $('#fr-remove').addEventListener('click', async () => {
    const p = person(openId);
    if (!p) return;
    const gone = p.status === 'gone';
    const yes = await ask({ title: gone ? tr('Delete the conversation with {name}?', { name: p.username }) : tr('Stop being friends with {name}?', { name: p.username }), body: tr('The conversation is deleted from this computer.'), ok: gone ? tr('Delete') : tr('Remove friend') });
    if (yes && await act('remove', p) && openId === p.id) { drafts.delete(p.id); openId = null; show(null); }
  });
  $('#fr-back').addEventListener('click', () => show(null));
  $('#fr-close').addEventListener('click', () => close());
  btn.addEventListener('click', () => (el.hidden ? show(null) : close()));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); if (openId) show(null); else close(); } });
  window.addEventListener('focus', watch);
  window.addEventListener('blur', watch);
  document.addEventListener('langchange', () => { drawn = ''; draw(); });

  // ---------- The pop-up for a new message ----------
  const pop = $('#msg-toast');
  let popId = null;
  let popTimer = null;
  const popHide = () => { clearTimeout(popTimer); pop.hidden = true; popId = null; };
  /** It goes away by itself, but not before you could have seen it: the time only runs while the app is in front. */
  const popWait = () => { clearTimeout(popTimer); if (popId && document.hasFocus() && !pop.matches(':hover')) popTimer = setTimeout(popHide, 8000); };
  function popShow(id) {
    const p = person(id);
    if (!p?.last || (openId === id && document.hasFocus())) return;
    popId = id;
    const text = make('span', 'fr-who');
    text.append(make('b', '', p.username), make('small', '', p.last.text));
    $('#msg-open').replaceChildren(avatar(p), text);
    pop.hidden = false;
    popWait();
  }
  $('#msg-open').addEventListener('click', () => { const id = popId; popHide(); if (person(id)) show(id); });
  $('#msg-close').addEventListener('click', popHide);
  pop.addEventListener('mouseenter', () => clearTimeout(popTimer));
  pop.addEventListener('mouseleave', popWait);
  window.addEventListener('focus', popWait);

  const update = (next) => {
    const lost = st.me && !next.me;
    st = next;
    draw();
    if (popId && !person(popId)?.unread) popHide(); // read, or logged out
    if (lost) window.accountLost();
  };
  api.onFriends(update);
  api.onFriendsMessage(popShow);
  api.onFriendsOpen((id) => { if (person(id)) show(id); });
  api.account('state').then((r) => { icons = r.icons; return api.friends('state'); }).then(update);
  window.friendsOpen = () => !el.hidden;
})();
