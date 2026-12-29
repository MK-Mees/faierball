// Live status of Claude sessions. Every Claude tab gets its own settings file with http hooks (passed with
// `claude --settings`, merged with the user's own hooks) that report to a small server on 127.0.0.1.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { quote } = require('./platform');
const { ASKS, issueIn, pullIn, toActivity, runningAgents } = require('./activity');

const CLAUDE = /^(\s*(?:&\s*)?claude(?:\.exe|\.cmd|\.ps1)?)(?=\s|$)/i;
const secret = crypto.randomBytes(24).toString('hex');
const files = new Map(); // tab id -> settings file
let server = null;
let port = 0;
let dir = '';

/** Hook payload → status, or null when it doesn't change anything. */
function toStatus(e) {
  switch (e.hook_event_name) {
    case 'UserPromptSubmit': return 'busy';
    case 'PreToolUse': return ASKS.includes(e.tool_name) ? 'waiting' : null;
    case 'Notification': return 'waiting';
    // A subagent can finish a tool after the main turn ended: that only counts as "no longer waiting".
    case 'PostToolUse': case 'PostToolUseFailure': return e.agent_id ? 'resumed' : 'busy';
    // Claude also stops to wait for its own subagents. It goes on by itself when they are ready,
    // but what it said may already be the answer: "answered" is busy, with a notification.
    case 'Stop': return runningAgents(e).length ? 'answered' : 'done';
    case 'StopFailure': return 'failed';
    default: return null;
  }
}

/** `tell(event, tab)`: something Claude should know with your message or before it uses a tool, or nothing. `onPull`: Claude opened or merged one. `onEvent(tab, event)`: everything, as it is. */
function start(userData, onStatus, onActivity, tell = () => '', onPull = () => {}, onEvent = () => {}) {
  dir = path.join(userData, 'hooks');
  server = http.createServer((req, res) => {
    const m = /^\/([0-9a-f]+)\/(\w+)$/.exec(req.url || '');
    if (req.method !== 'POST' || !m || m[1] !== secret || !files.has(m[2])) { res.writeHead(404).end(); req.resume(); return; }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let e = null;
      let know = '';
      try { e = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (['PreToolUse', 'UserPromptSubmit'].includes(e.hook_event_name)) know = tell(e, m[2]); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(know ? { hookSpecificOutput: { hookEventName: e.hook_event_name, additionalContext: know } } : {}));
      if (!e) return;
      onEvent(m[2], e);
      const activity = toActivity(e);
      if (activity) onActivity(m[2], activity);
      const pull = pullIn(e);
      if (pull) onPull(m[2], pull);
      const status = toStatus(e);
      if (status) onStatus(m[2], { status, issue: e.hook_event_name === 'UserPromptSubmit' ? issueIn(e.prompt) : null, sessionId: e.session_id, message: e.last_assistant_message || e.message || '', agents: runningAgents(e).length });
    });
  });
  return new Promise((resolve) => {
    server.once('error', () => { port = 0; resolve(); }); // no live status, everything else keeps working
    server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(); });
  });
}

/** Add our hooks, the tools to talk with teammates (`team`: lib/counter.js, optional), what Claude should know about the app (`about`, optional) and --resume to the start command; other commands are left alone. */
function decorate(id, cmd, resumeId, about, team) {
  if (!CLAUDE.test(cmd)) return cmd;
  let extra = team?.option || ''; // first: it takes everything up to the next option
  if (port && !/\s--settings\b/.test(cmd)) {
    const hook = [{ type: 'http', url: `http://127.0.0.1:${port}/${secret}/${id}`, timeout: 5 }];
    const any = [{ hooks: hook }];
    const hooks = {
      UserPromptSubmit: any, PreToolUse: any, PostToolUse: any, PostToolUseFailure: any, PermissionRequest: any,
      SubagentStart: any, SubagentStop: any, Stop: any, StopFailure: any,
      Notification: [{ matcher: 'permission_prompt|elicitation_dialog', hooks: hook }],
    };
    try {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${process.pid}-${id}.json`);
      fs.writeFileSync(file, JSON.stringify({ hooks, ...(team && { permissions: { allow: team.allow } }) }));
      files.set(id, file);
      extra += ` --settings ${quote(file)}`;
    } catch {}
  }
  if (about && !/\s--append-system-prompt-file\b/.test(cmd)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${process.pid}-${id}.md`);
      fs.writeFileSync(file, about);
      extra += ` --append-system-prompt-file ${quote(file)}`;
    } catch {}
  }
  if (resumeId && !/\s(--resume|--continue|-r|-c)\b/.test(cmd)) extra += ` --resume ${resumeId}`;
  return cmd.replace(CLAUDE, (m) => m + extra);
}

function forget(id) {
  const f = files.get(id);
  files.delete(id);
  if (f) fs.rm(f, { force: true }, () => {});
  if (dir) fs.rm(path.join(dir, `${process.pid}-${id}.md`), { force: true }, () => {});
}

function stop() {
  for (const f of files.values()) { try { fs.rmSync(f, { force: true }); fs.rmSync(f.replace(/json$/, 'md'), { force: true }); } catch {} }
  files.clear();
  server?.close();
}

module.exports = { start, stop, decorate, forget };
