// The friends part of faierball-api, in memory, for the tests. Every message that passes is kept in `seen`.
const path = require('path');

function fakeServer() {
  const s = { teams: [], posts: [], friendships: [], devices: [], mail: [], photos: {}, profiles: {}, seen: [], last: {}, n: 0 };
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
  // Teams, with the same rules as TeamController
  const keysOf = (user) => s.devices.filter((x) => x.user === user).map((x) => x.key);
  const give = (t, device, list) => { for (const e of list) if (t.members.some((m) => keysOf(m.user).includes(e.key)) && !t.keys[e.key]) t.keys[e.key] = { from: device.key, body: e.body }; };
  const showTeam = (t, who, device) => {
    const own = t.members.find((m) => m.user === who.user);
    const { id, uid, version, generation, stale, body } = t;
    return { id, uid, version, generation, stale, body, role: own.role, joined: own.joined, key: t.keys[device?.key] || null, members: t.members.map((m) => ({
      id: m.id, me: m === own, username: m.user, icon: 'robot', role: m.role, joined: m.joined, devices: own.joined ? keysOf(m.user) : [], missing: own.joined ? keysOf(m.user).filter((k) => !t.keys[k]) : [], status: own.joined ? keysOf(m.user).filter((k) => t.status?.[k]).map((k) => ({ key: k, body: t.status[k] })) : [] })) };
  };
  function teams(who, method, url, d, device) {
    const [, , id, what, mid] = url.split('/');
    if (d.body) s.seen.push(d);
    if (!id) {
      const t = { id: 'T' + ++s.n, uid: d.uid, body: d.body, version: 1, generation: 1, stale: false, keys: {}, members: [{ id: 'M' + ++s.n, user: who.user, role: 'owner', joined: true }] };
      s.teams.push(t);
      give(t, device, d.envelopes);
      news(who.user);
      return [201, { id: t.id }];
    }
    const t = s.teams.find((x) => x.id === id);
    const own = t?.members.find((m) => m.user === who.user);
    if (!own || (!own.joined && what !== 'accept' && !(method === 'DELETE' && mid === own.id))) return [404, {}];
    const all = t.members.map((m) => m.user);
    const other = t.members.find((m) => m.id === mid);
    const done = (status = 204, data = {}) => { news(...all, ...t.members.map((m) => m.user)); return [status, data]; };
    if (what === 'accept') { own.joined = true; return done(); }
    if (what === 'posts') { s.posts.push({ id: ++s.n, team: t.id, user: who.user, uuid: d.id, key: device.key, body: d.body }); return done(201); }
    if (what === 'status') {
      s.told = (s.told || 0) + 1;
      t.status ||= {};
      if (method === 'DELETE') delete t.status[device.key];
      else if (d.body) t.status[device.key] = d.body;
      else return t.status[device.key] ? [204] : [404, {}];
      return done();
    }
    if (what === 'key') { delete t.keys[device.key]; return done(); }
    if (what === 'keys') { if (d.generation !== t.generation) return [409, {}]; give(t, device, d.envelopes); return done(); }
    if (what === 'rotate') {
      if (own.role === 'member') return [403, {}];
      if (d.version !== t.version) return [409, {}];
      Object.assign(t, { body: d.body, version: t.version + 1, generation: t.generation + 1, stale: false, keys: {} });
      give(t, device, d.envelopes);
      return done(200, { version: t.version, generation: t.generation });
    }
    if (what === 'live') {
      const to = s.devices.find((x) => x.key === d.key && t.members.some((m) => m.user === x.user && m.joined));
      if (!to || !s.live) return [404, {}];
      if (d.body.length > 8000) return [422, {}];
      (s.lives ||= []).push(d.body);
      for (const x of s.sockets) if (x.channel === channels.get(to.session)) setTimeout(() => x.say('live', { team: t.id, member: own.id, key: device.key, body: d.body }));
      return [204];
    }
    if (what === 'photos' && method === 'POST') { const id = 'T'.padEnd(20, '0') + String(++s.n).padStart(6, '0'); (t.photos ||= {})[id] = d.body; return done(201, { id }); }
    if (what === 'photos') { const body = t.photos?.[url.split('/').pop()]; return body ? done(200, { body }) : [404, {}]; }
    if (what === 'members' && method === 'POST') {
      const f = s.friendships.find((x) => x.id === d.friend && x.ok);
      if (own.role === 'member') return [403, {}];
      if (d.generation !== t.generation) return [409, {}];
      const user = f.from === who.user ? f.to : f.from;
      if (all.includes(user)) return [422, { errors: { form: ['Zit er al in'] } }];
      t.members.push({ id: 'M' + ++s.n, user, role: 'member', joined: false });
      give(t, device, d.envelopes);
      return done(201);
    }
    if (what === 'members' && method === 'PATCH') { if (own.role !== 'owner') return [403, {}]; other.role = d.role; return done(); }
    if (what === 'members') {
      if (other !== own && own.role === 'member') return [403, {}];
      t.members = t.members.filter((m) => m !== other);
      keysOf(other.user).forEach((k) => delete t.keys[k]);
      t.stale = true;
      if (other.role === 'owner' && t.members[0]) t.members[0].role = 'owner';
      if (!t.members.length) s.teams = s.teams.filter((x) => x !== t);
      return done();
    }
    if (method === 'DELETE') { if (own.role !== 'owner') return [403, {}]; s.teams = s.teams.filter((x) => x !== t); return done(); }
    if (d.version !== t.version) return [409, {}];
    Object.assign(t, { body: d.body, version: t.version + 1 });
    return done(200, { version: t.version });
  }
  /** `who`: { user, session }. Returns [status, data]. */
  s.handle = (who, method, url, d = {}) => {
    s.last[who.user] = Date.now();
    const device = s.devices.find((x) => x.session === who.session);
    const keys = (user) => s.devices.filter((x) => x.user === user).map((x) => x.key);
    const other = (f) => (f.from === who.user ? f.to : f.from);
    const f = s.friendships.find((x) => url.startsWith('/friends/' + x.id) || x.id === d.friend);
    if (url === '/broadcasting/auth') return d.channel_name === channelOf(who) ? [200, { auth: 'signed ' + d.channel_name }] : [403, {}];
    if (url.startsWith('/teams') && !s.old) return teams(who, method, url, d, device);
    if (url.startsWith('/sync')) {
      s.syncs = (s.syncs || 0) + 1;
      const v = url.includes('v=2') ? 2 : 1;
      if (device) device.v = v;
      return [200, {
        live: s.live && device ? { url: s.live === true ? 'wss://ws.test:443' : s.live, key: 'k', channel: channelOf(who) } : null,
        ...(url.includes('teams=1') && !s.old && { teams: s.teams.filter((t) => t.members.some((m) => m.user === who.user)).map((t) => showTeam(t, who, device)) }),
        ...(/posts=\d/.test(url) && !s.old && { posts: s.posts.filter((p) => p.id > +/posts=(\d+)/.exec(url)[1] && s.teams.some((t) => t.id === p.team && t.members.some((m) => m.user === who.user && m.joined))).slice(0, 50).map((p) => ({ ...p, user: undefined, member: s.teams.find((t) => t.id === p.team).members.find((m) => m.user === p.user)?.id || null })) }),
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
  const app = { friends: require(file), user, session: Symbol(user), news: [], came: [], invited: [], heard: [], offline: false, dir: path.join(dir) };
  const crypt = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
  app.start = () => app.friends.setup({
    dir, crypt, live: { Socket: s?.Socket, wait: () => 50 }, onLive: (m) => app.onLive?.(m), onChange: (st) => { app.state = st; }, onMessage: (m) => app.news.push(m.username), onOnline: (m) => app.came.push(m.username), onInvite: (t) => app.invited.push(t.name), onPost: (t, p) => { app.heard.push(p); app.onPost?.(t, p); },
    account: {
      identity: () => 'test ' + user.toLowerCase(), state: () => ({ account: { username: user } }),
      request: request || (async (method, url, body) => {
        if (app.offline) return { ok: false, reason: 'offline', errors: {} };
        const [status, data] = s.handle(app, method, url, body && JSON.parse(JSON.stringify(body)));
        if (status < 300) return { ok: true, ...structuredClone(data) };
        return { ok: false, reason: { 403: 'forbidden', 404: 'gone', 409: 'conflict', 422: 'invalid' }[status], errors: Object.fromEntries(Object.entries(data.errors || {}).map(([k, v]) => [k, v[0]])) };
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
