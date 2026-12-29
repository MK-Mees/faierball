// Reading a project for someone else's Claude: only files that git knows or would add, never secrets, nothing outside the
// project. The Claude that answers has no other tools than these (lib/counter.js), so this is all it can ever see.
const fs = require('fs/promises');
const path = require('path');
const { git } = require('./git');

const MAX_FILE = 512 * 1024;
const MAX_LINES = 400;
const MAX_LINE = 400;
const EXAMPLE = /(^|\/)\.env\.(example|sample|dist)$/i;
const SECRET = /(^|\/)(\.env[^/]*|[^/]*\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|crt|cer|sqlite3?|db|sql|dump|bak|tfstate|tfvars)(\.[^/]*)?|id_(rsa|dsa|ecdsa|ed25519)[^/]*|[^/]*(secret|credential|password|private[-_]?key)[^/]*\.(json|ya?ml|txt|ini|toml|xml|csv|md|conf|cfg|env)|auth\.json|service-?account[^/]*\.json|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|\.my\.cnf)$|(^|\/)(\.git|\.ssh|\.aws|\.gnupg|\.claude)(\/|$)/i;
const TOKEN = /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|sk_(live|test)_[A-Za-z0-9]{16,}|(live|test)_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}|base64:[A-Za-z0-9+/]{40,}={0,2}/g;
const ASSIGNED = /((?:password|passwd|secret|token|api[-_]?key|private[-_]?key)["']?\s*(?:=>|[:=])\s*["'])([^"'\s]{8,})(["'])/gi;
const URL_LOGIN = /([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi;

const isSecret = (file) => !EXAMPLE.test(file) && SECRET.test(file);
/** Values that look like a key or a password, also in ordinary files. */
const redact = (text) => text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[hidden]').replace(TOKEN, '[hidden]').replace(ASSIGNED, '$1[hidden]$3').replace(URL_LOGIN, '$1[hidden]@');

function reader(dir) {
  /** Is this really here, and not a link to somewhere else? Git on Windows walks right through linked folders. */
  async function real(name, root) {
    const full = await fs.realpath(path.join(dir, name)).catch(() => '');
    return full && path.relative(root, full).split(path.sep).join('/') === name ? full : '';
  }
  async function files() {
    const all = [...new Set((await git(dir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0'))].filter((f) => f && !isSecret(f));
    const root = await fs.realpath(dir);
    const folders = [...new Set(all.map((f) => path.posix.dirname(f)))];
    const here = new Set((await Promise.all(folders.map(async (f) => (f === '.' || (await real(f, root)) ? f : null)))).filter(Boolean));
    return all.filter((f) => here.has(path.posix.dirname(f)));
  }

  async function list({ filter = '' } = {}) {
    const words = String(filter).toLowerCase().split(/[\s*]+/).filter(Boolean);
    const all = (await files()).filter((f) => words.every((w) => f.toLowerCase().includes(w)));
    return all.length ? all.slice(0, 500).join('\n') + (all.length > 500 ? `\n… and ${all.length - 500} more: use a filter` : '') : 'No files found.';
  }

  /** The text of a file, or an error. */
  async function text(file) {
    const name = String(file ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!(await files()).includes(name)) throw new Error('This file does not exist, or is not shared.');
    const full = await real(name, await fs.realpath(dir));
    if (!full) throw new Error('This file does not exist, or is not shared.');
    const st = await fs.stat(full);
    if (!st.isFile() || st.size > MAX_FILE) throw new Error('This file is too large to read.');
    const buf = await fs.readFile(full);
    if (buf.includes(0)) throw new Error('This is not a text file.');
    return redact(buf.toString('utf8')).split(/\r?\n/);
  }
  async function read({ file, from = 1 } = {}) {
    const lines = await text(file);
    const start = Math.max(1, Math.floor(+from) || 1);
    const part = lines.slice(start - 1, start - 1 + MAX_LINES).map((l, i) => `${start + i}\t${l.slice(0, MAX_LINE)}`);
    return part.join('\n') + (lines.length >= start + MAX_LINES ? `\n… ${lines.length} lines in total: go on with from=${start + MAX_LINES}` : '');
  }

  async function search({ text: what, filter = '' } = {}) {
    const q = String(what ?? '').slice(0, 200);
    if (q.trim().length < 2) throw new Error('Search for at least 2 characters.');
    const out = await git(dir, ['grep', '-n', '-I', '-i', '-F', '-z', '--untracked', '--max-count=20', '-e', q]).catch(() => ''); // nothing found is an error for git
    const words = String(filter).toLowerCase().split(/[\s*]+/).filter(Boolean);
    const allowed = new Set(await files());
    const root = await fs.realpath(dir);
    const found = out.split('\n').map((l) => l.split('\0')).filter(([f, , t]) => t !== undefined && allowed.has(f) && words.every((w) => f.toLowerCase().includes(w)));
    const ours = new Set();
    for (const f of new Set(found.map(([x]) => x))) if (await real(f, root)) ours.add(f);
    const hits = found.filter(([f]) => ours.has(f));
    // What is hidden when you read a file isn't found either: searching must not be a way to guess it
    const shown = hits.map(([f, n, t]) => [f, n, redact(t)]).filter(([, , t]) => t.toLowerCase().includes(q.toLowerCase()));
    return shown.length ? shown.slice(0, 100).map(([f, n, t]) => `${f}:${n}: ${t.trim().slice(0, 240)}`).join('\n') : 'Nothing found.';
  }
  /** The last commits on all branches, and what isn't committed yet. */
  async function work({ days = 7 } = {}) {
    const n = Math.max(1, Math.min(60, Math.floor(+days) || 7));
    const log = await git(dir, ['log', '--all', `--since=${n}.days`, '-60', '--date=format:%Y-%m-%d %H:%M', '--format=%h %ad %an%d: %s']).catch(() => '');
    const now = (await git(dir, ['status', '--short', '-z', '--no-renames'])).split('\0').filter((l) => l && !isSecret(l.slice(3)));
    const branch = await git(dir, ['branch', '--show-current']).catch(() => '');
    return `On branch ${branch.trim() || '?'}.\nCommits of the last ${n} days:\n${redact(log).trim() || 'none'}\n\nNot committed yet:\n${now.slice(0, 80).join('\n') || 'nothing'}`;
  }
  return { list, read, search, work };
}

module.exports = { reader, isSecret, redact };
