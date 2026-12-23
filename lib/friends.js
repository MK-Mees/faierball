// Friends and messages. Messages are end-to-end encrypted: each app has its own key, whose private half stays on this
// computer, and a message is encrypted separately for every device of both people. The server (faierball-api) is only a
// mailbox. The conversations themselves are kept here, in a file that only this user of this computer can read.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const hpke = require('./hpke');

const INFO = Buffer.from('faierball chat 1');
const MAX_TEXT = 2000;
const KEEP = 500; // messages per friend
const PAD = 256; // so the size says little about the text
const REPLAY = 31 * 86400e3; // the server keeps messages for 30 days; anything older was sent again
const FAST = 4000; // while you look at a conversation
const SLOW = 20000;

let o = null; // { dir, crypt, account, onChange(state), onMessage(friend) }
let data = null; // what is in the file: { jwk, own, ownNote, threads }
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

const b64 = (buf) => buf.toString('base64');
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

function setup(options) { o = options; changed(); }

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
function wipe(id) { for (const end of ['', '.new', '.unreadable']) try { fs.rmSync(fileOf(id) + end, { force: true }); } catch {} }

// ---------- What the page sees ----------
const thread = (id) => (data && Object.hasOwn(data.threads, id) ? data.threads[id] : null);
const lastOf = (t) => { const m = t?.items.findLast((x) => x.text !== undefined); return m ? { text: m.text.slice(0, 80), mine: m.mine, at: m.at } : null; };
function state() {
  const list = people.map((p) => { const t = p.status === 'friends' ? thread(p.id) : null; return { id: p.id, username: p.username, icon: p.icon, status: p.status, unread: t?.unread || 0, last: lastOf(t), online: online && !!p.online, seen: Date.parse(p.last_seen) || null }; });
  // Before the first answer, or when a friendship ended: what we have here can still be read
  for (const [id, t] of Object.entries(data?.threads || {})) {
    if (!people.some((p) => p.id === id)) list.push({ id, username: t.name, icon: t.icon, status: ready ? 'gone' : 'friends', unread: t.unread, last: lastOf(t) });
  }
  return { me: o.account.state().account?.username || null, online, ready, ownNote: !!data?.ownNote, people: list };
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
  if (t.items.length > KEEP) t.items.splice(0, t.items.length - KEEP);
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
  if (typeof p.id !== 'string' || typeof p.text !== 'string' || !p.text || p.text.length > MAX_TEXT || !Number.isFinite(p.at) || p.at < Date.now() - REPLAY) throw new Error('Bad message');
  return { id: p.id, mine: !!m.mine, text: p.text, at: Math.min(p.at, Date.now()) };
}

function receive(m) {
  const t = thread(m.friend);
  if (!t) return null; // no friends any more
  let item;
  try { item = read(m, t); } catch { add(t, { note: 'unreadable', at: Date.now() }); return null; }
  if (m.mine) meetOwn(m.key); else meet(t, m.key);
  if (t.items.some((x) => x.id === item.id && x.mine === item.mine)) return null; // arrived twice
  add(t, item);
  if (m.mine) { t.unread = 0; return null; }
  if (watching.id === m.friend && watching.focused) return null;
  t.unread++;
  return m.friend;
}

async function syncOnce(retry = true) {
  const mine = data;
  const r = await o.account.request('GET', '/sync');
  if (data !== mine || !mine) return;
  online = r.ok;
  if (r.reason === 'loggedout') { changed(); return; }
  if (!r.ok) { emit(); return; }
  if (r.device !== b64(me.pub)) {
    const put = retry && await o.account.request('PUT', '/device', { public_key: b64(me.pub) });
    if (data === mine && put?.ok) await syncOnce(false);
    return;
  }
  const before = JSON.stringify(mine);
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
  const news = new Set(r.messages.map(receive).filter(Boolean));
  const saved = JSON.stringify(mine) === before || save();
  emit();
  news.forEach((id) => o.onMessage({ id, username: mine.threads[id].name }));
  if (!r.messages.length || !saved) return;
  const ok = await o.account.request('POST', '/messages/received', { ids: r.messages.map((m) => m.id) }); // now the server can delete them
  if (ok.ok && r.messages.length >= 50 && data === mine) await syncOnce(false);
}

/** One at a time; resolves after a round that started now or later. */
function sync() {
  clearTimeout(timer);
  const run = (running || Promise.resolve()).then(syncOnce).catch(() => {}).then(() => {
    if (running !== run) return;
    running = null;
    clearTimeout(timer);
    if (data) timer = setTimeout(sync, watching.id && watching.focused && online ? FAST : SLOW);
  });
  running = run;
  return run;
}

// ---------- Sending ----------
async function deliver(id, item) {
  const mine = data;
  const t = thread(id);
  const text = JSON.stringify({ chat: id, from: o.account.state().account?.username, to: t.name, id: item.id, at: item.at, text: item.text });
  const bytes = Buffer.byteLength(text);
  const plain = Buffer.from(text + ' '.repeat((PAD - (bytes % PAD)) % PAD)); // JSON doesn't mind spaces
  let r = null;
  for (let i = 0; i < 3; i++) {
    const p = people.find((x) => x.id === id && x.status === 'friends');
    if (!online || !p?.devices.length || r?.reason === 'conflict') await sync(); // back online, or someone logged in or out
    if (data !== mine) return;
    const now = people.find((x) => x.id === id && x.status === 'friends');
    if (!online) { r = { reason: 'offline' }; break; }
    if (!now) { r = { reason: 'gone' }; break; }
    if (!now.devices.length) { r = { reason: 'away' }; break; }
    const keys = [...devices.filter((k) => k !== b64(me.pub)), ...now.devices];
    const envelopes = keys.map((key) => ({ key, body: b64(hpke.seal(me, Buffer.from(key, 'base64'), INFO, Buffer.from(id), plain)) }));
    r = await o.account.request('POST', '/messages', { friend: id, id: item.id, envelopes });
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
  state,
  thread: ({ id }) => {
    const t = thread(id);
    const p = people.find((x) => x.id === id && x.status === 'friends');
    return t && { items: t.items, code: p?.devices.length && devices.length ? safetyCode(p) : null };
  },
  /** Which conversation is on screen, and is the window in front? */
  watch: ({ id, focused }) => {
    watching = { id: id ? String(id) : null, focused: !!focused };
    const t = thread(watching.id);
    if (t?.unread && watching.focused) { t.unread = 0; save(); emit(); }
    if (data && watching.id && watching.focused) sync();
  },
  add: ({ username }) => simple('POST', '/friends', { username: String(username ?? '') }),
  accept: (d) => simple('POST', on(d) + '/accept'),
  decline: (d) => simple('POST', on(d) + '/decline'),
  /** Stop being friends or cancel a request; the conversation on this computer goes too. */
  remove: async (d) => {
    const r = people.some((p) => p.id === d.id) ? await simple('DELETE', on(d)) : { ok: ready, errors: {} };
    if ((r.ok || r.reason === 'gone') && thread(d.id)) { delete data.threads[d.id]; save(); emit(); }
    return r;
  },
  send: ({ id, text }) => {
    const t = thread(id);
    const clean = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '').trim().slice(0, MAX_TEXT);
    if (!t || !clean) return false;
    const item = { id: crypto.randomUUID(), mine: true, text: clean, at: Date.now() };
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

module.exports = { setup, changed, wipe, actions };
