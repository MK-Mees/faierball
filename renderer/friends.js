/* global $, tr, api, profiles, ask, flash, focusSide, setFocus */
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
  let viewing = false; // the profile of that friend instead
  let drawn = ''; // what the conversation looked like last time
  const drafts = new Map();
  let photo = null; // the one to send: { bytes, w, h }
  const pictures = new Map(); // message id -> <img>, for the conversation on screen

  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const avatar = (p, cls = '') => {
    const a = make('span', 'avatar' + cls + (p.online ? ' online' : ''), icons[p.icon] || '👤');
    if (p.photo) profiles.face(a, p.photo, () => api.friends('face', { id: p.id }));
    return a;
  };
  const person = (id) => st.people.find((p) => p.id === id);
  const lang = () => document.documentElement.lang || 'en';
  const day = (t) => new Date(t).toDateString();
  const time = (t) => new Date(t).toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' });
  const date = (t) => new Date(t).toLocaleDateString(lang(), { weekday: 'long', day: 'numeric', month: 'long' });
  /** "online", or when they last were; nothing if we don't know. */
  function presence(p) {
    if (p.typing) return tr('typing…');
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

  const dots = make('div', 'fr-msg fr-dots'); // someone is typing
  dots.append(make('i'), make('i'), make('i'));
  const preview = (l) => (l.photo ? '📷 ' + (l.text || tr('Photo')) : l.text);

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
      : p.last ? (p.last.mine ? tr('You: {text}', { text: preview(p.last) }) : preview(p.last)) : tr('Say hello 👋');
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
  /** ✓ sent, ✓✓ arrived, coloured ✓✓ read. */
  function tick(m) {
    const t = make('span', 'fr-tick' + (m.tick === 2 ? ' read' : ''), m.tick ? '✓✓' : '✓');
    t.title = m.tick === 2 ? tr('Read') : m.tick ? tr('Delivered') : tr('Sent (not delivered yet)');
    return t;
  }
  function picture(m, id) {
    if (m.photo.gone) return make('span', 'fr-gone', tr('📷 This photo is no longer available'));
    const b = make('button', 'fr-pic');
    b.type = 'button';
    b.title = tr('Enlarge');
    b.setAttribute('aria-label', b.title);
    b.style.aspectRatio = Math.min(2.5, Math.max(0.6, m.photo.w / m.photo.h)); // the room it needs, before it is there
    b.style.width = Math.max(120, Math.min(280, m.photo.w)) + 'px';
    let img = pictures.get(m.id);
    if (!img) {
      img = make('img');
      img.alt = m.text || tr('Photo');
      pictures.set(m.id, img);
      api.friends('photo', { id, message: m.id }).then((p) => { if (p && pictures.get(m.id) === img) img.src = URL.createObjectURL(new Blob([p.bytes], { type: p.type })); });
    }
    b.append(img);
    b.addEventListener('click', () => { if (!img.src) return; big.querySelector('img').src = img.src; big.hidden = false; big.focus(); });
    return b;
  }
  const big = $('#fr-big');
  const small = () => { big.hidden = true; big.querySelector('img').removeAttribute('src'); if (!el.hidden) input.focus(); };
  window.enlargePhoto = (src) => { big.querySelector('img').src = src; big.hidden = false; big.focus(); };
  big.addEventListener('click', small);
  big.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); small(); } });
  function dropPictures() { for (const img of pictures.values()) if (img.src) URL.revokeObjectURL(img.src); pictures.clear(); }

  function bubble(m, id) {
    if (m.note) return make('div', 'fr-sys', m.note === 'device' ? tr('🔑 {name} uses a new device. To be sure it is really them, compare the safety code again.', { name: person(id).username }) : tr('⚠ A message could not be decrypted.'));
    const b = make('div', 'fr-msg' + (m.mine ? ' own' : '') + (m.state ? ' ' + m.state : ''));
    if (m.photo) { b.classList.add('photo'); b.append(picture(m, id)); }
    const when = make('small', '', m.state === 'sending' ? '…' : time(m.at));
    if (m.mine && !m.state) when.append(' ', tick(m));
    if (m.text) b.append(make('span', '', m.text));
    b.append(when);
    if (m.state !== 'failed') return b;
    const wrap = make('div', 'fr-failed');
    const known = ['offline', 'busy', 'gone', 'away'].includes(m.error);
    wrap.append(b, make('small', 'error', m.error && !known ? m.error : problem({ reason: m.error })), button('↻', tr('Try again'), () => api.friends('retry', { id, message: m.id }), 'ghost'));
    return wrap;
  }
  const title = (p) => $('#fr-title').replaceChildren(avatar(p), make('span', 'fr-name', p.username), make('small', 'fr-when', presence(p)));
  async function view(open) {
    const id = openId;
    const p = person(id);
    if (open && p?.status !== 'friends') return;
    menu(false);
    viewing = open;
    const box = $('#fr-profile');
    box.replaceChildren();
    drawn = '';
    draw();
    watch();
    if (!open) { input.focus(); return; }
    box.append(make('p', 'muted', '…'));
    box.focus();
    const info = await api.friends('profile', { id });
    if (!viewing || openId !== id) return;
    if (!info) { box.replaceChildren(make('p', 'muted', tr('The fAIerball server can\'t be reached. Try again later.'))); return; }
    box.replaceChildren(avatar(p, ' big'), make('b', 'pf-name', p.username), make('small', 'fr-when', presence(p)));
    box.append(...profiles.card(info));
  }
  async function drawChat() {
    const id = openId;
    const p = person(id);
    if (!p) { show(null); return; }
    if (viewing) { title(p); return; }
    const t = await api.friends('thread', { id });
    if (openId !== id || !person(id)) return;
    title(p);
    $('#fr-view').hidden = p.status !== 'friends';
    $('#fr-safety').hidden = !t?.code;
    $('#fr-receipts').checked = !!t?.receipts;
    $('#fr-receipts').parentElement.hidden = p.status !== 'friends';
    $('#fr-remove span').textContent = p.status === 'gone' ? tr('Delete conversation') : tr('Remove friend');
    $('#fr-code').textContent = t?.code || '';
    form.hidden = p.status !== 'friends';
    const now = JSON.stringify([id, lang(), t?.items]);
    if (now === drawn && dots.isConnected === !!p.typing) return;
    const bottom = !drawn.startsWith(`["${id}"`) || log.scrollHeight - log.scrollTop - log.clientHeight < 60 || t?.items.at(-1)?.state === 'sending';
    if (now === drawn) { if (p.typing) log.append(dots); else dots.remove(); if (bottom) log.scrollTop = log.scrollHeight; return; }
    drawn = now;
    const parts = [make('div', 'fr-sys', tr('🔒 End-to-end encrypted: only you and {name} can read this.', { name: p.username }))];
    let last = '';
    for (const m of t?.items || []) {
      if (day(m.at) !== last) { last = day(m.at); parts.push(make('div', 'fr-day', date(m.at))); }
      parts.push(bubble(m, id));
    }
    dots.title = tr('typing…');
    log.replaceChildren(...parts, ...(p.typing ? [dots] : []));
    if (bottom) log.scrollTop = log.scrollHeight;
  }

  function draw() {
    const waiting = st.people.reduce((n, p) => n + (p.status === 'incoming' ? 1 : p.unread), 0);
    const all = waiting + (st.teams || []).filter((t) => !t.joined).length; // teams.js
    btn.hidden = !st.me;
    btn.replaceChildren(tr('👥 Friends'), ...(waiting ? [make('span', 'fr-count', String(waiting))] : []));
    $('#me-count').hidden = !all; // also visible while the menu is closed
    $('#me-count').textContent = all || '';
    if (!st.me) { close(false); forget(); return; }
    if (el.hidden) return;
    const chat = !!openId;
    list.hidden = addForm.hidden = chat;
    $('#fr-chat').hidden = $('#fr-options').hidden = !chat || viewing;
    $('#fr-back').hidden = !chat;
    $('#fr-profile').hidden = !viewing;
    if (chat) { drawChat(); return; }
    $('#fr-title').textContent = tr('Friends');
    drawList();
  }
  const watch = () => api.friends('watch', { id: el.hidden || viewing ? null : openId, focused: document.hasFocus() });

  /** A conversation, or the list with null. */
  function show(id) {
    if (openId) drafts.set(openId, input.value);
    const was = openId;
    openId = id;
    viewing = false;
    drawn = '';
    $('#fr-safety').open = false;
    menu(false);
    emoji(false);
    setPhoto(null);
    if (was !== id) dropPictures();
    log.replaceChildren();
    el.hidden = false;
    input.value = drafts.get(id) || '';
    draw();
    watch();
    if (id) (person(id)?.status === 'friends' ? input : $('#fr-back')).focus();
    else (list.querySelector(`button.fr-row[data-id="${CSS.escape(was || '')}"]`) || addForm.elements.username).focus();
  }
  /** Logged out: nothing stays behind in the page, also if the panel was already closed. */
  function forget() { drafts.clear(); setPhoto(null); dropPictures(); small(); profiles.forget(); $('#fr-profile').replaceChildren(); input.value = ''; [log, list, $('#fr-title'), $('#fr-code'), $('#msg-open')].forEach((x) => x.replaceChildren()); }
  function close(focus = true) {
    if (el.hidden) return;
    if (openId) drafts.set(openId, input.value);
    el.hidden = true;
    openId = null;
    viewing = false;
    menu(false);
    emoji(false);
    setPhoto(null);
    dropPictures();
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

  // ---------- Options, emoji and photos ----------
  function menu(open) { $('#fr-menu').hidden = !open; $('#fr-options').setAttribute('aria-expanded', String(open)); }
  $('#fr-options').addEventListener('click', () => menu($('#fr-menu').hidden));
  $('#fr-receipts').addEventListener('change', (e) => api.friends('receipts', { id: openId, on: e.target.checked }));
  el.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#fr-menu, #fr-options')) menu(false);
    if (!e.target.closest('#fr-emoji, #fr-form')) emoji(false);
  });

  const EMOJI = [
    '😀 😄 😁 😅 😂 🤣 🙂 😉 😊 😇 🥰 😍 😘 😋 😜 🤪 🤓 😎 🥳 😏 🙄 😬 😴 🤤 😢 😭 😤 😡 🤯 😱 🥶 🥵 🤔 🤫 🤭 🫣 😶 🫠 🤡 💀 👻 🤖 👽 💩',
    '👍 👎 👌 ✌️ 🤞 🤘 👋 🙌 👏 🙏 💪 🫶 🤝 👀 🧠 🤷 🤦 🙋 🫡 💃 🕺 🏃',
    '❤️ 🧡 💛 💚 💙 💜 🖤 💔 🔥 ✨ 💥 💯 🎉 🎊 🎁 🏆 🥇 ⭐ 🌈 ☀️ 🌧️ ❄️ 🎄 🌙',
    '🍟 🍔 🍕 🌭 🍤 🥚 🧀 🥪 🌮 🍣 🍩 🍪 🎂 🍿 🍎 🍌 ☕ 🍺 🍻 🍷 🥂',
    '💻 🖥️ 📱 ⌨️ 🐛 🚀 🛠️ 🔧 ⚙️ 📦 🔒 🔑 💡 📌 📎 📅 ⏰ 💸 🎮 🎧 🎵 ⚽ 🚗 🚲 ✈️ 🏠 ✅ ❌ ❓ ❗ ⚠️ 💤',
  ].map((x) => x.split(' '));
  const picker = $('#fr-emoji');
  const recent = () => { try { return JSON.parse(localStorage.getItem('emoji')) || []; } catch { return []; } };
  function emoji(open) {
    $('#fr-emoji-btn').setAttribute('aria-expanded', String(open));
    picker.hidden = !open;
    if (!open) return;
    const used = recent();
    picker.replaceChildren(...[...(used.length ? [used] : []), ...EMOJI].map((group) => {
      const box = make('div');
      box.append(...group.map((x) => { const b = make('button', '', x); b.type = 'button'; return b; }));
      return box;
    }));
    picker.scrollTop = 0;
  }
  $('#fr-emoji-btn').addEventListener('click', () => { emoji(picker.hidden); input.focus(); });
  picker.addEventListener('mousedown', (e) => e.preventDefault()); // the cursor stays in the text
  picker.addEventListener('click', (e) => {
    const x = e.target.closest('button')?.textContent;
    if (!x || input.value.length + x.length > input.maxLength) return;
    input.setRangeText(x, input.selectionStart, input.selectionEnd, 'end');
    input.focus();
    localStorage.setItem('emoji', JSON.stringify([x, ...recent().filter((y) => y !== x)].slice(0, 9)));
  });

  const strip = $('#fr-photo');
  function setPhoto(next) {
    photo = next;
    const img = strip.querySelector('img');
    if (img.src) URL.revokeObjectURL(img.src);
    if (next) img.src = URL.createObjectURL(next.blob); else img.removeAttribute('src');
    strip.hidden = !next;
    input.placeholder = next ? tr('Add a caption') : tr('Message, or paste a photo');
  }
  /** Small enough to send. Drawing it again also removes what cameras hide in a photo, such as the place. */
  async function shrink(file) {
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    for (let side = 1600, q = 0.85; ; q > 0.6 ? q -= 0.15 : side *= 0.75) {
      const scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((done) => canvas.toBlob(done, 'image/webp', q));
      if (blob.size <= 680e3) { bmp.close(); return { blob, bytes: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height }; }
    }
  }
  window.shrinkPhoto = shrink;
  async function attach(file) {
    const id = openId;
    if (!file || !id || form.hidden) return;
    try { const p = await shrink(file); if (openId === id) { setPhoto(p); input.focus(); } } catch { flash(tr('This file is not a photo that can be sent.')); }
  }
  const image = (list) => [...(list || [])].find((f) => f.type.startsWith('image/'));
  el.addEventListener('paste', (e) => { const f = image(e.clipboardData?.files); if (f) { e.preventDefault(); attach(f); } });
  el.addEventListener('dragover', (e) => { if (openId && e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  el.addEventListener('drop', (e) => { if (!openId || !e.dataTransfer?.files.length) return; e.preventDefault(); e.stopPropagation(); attach(image(e.dataTransfer.files) || e.dataTransfer.files[0]); });
  strip.querySelector('button').addEventListener('click', () => { setPhoto(null); input.focus(); });

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  input.addEventListener('input', () => { if (openId && input.value.trim()) api.friends('typing', { id: openId }); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value;
    if ((!text.trim() && !photo) || !openId) return;
    const id = openId;
    const p = photo;
    input.value = '';
    drafts.delete(id);
    setPhoto(null);
    emoji(false);
    if (await api.friends('send', { id, text, photo: p && { bytes: p.bytes, w: p.w, h: p.h } })) return;
    if (openId !== id || input.value || photo) return;
    input.value = text;
    if (p) setPhoto(p);
  });
  $('#fr-remove').addEventListener('click', async () => {
    const p = person(openId);
    menu(false);
    if (!p) return;
    const gone = p.status === 'gone';
    const yes = await ask({ title: gone ? tr('Delete the conversation with {name}?', { name: p.username }) : tr('Stop being friends with {name}?', { name: p.username }), body: tr('The conversation is deleted from this computer.'), ok: gone ? tr('Delete') : tr('Remove friend') });
    if (yes && await act('remove', p) && openId === p.id) { drafts.delete(p.id); openId = null; show(null); }
  });
  $('#fr-back').addEventListener('click', () => (viewing ? view(false) : show(null)));
  $('#fr-view').addEventListener('click', () => view(true));
  $('#fr-title').addEventListener('click', () => { if (openId && !viewing) view(true); });
  $('#fr-close').addEventListener('click', () => close());
  btn.addEventListener('click', () => (el.hidden ? show(null) : close()));
  el.addEventListener('keydown', (e) => { 
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (!$('#fr-menu').hidden) { menu(false); $('#fr-options').focus(); } else if (!picker.hidden) emoji(false); else if (viewing) view(false); else if (photo) setPhoto(null); else if (openId) show(null); else close();
  });
  window.addEventListener('focus', watch);
  window.addEventListener('blur', watch);
  document.addEventListener('langchange', () => { drawn = ''; input.placeholder = photo ? tr('Add a caption') : tr('Message, or paste a photo'); draw(); });

  // ---------- The pop-up for a new message, or a friend who comes online ----------
  const pop = $('#msg-toast');
  let popId = null;
  let popKind = '';
  let popTimer = null;
  const popHide = () => { clearTimeout(popTimer); pop.hidden = true; popId = null; };
  /** It goes away by itself, but not before you could have seen it: the time only runs while the app is in front. */
  const popWait = () => { clearTimeout(popTimer); if (popId && document.hasFocus() && !pop.matches(':hover')) popTimer = setTimeout(popHide, 8000); };
  function popShow(id, kind) {
    const p = person(id);
    if (!p || (kind === 'online' && popId && popKind === 'message')) return; // a message is more important
    if ((kind === 'message' && !p.last) || (openId === id && document.hasFocus())) return;
    popId = id;
    popKind = kind;
    const text = make('span', 'fr-who');
    text.append(make('b', '', p.username), make('small', '', kind === 'online' ? tr('is online now') : preview(p.last)));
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
    if (popId && !(popKind === 'online' ? person(popId)?.online : person(popId)?.unread)) popHide(); // read, gone again, or logged out
    if (lost) window.accountLost();
  };
  api.onFriends(update);
  api.onFriendsPopup(popShow);
  api.onFriendsOpen((id) => { if (person(id)) show(id); });
  api.account('state').then((r) => { icons = r.icons; return api.friends('state'); }).then(update);
  window.friendsOpen = () => !el.hidden;
})();
