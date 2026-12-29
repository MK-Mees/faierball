// What a Claude session is doing, from its hook payloads, for the kitchen (renderer/kitchen.js).
// Only short texts leave this file: no file contents, no tool output.
const ASKS = ['AskUserQuestion', 'ExitPlanMode']; // tools that wait for the user

const short = (s, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
/** Claude's markdown as one line of plain text. */
const plain = (s) => short(String(s ?? '').slice(0, 2000).replace(/[*_`#>]+/g, ''));
const base = (p) => String(p ?? '').split(/[\\/]/).filter(Boolean).pop() || '';
const host = (u) => { try { return new URL(u).host; } catch { return short(u, 60); } };

/** A tool call as an icon and a few words; `full` has the details. */
function describe(tool, input) {
  const i = input || {};
  const file = i.file_path || i.notebook_path;
  switch (tool) {
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return { icon: '✎', text: base(file), full: short(file) };
    case 'Read': return { icon: '📖', text: base(file), full: short(file) };
    case 'Bash': case 'PowerShell': {
      const cmd = short(i.command);
      return { icon: '$', text: cmd.length > 45 && i.description ? short(i.description) : cmd, full: cmd };
    }
    case 'Grep': case 'Glob': return { icon: '🔍', text: short(i.pattern, 80) };
    case 'WebFetch': return { icon: '🌐', text: host(i.url), full: short(i.url) };
    case 'WebSearch': return { icon: '🌐', text: short(i.query) };
    case 'Agent': case 'Task': return { icon: '🍤', text: short(i.description || i.subagent_type) };
    case 'Skill': return { icon: '⚙', text: short(i.skill) };
    case 'AskUserQuestion': return { icon: '', text: short(i.questions?.[0]?.question) };
    case 'ExitPlanMode': return { icon: '', text: '', plan: true };
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(tool || '');
      return { icon: '⚙', text: mcp ? `${mcp[1]}: ${mcp[2]}` : short(tool, 60) };
    }
  }
}

const isAgent = (tool) => tool === 'Agent' || tool === 'Task';
const runningAgents = (e) => (Array.isArray(e.background_tasks) ? e.background_tasks : [])
  .filter((b) => b?.type === 'subagent' && b.status === 'running')
  .map((b) => ({ id: b.id, type: b.agent_type || '', name: short(b.description) }));

/** Hook payload → what changed, or null. `agent`: the subagent that did it, empty for Claude itself. */
function toActivity(e) {
  const agent = e.agent_id || '';
  const type = e.agent_type || '';
  switch (e.hook_event_name) {
    case 'UserPromptSubmit': // Claude also gets "prompts" from its own background work: <task-notification>…
      return { kind: 'prompt', text: /^\s*</.test(e.prompt || '') ? '' : plain(e.prompt) };
    case 'PreToolUse': {
      const d = describe(e.tool_name, e.tool_input);
      if (ASKS.includes(e.tool_name)) return { kind: 'ask', ...d };
      return { kind: 'tool', agent, type, id: e.tool_use_id, ...d, spawns: isAgent(e.tool_name) ? e.tool_input?.subagent_type || 'general-purpose' : '' };
    }
    case 'PermissionRequest': return { kind: 'ask', ...describe(e.tool_name, e.tool_input), permission: !ASKS.includes(e.tool_name) };
    case 'PostToolUse': case 'PostToolUseFailure': return { kind: 'tool-done', agent, id: e.tool_use_id };
    case 'SubagentStart': return agent && type ? { kind: 'agent', agent, type } : null;
    case 'SubagentStop': return { kind: 'agent-done', agent };
    case 'Stop': case 'StopFailure': return { kind: 'stop', text: plain(e.last_assistant_message), agents: runningAgents(e) };
    default: return null;
  }
}

const START = /(?<!\p{L})(pak\p{L}*|oppak\p{L}*|(ver)?werk\p{L}*|los\p{L}*|bouw\p{L}*|implement\p{L}*|maak\p{L}*|begin\p{L}*|start\p{L}*|fix\p{L}*|doe|ga|verder|pick\p{L}*|work\p{L}*|build\p{L}*|solve\p{L}*|resolve\p{L}*|do|continue|go)(?!\p{L})/iu;
/** The issue that the user gives to Claude in a message ("pick up #12"), or null. Only the number leaves this function. */
function issueIn(text) {
  const t = String(text || '');
  if (!START.test(t)) return null;
  const found = new Set([...t.matchAll(/(?:(?<![\w&/])#|\b(?:issue|ticket)\s+#?|\/issues\/)(\d{1,6})\b/gi)].map((m) => +m[1]));
  return found.size === 1 ? [...found][0] : null; // more than one: it could be any
}

/** Did Claude just open or merge a pull request? Only its number leaves this function. */
function pullIn(e) {
  if (e.hook_event_name !== 'PostToolUse' || !['Bash', 'PowerShell'].includes(e.tool_name)) return null;
  const cmd = String(e.tool_input?.command || '');
  const what = /\bgh\s+pr\s+create\b/.test(cmd) ? 'pr' : /\bgh\s+pr\s+merge\b/.test(cmd) && !/\s--auto\b/.test(cmd) ? 'merged' : '';
  if (!what) return null;
  const out = typeof e.tool_response === 'string' ? e.tool_response : [e.tool_response?.stdout, e.tool_response?.stderr].join('\n');
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})/.exec(out);
  const n = what === 'pr' ? m?.[2] : /\bgh\s+pr\s+merge\s+(?:-\S+\s+)*#?(\d{1,7})\b/.exec(cmd)?.[1] || /pull request (?:\S+)?#(\d{1,7})/i.exec(out)?.[1];
  return n ? { what, number: +n, repo: m?.[1] || '' } : null;
}

module.exports = { pullIn, issueIn, ASKS, toActivity, runningAgents, plain, describe };
