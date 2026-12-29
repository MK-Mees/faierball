// Watching along with the Claude of a teammate. They say yes or no every time, see who watches and can stop it at any moment.
// What goes over is a report made from the events of Claude Code (lib/claude-hooks.js), from that moment on: what is asked, what
// Claude says, the commands and the changed lines. Not the output of commands, not what is in files with secrets, and never what
// was there before. It is encrypted for the one device that watches, and passed on by the server without being kept.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { isSecret, redact } = require('./project-reader');
const { describe } = require('./activity');

const BEAT = 15e3; // both sides say that they are still there
const GONE = 50e3; // and stop when they hear nothing for this long
const PATIENCE = 180e3; // for an answer to the question
const PACE = 800; // at most one message in this time
const ITEM = 4800; // bytes; a message is at most 8000 characters when encrypted
const MESSAGE = 5400;
const LINES = 40;
const QUEUE = 300;
const TAIL = 512 * 1024;

const bytes = (x) => Buffer.byteLength(JSON.stringify(x));
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
const words = (s, n = 1800) => clip(redact(String(s ?? '')).replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '').trim(), n);

/** What changes in a file, as lines with + and -. */
function changed(before, after) {
  const [a, b] = [before, after].map((x) => (x ? redact(String(x)).replace(/\r\n?/g, '\n').split('\n') : []));
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [...a.slice(Math.max(0, start - 1), start).map((x) => ' ' + x), ...a.slice(start, a.length - end).map((x) => '-' + x), ...b.slice(start, b.length - end).map((x) => '+' + x)];
}
/** Small enough to send. */
function fit(item) {
  if (item.lines) {
    const all = item.lines.length;
    item.lines = item.lines.slice(0, LINES).map((l) => clip(l, 160));
    while (item.lines.length && bytes(item) > ITEM) item.lines.pop();
    if (all > item.lines.length) item.more = all - item.lines.length;
  }
  while (item.text && bytes(item) > ITEM) item.text = clip(item.text, Math.floor(item.text.length / 2));
  return item;
}
/** An event of Claude Code → what someone who watches sees of it. `dir`: the project. */
function report(e, dir) {
  const i = e.tool_input || {};
  const id = String(e.tool_use_id || '').slice(-12);
  const by = e.agent_id ? { agent: clip(String(e.agent_type || 'agent'), 40) } : {};
  switch (e.hook_event_name) {
    case 'UserPromptSubmit': return /^\s*(<|$)/.test(e.prompt || '') ? [] : [{ k: 'you', text: words(e.prompt) }];
    case 'PostToolUse': return id ? [{ k: 'ok', id }] : [];
    case 'PostToolUseFailure': return id ? [{ k: 'bad', id }] : [];
    case 'PermissionRequest': return e.tool_name === 'AskUserQuestion' || e.tool_name === 'ExitPlanMode' ? [] : [{ k: 'wait' }];
    case 'PreToolUse': {
      const full = i.file_path || i.notebook_path;
      const file = full ? path.relative(dir, path.resolve(dir, String(full))).split(path.sep).join('/') : '';
      const outside = file.startsWith('../') || path.isAbsolute(file);
      const name = outside ? file.split('/').pop() : file;
      if (['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(e.tool_name)) {
        if (outside || isSecret(file)) return [{ k: 'edit', id, file: name, hidden: true, ...by }];
        const edits = e.tool_name === 'Write' ? [['', i.content]] : e.tool_name === 'NotebookEdit' ? [['', i.new_source]] : (Array.isArray(i.edits) ? i.edits : [i]).map((x) => [x?.old_string, x?.new_string]);
        return [{ k: 'edit', id, file: name, lines: edits.flatMap(([a, b]) => changed(a, b)), ...by }];
      }
      if (['Bash', 'PowerShell'].includes(e.tool_name)) return [{ k: 'run', id, text: words(i.command, 600), note: words(i.description, 200), ...by }];
      if (e.tool_name === 'AskUserQuestion') return [{ k: 'ask', text: words((Array.isArray(i.questions) ? i.questions : []).map((q) => q?.question).join('\n')) }];
      if (e.tool_name === 'ExitPlanMode') return [{ k: 'say', text: words(i.plan) }, { k: 'wait' }];
      const d = describe(e.tool_name, i);
      return [{ k: 'do', id, icon: d.icon, text: words(name || d.text, 200), ...by }];
    }
    case 'Stop': return [{ k: 'done' }];
    case 'StopFailure': return [{ k: 'failed' }];
    default: return [];
  }
}
/** What came from someone else, checked. */
const KINDS = ['you', 'say', 'edit', 'run', 'ask', 'do', 'wait', 'done', 'failed', 'ok', 'bad'];
const cleanItem = (x) => (x && KINDS.includes(x.k) ? {
  k: x.k, ...Object.fromEntries(['id', 'text', 'note', 'file', 'icon', 'agent'].filter((f) => typeof x[f] === 'string').map((f) => [f, x[f].slice(0, 6000)])),
  ...(Array.isArray(x.lines) && { lines: x.lines.filter((l) => typeof l === 'string').slice(0, LINES).map((l) => l.slice(0, 200)) }), ...(x.hidden && { hidden: true }), ...(x.more > 0 && { more: Math.floor(+x.more) }),
} : null);

/**
 * o: { send({ team, member, key, data }) → { ok, reason }, teams() → the teams, dirOf(repo), onChange(state), onItems(sid, items), onAsk(watcher) }
 */
function watch(o) {
  const watchers = new Map(); // sid -> who watches, or wants to, here
  const watched = new Map(); // sid -> whom we watch, or want to
  const old = new Set(); // questions we have had
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const state = () => ({
    watchers: [...watchers.values()].map(({ sid, team, username, repo, dir, on }) => ({ sid, team, username, repo, dir, on })),
    watching: [...watched.values()].map(({ sid, team, member, key, username, repo, state: s }) => ({ sid, team, member, key, username, repo, state: s })),
  });
  const change = () => o.onChange(state());
  const send = (x, data) => o.send({ team: x.team, member: x.member, key: x.key, data: { sid: x.sid, ...data } });
  /** Is this team still ours, with this person and this project in it? */
  const fine = (x) => o.teams().some((t) => t.id === x.team && t.joined && !t.locked && t.projects.some((r) => same(r, x.repo)) && t.members.some((m) => m.id === x.member && m.joined));

  // ---------- Someone watches here ----------
  function drop(w, tell = true) {
    if (!watchers.delete(w.sid)) return;
    clearTimeout(w.timer);
    w.on = false;
    w.queue = [];
    if (tell) send(w, { t: 'end' });
    change();
  }
  function push(w, items) {
    w.queue.push(...items.map(fit));
    if (w.queue.length > QUEUE) { w.n++; w.queue.splice(0, w.queue.length - QUEUE); } // a gap in the numbers: they see that something is missing
    if (!w.timer && !w.sending) w.timer = setTimeout(() => flush(w), PACE);
  }
  async function flush(w) {
    w.timer = null;
    if (!w.on || !w.queue.length) return;
    const items = [];
    while (w.queue.length && (!items.length || bytes([...items, w.queue[0]]) < MESSAGE)) items.push(w.queue.shift());
    w.sending = true;
    await send(w, { t: 'feed', n: ++w.n, items }).catch(() => {});
    w.sending = false;
    if (w.on && w.queue.length) w.timer = setTimeout(() => flush(w), PACE);
  }
  /** What Claude said since the last time; what was in the file before is never read. */
  async function said(w, e) {
    if (!e.transcript_path || e.agent_id) return [];
    const size = (await fs.stat(e.transcript_path).catch(() => null))?.size ?? 0;
    const from = w.tails.get(e.transcript_path);
    if (from === undefined || size < from) { w.tails.set(e.transcript_path, size); return []; }
    if (size === from) return [];
    const f = await fs.open(e.transcript_path);
    let text;
    try { const { buffer, bytesRead } = await f.read(Buffer.alloc(Math.min(size - from, TAIL)), 0, Math.min(size - from, TAIL), from); text = buffer.subarray(0, bytesRead); } finally { await f.close(); }
    const end = text.lastIndexOf(10) + 1;
    w.tails.set(e.transcript_path, end ? from + end : text.length === TAIL ? size : from); // a line that is still being written: next time
    const out = [];
    for (const l of text.subarray(0, end).toString('utf8').split('\n')) {
      try {
        const x = JSON.parse(l);
        if (x.type !== 'assistant' || x.isSidechain || !Array.isArray(x.message?.content)) continue;
        for (const c of x.message.content) if (c.type === 'text' && c.text.trim()) { w.last = c.text.trim(); out.push({ k: 'say', text: words(c.text) }); }
      } catch {}
    }
    return out;
  }
  /** Something happened in a Claude in this project. */
  function event(dir, e) {
    for (const w of watchers.values()) {
      if (!w.on || w.dir !== dir) continue;
      w.line = w.line.then(async () => {
        if (e.hook_event_name === 'PreToolUse' && !e.agent_id && Date.now() - w.waited > 1000) { // what he said just before this is written a moment later
          await new Promise((r) => setTimeout(r, 300));
          w.waited = Date.now();
        }
        const items = await said(w, e).catch(() => []);
        const last = String(e.last_assistant_message || '').trim();
        if (e.hook_event_name === 'Stop' && last && last !== w.last) { w.last = last; items.push({ k: 'say', text: words(last) }); }
        items.push(...report(e, dir));
        if (w.on && items.length) push(w, items);
      }).catch(() => {});
    }
  }

  // ---------- We watch someone ----------
  function end(x, why, tell = true) {
    if (!watched.has(x.sid) || x.state === 'ended') return;
    clearTimeout(x.patience);
    if (tell) send(x, { t: 'end' });
    x.state = why;
    watched.delete(x.sid);
    o.onEnd?.({ sid: x.sid, username: x.username, repo: x.repo, team: x.team, member: x.member, why });
    change();
  }

  /** From someone else: { team, member, username, key, data }. Who it is has been checked (lib/teams.js). */
  function hear({ team, member, username, key, data }) {
    const { sid, t } = data;
    if (typeof sid !== 'string' || !/^[0-9a-f-]{36}$/.test(sid)) return;
    if (t === 'ask') {
      const w = { sid, team, member, username, key, repo: String(data.repo), on: false, heard: Date.now(), queue: [], n: 0, tails: new Map(), line: Promise.resolve(), waited: 0, last: '' };
      w.dir = o.dirOf(w.repo);
      if (old.has(sid) || [...watchers.values()].filter((x) => !x.on).length >= 5) return;
      old.add(sid);
      if (!w.dir || !fine(w)) { send(w, { t: 'no' }); return; }
      for (const x of [...watchers.values()]) if (x.key === key && same(x.repo, w.repo)) drop(x, false); // asked again
      watchers.set(sid, w);
      o.onAsk?.({ sid, team, username, repo: w.repo, dir: w.dir });
      change();
      return;
    }
    const w = watchers.get(sid);
    if (w && w.key === key && w.team === team) {
      w.heard = Date.now();
      if (t === 'end') drop(w, false);
      return;
    }
    const x = watched.get(sid);
    if (!x || x.key !== key || x.team !== team) return;
    x.heard = Date.now();
    if (t === 'no') end(x, 'no', false);
    else if (t === 'end') end(x, 'ended', false);
    else if (t === 'yes' && x.state === 'asking') { clearTimeout(x.patience); x.state = 'on'; change(); } else if (t === 'feed' && x.state === 'on' && Number.isInteger(data.n) && data.n > x.n && Array.isArray(data.items)) {
      const items = data.items.slice(0, QUEUE).map(cleanItem).filter(Boolean);
      if (data.n > x.n + 1) items.unshift({ k: 'gap' });
      x.n = data.n;
      o.onItems(sid, items);
    }
  }

  const beat = setInterval(() => {
    check();
    const late = Date.now() - GONE;
    for (const w of [...watchers.values()]) if (w.heard < late) drop(w); else if (w.on) send(w, { t: 'here' });
    for (const x of [...watched.values()]) if (x.state === 'on' && x.heard < late) end(x, 'lost'); else send(x, { t: 'here' });
  }, BEAT);
  beat.unref?.();
  /** After every change in the teams, and after logging out. */
  function check() {
    for (const w of [...watchers.values()]) if (!fine(w) || o.dirOf(w.repo) !== w.dir) drop(w);
    for (const x of [...watched.values()]) if (!fine(x)) end(x, 'ended');
  }

  return {
    state, event, hear, check,
    /** Ask someone. `key`: their device where the project is open. */
    async ask({ team, member, key, username, repo }) {
      for (const x of [...watched.values()]) end(x, 'ended'); // one at a time
      const x = { sid: crypto.randomUUID(), team, member, key, username: String(username), repo: String(repo), state: 'asking', heard: Date.now(), n: 0 };
      if (!fine(x)) return { ok: false, reason: 'gone' };
      watched.set(x.sid, x);
      x.patience = setTimeout(() => end(x, 'silent'), PATIENCE);
      change();
      const r = await send(x, { t: 'ask', repo: x.repo });
      if (!r.ok) { clearTimeout(x.patience); watched.delete(x.sid); change(); }
      return { ok: r.ok, reason: r.reason, sid: x.sid };
    },
    async answer({ sid, yes }) {
      const w = watchers.get(sid);
      if (!w || w.on) return;
      if (!yes) { watchers.delete(sid); change(); await send(w, { t: 'no' }); return; }
      w.on = true;
      change();
      const r = await send(w, { t: 'yes' });
      if (!r.ok) drop(w, false);
    },
    stop({ sid }) {
      if (watchers.has(sid)) drop(watchers.get(sid));
      else if (watched.has(sid)) end(watched.get(sid), 'stopped');
    },
    stopAll() { for (const w of [...watchers.values()]) drop(w); for (const x of [...watched.values()]) end(x, 'stopped'); },
    close() { clearInterval(beat); },
  };
}

module.exports = { watch, report };
