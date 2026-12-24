// The user's fAIerball account. The server is a separate project (faierball-api).
// The token stays in this process: the pages only see the username, email address and icon.
const fs = require('fs');
const { picture } = require('./picture');

const SERVER = 'https://api.faierball.dev'; // FAIERBALL_API=http://faierball-api.test uses the one on this computer
const OPEN = true; // accounts in released apps too?

/** Same list as app/Enums/Icon.php on the server. */
const ICONS = {
  fireball: '🔥', shrimp: '🍤', fries: '🍟', robot: '🤖', alien: '👽', ghost: '👻', ninja: '🥷', wizard: '🧙',
  dragon: '🐉', unicorn: '🦄', octopus: '🐙', fox: '🦊', panda: '🐼', frog: '🐸', owl: '🦉', raccoon: '🦝',
};

let o = null; // { file, crypt, fetch, lang }
let base = '';
let me = null; // { token, account }
let profile = null; // what friends see, from the server; with your photo in `face`

/** Passwords go over this connection: only https, except to this computer. */
function safeBase(address) {
  try {
    const u = new URL(address);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname.endsWith('.test');
    return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u.origin : '';
  } catch { return ''; }
}

function setup(options) {
  o = options;
  base = safeBase(process.env.FAIERBALL_API || (OPEN || !o.packaged ? SERVER : ''));
  me = null;
  try {
    const saved = JSON.parse(o.crypt.decryptString(Buffer.from(fs.readFileSync(o.file, 'utf8'), 'base64')));
    if (saved.base === base && saved.token) me = { token: saved.token, account: saved.account }; // never send a token to another server
  } catch {}
}

function save(next) {
  if (next?.token !== me?.token) profile = null;
  me = next;
  try {
    if (!me) fs.rmSync(o.file, { force: true });
    else if (o.crypt.isEncryptionAvailable()) fs.writeFileSync(o.file, o.crypt.encryptString(JSON.stringify({ base, ...me })).toString('base64'), { mode: 0o600 });
  } catch {} // then you log in again next time
}

const state = () => ({ enabled: !!base, account: me?.account || null, profile, icons: ICONS });

/** Resolves to { ok, account? } or { ok: false, errors: {field: text}, reason: 'invalid'|'busy'|'offline'|'loggedout'|'conflict'|'gone'|'forbidden' }; never throws. */
async function call(method, path, body, token = me?.token, timeout = 15000) {
  if (!base) return { ok: false, reason: 'offline', errors: {} };
  let r;
  let data = {};
  try {
    r = await o.fetch(base + '/v1' + path, {
      method,
      headers: {
        Accept: 'application/json', 'Accept-Language': o.lang(),
        ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeout),
    });
    if (r.status !== 204) data = await r.json();
  } catch { return { ok: false, reason: 'offline', errors: {} }; }
  if (r.ok) return { ok: true, ...data };
  if (r.status === 401 && token) {
    if (me?.token === token) save(null);
    return { ok: false, reason: 'loggedout', errors: {} };
  }
  if (r.status === 422) {
    const errors = Object.fromEntries(Object.entries(data.errors || {}).map(([k, v]) => [k, String([].concat(v)[0])]));
    return { ok: false, reason: 'invalid', errors: Object.keys(errors).length ? errors : { form: String(data.message || '') } };
  }
  return { ok: false, reason: { 403: 'forbidden', 429: 'busy', 409: 'conflict', 404: 'gone' }[r.status] || 'offline', errors: {} };
}

/** For lib/friends.js, not for the pages: anything as the user who is logged in. */
const request = (method, path, body, timeout) => (me ? call(method, path, body, me.token, timeout) : Promise.resolve({ ok: false, reason: 'loggedout', errors: {} }));
/** Whose conversations are these? Empty when logged out. */
const identity = () => (me?.account ? base + ' ' + me.account.username.toLowerCase() : '');

/** What the pages get to see: never the token. */
const result = ({ ok, reason, errors }) => ({ ok, reason: reason === 'gone' || reason === 'conflict' ? 'offline' : reason, errors: errors || {}, ...state() });

async function enter(path, body) {
  const r = await call('POST', path, body, null);
  if (r.ok) { save({ token: r.token, account: r.account }); await loadProfile(); }
  return result(r);
}
const text = (v) => String(v ?? '');
const newAccount = (d) => ({ username: text(d.username), email: text(d.email), icon: text(d.icon), password: text(d.password) });
const code = (d) => text(d.code).replace(/\s/g, ''); // people paste "123 456"
/** Two steps each: first a code by email, then the rest with that code. */
const registerCode = async (d) => result(await call('POST', '/account/code', newAccount(d), null));
const register = (d) => enter('/account', { ...newAccount(d), code: code(d) });
const resetCode = async (d) => result(await call('POST', '/password/code', { email: text(d.email) }, null));
const reset = (d) => enter('/password/reset', { email: text(d.email), code: code(d), password: text(d.password) });
const login = (d) => enter('/session', { login: text(d.login), password: text(d.password) });

async function own(method, path, body) {
  const token = me?.token;
  if (!token) return result({ ok: false, reason: 'loggedout' });
  const r = await call(method, path, body, token);
  if (r.ok && r.account && me?.token === token) save({ token, account: r.account });
  return result(r);
}

// ---------- The profile ----------
async function keepProfile(p, token) {
  if (!p) return;
  let face = p.photo && profile?.photo === p.photo ? profile.face : null;
  if (p.photo && !face) face = picture((await call('GET', '/profile/photo', undefined, token)).body);
  if (me?.token === token) profile = { ...p, face };
}
async function loadProfile() {
  const token = me?.token;
  if (!token) return;
  const r = await call('GET', '/profile', undefined, token);
  if (r.ok) await keepProfile(r.profile, token);
}
async function change(method, path, body) {
  const token = me?.token;
  if (!token) return result({ ok: false, reason: 'loggedout' });
  const r = await call(method, path, body, token);
  if (r.ok) await keepProfile(r.profile, token);
  return result(r);
}
/** People paste a link, or write @name. */
function handle(v) {
  const name = text(v).trim().replace(/^(https?:\/\/)?([\w-]+\.)*(github|instagram|linkedin)\.com\/(in\/)?/i, '').replace(/^@/, '').split(/[/?#]/)[0];
  try { return decodeURIComponent(name); } catch { return name; }
}
async function refresh() {
  const r = await own('GET', '/account');
  if (!r.ok) return r;
  await loadProfile();
  return result(r);
}
/** The username and email address are chosen once. */
async function update(d) {
  const r = await own('PATCH', '/account', { icon: text(d.icon) });
  if (!r.ok || !profile) return r; // without the profile we would erase it
  return change('PUT', '/profile', {
    bio: text(d.bio).replace(/\s+/g, ' ').trim(), github: handle(d.github), instagram: handle(d.instagram), linkedin: handle(d.linkedin),
    show_tokens: !!d.show_tokens, show_days: !!d.show_days,
  });
}
/** `bytes`: a small square photo, or nothing to remove it. */
const photo = (d) => (d.bytes ? change('PUT', '/profile/photo', { body: Buffer.from(d.bytes).toString('base64') }) : change('DELETE', '/profile/photo'));
const sharesTokens = () => !!profile?.show_tokens;

const password = (d) => own('PUT', '/account/password', { current_password: text(d.current_password), password: text(d.password) });
async function logout() {
  await own('DELETE', '/session'); // without a connection you are still logged out here
  save(null);
  return result({ ok: true });
}
async function remove(d) {
  const r = await own('DELETE', '/account', { current_password: text(d.current_password) });
  if (!r.ok) return r;
  save(null);
  return result({ ok: true });
}

module.exports = { setup, request, identity, state, sharesTokens, photo, refresh, registerCode, register, resetCode, reset, login, logout, update, password, remove };
