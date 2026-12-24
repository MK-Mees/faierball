// Git for the changes panel: status, diffs and pulling.
const { execFile } = require('child_process');
const fs = require('fs/promises');
const path = require('path');
const { tr } = require('./i18n');

const MAX_DIFF = 400 * 1024;

// --no-optional-locks: never hold index.lock while Claude is committing.
const git = (dir, args) => new Promise((resolve, reject) => {
  execFile('git', ['--no-optional-locks', '-C', dir, ...args], { windowsHide: true, timeout: 20000, maxBuffer: 32 * 1024 * 1024 },
    (err, out, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(String(out))));
});

const topOf = async (dir) => path.resolve((await git(dir, ['rev-parse', '--show-toplevel'])).trim());

async function status(dir) {
  let top;
  try { top = await topOf(dir); } catch { return { repo: false }; }
  const parts = (await git(dir, ['status', '--porcelain=v1', '-z', '-b', '-uall', '--', '.'])).split('\0');
  const head = (parts.shift() || '').replace(/^## /, '');
  const m = /^(?:No commits yet on )?(.+?)(?:\.\.\.\S+)?(?: \[(.+)\])?$/.exec(head);
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    const xy = parts[i].slice(0, 2);
    const f = { path: parts[i].slice(3), kind: 'M' };
    if (/[RC]/.test(xy)) { f.old = parts[++i]; f.kind = 'R'; }
    else if (xy === '??') f.kind = 'N';
    else if (/U|AA|DD/.test(xy)) f.kind = 'U';
    else if (xy.includes('D')) f.kind = 'D';
    else if (xy.includes('A')) f.kind = 'A';
    files.push(f);
  }
  return { repo: true, top, branch: m ? m[1] : head, sync: m?.[2] || '', upstream: head.includes('...'), files };
}

/** The branch, and the files that differ from what everybody has: not committed yet, or only on this branch. */
async function work(dir) {
  const s = await status(dir);
  if (!s.repo) return null;
  const base = await git(dir, ['rev-parse', '--abbrev-ref', 'origin/HEAD']).then((x) => x.trim(), () => 'origin/main');
  const branch = await git(dir, ['diff', '--name-only', '-z', `${base}...HEAD`]).then((x) => x.split('\0').filter(Boolean), () => []);
  return { branch: s.branch, files: [...new Set([...s.files.map((f) => f.path), ...branch])].slice(0, 100) };
}

async function diff(dir, file, old) {
  const top = await topOf(dir);
  const full = path.resolve(top, file);
  if (!full.toLowerCase().startsWith(top.toLowerCase() + path.sep)) throw new Error(tr('Outside the project'));
  const tracked = await git(top, ['ls-files', '--', `:(literal)${file}`]).catch(() => '');
  const hasHead = await git(top, ['rev-parse', '--verify', 'HEAD']).then(() => true, () => false);
  const inHead = hasHead && await git(top, ['cat-file', '-e', `HEAD:${file}`]).then(() => true, () => false);
  if (tracked || inHead) {
    const paths = [file, old].filter(Boolean).map((p) => `:(literal)${p}`);
    const text = await git(top, ['diff', '--no-color', '--no-ext-diff', '-M', ...(hasHead ? ['HEAD'] : ['--cached']), '--', ...paths]);
    return { text: text.slice(0, MAX_DIFF), cut: text.length > MAX_DIFF };
  }
  // Untracked: show the whole file as added.
  const st = await fs.lstat(full);
  if (!st.isFile()) return { text: '', note: tr('Not a regular file.') };
  if (st.size > MAX_DIFF) return { text: '', note: tr('New file, too large to show.') };
  const buf = await fs.readFile(full);
  if (buf.includes(0)) return { text: '', note: tr('New binary file.') };
  const lines = buf.toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/);
  return { text: `@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => '+' + l).join('\n') };
}

// Talks to the remote. Never waits for a password: there is no terminal to type it in.
const remote = (dir, args) => new Promise((resolve, reject) => {
  const env = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' };
  execFile('git', ['-C', dir, ...args], { windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024, env },
    (err, out, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(String(out))));
});

const fetch = (dir) => remote(dir, ['fetch', '--quiet']);

/** Only fast-forward: never makes a merge commit and never touches uncommitted work. Resolves to the number of new commits. */
async function pull(dir) {
  const before = (await git(dir, ['rev-parse', 'HEAD'])).trim();
  try { await remote(dir, ['pull', '--ff-only', '--no-rebase', '--no-autostash', '--quiet']); } catch (e) {
    if (/would be overwritten/i.test(e.message)) throw new Error(tr('You have local changes in files that would be updated. Commit those first.'));
    if (/fast-forward|diverg/i.test(e.message)) throw new Error(tr('You and GitHub both have new commits. Ask Claude to merge them.'));
    throw e;
  }
  return +(await git(dir, ['rev-list', '--count', `${before}..HEAD`])).trim();
}

module.exports = { status, work, diff, git, fetch, pull };
