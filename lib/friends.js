// Friends and messages. Messages are end-to-end encrypted: each app has its own key, whose private half stays on this
// computer, and a message is encrypted separately for every device of both people. The server (faierball-api) is only a
// mailbox. A photo is encrypted once with its own key, which is inside the message. The conversations themselves are kept here, in a file that only this user of this computer can read.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const hpke = require('./hpke');
const { live } = require('./live');
const { teams } = require('./teams');
const { pictureType: photoType, picture } = require('./picture');

const INFO = Buffer.from('faierball chat 1');
const MAX_TEXT = 2000;
const KEEP = 500; // messages per friend
const PAD = 256; // so the size says little about the text
const BATCH = 50; // receipts in one go
const LATER = Symbol('later');
const REPLAY = 31 * 86400e3; // the server keeps messages for 30 days; anything older was sent again
const FAST = 4000; // while you look at a conversation, without an open connection
const TYPING = 3000; // say it again this often
const TYPED = 6000; // and believe it this long
const PULL = 1500; // at most this often because of news; the server allows 60 a minute
const SLOW = 20000;
const PHOTO_MAX = 680e3; // bytes; the server takes requests up to 1 MB
const PHOTO_TIME = 90e3;
const AWAY = 10 * 60e3; // back within this time is not news: a restart, or a bad connection

let o = null; // { dir, crypt, account, onChange(state), onMessage(friend), onOnline(friend), onInvite(team), onPost(team, item) }
let data = null; // what is in the file: { jwk, own, ownNote, threads, teams }
let who = ''; // whose file it is
let me = null; // the key pair
let people = []; // friends and requests, from the server
let devices = []; // our own, from the server
let online = false;
let ready = false; // has the server answered since we logged in?
let watching = { id: null, focused: false };
let timer = null;
let running = null;
let sending = Promise.resolve();
let link = null; // the open connection
const typing = new Map(); // friend -> the timer until we no longer believe it
const wrote = new Map(); // friend -> when they last sent something
const told = new Map(); // friend -> when we last said that we are typing
let pulled = 0;
let pulling = null;

const b64 = (buf) => buf.toString('base64');
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

const team = teams({
  data: () => data, me: () => me, devices: () => devices, friends: () => people.filter((p) => p.status === 'friends'),
  friendKeys: () => Object.values(data.threads).flatMap((t) => t.keys),
  request: (...a) => o.account.request(...a), sync: () => sync(), save: () => save(), emit: () => emit(), onPost: (...a) => o.onPost?.(...a),
  pictures: {
    /** { bytes, w, h } from the page → encrypted and kept here, or null when it isn't a good one. */
    seal(photo, uid) {
      const bytes = Buffer.from(photo.bytes || []);
      if (!bytes.length || bytes.length > PHOTO_MAX || !photoType(bytes) || !size(photo.w) || !size(photo.h)) return null;
      const key = crypto.randomBytes(32);
      return { key: b64(key), body: b64(sealPhoto(key, uid, bytes)) };
    },
    keep: (body) => keepPhoto(Buffer.from(String(body), 'base64')),
    drop: (items) => dropPhotos(items),
    open(p, uid) {
      const bytes = openPhoto(Buffer.from(p.key, 'base64'), uid, fs.readFileSync(photoFile(p)));
      const type = photoType(bytes);
      if (!type) throw new Error('Not a picture');
      return { type, bytes };
    },
    time: PHOTO_TIME,
  },
});

function setup(options) {
  o = options;
  link = live({ ...o.live, onNews: pull, onTyping: types, onLive: (m) => { const x = data && team.whispered(m); if (x) o.onLive?.(x); }, allow: async (socket_id, channel_name) => (await o.account.request('POST', '/broadcasting/auth', { socket_id, channel_name })).auth || null });
  changed();
}
function types(id) {
  if (!people.some((p) => p.id === id && p.status === 'friends') || Date.now() - (wrote.get(id) || 0) < 1000) return; // it was about that message
  clearTimeout(typing.get(id));
  typing.set(id, setTimeout(() => { typing.delete(id); emit(); }, TYPED));
  emit();
}
function stopped(id) { clearTimeout(typing.get(id)); typing.delete(id); }
/** The server has something new. */
function pull() {
  pulling ||= setTimeout(() => { pulling = null; pulled = Date.now(); if (data) sync(); }, Math.max(0, pulled + PULL - Date.now()));
}

const fileOf = (id) => path.join(o.dir, 'chat-' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 24));

function load(id) {
  const file = fileOf(id);
  try {
    const d = JSON.parse(o.crypt.decryptString(Buffer.from(fs.readFileSync(file, 'utf8'), 'base64')));
    if (d.id !== id) throw new Error('Not ours');
    hpke.fromJwk(d.jwk);
    for (const t of Object.values(d.threads)) t.items.forEach((x) => { if (x.state === 'sending') x.state = 'failed'; });
    return d;
  } catch {
    try { if (fs.existsSync(file)) fs.renameSync(file, file + '.unreadable'); } catch {} // the keychain said no? Don't write over it
    return { id, jwk: hpke.newJwk(), own: null, ownNote: false, threads: {} };
  }
}
/** false: not on disk, so the server has to keep it for now. Without a keychain we only remember it until the app closes. */
function save() {
  if (!data || !o.crypt.isEncryptionAvailable()) return true;
  try {
    const file = fileOf(data.id);
    fs.writeFileSync(file + '.new', b64(o.crypt.encryptString(JSON.stringify(data))), { mode: 0o600 });
    fs.renameSync(file + '.new', file); // never half a file: the key is in it
    return true;
  } catch { return false; }
}

/** Call this when someone may have logged in or out. */
function changed() {
  const id = o.account.identity();
  if (id !== who) {
    who = id;
    link.use(null);
    [...typing.keys()].forEach(stopped);
    told.clear();
    team.reset();
    data = id ? load(id) : null;
    me = data && hpke.fromJwk(data.jwk);
    people = [];
    devices = [];
    online = ready = false;
    watching = { id: null, focused: watching.focused };
  }
  emit();
  clearTimeout(timer);
  if (data) sync();
}
/** After deleting the account: the conversations go too. */
function wipe(id) {
  try { fs.rmSync(photosOf(id), { recursive: true, force: true }); } catch {}
  for (const end of ['', '.new', '.unreadable']) try { fs.rmSync(fileOf(id) + end, { force: true }); } catch {} }

// ---------- Photos ----------
// On this computer they stay encrypted, in a file of their own; the key is in the conversation.
const photosOf = (id) => path.join(o.dir, 'photos-' + path.basename(fileOf(id)).slice(5));
const photoFile = (p) => path.join(photosOf(data.id), p.file);
function keepPhoto(sealed) {
  const file = crypto.randomUUID(); // never a name from someone else
  fs.mkdirSync(photosOf(data.id), { recursive: true });
  fs.writeFileSync(path.join(photosOf(data.id), file), sealed, { mode: 0o600 });
  return file;
}
function dropPhotos(items) { for (const x of items) if (x.photo?.file) try { fs.rmSync(photoFile(x.photo), { force: true }); } catch {} }
function sealPhoto(key, chat, bytes) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(chat));
  return Buffer.concat([iv, c.update(bytes), c.final(), c.getAuthTag()]);
}
function openPhoto(key, chat, sealed) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(chat)).setAuthTag(sealed.subarray(-16));
  return Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()]);
}
const size = (n) => Number.isInteger(n) && n > 0 && n <= 20000;

// ---------- What the page sees ----------
const thread = (id) => (data && Object.hasOwn(data.threads, id) ? data.threads[id] : null);
const lastOf = (t) => { const m = t?.items.findLast((x) => x.text !== undefined); return m ? { text: m.text.slice(0, 80), photo: !!m.photo, mine: m.mine, at: m.at } : null; };
function state() {
  const list = people.map((p) => { const t = p.status === 'friends' ? thread(p.id) : null; return { id: p.id, username: p.username, icon: p.icon, status: p.status, unread: t?.unread || 0, last: lastOf(t), online: online && !!p.online, typing: typing.has(p.id), seen: Date.parse(p.last_seen) || null, photo: p.photo || null }; });
  // Before the first answer, or when a friendship ended: what we have here can still be read
  for (const [id, t] of Object.entries(data?.threads || {})) {
    if (!people.some((p) => p.id === id)) list.push({ id, username: t.name, icon: t.icon, status: ready ? 'gone' : 'friends', unread: t.unread, last: lastOf(t) });
  }
  return { me: o.account.state().account?.username || null, online, ready, ownNote: !!data?.ownNote, people: list, teams: team.state().map((t) => (online ? t : { ...t, work: [] })) };
}
const emit = () => o.onChange(state());

/** 30 digits that are the same for both people, unless someone put another key in between. */
function safetyCode(p) {
  const side = (name, keys) => name.toLowerCase() + ' ' + [...keys].sort().join(' ');
  const text = ['faierball safety 1', ...[side(o.account.state().account.username, devices), side(p.username, p.devices)].sort()].join('\n');
  const h = crypto.createHash('sha512').update(text).digest();
  return Array.from({ length: 6 }, (_, i) => String(h.readUIntBE(i * 6, 6) % 100000).padStart(5, '0')).join(' ');
}

// ---------- Receiving ----------
function add(t, item) {
  t.items.push(item);
  if (t.items.length > KEEP) dropPhotos(t.items.splice(0, t.items.length - KEEP));
}
/** A key we haven't seen before is a new device, or someone in between: say so. */
function meet(t, key) {
  if (t.keys.includes(key)) return;
  if (t.keys.length) add(t, { note: 'device', at: Date.now() });
  t.keys.push(key);
}
function meetOwn(key) {
  if (data.own.includes(key)) return;
  data.own.push(key);
  data.ownNote = true;
}

function read(m, t) {
  if (m.mine ? t.keys.includes(m.key) : data.own.includes(m.key)) throw new Error('Wrong sender');
  const p = JSON.parse(hpke.open(me, Buffer.from(m.key, 'base64'), INFO, Buffer.from(m.friend), Buffer.from(m.body, 'base64')).toString('utf8'));
  const [from, to] = m.mine ? [o.account.state().account.username, t.name] : [t.name, o.account.state().account.username];
  if (p.chat !== m.friend || !same(p.from, from) || !same(p.to, to)) throw new Error('Not for this conversation');
  if (typeof p.id !== 'string' || !Number.isFinite(p.at) || p.at < Date.now() - REPLAY) throw new Error('Bad message');
  if (p.got || p.read) return { receipt: true, got: ids(p.got), read: ids(p.read) };
  const photo = p.photo && { id: String(p.photo.id), key: String(p.photo.key), w: p.photo.w, h: p.photo.h };
  if (photo && (!/^[0-9a-z]{26}$/i.test(photo.id) || Buffer.from(photo.key, 'base64').length !== 32 || !size(photo.w) || !size(photo.h))) throw new Error('Bad photo');
  if (typeof p.text !== 'string' || (!p.text && !photo) || p.text.length > MAX_TEXT) throw new Error('Bad message');
  return { id: p.id, mine: !!m.mine, text: p.text, at: Math.min(p.at, Date.now()), ...(photo && { photo }) };
}
const ids = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, BATCH) : []);

/** Someone got or read our messages; or we read theirs on another device. */
function confirmed(t, mine, { got, read: seen }) {
  if (mine) {
    const left = (t.fresh || []).filter((x) => !seen.includes(x));
    t.unread = Math.max(0, t.unread - ((t.fresh || []).length - left.length));
    t.fresh = left;
    return;
  }
  for (const x of t.items) if (x.mine && x.id) x.tick = Math.max(x.tick || 0, seen.includes(x.id) ? 2 : got.includes(x.id) ? 1 : 0) || undefined;
}
/** Everything in this conversation has been seen. */
function markRead(t) {
  if (!t.quiet) t.seen = [...(t.seen || []), ...(t.fresh || [])];
  t.fresh = [];
  t.unread = 0;
}

/** Get the photo of a message. false: not now, try again later. */
async function fetchPhoto(item, chat) {
  const { id, key, w, h } = item.photo;
  const r = await o.account.request('GET', '/photos/' + id, undefined, PHOTO_TIME);
  if (!r.ok && r.reason !== 'gone') return false;
  item.photo = { w, h };
  if (!r.ok || !data) return true; // no longer there: the caption is
  const sealed = Buffer.from(String(r.body), 'base64');
  try { if (!photoType(openPhoto(Buffer.from(key, 'base64'), chat, sealed))) return true; } catch { return true; }
  try { item.photo = { w, h, key, file: keepPhoto(sealed) }; } catch { item.photo = { id, key, w, h }; return false; } // disk full?
  return true;
}

/** Resolves to the friend whose message is news, null, or LATER: leave it on the server for now. */
async function receive(m) {
  const t = thread(m.friend);
  if (!t) return null; // no friends any more
  let item;
  try { item = read(m, t); } catch { add(t, { note: 'unreadable', at: Date.now() }); return null; }
  if (m.mine) meetOwn(m.key); else meet(t, m.key);
  if (item.receipt) { confirmed(t, m.mine, item); return null; }
  if (t.items.some((x) => x.id === item.id && x.mine === item.mine)) return null; // arrived twice
  if (item.photo) {
    const mine = data;
    if (!(await fetchPhoto(item, m.friend))) return LATER;
    if (data !== mine || thread(m.friend) !== t) return null; // logged out or removed in the meantime
  }
  add(t, item);
  if (m.mine) { markRead(t); return null; }
  stopped(m.friend);
  wrote.set(m.friend, Date.now());
  (t.got ||= []).push(item.id);
  (t.fresh ||= []).push(item.id);
  if (watching.id === m.friend && watching.focused) { markRead(t); return null; }
  t.unread++;
  return m.friend;
}

/** Here, not in Greenwich. */
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

async function syncOnce(retry = true) {
  const mine = data;
  const r = await o.account.request('GET', `/sync?v=2&teams=1&posts=${data?.heard || 0}&day=` + today());
  if (data !== mine || !mine) return;
  online = r.ok;
  if (r.ok) link.use(r.live);
  if (r.reason === 'loggedout') { changed(); return; }
  if (!r.ok) { emit(); return; }
  if (r.device !== b64(me.pub)) {
    const put = retry && await o.account.request('PUT', '/device', { public_key: b64(me.pub) });
    if (data === mine && put?.ok) await syncOnce(false);
    return;
  }
  const before = JSON.stringify(mine);
  // Not at the first answer, or everyone who is online would be news
  const came = !ready ? [] : r.friends.filter((p) => {
    const was = people.find((x) => x.id === p.id);
    return p.online && was?.status === 'friends' && !was.online && !(Date.parse(was.last_seen) > Date.now() - AWAY);
  });
  ready = true;
  people = r.friends;
  devices = r.devices;
  if (mine.own) devices.forEach(meetOwn); else mine.own = [...devices];
  for (const p of people.filter((x) => x.status === 'friends')) {
    const t = mine.threads[p.id] ||= { keys: [], items: [], unread: 0 };
    Object.assign(t, { name: p.username, icon: p.icon });
    p.devices.forEach((k) => meet(t, k));
  }
  for (const [id, t] of Object.entries(mine.threads)) if (!t.items.length && !people.some((p) => p.id === id)) delete mine.threads[id];
  const news = new Set();
  const done = [];
  for (const m of r.messages) {
    const from = await receive(m);
    if (data !== mine) return;
    if (from === LATER) continue;
    done.push(m.id);
    if (from) news.add(from);
  }
  const saved = JSON.stringify(mine) === before || save();
  emit();
  const invited = await team.update(r.teams);
  if (data !== mine) return;
  await team.hear(r.posts);
  if (data !== mine) return;
  invited.forEach((id) => o.onInvite?.({ id, name: mine.teams[id].name }));
  news.forEach((id) => o.onMessage({ id, username: mine.threads[id].name }));
  came.filter((p) => !news.has(p.id)).forEach((p) => o.onOnline({ id: p.id, username: p.username }));
  if (!done.length || !saved) return;
  const ok = await o.account.request('POST', '/messages/received', { ids: done }); // now the server can delete them
  if (ok.ok && done.length >= 50 && data === mine) await syncOnce(false);
}

/** Tell friends what has arrived and what has been read: encrypted, like any message. */
async function sendReceipts() {
  const mine = data;
  for (const [id, t] of Object.entries(mine?.threads || {})) {
    const p = people.find((x) => x.id === id && x.status === 'friends');
    if (!online || !p?.devices.length || !(t.got?.length || t.seen?.length)) continue;
    const seen = (t.seen || []).slice(0, BATCH);
    const got = (t.got || []).slice(0, BATCH);
    const uuid = crypto.randomUUID();
    const r = await o.account.request('POST', '/messages', { friend: id, id: uuid, v: 2, envelopes: envelopes(id, p, { id: uuid, at: Date.now(), got, read: seen }) });
    if (data !== mine) return;
    if (!r.ok && r.reason !== 'gone' && r.reason !== 'invalid') continue; // next time
    t.seen = (t.seen || []).filter((x) => !seen.includes(x));
    t.got = (t.got || []).filter((x) => !got.includes(x));
    save();
  }
}

/** One at a time; resolves after a round that started now or later. */
function sync() {
  clearTimeout(timer);
  const run = (running || Promise.resolve()).then(() => syncOnce()).then(sendReceipts).catch(() => {}).then(() => {
    if (running !== run) return;
    running = null;
    clearTimeout(timer);
    if (data) timer = setTimeout(sync, watching.id && watching.focused && online && !link.on ? FAST : SLOW);
  });
  running = run;
  return run;
}

// ---------- Sending ----------
/** Encrypted for every device of both, except this one. */
function envelopes(id, p, payload) {
  const text = JSON.stringify({ chat: id, from: o.account.state().account?.username, to: p.username, ...payload });
  const bytes = Buffer.byteLength(text);
  const plain = Buffer.from(text + ' '.repeat((PAD - (bytes % PAD)) % PAD)); // JSON doesn't mind spaces
  const keys = [...devices.filter((k) => k !== b64(me.pub)), ...p.devices];
  return keys.map((key) => ({ key, body: b64(hpke.seal(me, Buffer.from(key, 'base64'), INFO, Buffer.from(id), plain)) }));
}
async function deliver(id, item) {
  const mine = data;
  const sealed = item.photo && fs.readFileSync(photoFile(item.photo));
  let photo = null; // its id on the server
  let r = null;
  for (let i = 0; i < 3; i++) {
    const p = people.find((x) => x.id === id && x.status === 'friends');
    if (!online || !p?.devices.length || r?.reason === 'conflict') await sync(); // back online, or someone logged in or out
    if (data !== mine) return;
    const now = people.find((x) => x.id === id && x.status === 'friends');
    if (!online) { r = { reason: 'offline' }; break; }
    if (!now) { r = { reason: 'gone' }; break; }
    if (!now.devices.length) { r = { reason: 'away' }; break; }
    if (sealed && !photo) {
      r = await o.account.request('POST', '/photos', { friend: id, body: b64(sealed) }, PHOTO_TIME);
      if (data !== mine) return;
      if (r.ok && !r.id) r = { reason: 'offline' }; // never send the caption without the photo
      if (!r.ok) break;
      photo = r.id;
    }
    const payload = { id: item.id, at: item.at, text: item.text, ...(photo && { photo: { id: photo, key: item.photo.key, w: item.photo.w, h: item.photo.h } }) };
    r = await o.account.request('POST', '/messages', { friend: id, id: item.id, envelopes: envelopes(id, now, payload), ...(photo && { v: 2, photo }) });
    if (data !== mine) return;
    if (r.reason !== 'conflict') break;
  }
  item.state = r.ok ? undefined : 'failed';
  item.error = r.ok ? undefined : r.errors?.form || r.reason;
  save();
  if (r.reason === 'loggedout') changed(); else emit();
}
function queue(id, item) {
  item.state = 'sending';
  emit();
  sending = sending.then(() => deliver(id, item)).catch(() => { item.state = 'failed'; emit(); });
}

// ---------- What the page can do ----------
const simple = async (method, url, body) => {
  const { ok, reason, errors } = await o.account.request(method, url, body);
  if (ok || reason === 'gone') await sync();
  return { ok, reason, errors: errors || {} };
};
const on = (d) => '/friends/' + encodeURIComponent(String(d.id));

const actions = {
  ...team.actions,
  state,
  thread: ({ id }) => {
    const t = thread(id);
    const p = people.find((x) => x.id === id && x.status === 'friends');
    // the page doesn't need the keys
    const items = t?.items.map((x) => (x.photo ? { ...x, photo: { w: x.photo.w, h: x.photo.h, gone: !x.photo.file } } : x));
    return t && { items, receipts: !t.quiet, code: p?.devices.length && devices.length ? safetyCode(p) : null };
  },
  /** Which conversation is on screen, and is the window in front? */
  watch: ({ id, focused }) => {
    watching = { id: id ? String(id) : null, focused: !!focused };
    const t = thread(watching.id);
    if (t?.unread && watching.focused) { markRead(t); save(); emit(); }
    if (data && watching.id && watching.focused) sync();
  },
  add: ({ username }) => simple('POST', '/friends', { username: String(username ?? '') }),
  accept: (d) => simple('POST', on(d) + '/accept'),
  decline: (d) => simple('POST', on(d) + '/decline'),
  /** Stop being friends or cancel a request; the conversation on this computer goes too. */
  remove: async (d) => {
    const r = people.some((p) => p.id === d.id) ? await simple('DELETE', on(d)) : { ok: ready, errors: {} };
    if ((r.ok || r.reason === 'gone') && thread(d.id)) { dropPhotos(thread(d.id).items); delete data.threads[d.id]; save(); emit(); }
    return r;
  },
  /** The profile photo of a friend. */
  face: async ({ id }) => { const r = await o.account.request('GET', on({ id }) + '/photo'); return r.ok ? picture(r.body) : null; },
  profile: async ({ id }) => { const r = await o.account.request('GET', on({ id }) + '/profile'); return r.ok ? r.profile : null; },
  /** The bytes of a photo in a conversation. */
  photo: ({ id, message }) => {
    const p = thread(id)?.items.find((x) => x.id === message && x.photo?.file)?.photo;
    if (!p) return null;
    try {
      const bytes = openPhoto(Buffer.from(p.key, 'base64'), id, fs.readFileSync(photoFile(p)));
      return { type: photoType(bytes), bytes };
    } catch { return null; }
  },
  /** You are typing. Friends who may not see when you have read something, don't see this either. */
  typing: ({ id }) => {
    const t = thread(id);
    if (!t || t.quiet || !link.on || !online || !people.some((p) => p.id === id && p.status === 'friends' && p.online) || Date.now() - (told.get(id) || 0) < TYPING) return;
    told.set(id, Date.now());
    void o.account.request('POST', on({ id }) + '/typing');
  },
  /** May this friend see when you have read something, and that you are typing? */
  receipts: ({ id, on: allowed }) => {
    const t = thread(id);
    if (!t) return;
    t.quiet = !allowed;
    if (t.quiet) t.seen = [];
    save();
    emit();
  },
  /** `photo`: { bytes, w, h }, made smaller by the page; then `text` is the caption. */
  send: ({ id, text, photo }) => {
    const t = thread(id);
    const clean = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '').trim().slice(0, MAX_TEXT);
    if (!t || (!clean && !photo)) return false;
    const item = { id: crypto.randomUUID(), mine: true, text: clean, at: Date.now() };
    if (photo) {
      const bytes = Buffer.from(photo.bytes);
      if (bytes.length > PHOTO_MAX || !photoType(bytes) || !size(photo.w) || !size(photo.h)) return false;
      const key = crypto.randomBytes(32);
      try { item.photo = { w: photo.w, h: photo.h, key: b64(key), file: keepPhoto(sealPhoto(key, id, bytes)) }; } catch { return false; }
    }
    told.delete(id);
    add(t, item);
    queue(id, item);
    save();
    return true;
  },
  retry: ({ id, message }) => {
    const item = thread(id)?.items.find((x) => x.id === message && x.state === 'failed');
    if (item) queue(id, item);
  },
  seen: () => { if (data) { data.ownNote = false; save(); emit(); } },
};

/** For one device of someone in a team, right away; not kept anywhere. */
const whisper = (to) => (data ? team.whisper(to) : Promise.resolve({ ok: false, reason: 'gone' }));

module.exports = { whisper, setup, changed, wipe, actions };
