// Teams: people who share projects. The name of a team and its projects are encrypted with a key of the team, and that
// key is encrypted for every device of every member. The server knows who is in a team, not what it is called or shares.
// Part of lib/friends.js, which passes on what the server says (`ctx`) and keeps `data.teams` in its file.
const crypto = require('crypto');
const hpke = require('./hpke');

const INFO = Buffer.from('faierball team 1');
const PAD = 256; // so the size says little about the text
const MAX_NAME = 40;
const MAX_PROJECTS = 200;
const BEAT = 60e3; // say again that nothing has changed
const MAX_FILES = 100;
const TALK = 200; // kept per team
const MAX_POST = 6000;
const MAX_RULES = 20; // agreements per project
const KINDS = ['chat', 'issue', 'made', 'rule', 'plan', 'agree', 'event', 'ask', 'taking', 'answer', 'tell', 'request', 'reply'];
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;

const b64 = (buf) => buf.toString('base64');
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const cleanName = (text) => String(text ?? '').replace(/[\0-\x1f\x7f]/g, ' ').trim().slice(0, MAX_NAME);

function seal(key, aad, body) {
  const text = Buffer.from(JSON.stringify(body));
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(aad);
  return b64(Buffer.concat([iv, c.update(text), c.update(' '.repeat((PAD - (text.length % PAD)) % PAD)), c.final(), c.getAuthTag()]));
}
function open(key, aad, sealed) {
  const raw = Buffer.from(sealed, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 }).setAAD(aad).setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString('utf8'));
}
const sealBody = (key, body) => seal(key, INFO, body);
function openBody(key, sealed) {
  const b = open(key, INFO, sealed);
  if (typeof b.uid !== 'string' || !cleanName(b.name) || !Array.isArray(b.projects)) throw new Error('Bad team');
  return { uid: b.uid, name: cleanName(b.name), loose: b.loose === true, projects: b.projects.filter((r) => typeof r === 'string' && REPO.test(r)).slice(0, MAX_PROJECTS), rules: cleanRules(b.rules) };
}
/** What was agreed on per project: { "owner/repo" in lower case: [{ id, text }] } */
function cleanRules(rules) {
  const good = {};
  for (const [repo, list] of Object.entries(rules && typeof rules === 'object' ? rules : {}).slice(0, MAX_PROJECTS)) {
    if (!REPO.test(repo) || !Array.isArray(list)) continue;
    const kept = list.filter((x) => x && typeof x.id === 'string' && typeof x.text === 'string').slice(0, MAX_RULES).map((x) => ({ id: text(x.id, 40), text: text(x.text, 300) }));
    if (kept.length) good[repo.toLowerCase()] = kept;
  }
  return good;
}

/** What someone works on: `projects` of { repo, branch, issue, title, files, claude }. The device is part of it, so the server can't pass it off as someone else's. */
const forStatus = (uid, device) => Buffer.from(`faierball status 1 ${uid} ${device}`);
const text = (x, n) => String(x ?? '').replace(/[\0-\x1f\x7f]/g, ' ').slice(0, n);
const cleanStatus = (list) => (Array.isArray(list) ? list : []).filter((p) => p && REPO.test(p.repo)).slice(0, 20).map((p) => ({
  repo: p.repo, branch: text(p.branch, 100), issue: Number.isInteger(p.issue) && p.issue > 0 ? p.issue : null, title: text(p.title, 100),
  files: (Array.isArray(p.files) ? p.files : []).filter((f) => typeof f === 'string').slice(0, MAX_FILES).map((f) => text(f, 200)),
  claude: ['busy', 'waiting', 'done', 'failed', 'live'].includes(p.claude) ? p.claude : '',
  watch: !!p.watch, // can this app be asked to watch along?
  answers: !!p.answers, // may the Claudes of others ask this one something?
}));

/** Something said in a team: the sender is part of it, so the server can't put it in someone else's mouth. */
const forPost = (uid, device, id) => Buffer.from(`faierball post 1 ${uid} ${device} ${id}`);
const long = (x) => String(x ?? '').replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '').trim().slice(0, MAX_POST);
function cleanPost(p) {
  if (!KINDS.includes(p.kind) || !REPO.test(p.repo) || !Number.isFinite(p.at)) throw new Error('Bad post');
  if (p.photo && (!/^[0-9a-z]{26}$/i.test(p.photo.id) || Buffer.from(String(p.photo.key), 'base64').length !== 32 || ![p.photo.w, p.photo.h].every((n) => Number.isInteger(n) && n > 0 && n <= 20000))) throw new Error('Bad picture');
  return { ...(p.photo && { photo: { id: p.photo.id, key: String(p.photo.key), w: p.photo.w, h: p.photo.h } }), ...(p.pic && { pic: text(p.pic, 40) }), ...(p.title && { title: text(p.title, 200) }), ...(Number.isInteger(p.number) && p.number > 0 && { number: p.number }), kind: p.kind, repo: p.repo, at: Math.min(p.at, Date.now()), to: p.to ? text(p.to, 40) : null, re: p.re ? text(p.re, 40) : null, text: long(p.text), claude: !!p.claude, ok: p.ok !== false, tokens: Number.isInteger(p.tokens) && p.tokens > 0 ? p.tokens : 0 };
}

/** ctx: { data(), me(), devices(), friends(), friendKeys(), request(), sync(), save(), emit(), onPost(team, item) } */
function teams(ctx) {
  const asked = new Set(); // keys that we could not open and gave back
  const working = new Map(); // team -> what the others are doing now; not kept on disk
  const said = new Map(); // team -> { text, at, generation }: what we last told them
  const all = () => ctx.data()?.teams || {};
  const get = (id) => (Object.hasOwn(all(), id) ? all()[id] : null);
  const keyOf = (t) => Buffer.from(t.key, 'base64');
  const envelopes = (keys, t, generation = t.generation) => [...new Set(keys)].map((k) => ({
    key: k, body: b64(hpke.seal(ctx.me(), Buffer.from(k, 'base64'), INFO, Buffer.from(t.uid), Buffer.from(JSON.stringify({ key: t.key, generation })))),
  }));
  const devicesOf = (s) => s.members.flatMap((m) => m.devices);

  /** What the server says about one team, checked. Without a key that we can trust it stays `locked`. */
  function read(s, t) {
    if (s.generation < (t.generation || 0) || (s.generation === t.generation && s.version < (t.version || 0))) return; // never back to an older key or list
    let key = t.key && t.generation === s.generation ? keyOf(t) : null;
    if (!key && s.key) {
      // From someone in the team, or for an invitation: from a friend
      const trusted = [...ctx.devices(), ...devicesOf(s), ...Object.values(t.keys).flat(), ...(s.joined ? [] : ctx.friendKeys())];
      try {
        if (!trusted.includes(s.key.from)) throw new Error('Wrong sender');
        const sealed = Buffer.from(s.key.body, 'base64');
        const uid = Buffer.from(s.uid);
        const p = JSON.parse(hpke.open(ctx.me(), Buffer.from(s.key.from, 'base64'), INFO, uid, sealed).toString('utf8'));
        key = Buffer.from(p.key, 'base64');
        if (key.length !== 32 || p.generation !== s.generation) throw new Error('Bad key');
      } catch { key = null; }
    }
    t.locked = true;
    if (!key) return;
    try {
      const body = openBody(key, s.body);
      if (body.uid !== s.uid || (t.uid && t.uid !== s.uid)) throw new Error('Another team');
      Object.assign(t, body, { key: b64(key), generation: s.generation, version: s.version, locked: false });
    } catch {}
  }

  /** After every sync. Resolves to the invitations that are new. */
  async function update(list) {
    const mine = ctx.data();
    if (!Array.isArray(list)) return []; // an older server
    const known = mine.teams ||= {};
    for (const id of Object.keys(known)) if (!list.some((s) => s.id === id)) { ctx.pictures?.drop(known[id].talk || []); delete known[id]; }
    const invited = [];
    for (const s of list) {
      const fresh = !Object.hasOwn(known, s.id);
      const t = known[s.id] ||= { keys: {}, fresh: [], projects: [], name: '' };
      if (fresh && !s.joined) invited.push(s.id);
      read(s, t);
      Object.assign(t, { role: s.role, joined: s.joined, members: s.members.map(({ id, me, username, icon, role, joined }) => ({ id, me, username, icon, role, joined })) });
      if (!s.joined) continue;
      // A device that we haven't seen before of someone we know: say so, like in a conversation
      for (const m of s.members) {
        const seen = t.keys[m.id];
        if (seen && m.devices.some((k) => !seen.includes(k)) && !t.fresh.includes(m.username)) t.fresh.push(m.username);
        t.keys[m.id] = [...new Set([...(seen || []), ...m.devices])];
      }
      for (const id of Object.keys(t.keys)) if (!s.members.some((m) => m.id === id)) delete t.keys[id];
    }
    seeWork(list, known);
    ctx.save();
    ctx.emit();
    for (const s of list) {
      const t = known[s.id];
      if (!s.joined) continue;
      if (t.locked) {
        if (s.key && !asked.has(s.key.body)) { asked.add(s.key.body); await ctx.request('DELETE', at(s.id) + '/key'); } // someone else gives it
        continue;
      }
      if (t.generation !== s.generation) continue;
      if (s.stale && s.role !== 'member') { await rotate(s, t); if (ctx.data() !== mine) return []; continue; }
      const missing = s.members.flatMap((m) => m.missing);
      if (missing.length) await ctx.request('PUT', at(s.id) + '/keys', { generation: t.generation, envelopes: envelopes(missing, t) });
      if (ctx.data() !== mine) return [];
    }
    return invited;
  }

  /** What was said since the last time. In the order of the server, the same for everyone. */
  async function hear(posts) {
    const mine = ctx.data();
    if (!Array.isArray(posts) || !posts.length) return;
    const own = b64(ctx.me().pub);
    const news = [];
    for (const p of posts) {
      if (!Number.isInteger(p.id) || p.id <= (mine.heard || 0)) continue;
      mine.heard = p.id;
      const t = get(p.team);
      const m = t?.members.find((x) => x.id === p.member);
      if (!t || t.locked || !m) continue;
      try {
        const item = { id: p.uuid, n: p.id, member: m.id, username: m.username, me: m.me, here: p.key === own, ...cleanPost(open(keyOf(t), forPost(t.uid, p.key, p.uuid), p.body)) };
        if (item.at < Date.now() - 31 * 86400e3 || (t.talk ||= []).some((x) => x.id === item.id)) continue;
        t.talk.push(item);
        if (t.talk.length > TALK) ctx.pictures?.drop(t.talk.splice(0, t.talk.length - TALK));
        news.push([p.team, item]);
      } catch {} // from before a new key, or not real
    }
    ctx.save();
    ctx.emit();
    for (const [id, item] of news) ctx.onPost?.({ id, ...pick(get(id)) }, item);
    if (posts.length >= 50) await ctx.sync();
  }
  const pick = (t) => ({ name: t.name, projects: t.projects, members: t.members, talk: t.talk || [] });

  function seeWork(list, known) {
    working.clear();
    const own = b64(ctx.me().pub);
    for (const s of list) {
      const t = known[s.id];
      if (!s.joined || t.locked || t.generation !== s.generation) continue;
      const now = [];
      for (const m of s.members) {
        for (const x of m.status || []) {
          if (x.key === own) continue;
          try {
            const { at, projects } = open(keyOf(t), forStatus(t.uid, x.key), x.body);
            if (!(at > Date.now() - 86400e3)) continue; // an old one, sent again
            for (const p of cleanStatus(projects)) if (t.projects.some((r) => same(r, p.repo))) now.push({ ...p, key: x.key, member: m.id, username: m.username, icon: m.icon, me: m.me });
          } catch {} // from before a new key
        }
      }
      working.set(s.id, now);
    }
  }

  /** Someone who had the key is gone. */
  async function rotate(s, t) {
    const next = { uid: t.uid, key: b64(crypto.randomBytes(32)) };
    const generation = t.generation + 1;
    const r = await ctx.request('POST', at(s.id) + '/rotate', { body: sealBody(keyOf(next), bodyOf(t)), version: t.version, envelopes: envelopes(devicesOf(s), next, generation) });
    if (r.ok) { Object.assign(t, { key: next.key, generation, version: r.version }); ctx.save(); }
  }

  const at = (id) => '/teams/' + encodeURIComponent(id);
  const bodyOf = (t) => ({ uid: t.uid, name: t.name, loose: !!t.loose, projects: t.projects, rules: t.rules || {} });
  const answer = ({ ok, reason, errors }) => ({ ok, reason, errors: errors || {} });
  const refused = (reason) => ({ ok: false, reason, errors: {} });
  async function simple(method, url, body) {
    const r = await ctx.request(method, url, body);
    if (r.ok || r.reason === 'gone' || r.reason === 'conflict') await ctx.sync();
    return answer(r);
  }
  /** Change the name or the projects. When someone else was first: on top of their change. */
  async function edit(id, change) {
    const mine = ctx.data();
    for (let i = 0; i < 4; i++) {
      const t = get(id);
      if (!t || !t.joined) return refused('gone');
      if (t.locked) return refused('locked');
      const body = change(bodyOf(t));
      if (!body) return { ok: true, errors: {} };
      const r = await ctx.request('PUT', at(id), { body: sealBody(keyOf(t), body), version: t.version });
      if (ctx.data() !== mine) return refused('gone');
      if (r.ok) { Object.assign(t, body, { version: r.version }); ctx.save(); ctx.emit(); return answer(r); }
      if (r.reason !== 'conflict') return answer(r);
      await ctx.sync();
    }
    return refused('conflict');
  }

  const actions = {
    /** `loose`: not really a team, but one project (`repo`) shared with someone. */
    teamCreate: async ({ name, loose = false, repo = '' }) => {
      const clean = cleanName(name);
      if (!clean) return refused('invalid');
      const t = { uid: crypto.randomUUID(), key: b64(crypto.randomBytes(32)), generation: 1 };
      const r = await ctx.request('POST', '/teams', { uid: t.uid, body: sealBody(keyOf(t), { uid: t.uid, name: clean, loose: !!loose, projects: REPO.test(repo) ? [repo] : [], rules: {} }), envelopes: envelopes([...ctx.devices(), b64(ctx.me().pub)], t) });
      if (r.ok) await ctx.sync();
      return { ...answer(r), reason: r.reason === 'gone' ? 'old' : r.reason, id: r.id }; // a server without teams
    },
    teamRename: ({ id, name }) => { const clean = cleanName(name); return clean ? edit(id, (b) => (b.name === clean ? null : { ...b, name: clean })) : refused('invalid'); },
    /** `repo`: "owner/name" on GitHub. */
    teamShare: ({ id, repo }) => (REPO.test(String(repo)) ? edit(id, (b) => (b.projects.some((r) => same(r, repo)) || b.projects.length >= MAX_PROJECTS ? null : { ...b, projects: [...b.projects, repo] })) : refused('invalid')),
    teamUnshare: ({ id, repo }) => edit(id, (b) => ({ ...b, projects: b.projects.filter((r) => !same(r, String(repo))) })),
    /** `friend`: the id of the friendship. */
    teamInvite: async ({ id, friend }) => {
      await ctx.sync(); // their devices of this moment, and the key of this moment
      const t = get(id);
      const p = ctx.friends().find((x) => x.id === friend);
      if (!t || !p) return refused('gone');
      if (t.locked) return refused('locked');
      return simple('POST', at(id) + '/members', { friend, generation: t.generation, envelopes: envelopes(p.devices, t) });
    },
    teamAccept: ({ id }) => simple('POST', at(String(id)) + '/accept'),
    teamRole: ({ id, member, role }) => simple('PATCH', at(String(id)) + '/members/' + encodeURIComponent(String(member)), { role }),
    /** Take someone out, leave, or decline. */
    teamRemove: ({ id, member }) => simple('DELETE', at(String(id)) + '/members/' + encodeURIComponent(String(member))),
    teamDelete: ({ id }) => simple('DELETE', at(String(id))),
    /** Tell a team what you are working on; an empty list: nothing. Only says something when it has to. */
    teamStatus: async ({ id, projects }) => {
      const t = get(id);
      if (!t || !t.joined || t.locked) return;
      const list = cleanStatus(projects).filter((p) => t.projects.some((r) => same(r, p.repo)));
      const words = JSON.stringify(list);
      const last = said.get(id);
      const known = last?.text === words && last.generation === t.generation;
      if (known && (!list.length || Date.now() - last.at < BEAT)) return;
      if (!list.length && !last) return;
      const now = { text: words, at: Date.now(), generation: t.generation };
      said.set(id, now);
      let r = !list.length ? await ctx.request('DELETE', at(id) + '/status') : known ? await ctx.request('PUT', at(id) + '/status', {}) : null;
      if (!r || (known && r.reason === 'gone')) r = await ctx.request('PUT', at(id) + '/status', { body: seal(keyOf(t), forStatus(t.uid, b64(ctx.me().pub)), { at: Date.now(), projects: list }) });
      if (!r.ok && said.get(id) === now) said.delete(id); // next time
    },
    /** An agreement for everyone who works on a project, and for their Claudes. `add`: the text; `remove`: the id of one. */
    teamRule: ({ id, repo, add, remove }) => {
      const line = text(long(add).replace(/\s+/g, ' '), 300);
      const key = String(repo).toLowerCase();
      if (!remove && line.length < 3) return refused('invalid');
      return edit(id, (b) => {
        const list = b.rules[key] || [];
        if (!b.projects.some((r) => same(r, key)) || (!remove && (list.length >= MAX_RULES || list.some((x) => same(x.text, line))))) return null;
        return { ...b, rules: { ...b.rules, [key]: remove ? list.filter((x) => x.id !== remove) : [...list, { id: crypto.randomUUID(), text: line }] } };
      });
    },
    /** Say something about a project. `to`: a member, or null for everyone; `re`: the post it answers. Resolves to its id. */
    /** `photo`: { bytes, w, h }, made smaller by the page. `pic`: the post with the picture that this is about. */
    teamSay: async ({ id, photo, ...d }) => {
      const t = get(id);
      if (!t || !t.joined) return refused('gone');
      if (t.locked) return refused('locked');
      let post;
      try { post = cleanPost({ ...d, at: Date.now() }); } catch { return refused('invalid'); }
      if (!t.projects.some((r) => same(r, post.repo)) || (post.to && !t.members.some((m) => m.id === post.to))) return refused('gone');
      if (photo) {
        const p = ctx.pictures.seal(photo, t.uid);
        if (!p) return refused('invalid');
        const r = await ctx.request('POST', at(id) + '/photos', { body: p.body }, ctx.pictures.time);
        if (!r.ok || !r.id) return { ...answer(r), ok: false, reason: r.reason === 'gone' ? 'nopictures' : r.reason || 'offline' };
        post.photo = { id: r.id, key: p.key, w: photo.w, h: photo.h };
      }
      const uuid = crypto.randomUUID();
      const r = await ctx.request('POST', at(id) + '/posts', { id: uuid, body: seal(keyOf(t), forPost(t.uid, b64(ctx.me().pub), uuid), post) });
      if (r.ok) await ctx.sync();
      return { ...answer(r), id: uuid };
    },
    /** What was said about a project, oldest first. */
    teamTalk: ({ repo }) => Object.entries(all()).filter(([, t]) => t.joined).flatMap(([id, t]) => (t.talk || []).filter((x) => same(x.repo, String(repo))).map((x) => ({ ...x, ...(x.photo && { photo: { w: x.photo.w, h: x.photo.h, gone: !!x.photo.gone } }), team: id }))).sort((a, b) => a.n - b.n),
    /** A picture in the chat: { type, bytes }, or null. The first time it comes from the server; then it is kept here, encrypted. */
    teamPhoto: async ({ id, post }) => {
      const t = get(id);
      const p = t?.talk?.find((x) => x.id === post)?.photo;
      if (!p || p.gone) return null;
      try { if (p.file) return ctx.pictures.open(p, t.uid); } catch { delete p.file; }
      const r = await ctx.request('GET', at(id) + '/photos/' + p.id, undefined, ctx.pictures.time);
      if (get(id) !== t || (!r.ok && r.reason !== 'gone')) return null;
      try {
        if (!r.ok) throw new Error('Gone');
        p.file ||= ctx.pictures.keep(r.body);
        const found = ctx.pictures.open(p, t.uid);
        ctx.save();
        return found;
      } catch { ctx.pictures.drop([{ photo: p }]); delete p.file; p.gone = true; ctx.save(); ctx.emit(); return null; }
    },
    teamSeen: ({ id }) => { const t = get(id); if (t?.fresh.length) { t.fresh = []; ctx.save(); ctx.emit(); } },
  };

  /** For the page: without the keys. */
  /** What others said to everyone, per project: { "owner/repo" in lower case: [numbers] }. The page knows what you have read. */
  function newsOf(t) {
    const news = {};
    for (const x of t.talk || []) if (!x.me && (['chat', 'tell', 'request', 'plan'].includes(x.kind) || (x.kind === 'answer' && !x.to))) (news[x.repo.toLowerCase()] ||= []).push(x.n);
    return news;
  }
  const state = () => Object.entries(all()).map(([id, t]) => ({ id, name: t.name, loose: !!t.loose, projects: t.projects, role: t.role, joined: t.joined, locked: !!t.locked, fresh: t.fresh, members: t.members, work: working.get(id) || [], said: t.talk?.at(-1)?.n || 0, news: newsOf(t), rules: t.rules || {} }));
  /** Another account, or logged out. */
  const reset = () => { working.clear(); said.clear(); asked.clear(); };
  const LIVE = Buffer.from('faierball live 1');
  const forLive = (uid, to) => Buffer.from(`${uid} ${to}`);
  async function whisper({ team: id, member, key, data }) {
    const t = get(id);
    if (!t?.joined || t.locked || !t.keys[member]?.includes(key)) return refused('gone');
    const body = b64(hpke.seal(ctx.me(), Buffer.from(key, 'base64'), LIVE, forLive(t.uid, key), Buffer.from(JSON.stringify({ at: Date.now(), ...data }))));
    return answer(await ctx.request('POST', at(id) + '/live', { key, body }));
  }
  /** What someone else whispered: { team, member, username, key, data }, or null when it isn't really from them. */
  function whispered(m) {
    const t = get(m?.team);
    const from = t?.members.find((x) => x.id === m.member && x.joined && !x.me);
    if (!t?.joined || t.locked || !from || !t.keys[from.id]?.includes(m.key)) return null;
    try {
      const data = JSON.parse(hpke.open(ctx.me(), Buffer.from(m.key, 'base64'), LIVE, forLive(t.uid, b64(ctx.me().pub)), Buffer.from(String(m.body), 'base64')).toString('utf8'));
      return Math.abs(Date.now() - data.at) < 600e3 ? { team: m.team, member: from.id, username: from.username, key: m.key, data } : null;
    } catch { return null; }
  }

  return { whisper, whispered, update, hear, state, actions, reset };
}

module.exports = { teams };
