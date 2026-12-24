// The friends part of faierball-api, in memory, for the tests. Every message that passes is kept in `seen`.
const path = require('path');

function fakeServer() {
  const s = { friendships: [], devices: [], mail: [], photos: {}, profiles: {}, seen: [], last: {}, n: 0 };
  // The open connection: set s.live to true (or an address) to offer it. `s.sockets` are the apps that are connected.
  s.live = false;
  s.sockets = [];
  s.Socket = class {
    constructor(url) { this.url = url; s.sockets.push(this); setTimeout(() => this.say('pusher:connection_established', { socket_id: '1.' + s.sockets.length, activity_timeout: 30 })); }
    say(event, data = {}, channel = this.channel) { if (s.sockets.includes(this)) this.onmessage({ data: JSON.stringify({ event, data: JSON.stringify(data), channel }) }); }
    send(text) { const m = JSON.parse(text); if (m.event === 'pusher:subscribe' && m.data.auth === 'signed ' + m.data.channel) { this.channel = m.data.channel; this.say('pusher_internal:subscription_succeeded'); } }
    close() { s.sockets = s.sockets.filter((x) => x !== this); }
    lost() { this.close(); this.onclose(); }
  };
  const tell = (event, data, ...users) => { for (const x of s.sockets) if (users.some((u) => x.channel?.startsWith('private-' + u + '-'))) setTimeout(() => x.say(event, data)); };
  const news = (...users) => tell('news', {}, ...users);
  const channels = new Map();
  const channelOf = (who) => { if (!channels.has(who.session)) channels.set(who.session, `private-${who.user}-${channels.size}`); return channels.get(who.session); };
  /** `who`: { user, session }. Returns [status, data]. */
  s.handle = (who, method, url, d = {}) => {
    s.last[who.user] = Date.now();
    const device = s.devices.find((x) => x.session === who.session);
    const keys = (user) => s.devices.filter((x) => x.user === user).map((x) => x.key);
    const other = (f) => (f.from === who.user ? f.to : f.from);
    const f = s.friendships.find((x) => url.startsWith('/friends/' + x.id) || x.id === d.friend);
    if (url === '/broadcasting/auth') return d.channel_name === channelOf(who) ? [200, { auth: 'signed ' + d.channel_name }] : [403, {}];
    if (url.startsWith('/sync')) {
      s.syncs = (s.syncs || 0) + 1;
      const v = url.includes('v=2') ? 2 : 1;
      if (device) device.v = v;
      return [200, {
        live: s.live && device ? { url: s.live === true ? 'wss://ws.test:443' : s.live, key: 'k', channel: channelOf(who) } : null,
        device: device?.key || null, devices: keys(who.user),
        friends: s.friendships.filter((x) => x.from === who.user || x.to === who.user).map((x) => ({
          id: x.id, username: other(x), icon: 'robot', status: x.ok ? 'friends' : x.from === who.user ? 'outgoing' : 'incoming', devices: x.ok ? keys(other(x)) : [],
          ...(x.ok && { photo: s.profiles[other(x)]?.photo || null, online: Date.now() - s.last[other(x)] < 60000, last_seen: s.last[other(x)] ? new Date(s.last[other(x)]).toISOString() : null }),
        })),
        messages: s.mail.filter((m) => m.to === device?.key && (m.v || 1) <= v).slice(0, 50).map(({ to, ...m }) => ({ ...m, mine: m.user === who.user })),
      }];
    }
    if (url === '/device') { s.devices = s.devices.filter((x) => x !== device && x.key !== d.public_key); s.devices.push({ ...who, key: d.public_key }); return [204]; }
    if (url === '/friends') {
      if (d.username === 'nobody') return [422, { errors: { username: ['Niemand heet zo'] } }];
      s.friendships.push({ id: 'F' + ++s.n, from: who.user, to: d.username, ok: false });
      return [201, {}];
    }
    if (/^\/friends\/\w+\/(profile|photo)$/.test(url)) {
      const p = f?.ok && s.profiles[other(f)];
      if (!p || (url.endsWith('/photo') && !p.face)) return [404, {}];
      return [200, url.endsWith('/photo') ? { body: p.face } : { profile: { ...p, face: undefined } }];
    }
    if (url.endsWith('/typing')) { if (!f?.ok) return [404, {}]; s.typed = (s.typed || 0) + 1; tell('typing', { friend: f.id }, other(f)); return [204]; }
    if (url.endsWith('/accept')) { f.ok = true; return [204]; }
    if (method === 'DELETE' || url.endsWith('/decline')) { s.friendships = s.friendships.filter((x) => x !== f); return [204]; }
    if (url === '/photos') { if (!f?.ok) return [404, {}]; const id = 'P'.padEnd(26, '0').slice(0, 20) + String(++s.n).padStart(6, '0'); s.photos[id] = d.body; return [201, { id }]; }
    if (url.startsWith('/photos/')) { const id = url.slice(8); return s.photos[id] && s.mail.some((m) => m.photo === id && m.to === device.key) ? [200, { body: s.photos[id] }] : [404, {}]; }
    if (url === '/messages') {
      if (!f?.ok) return [404, {}];
      const all = [...keys(who.user), ...keys(other(f))].filter((k) => k !== device.key);
      if (all.sort().join() !== d.envelopes.map((e) => e.key).sort().join()) return [409, {}];
      for (const e of d.envelopes) {
        if (d.v === 2 && !d.photo && s.devices.find((x) => x.key === e.key).v !== 2) continue; // a receipt, for an older app
        const m = { id: ++s.n, friend: f.id, user: who.user, key: device.key, body: e.body, to: e.key, v: d.v || 1, photo: d.photo };
        s.mail.push(m);
        if (d.v !== 2) s.seen.push(m);
      }
      news(who.user, other(f));
      return [201, {}];
    }
    if (url === '/messages/received') {
      s.mail = s.mail.filter((m) => !(m.to === device.key && d.ids.includes(m.id)));
      for (const id of Object.keys(s.photos)) if (!s.mail.some((m) => m.photo === id)) delete s.photos[id];
      return [204];
    }
    return [404, {}];
  };
  return s;
}

/** One running app: its own copy of lib/friends.js. `request`: like in lib/account.js, or null to use the fake server `s`. */
function client(s, user, dir, request = null) {
  const file = require.resolve('../lib/friends.js');
  delete require.cache[file];
  const app = { friends: require(file), user, session: Symbol(user), news: [], came: [], offline: false, dir: path.join(dir) };
  const crypt = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
  app.start = () => app.friends.setup({
    dir, crypt, live: { Socket: s?.Socket, wait: () => 50 }, onChange: (st) => { app.state = st; }, onMessage: (m) => app.news.push(m.username), onOnline: (m) => app.came.push(m.username),
    account: {
      identity: () => 'test ' + user.toLowerCase(), state: () => ({ account: { username: user } }),
      request: request || (async (method, url, body) => {
        if (app.offline) return { ok: false, reason: 'offline', errors: {} };
        const [status, data] = s.handle(app, method, url, body && JSON.parse(JSON.stringify(body)));
        if (status < 300) return { ok: true, ...structuredClone(data) };
        return { ok: false, reason: { 404: 'gone', 409: 'conflict', 422: 'invalid' }[status], errors: Object.fromEntries(Object.entries(data.errors || {}).map(([k, v]) => [k, v[0]])) };
      }),
    },
  });
  app.do = (action, d = {}) => app.friends.actions[action](d);
  /** Ask the server right away. */
  app.sync = async (id = 'x') => { app.do('watch', { id, focused: true }); app.do('watch', { id: null, focused: false }); await new Promise((r) => setTimeout(r, 30)); };
  app.chat = (id) => (app.do('thread', { id })?.items || []).map((x) => (x.note ? `[${x.note}]` : `${x.mine ? '>' : '<'}${x.photo ? '[photo] ' : ''}${x.text}${x.state ? ' ' + x.state : ''}`));
  return app;
}
module.exports = { fakeServer, client };
