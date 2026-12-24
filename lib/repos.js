// Projects from GitHub: which ones are there, which are already in the projects folder, and getting one.
const { execFile } = require('child_process');
const fs = require('fs/promises');
const path = require('path');
const { checkName } = require('./projects');
const { tr } = require('./i18n');

const PAGES = 5; // of 100, the most recently used first
const NAME = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;

/** Folders that are a copy of a GitHub project: folder -> 'owner/repo'. */
async function local(root) {
  const found = new Map();
  if (!root) return found;
  for (const d of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const config = await fs.readFile(path.join(root, d.name, '.git', 'config'), 'utf8').catch(() => '');
    const m = /\[remote "origin"\][^[]*?\burl\s*=\s*\S*github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?\s*$/im.exec(config);
    if (m) found.set(path.join(root, d.name), m[1]);
  }
  return found;
}

/** Your own, those you work on with others, and those of your organisations. `api(path)` asks GitHub. */
async function list(root, api) {
  const here = new Map([...await local(root)].map(([dir, full]) => [full.toLowerCase(), dir]));
  const all = [];
  for (let page = 1; page <= PAGES; page++) {
    const { data } = await api(`user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100&page=${page}`);
    all.push(...data);
    if (data.length < 100) break;
  }
  return all.filter((r) => !r.archived && NAME.test(r.full_name)).map((r) => ({
    full: r.full_name, owner: r.owner.login, name: r.name, about: r.description || '', private: r.private, pushed: r.pushed_at, dir: here.get(r.full_name.toLowerCase()) || null,
  }));
}

/** Clone into the projects folder. The settings stay in that copy, so pulling and pushing there work with the login of the GitHub CLI too. */
async function get(root, full) {
  if (!NAME.test(full)) throw new Error(tr('That is not a GitHub project.'));
  const dir = await checkName(root, full.split('/')[1]);
  const env = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' };
  const args = ['clone', '--quiet', '-c', 'credential.https://github.com.helper=', '-c', 'credential.https://github.com.helper=!gh auth git-credential', '--', `https://github.com/${full}.git`, dir];
  try {
    await new Promise((resolve, reject) => execFile('git', args, { windowsHide: true, timeout: 20 * 60e3, env }, (err, _out, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve())));
  } catch (e) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); // half a copy; the folder didn't exist before
    if (/not found|403/i.test(e.message)) throw new Error(tr("You can't reach {name} on GitHub. Ask the owner for access, or check with which account you are logged in.", { name: full }));
    throw e;
  }
  return dir;
}

/** Were you invited to this project on GitHub? Getting it is a yes. */
async function accept(full, api, send) {
  const { data } = await api('user/repository_invitations?per_page=100');
  const it = data.find((x) => x.repository?.full_name?.toLowerCase() === full.toLowerCase());
  if (it) await send('PATCH', 'user/repository_invitations/' + Number(it.id));
}

module.exports = { accept, list, get, local };
