// The friends part of faierball-api, in memory, for the tests. Every message that passes is kept in `seen`.
const path = require('path');

function fakeServer() {
  const s = { friendships: [], devices: [], mail: [], seen: [], last: {}, n: 0 };
  /** `who`: { user, session }. Returns [status, data]. */
  s.handle = (who, method, url, d = {}) => {
    s.last[who.user] = Date.now();
    const device = s.devices.find((x) => x.session === who.session);
    const keys = (user) => s.devices.filter((x) => x.user === user).map((x) => x.key);
    const other = (f) => (f.from === who.user ? f.to : f.from);
    const f = s.friendships.find((x) => url.startsWith('/friends/' + x.id) || x.id === d.friend);
    if (url === '/sync') {
      return [200, {
        device: device?.key || null, devices: keys(who.user),
        friends: s.friendships.filter((x) => x.from === who.user || x.to === who.user).map((x) => ({
          id: x.id, username: other(x), icon: 'robot', status: x.ok ? 'friends' : x.from === who.user ? 'outgoing' : 'incoming', devices: x.ok ? keys(other(x)) : [],
          ...(x.ok && { online: Date.now() - s.last[other(x)] < 60000, last_seen: s.last[other(x)] ? new Date(s.last[other(x)]).toISOString() : null }),
        })),
        messages: s.mail.filter((m) => m.to === device?.key).slice(0, 50).map(({ to, ...m }) => ({ ...m, mine: m.user === who.user })),
      }];
    }
    if (url === '/device') { s.devices = s.devices.filter((x) => x !== device && x.key !== d.public_key); s.devices.push({ ...who, key: d.public_key }); return [204]; }
    if (url === '/friends') {
      if (d.username === 'nobody') return [422, { errors: { username: ['Niemand heet zo'] } }];
      s.friendships.push({ id: 'F' + ++s.n, from: who.user, to: d.username, ok: false });
      return [201, {}];
    }
    if (url.endsWith('/accept')) { f.ok = true; return [204]; }
    if (method === 'DELETE' || url.endsWith('/decline')) { s.friendships = s.friendships.filter((x) => x !== f); return [204]; }
    if (url === '/messages') {
      if (!f?.ok) return [404, {}];
      const all = [...keys(who.user), ...keys(other(f))].filter((k) => k !== device.key);
      if (all.sort().join() !== d.envelopes.map((e) => e.key).sort().join()) return [409, {}];
      for (const e of d.envelopes) { const m = { id: ++s.n, friend: f.id, user: who.user, key: device.key, body: e.body, to: e.key }; s.mail.push(m); s.seen.push(m); }
      return [201, {}];
    }
    if (url === '/messages/received') { s.mail = s.mail.filter((m) => !(m.to === device.key && d.ids.includes(m.id))); return [204]; }
    return [404, {}];
  };
  return s;
}

/** One running app: its own copy of lib/friends.js. `request`: like in lib/account.js, or null to use the fake server `s`. */
function client(s, user, dir, request = null) {
  const file = require.resolve('../lib/friends.js');
  delete require.cache[file];
  const app = { friends: require(file), user, session: Symbol(user), news: [], offline: false, dir: path.join(dir) };
  const crypt = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
  app.start = () => app.friends.setup({
    dir, crypt, onChange: (st) => { app.state = st; }, onMessage: (m) => app.news.push(m.username),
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
  app.chat = (id) => (app.do('thread', { id })?.items || []).map((x) => (x.note ? `[${x.note}]` : `${x.mine ? '>' : '<'}${x.text}${x.state ? ' ' + x.state : ''}`));
  return app;
}
module.exports = { fakeServer, client };
