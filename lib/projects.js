// Herd/Laravel info and creating new projects.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { git } = require('./git');
const { tr } = require('./i18n');

const HERD = path.join(os.homedir(), '.config', 'herd', 'config', 'valet');
const exists = (p) => fs.access(p).then(() => true, () => false);

/** Buttons for a project: only for Laravel projects in a folder that Herd serves. */
async function info(dir) {
  if (!(await exists(path.join(dir, 'artisan')))) return null;
  let cfg;
  try { cfg = JSON.parse(await fs.readFile(path.join(HERD, 'config.json'), 'utf8')); } catch { return null; }
  const parent = path.dirname(path.resolve(dir)).toLowerCase();
  if (!(cfg.paths || []).some((p) => path.resolve(p).toLowerCase() === parent)) return null;
  const host = `${path.basename(dir)}.${cfg.tld || 'test'}`.toLowerCase();
  const secure = await exists(path.join(HERD, 'Certificates', `${host}.crt`));
  let dev = false;
  try { dev = !!JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8')).scripts?.dev; } catch {}
  return { host, url: `${secure ? 'https' : 'http'}://${host}`, dev };
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
/** The name also ends up in a shell command (`laravel new …`), so keep this strict. */
async function checkName(root, name) {
  if (!root) throw new Error(tr('Choose a projects folder in Settings first.'));
  if (!/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(name) || name.endsWith('.') || RESERVED.test(name)) {
    throw new Error(tr('Use only letters, digits, hyphens, dots and underscores (no spaces).'));
  }
  const dir = path.join(root, name);
  if (await exists(dir)) throw new Error(tr('"{name}" already exists.', { name }));
  return dir;
}

async function create(root, name, withGit) {
  const dir = await checkName(root, name);
  await fs.mkdir(dir);
  let warning = '';
  if (withGit) await git(dir, ['init']).catch(() => { warning = tr('Project created, but git init failed'); });
  return { dir, warning };
}

const hasLaravel = () => new Promise((resolve) => execFile('where.exe', ['laravel'], { windowsHide: true }, (err) => resolve(!err)));

module.exports = { info, checkName, create, hasLaravel };
