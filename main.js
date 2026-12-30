const { app, BrowserWindow, Menu, ipcMain, clipboard, shell, dialog, Notification, session, safeStorage, net } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const os = require('os');
const pty = require('node-pty');
const { execFile } = require('child_process');
const claudeHooks = require('./lib/claude-hooks');
const { plain } = require('./lib/activity');
const about = require('./lib/about');
const account = require('./lib/account');
const friends = require('./lib/friends');
const tokens = require('./lib/tokens');
const repos = require('./lib/repos');
const counter = require('./lib/counter');
const macUpdate = require('./lib/mac-update');
const preview = require('./lib/preview');
const gitInfo = require('./lib/git');
const projects = require('./lib/projects');
const background = require('./lib/background');
const { isMac, isWin, which, macPath, terminal } = require('./lib/platform');
const { tr, setLang, lang, LANGS } = require('./lib/i18n');

// ---------- Settings ----------
const guessRoot = () => {
  if (process.env.HERD_DIR) return path.resolve(process.env.HERD_DIR);
  const herd = path.join(os.homedir(), 'Herd');
  return fsSync.existsSync(herd) ? herd : '';
};
const ISSUE_PROMPT = {
  en: 'Pick up GitHub issue #{number}: "{title}". First read the issue with `gh issue view {number} --comments`, then create a new branch and implement it.',
  nl: 'Pak GitHub issue #{number} op: "{title}". Lees eerst het issue met `gh issue view {number} --comments`, maak een nieuwe branch aan en implementeer het.',
};
const DEFAULTS = {
  language: 'en',
  root: guessRoot(),
  onboarded: false, // first-run welcome screen done
  claudeCmd: process.env.AI_EDITOR_CMD || 'claude --dangerously-skip-permissions',
  fontSize: 13,
  hideHeavy: false, // hide node_modules & vendor in the tree
  notify: true, // notification when Claude is done or needs input, or a friend sends a message
  notifyOnline: true, // pop-up when a friend comes online
  restore: true, // reopen the tabs of last time and resume Claude
  background: background.normalize({}), // behind the Claude chats: spinning ball, own picture or none
  aboutApp: true, // tell Claude about fAIerball (lib/about.js)
  confirmLinks: true, // ask before opening a link from a chat or terminal
  splash: true, // play the fAIerball gif on startup
  theme: { preset: 'nacht', colors: {} }, // colors: overrides/resolved colors (see renderer/themes.js)
  issuePrompt: ISSUE_PROMPT.en,
};
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { ...DEFAULTS };

/** Make the language active; an untouched issue prompt follows it. */
function applyLanguage(s) {
  setLang(s.language);
  if (Object.values(ISSUE_PROMPT).includes(s.issuePrompt)) s.issuePrompt = ISSUE_PROMPT[s.language] || ISSUE_PROMPT.en;
}

function loadSettings() {
  try {
    const saved = JSON.parse(fsSync.readFileSync(SETTINGS_FILE(), 'utf8'));
    if (saved.onboarded === undefined) saved.onboarded = true; // settings from before the welcome screen existed
    if (!LANGS.includes(saved.language)) saved.language = 'nl'; // settings from when the app was Dutch only
    settings = { ...DEFAULTS, ...saved };
  } catch {
    settings = { ...DEFAULTS }; // first run → welcome screen
  }
  applyLanguage(settings);
}

const WINDOW_ICON = isWin ? { icon: path.join(__dirname, 'build', 'icon.ico') } : {}; // macOS takes it from the app itself
const HEAVY = new Set(['node_modules', 'vendor']);

let win;
const sessions = new Map(); // id -> pty
const sessionDirs = new Map(); // id -> cwd

function inside(p) {
  if (!settings.root || !p) return false;
  const r = path.resolve(p).toLowerCase();
  const root = path.resolve(settings.root).toLowerCase();
  return r === root || r.startsWith(root + path.sep);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 900,
    show: false,
    backgroundColor: settings.theme?.colors?.bg || '#16161e',
    autoHideMenuBar: true,
    title: 'fAIerball',
    ...WINDOW_ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true, // the live preview, see lib/preview.js
    },
  });
  if (!isMac) win.setMenuBarVisibility(false);
  win.on('focus', () => win.flashFrame(false));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { lang: settings.language } });

  // Global shortcuts within the window, intercepted before xterm sees them.
  // Ctrl+Tab is handled in renderer.js: intercepting it here would also swallow the key-up of Ctrl.
  const onKey = (contents) => (event, input) => {
    const k = input.key;
    const mod = isMac ? input.meta : input.control;
    if (input.type !== 'keyDown') return;
    let action = null;
    if (contents !== win.webContents && ((k === 'F5' && !input.alt) || (mod && !input.alt && k.toLowerCase() === 'r'))) { contents.reload(); event.preventDefault(); return; } // in the preview
    if (k === 'F1') action = 'focus-tree';
    else if (k === 'F2') action = 'focus-term';
    else if (k === 'F4' && !input.control && !input.alt && !input.meta && !input.shift) action = 'next-waiting';
    else if (isMac && mod && !input.alt && !input.shift && k === '4') action = 'next-waiting';
    else if (isMac && mod && !input.alt && !input.shift && ['1', '2', '3'].includes(k)) action = ['focus-tree', 'focus-term', 'focus-issues'][k - 1]; // F-keys need fn on a Mac
    else if (isMac && mod && !input.alt && !input.shift && k.toLowerCase() === 'w') action = 'close-tab';
    else if (isMac && mod && !input.alt && !input.shift && k.toLowerCase() === 'r') action = 'refresh-tree';
    else if (isMac && mod && input.alt && k === 'ArrowLeft') action = 'prev-tab';
    else if (isMac && mod && input.alt && k === 'ArrowRight') action = 'next-tab';
    else if (input.control && k === 'F4') action = 'close-tab';
    else if (k === 'F5' && !input.control) action = 'refresh-tree';
    else if (mod && k === ',') action = 'settings';
    else if (k === 'F3') action = 'focus-issues';
    else if (mod && input.shift && k.toLowerCase() === 't') action = 'new-term';
    else if (mod && !input.alt && k === '\\') action = 'split';
    else if (input.control && k === 'PageUp') action = 'prev-tab';
    else if (input.control && k === 'PageDown') action = 'next-tab';
    else if (mod && !input.alt && !input.shift && k.toLowerCase() === 'p') action = 'find-project';
    else if (mod && input.shift && k.toLowerCase() === 'n') action = 'new-project';
    else if (k === 'F12') { contents.toggleDevTools(); event.preventDefault(); return; }
    if (action) {
      event.preventDefault();
      win.webContents.send('shortcut', action);
    }
  };
  win.webContents.on('before-input-event', onKey(win.webContents));
  preview.setup(win, { session, onKey, openExternal: (url) => shell.openExternal(url) });

  win.on('closed', () => {
    for (const p of sessions.values()) { try { p.kill(); } catch {} }
    sessions.clear();
    claudeHooks.stop();
    counter.stop();
    for (const id of [...toasts.keys()]) dropToast(id); // their sessions are gone
    win = null;
  });
}

// ---------- File system ----------
ipcMain.handle('fs:root', () => (settings.root ? path.resolve(settings.root) : ''));
ipcMain.handle('app:version', () => app.getVersion());

// ---------- First-run checks ----------
// Re-read PATH (registry or login shell) so tools installed while the app is open are found (also by new terminals).
async function refreshPath() {
  if (isMac) { process.env.PATH = await macPath(); return; }
  try {
    const p = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-Command',
      "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"]);
    if (p) process.env.PATH = p + ';' + (process.env.PATH || '');
  } catch {}
}

/** `claude --version`, remembered once known; '' when Claude is not there. */
let claudeVersionSeen = null;
function claudeVersion() {
  claudeVersionSeen ||= (async () => {
    const [cmd, args] = isMac ? ['claude', ['--version']] : ['powershell.exe', ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'claude --version']];
    return (await run(cmd, args, { timeout: 20000 })).split('\n')[0];
  })().catch(() => { claudeVersionSeen = null; return ''; });
  return claudeVersionSeen;
}

ipcMain.handle('setup:check', async () => {
  await refreshPath();
  const out = { claude: { ok: false }, gh: { installed: false, authed: false } };
  try {
    const src = isMac ? await which('claude') : await run('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', '(Get-Command claude -ErrorAction Stop).Source']);
    if (!src) throw new Error('not found');
    out.claude = { ok: true, path: src };
    out.claude.version = await claudeVersion();
  } catch {}
  try {
    await run('gh', ['--version']);
    out.gh.installed = true;
    ghToken = null;
    const status = await new Promise((resolve, reject) => execFile('gh', ['auth', 'status'], { windowsHide: true, timeout: 15000 },
      (err, so, se) => (err ? reject(err) : resolve(String(so) + String(se)))));
    out.gh.authed = true;
    const m = status.match(/account\s+(\S+)/i);
    if (m) out.gh.user = m[1];
  } catch {}
  return out;
});

ipcMain.handle('setup:ghLogin', async () => {
  if (isMac) { // Terminal opens .command files, without asking permission to control it
    const file = path.join(app.getPath('userData'), 'github-login.command');
    await fs.writeFile(file, '#!/bin/zsh -il\ngh auth login --web --git-protocol https\n');
    await fs.chmod(file, 0o755);
    await shell.openPath(file);
    return;
  }
  // Open a real console window for the interactive `gh auth login` flow.
  const { spawn } = require('child_process');
  spawn('cmd.exe', ['/c', 'start', 'GitHub login', 'powershell.exe', '-NoExit', '-Command', 'gh auth login --web --git-protocol https'], {
    detached: true, stdio: 'ignore', windowsHide: false,
  }).unref();
});

// ---------- Account ----------
const ACCOUNT_ACTIONS = ['state', 'refresh', 'registerCode', 'register', 'resetCode', 'reset', 'login', 'logout', 'update', 'photo', 'password', 'remove'];
ipcMain.handle('account', async (_e, action, data) => {
  if (!ACCOUNT_ACTIONS.includes(action)) throw new Error('Unknown action');
  const before = account.identity();
  const r = await account[action](data || {});
  if (account.identity() !== before) {
    friends.changed();
    if (action === 'remove' && r.ok) friends.wipe(before);
  }
  if (action === 'update' && r.ok) void shareTokens();
  return r;
});
const countTokens = () => tokens.count({ dir: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'), file: path.join(app.getPath('userData'), 'tokens.json') });
/** Only the total, and only if the user wants friends to see it. */
async function shareTokens() {
  if (!account.sharesTokens()) return;
  try { await account.request('PUT', '/profile/tokens', await countTokens()); } catch {}
}
ipcMain.handle('tokens', () => countTokens().then((r) => r.tokens, () => null));

ipcMain.handle('friends', (_e, action, data) => {
  if (!Object.hasOwn(friends.actions, action)) throw new Error('Unknown action');
  return friends.actions[action](data || {});
});
/** A pop-up in the app, and one from the system if you're somewhere else. That one is without the text: it stays behind in the system's own list. */
function onFriendMessage({ id, username }) {
  if (!win || win.isDestroyed() || !settings.notify) return;
  win.webContents.send('friends:popup', id, 'message');
  if (win.isFocused()) return;
  win.flashFrame(true);
  friendToast(id, tr('💬 Message from {name}', { name: username }), tr('Click to read it.'));
}
/** One pop-up, where you are; without a sound or a flashing taskbar. */
function onFriendOnline({ id, username }) {
  if (!win || win.isDestroyed() || !settings.notifyOnline) return;
  if (win.isFocused()) win.webContents.send('friends:popup', id, 'online');
  else if (!toasts.has('friend ' + id)) friendToast(id, tr('🟢 {name} is online', { name: username }), tr('Click to say hello.'), true); // a message is more important
}
function onTeamInvite({ id }) {
  if (!win || win.isDestroyed() || !settings.notify) return;
  if (win.isFocused()) { win.webContents.send('teams:invite', false); return; }
  win.flashFrame(true);
  friendToast(id, tr('🧑‍🍳 You are invited to a team'), tr('Click to see it.'), false, () => win?.webContents.send('teams:invite', true));
}
function friendToast(id, title, body, silent = false, open = () => win?.webContents.send('friends:open', id)) {
  if (!Notification.isSupported()) return;
  const key = 'friend ' + id;
  dropToast(key);
  const n = new Notification({ title, body, silent, ...(isMac ? {} : { icon: path.join(__dirname, 'build', 'icon.png') }) });
  n.on('click', () => { toasts.delete(key); toFront(); open(); });
  toasts.set(key, n);
  n.show();
}

ipcMain.handle('settings:get', () => ({ ...settings, defaults: DEFAULTS }));
ipcMain.handle('settings:set', async (_e, patch) => {
  const next = { ...settings };
  if (typeof patch.root === 'string') {
    const r = path.resolve(patch.root.trim().replace(/^~(?=$|[\\/])/, () => os.homedir()));
    const st = await fs.stat(r).catch(() => null);
    if (!st || !st.isDirectory()) throw new Error(tr('Folder does not exist: {path}', { path: r }));
    next.root = r;
  }
  if (typeof patch.claudeCmd === 'string') next.claudeCmd = patch.claudeCmd.trim() || DEFAULTS.claudeCmd;
  if (patch.fontSize !== undefined) next.fontSize = Math.max(8, Math.min(28, parseInt(patch.fontSize, 10) || DEFAULTS.fontSize));
  if (patch.hideHeavy !== undefined) next.hideHeavy = !!patch.hideHeavy;
  if (patch.notify !== undefined) next.notify = !!patch.notify;
  if (patch.notifyOnline !== undefined) next.notifyOnline = !!patch.notifyOnline;
  if (patch.restore !== undefined) next.restore = !!patch.restore;
  if (patch.aboutApp !== undefined) next.aboutApp = !!patch.aboutApp;
  if (patch.confirmLinks !== undefined) next.confirmLinks = !!patch.confirmLinks;
  if (patch.splash !== undefined) next.splash = !!patch.splash;
  if (patch.theme && typeof patch.theme === 'object') {
    const colors = {};
    for (const [k, v] of Object.entries(patch.theme.colors || {})) {
      if (/^[a-z]{2,10}$/.test(k) && /^#[0-9a-f]{6}$/i.test(v)) colors[k] = v.toLowerCase();
    }
    next.theme = { preset: String(patch.theme.preset || 'nacht').slice(0, 20), colors };
    if (win && colors.bg) win.setBackgroundColor(colors.bg);
  }
  if (patch.background && typeof patch.background === 'object') next.background = background.normalize(patch.background);
  if (patch.onboarded !== undefined) next.onboarded = !!patch.onboarded;
  if (typeof patch.issuePrompt === 'string') next.issuePrompt = patch.issuePrompt.trim() || DEFAULTS.issuePrompt;
  if (LANGS.includes(patch.language)) next.language = patch.language;
  applyLanguage(next);
  settings = next;
  watchRoot();
  await fs.mkdir(path.dirname(SETTINGS_FILE()), { recursive: true });
  await fs.writeFile(SETTINGS_FILE(), JSON.stringify(settings, null, 2));
  if (patch.background) await background.clean(BACKGROUNDS(), settings.background.image);
  return settings;
});
ipcMain.handle('dialog:pickDir', async (_e, start) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: start || settings.root });
  return r.canceled ? null : r.filePaths[0];
});

const BACKGROUNDS = () => path.join(app.getPath('userData'), 'backgrounds');
ipcMain.handle('background:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: tr('Pictures'), extensions: background.EXTENSIONS }] });
  return r.canceled ? null : background.add(BACKGROUNDS(), r.filePaths[0]);
});
ipcMain.handle('background:read', (_e, name) => background.read(BACKGROUNDS(), String(name)));

ipcMain.handle('fs:list', async (_e, dir) => {
  if (!inside(dir)) throw new Error(tr('Outside the projects folder'));
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.name !== '.git' && e.name !== 'desktop.ini' && e.name !== '.DS_Store' && !(settings.hideHeavy && e.isDirectory() && HEAVY.has(e.name)))
    .map((e) => ({ name: e.name, path: path.join(dir, e.name), dir: e.isDirectory() }))
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : a.dir ? -1 : 1));
});

ipcMain.handle('fs:read', async (_e, file) => {
  if (!inside(file)) throw new Error(tr('Outside the projects folder'));
  const stat = await fs.stat(file);
  if (stat.size > 5 * 1024 * 1024) throw new Error(tr('File is larger than 5 MB'));
  return fs.readFile(file, 'utf8');
});

ipcMain.handle('fs:write', async (_e, file, content) => {
  if (!inside(file)) throw new Error(tr('Outside the projects folder'));
  await fs.writeFile(file, content, 'utf8');
  return true;
});

ipcMain.handle('fs:exists', async (_e, file) => {
  if (!inside(file)) return false;
  try { await fs.access(file); return true; } catch { return false; }
});

ipcMain.handle('shell:reveal', (_e, p) => { if (inside(p)) shell.showItemInFolder(p); });

// Keep the project list up to date when folders appear or disappear (e.g. `laravel new`).
let watcher = null;
let watched = '';
function watchRoot() {
  if (settings.root === watched) return;
  watcher?.close();
  watcher = null;
  watched = settings.root;
  if (!watched) return;
  let timer;
  try {
    watcher = fsSync.watch(watched, (type) => {
      if (type !== 'rename') return;
      clearTimeout(timer);
      timer = setTimeout(() => win?.webContents.send('fs:changed'), 400);
    });
    watcher.on('error', () => { watcher?.close(); watcher = null; watched = ''; });
  } catch { watched = ''; }
}

// ---------- Projects & git ----------
ipcMain.handle('project:info', (_e, dir) => (inside(dir) ? projects.info(dir) : null));
ipcMain.handle('project:open', async (_e, dir) => {
  const i = inside(dir) && await projects.info(dir);
  if (i) shell.openExternal(i.url);
});
ipcMain.handle('project:hasLaravel', () => projects.hasLaravel());
ipcMain.handle('project:check', (_e, name) => projects.checkName(settings.root, name));
ipcMain.handle('project:create', (_e, name, withGit) => projects.create(settings.root, name, withGit));
ipcMain.handle('repos:list', () => repos.list(settings.root, ghApi));
ipcMain.handle('repos:local', async () => Object.fromEntries(await findRepos()));
ipcMain.handle('repos:get', async (_e, full) => {
  await repos.accept(String(full), ghApi, ghSend).catch(() => {});
  const dir = await repos.get(settings.root, String(full));
  repoCache.delete(dir);
  return dir;
});
ipcMain.handle('git:work', (_e, dir) => (inside(dir) ? gitInfo.work(dir) : null));
ipcMain.handle('git:status', (_e, dir) => (inside(dir) ? gitInfo.status(dir) : { repo: false }));
ipcMain.handle('git:fetch', (_e, dir) => (inside(dir) ? gitInfo.fetch(dir) : null));
ipcMain.handle('git:pull', (_e, dir) => {
  if (!inside(dir)) throw new Error(tr('Outside the projects folder'));
  return gitInfo.pull(dir);
});
ipcMain.handle('git:diff', (_e, dir, file, old) => {
  if (!inside(dir)) throw new Error(tr('Outside the projects folder'));
  return gitInfo.diff(dir, file, old);
});

// ---------- Claude status & notifications ----------
const toasts = new Map(); // tab id -> Notification (also keeps it alive so the click works)
const answered = new Set(); // tab ids whose notification is an answer while agents are still working
function toFront() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function dropToast(id) { toasts.get(id)?.close(); toasts.delete(id); answered.delete(id); }

function onClaudeStatus(id, info) {
  if (!win) return;
  win.webContents.send('claude:status', id, info);
  if (info.status === 'resumed' && answered.has(id)) return; // just one of those agents at work
  if (info.status === 'busy' || info.status === 'resumed') { dropToast(id); return; }
  if (!settings.notify || win.isFocused() || !sessionDirs.has(id)) return;
  win.flashFrame(true);
  if (!Notification.isSupported()) return;
  const name = path.relative(settings.root, sessionDirs.get(id)) || path.basename(settings.root);
  const [title, fallback] = {
    done: [tr('🔥 {name} is done', { name }), tr('Claude has finished your task.')],
    answered: [tr(info.agents === 1 ? '💬 {name} answered, {n} agent still working' : '💬 {name} answered, {n} agents still working', { name, n: info.agents }), tr('Claude has answered.')],
    waiting: [tr('✋ {name} is waiting for you', { name }), tr('Claude needs your answer.')],
    failed: [tr('⚠ {name} has stopped', { name }), tr('Something went wrong with Claude.')],
  }[info.status];
  const text = plain(info.message);
  dropToast(id);
  const n = new Notification({ title, body: text.length > 160 ? text.slice(0, 160) + '…' : text || fallback, ...(isMac ? {} : { icon: path.join(__dirname, 'build', 'icon.png') }) });
  n.on('click', () => {
    toasts.delete(id);
    toFront();
    win?.webContents.send('claude:open', id);
  });
  toasts.set(id, n);
  if (info.status === 'answered') answered.add(id);
  n.show();
}

/** Claude only resumes a conversation that still exists for this folder. */
function canResume(cwd, sessionId) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId || '')) return false;
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return fsSync.existsSync(path.join(base, 'projects', cwd.replace(/[^a-z0-9]/gi, '-'), sessionId + '.jsonl'));
}

// ---------- GitHub (via gh CLI token + ETag-cached REST calls) ----------
const run = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { windowsHide: true, timeout: 15000, ...opts }, (err, out, stderr) =>
    err ? reject(new Error((stderr || err.message || '').trim())) : resolve(String(out).trim()));
});

let ghToken = null;
async function token() {
  if (!ghToken) {
    try { ghToken = await run('gh', ['auth', 'token']); }
    catch { throw new Error(tr('Not logged in to GitHub. Run `gh auth login` in a terminal.')); }
  }
  return ghToken;
}

const etagCache = new Map(); // url -> { etag, data }
const ghHeaders = async () => ({
  Authorization: 'Bearer ' + (await token()),
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'faierball',
});
async function ghError(r) {
  if (r.status === 401) ghToken = null;
  const body = await r.json().catch(() => ({}));
  return new Error(`GitHub ${r.status}: ${body.message || r.statusText}`);
}

async function ghApi(apiPath) {
  const url = 'https://api.github.com/' + apiPath;
  const headers = await ghHeaders();
  const cached = etagCache.get(url);
  if (cached) headers['If-None-Match'] = cached.etag; // 304s don't count against the rate limit
  const r = await fetch(url, { headers });
  if (r.status === 304 && cached) return { data: cached.data, changed: false };
  if (!r.ok) throw await ghError(r);
  const data = await r.json();
  const etag = r.headers.get('etag');
  if (etag) etagCache.set(url, { etag, data });
  return { data, changed: true };
}

/** Change something on GitHub. */
async function ghSend(method, apiPath, body) {
  const r = await fetch('https://api.github.com/' + apiPath, { method, headers: await ghHeaders(), body: body && JSON.stringify(body) });
  if (!r.ok) throw await ghError(r);
  return r.json().catch(() => null);
}

const LOGIN = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
/** Can this person reach the code? */
ipcMain.handle('gh:access', async (_e, full, login) => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(full) || !LOGIN.test(login)) throw new Error(tr('Invalid repo'));
  const r = await fetch(`https://api.github.com/repos/${full}/collaborators/${login}`, { headers: await ghHeaders() });
  if (r.status === 204) return true;
  if (r.status === 404) return false;
  if (r.status === 403) throw new Error(tr('Only an admin of {repo} on GitHub can give access. Ask them.', { repo: full }));
  throw await ghError(r);
});
ipcMain.handle('gh:give', async (_e, full, login) => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(full) || !LOGIN.test(login)) throw new Error(tr('Invalid repo'));
  try { await ghSend('PUT', `repos/${full}/collaborators/${login}`, { permission: 'push' }); } catch (e) {
    throw /GitHub (403|404)/.test(e.message) ? new Error(tr('Only an admin of {repo} on GitHub can give access. Ask them.', { repo: full })) : e;
  }
});

// ---------- Counter-Claude (lib/counter.js) ----------
let localRepos = new Map(); // folder -> "owner/repo"
async function findRepos() { localRepos = await repos.local(settings.root); return localRepos; }
/** The copy of a project on this computer; the one where it is turned on, when there are more. */
function dirOf(repo) {
  const all = [...localRepos].filter(([, r]) => r.toLowerCase() === repo.toLowerCase()).map(([d]) => d);
  return all.find((d) => counterOn(d)) || all[0] || null;
}
/** Is it on? You choose that per team. Without `team`: in any of the teams of this project. */
function counterOn(dir, team) {
  const on = settings.counterTeams || [];
  if (team) return on.includes(team);
  const repo = localRepos.get(dir)?.toLowerCase();
  return !!repo && on.length > 0 && friends.actions.state().teams.some((t) => on.includes(t.id) && t.projects.some((r) => r.toLowerCase() === repo));
}
/** Right after starting the teams aren't known yet. */
const counterMaybe = () => (settings.counterTeams || []).length > 0 && !friends.actions.state().teams.length;
const saveSettings = () => fs.writeFile(SETTINGS_FILE(), JSON.stringify(settings, null, 2));
/** The project that a folder is in. */
const projectDir = (dir) => (dir && inside(dir) ? path.join(settings.root, path.relative(settings.root, dir).split(path.sep)[0]) : dir);
ipcMain.handle('counter:info', (_e, dir) => ({ on: counterOn(dir), ...counter.info(dir) }));
/** Something for everyone in the team. With "@claude" in it, the shared Claude answers. */
ipcMain.handle('counter:chat', async (_e, dir, team, text, { photo, pic } = {}) => {
  if (!inside(dir)) throw new Error(tr('Outside the project'));
  const repo = (await findRepos()).get(dir);
  const r = await friends.actions.teamSay({ id: team, repo, kind: 'chat', text, photo, pic });
  const item = r.ok && /(^|[^\w@])@claude\b/i.test(text) && friends.actions.teamTalk({ repo }).find((x) => x.id === r.id);
  if (item) counter.group(dir, team, item);
  return r;
});
const pictures = () => path.join(app.getPath('userData'), 'pictures');
/** A picture from the chat as a file, so your own Claude can look at it. Gone when the app closes. */
ipcMain.handle('team:picture', async (_e, team, post) => {
  if (!/^[0-9a-f-]{36}$/i.test(post)) return null;
  const p = await friends.actions.teamPhoto({ id: team, post });
  if (!p) return null;
  await fs.mkdir(pictures(), { recursive: true, mode: 0o700 });
  const file = path.join(pictures(), `${post}.${p.type.split('/')[1].replace('jpeg', 'jpg')}`);
  await fs.writeFile(file, p.bytes, { mode: 0o600 });
  return file;
});
const dropPictures = () => { try { fsSync.rmSync(pictures(), { recursive: true, force: true }); } catch {} };
app.on('will-quit', dropPictures);
app.whenReady().then(dropPictures); // after a crash
/** Put an issue that Claude wrote in the chat on GitHub, in the name of who clicks. */
ipcMain.handle('counter:issue', async (_e, dir, team, id) => {
  if (!inside(dir)) throw new Error(tr('Outside the project'));
  const repo = (await findRepos()).get(dir);
  checkRepo(repo || '');
  const about = () => friends.actions.teamTalk({ repo }).filter((x) => x.team === team);
  const say = (d) => friends.actions.teamSay({ id: team, repo, re: id, ...d });
  const item = about().find((x) => x.id === id && x.kind === 'issue');
  if (!item?.title) throw new Error(tr('That is no longer there.'));
  // Two people can click at the same time: only the one that the server heard first goes on
  const claimed = await say({ kind: 'taking' });
  if (!claimed.ok) throw new Error(tr('The fAIerball server can\'t be reached. Try again later.'));
  const said = about().filter((x) => x.re === id);
  if (said.some((x) => x.kind === 'made' && x.ok)) return null;
  const failed = said.findLast((x) => x.kind === 'made')?.n || 0;
  if (said.find((x) => x.kind === 'taking' && x.n > failed && x.at > Date.now() - 60e3)?.id !== claimed.id) return null;
  try {
    const made = await ghSend('POST', `repos/${repo}/issues`, { title: item.title, body: item.text });
    await say({ kind: 'made', number: made.number });
    return { number: made.number, title: made.title, url: made.html_url };
  } catch (e) { await say({ kind: 'made', ok: false }); throw e; }
});
ipcMain.handle('counter:stop', (_e, dir) => counter.halt(dir));
/** What happened on GitHub since then, for the shared Claude. */
async function hubActivity(repo, since) {
  const iso = new Date(since).toISOString().slice(0, 19) + 'Z';
  const get = (what) => ghApi(`repos/${repo}/${what}`).then((r) => r.data);
  const [commits, pulls, issues] = await Promise.all([get(`commits?since=${iso}&per_page=60`), get('pulls?state=all&sort=updated&direction=desc&per_page=40'), get(`issues?state=closed&since=${iso}&per_page=50`)]);
  const st = friends.actions.state();
  const names = await Promise.all(st.people.filter((p) => p.status === 'friends').map(async (p) => { const g = (await friends.actions.profile({ id: p.id }).catch(() => null))?.github; return g ? `${p.username} is @${g}` : ''; }));
  const at = (t) => new Date(t).toLocaleString('sv-SE').slice(0, 16);
  return [`On GitHub ${names.filter(Boolean).join(', ') || '(names there can differ from those in the team)'}.`,
    'Commits on the main branch:', ...commits.map((c) => `${at(c.commit.author.date)} ${c.author?.login ? '@' + c.author.login : c.commit.author.name}: ${c.commit.message.split('\n')[0].slice(0, 120)}`), ...(commits.length ? [] : ['none']),
    'Pull requests:', ...pulls.filter((p) => Date.parse(p.updated_at) > since).map((p) => `#${p.number} ${p.title} by @${p.user?.login}, ${p.merged_at ? 'merged ' + at(p.merged_at) : p.state} (branch ${p.head.ref})`),
    'Closed issues:', ...issues.filter((i) => !i.pull_request && Date.parse(i.closed_at) > since).map((i) => `#${i.number} ${i.title}`)].join('\n');
}
const githubNames = { at: 0, names: new Map() }; // login -> the name of a friend here
/** Pull requests that were opened or merged on GitHub in the last two weeks, for the feed of the team. */
ipcMain.handle('team:pulls', async (_e, dir) => {
  const repo = localRepos.get(dir);
  if (!repo) return [];
  const since = Date.now() - 14 * 86400e3;
  const [{ data }, me] = await Promise.all([ghApi(`repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=50`), myLogin().catch(() => '')]);
  if (Date.now() - githubNames.at > 10 * 60e3) {
    githubNames.at = Date.now();
    await Promise.all(friends.actions.state().people.filter((p) => p.status === 'friends').map(async (p) => { const g = (await friends.actions.profile({ id: p.id }).catch(() => null))?.github; if (g) githubNames.names.set(g.toLowerCase(), p.username); }));
  }
  return data.flatMap((p) => {
    const login = p.user?.login || '?';
    const x = { number: p.number, title: String(p.title).slice(0, 200), username: githubNames.names.get(login.toLowerCase()) || login, me: login === me };
    return [{ ...x, what: 'pr', at: Date.parse(p.created_at) }, ...(p.merged_at ? [{ ...x, what: 'merged', at: Date.parse(p.merged_at) }] : [])];
  }).filter((x) => x.at > since);
});
async function openIssues(repo) {
  const { data } = await ghApi(`repos/${repo}/issues?state=open&per_page=60&sort=updated`);
  return data.filter((i) => !i.pull_request).map((i) => `#${i.number} ${i.title}${i.labels.length ? ` [${i.labels.map((l) => l.name).join(', ')}]` : ''} (${i.assignees.map((a) => a.login).join(', ') || 'nobody assigned'})`).join('\n');
}
ipcMain.handle('counter:teams', () => settings.counterTeams || []);
/** For all projects of a team, also those that come later. */
ipcMain.handle('counter:setTeam', async (_e, id, on) => {
  id = String(id).slice(0, 40);
  await findRepos();
  const projects = friends.actions.state().teams.find((t) => t.id === id)?.projects.map((r) => r.toLowerCase()) || [];
  const dirs = [...localRepos].filter(([, r]) => projects.includes(r.toLowerCase())).map(([d]) => d);
  settings = { ...settings, counterTeams: [...(settings.counterTeams || []).filter((x) => x !== id), ...(on ? [id] : [])] };
  await saveSettings();
  for (const d of dirs) if (counterOn(d)) counter.wake(d); else counter.halt(d);
});
/** A message or a proposal from someone in the team. */
function onCounter(kind, team, item, dir) {
  if (!win || win.isDestroyed() || !settings.notify) return;
  const title = kind === 'plan' ? tr('🧩 {name} has a plan with a part for you', { name: item.username }) : kind === 'ready' ? tr('🚀 Everyone agrees: you can start') : kind === 'chat' ? tr('💬 {name} in {project}', { name: item.username, project: path.basename(dir) }) : kind === 'request' ? tr('💡 {name} has a proposal', { name: item.username }) : tr('📣 Message from {name}', { name: item.username });
  if (win.isFocused()) { win.webContents.send('counter:note', title, item.repo); return; }
  friendToast('team ' + team.id, title, tr('Click to see it.'), kind === 'tell', () => win?.webContents.send('counter:open', item.repo));
}

// Which files others are changing, per project: { folder: { file in lower case: [names] } }
let teamFiles = {};
const toldFiles = new Set();
ipcMain.on('team:files', (_e, map) => { teamFiles = map && typeof map === 'object' ? map : {}; });
/** Before Claude changes a file that someone else is changing too. Once per conversation. */
function teamWarning(e) {
  const file = e.tool_input?.file_path || e.tool_input?.notebook_path;
  if (!file || !['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(e.tool_name)) return '';
  for (const [dir, files] of Object.entries(teamFiles)) {
    const rel = path.relative(dir, path.resolve(e.cwd || dir, file));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const names = (files[rel.split(path.sep).join('/').toLowerCase()] || []).map((n) => String(n).replace(/[^\p{L}\p{N}_.-]/gu, '').slice(0, 20)).filter(Boolean);
    const key = [e.session_id, rel, ...names].join('|');
    if (!names.length || toldFiles.has(key)) return '';
    toldFiles.add(key);
    return `Note from fAIerball: ${names.join(' and ')}, who works on this project too, has also changed ${rel} and has not merged that yet. You may go on. Keep the change in this file small to avoid conflicts, and mention it to the user.`;
  }
  return '';
}

const repoCache = new Map(); // dir -> {owner, repo} | null
ipcMain.handle('gh:repo', async (_e, dir) => {
  if (!inside(dir)) return null;
  if (repoCache.has(dir)) return repoCache.get(dir);
  let info = null;
  try {
    const url = await run('git', ['-C', dir, 'remote', 'get-url', 'origin']);
    const m = url.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
    if (m) info = { owner: m[1], repo: m[2], full: `${m[1]}/${m[2]}` };
  } catch {}
  repoCache.set(dir, info);
  return info;
});

const slim = (i) => ({
  number: i.number, title: i.title, state: i.state, isPR: !!i.pull_request,
  merged: !!i.pull_request?.merged_at, draft: !!i.draft,
  labels: (i.labels || []).map((l) => ({ name: l.name, color: l.color })),
  assignees: (i.assignees || []).map((a) => ({ login: a.login, avatar: a.avatar_url })),
  user: i.user?.login, avatar: i.user?.avatar_url, comments: i.comments,
  created: i.created_at, updated: i.updated_at, url: i.html_url,
});

ipcMain.handle('gh:list', async (_e, full, state) => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(full)) throw new Error(tr('Invalid repo'));
  const st = ['open', 'closed', 'all'].includes(state) ? state : 'open';
  const { data, changed } = await ghApi(`repos/${full}/issues?state=${st}&per_page=100&sort=updated&direction=desc`);
  return { items: data.map(slim), changed };
});

ipcMain.handle('gh:issue', async (_e, full, number) => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(full)) throw new Error(tr('Invalid repo'));
  const n = parseInt(number, 10);
  const [issue, comments] = await Promise.all([
    ghApi(`repos/${full}/issues/${n}`),
    ghApi(`repos/${full}/issues/${n}/comments?per_page=100`),
  ]);
  return {
    ...slim(issue.data), body: issue.data.body || '',
    commentList: comments.data.map((c) => ({ user: c.user?.login, avatar: c.user?.avatar_url, body: c.body || '', created: c.created_at })),
    changed: issue.changed || comments.changed,
  };
});

const METHODS = ['merge', 'squash', 'rebase'];
const checkRepo = (full) => { if (!/^[\w.-]+\/[\w.-]+$/.test(full)) throw new Error(tr('Invalid repo')); };
const pull = async (full, n) => (await ghApi(`repos/${full}/pulls/${n}`)).data;

/** Can this pull request be merged, how, and what do its checks say? */
ipcMain.handle('gh:pull', async (_e, full, number) => {
  checkRepo(full);
  const [p, repo] = await Promise.all([pull(full, parseInt(number, 10)), ghApi('repos/' + full).then((r) => r.data)]);
  // Actions etc. report check runs, older services a commit status. Not every token may read them.
  const [runs, statuses] = await Promise.all([
    ghApi(`repos/${full}/commits/${p.head.sha}/check-runs?per_page=100`).then((r) => r.data.check_runs, () => []),
    ghApi(`repos/${full}/commits/${p.head.sha}/status?per_page=100`).then((r) => r.data.statuses, () => []),
  ]);
  const results = [
    ...runs.map((c) => (c.status !== 'completed' ? 'pending' : ['success', 'neutral', 'skipped'].includes(c.conclusion) ? 'ok' : 'failed')),
    ...statuses.map((s) => ({ success: 'ok', pending: 'pending' }[s.state] || 'failed')),
  ];
  const count = (k) => results.filter((r) => r === k).length;
  const ownBranch = p.head.repo?.full_name === p.base.repo.full_name && p.head.ref !== repo.default_branch;
  return {
    open: p.state === 'open', draft: !!p.draft, sha: p.head.sha, head: p.head.ref, base: p.base.ref,
    mergeable: p.mergeable, // null while GitHub is still working it out
    state: p.mergeable_state,
    canPush: !!repo.permissions?.push && !repo.archived,
    methods: METHODS.filter((m) => repo[`allow_${m === 'merge' ? 'merge_commit' : m + '_merge'}`] !== false),
    canDelete: ownBranch && !repo.delete_branch_on_merge,
    checks: { total: results.length, ok: count('ok'), failed: count('failed'), pending: count('pending') },
  };
});

/** `sha` is the commit the user was looking at: GitHub refuses when something was pushed since. */
ipcMain.handle('gh:merge', async (_e, full, number, { method, sha, deleteBranch }) => {
  checkRepo(full);
  if (!METHODS.includes(method) || !/^[0-9a-f]{40,64}$/.test(sha)) throw new Error('Invalid merge request');
  const n = parseInt(number, 10);
  const p = deleteBranch ? await pull(full, n) : null;
  await ghSend('PUT', `repos/${full}/pulls/${n}/merge`, { merge_method: method, sha });
  if (!p || p.head.repo?.full_name !== p.base.repo.full_name || p.head.ref === p.base.repo.default_branch) return { warning: '' };
  try {
    await ghSend('DELETE', `repos/${full}/git/refs/heads/${p.head.ref.split('/').map(encodeURIComponent).join('/')}`);
    return { warning: '' };
  } catch (e) { return { warning: tr('Merged, but the branch could not be deleted: {error}', { error: e.message }) }; }
});

let meLogin = null;
async function myLogin() {
  if (!meLogin) meLogin = (await ghApi('user')).data.login;
  return meLogin;
}
ipcMain.handle('gh:me', myLogin);

ipcMain.handle('shell:open', (_e, url) => {
  if (/^https:\/\//i.test(url)) shell.openExternal(url);
});

// ---------- Clipboard ----------
ipcMain.handle('clip:read', () => clipboard.readText());
ipcMain.handle('clip:write', (_e, text) => clipboard.writeText(text));

// ---------- PTY ----------
const toldRules = new Map(); // tab -> the agreements that its Claude knows
/** What a new Claude hears about the app, and what the team agreed on for this project. */
function aboutTab(id, dir, tell) {
  toldRules.delete(id);
  if (!tell) return '';
  const rules = counter.rules(dir);
  toldRules.set(id, rules);
  return [about.text(), rules].filter(Boolean).join('\n\n');
}
/** The agreements changed, or this Claude started before they were known. */
function newRules(id) {
  if (!sessionDirs.has(id)) return '';
  const now = counter.rules(projectDir(sessionDirs.get(id)));
  const before = toldRules.get(id) || '';
  if (now === before) return '';
  toldRules.set(id, now);
  return 'Note from fAIerball: ' + (now || 'the team has no agreements for this project any more.');
}
ipcMain.handle('pty:create', async (_e, { id, cwd, cols, rows, command, resume }) => {
  if (!inside(cwd)) throw new Error(tr('Outside the projects folder'));
  // An older Claude would refuse to start with an option it doesn't know. Don't wait long for the answer.
  const tell = command === undefined && settings.aboutApp
    && about.supported(await Promise.race([claudeVersion(), new Promise((r) => setTimeout(r, 5000, ''))]));
  if (!win) return false;
  const cmd = command === undefined
    ? claudeHooks.decorate(id, settings.claudeCmd, canResume(cwd, resume) ? resume : null, aboutTab(id, projectDir(cwd), tell), counter.forTab(id, projectDir(cwd)))
    : command;
  const { file, args } = terminal(cmd);
  const p = pty.spawn(file, args, {
    name: 'xterm-256color',
    cols: cols || 120,
    rows: rows || 30,
    cwd,
    env: { ...(isMac ? { LANG: 'en_US.UTF-8' } : {}), ...process.env, COLORTERM: 'truecolor', TERM_PROGRAM: 'faierball' },
    useConpty: true,
  });
  sessions.set(id, p);
  sessionDirs.set(id, cwd);
  p.onData((data) => win && win.webContents.send('pty:data', id, data));
  p.onExit(({ exitCode }) => {
    if (sessions.has(id) && sessions.get(id) !== p) return;
    sessions.delete(id);
    sessionDirs.delete(id);
    claudeHooks.forget(id);
    counter.forget(id);
    dropToast(id);
    win && win.webContents.send('pty:exit', id, exitCode);
  });
  return true;
});

ipcMain.on('pty:write', (_e, id, data) => sessions.get(id)?.write(data));
ipcMain.on('pty:resize', (_e, id, cols, rows) => {
  try { sessions.get(id)?.resize(Math.max(cols, 2), Math.max(rows, 2)); } catch {}
});
ipcMain.on('pty:kill', (_e, id) => {
  const p = sessions.get(id);
  if (p) { try { p.kill(); } catch {} sessions.delete(id); }
});

// Windows finds the name and the click target of a notification through a Start menu shortcut with this id. `npm start`
// needs its own: Electron makes an "Electron" shortcut for it, which would otherwise take over the installed app's notifications.
const TOAST_ID = app.isPackaged ? 'nl.faierball.app' : 'nl.faierball.app.dev';
const TOAST_CLSID = app.isPackaged ? '{80081684-D4B2-446F-82EE-6330A7DE87AD}' : '{5BB6F891-43AC-4FBB-9AB5-F94CB6B01194}'; // fixed, otherwise it differs per run
if (isWin) {
  app.setAppUserModelId(TOAST_ID);
  app.setToastActivatorCLSID(TOAST_CLSID);
}

/** Electron leaves an existing shortcut as it is; with another CLSID a click starts a second app instead of reaching this one. */
function fixToastShortcut() {
  if (!isWin) return;
  const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', app.isPackaged ? 'fAIerball.lnk' : 'Electron.lnk');
  try {
    const cur = shell.readShortcutLink(lnk);
    if (cur.target.toLowerCase() !== process.execPath.toLowerCase()) return;
    if (cur.appUserModelId === TOAST_ID && cur.toastActivatorClsid?.toUpperCase() === TOAST_CLSID) return;
    shell.writeShortcutLink(lnk, 'update', { ...cur, appUserModelId: TOAST_ID, toastActivatorClsid: TOAST_CLSID });
  } catch {} // no shortcut yet: Electron makes a correct one with the first notification
}
// ---------- Splash: play the fAIerball gif once on black, then show the app ----------
const SPLASH_MS = 3300; // gif is 3.0s + short fade

function playSplash() {
  return new Promise((resolve) => {
    const s = new BrowserWindow({
      width: 720, height: 405, frame: false, resizable: false, movable: true, show: false, center: true,
      backgroundColor: '#000000', alwaysOnTop: true, title: 'fAIerball',
      ...WINDOW_ICON,
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    const done = () => { if (!s.isDestroyed()) s.close(); resolve(); };
    s.once('ready-to-show', () => { s.show(); setTimeout(done, SPLASH_MS); });
    s.webContents.once('did-fail-load', done);
    setTimeout(done, SPLASH_MS + 4000); // safety net
    s.loadFile(path.join(__dirname, 'renderer', 'splash.html'), { query: { v: app.getVersion(), lang: settings.language } });
  });
}

/** macOS always has a menu bar. No Close or Reload in it: those would stop every session. */
function macMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'togglefullscreen' }] },
  ]));
}

app.whenReady().then(async () => {
  if (isMac) macMenu();
  loadSettings();
  fixToastShortcut();
  watchRoot();
  account.setup({ file: path.join(app.getPath('userData'), 'account'), crypt: safeStorage, fetch: (url, opts) => net.fetch(url, opts), lang, packaged: app.isPackaged });
  friends.setup({ dir: app.getPath('userData'), crypt: safeStorage, account, onMessage: onFriendMessage, onOnline: onFriendOnline, onInvite: onTeamInvite, onPost: (team, item) => findRepos().then(() => counter.onPost(team, item)).catch(() => {}), onChange: (s) => { if (win && !win.isDestroyed()) win.webContents.send('friends', s); } });
  await claudeHooks.start(app.getPath('userData'), onClaudeStatus, (id, a) => win?.webContents.send('claude:activity', id, a), (e, id) => [newRules(id), teamWarning(e), counter.note(projectDir(sessionDirs.get(id)), id)].filter(Boolean).join('\n'), (id, pull) => { const dir = projectDir(sessionDirs.get(id)); if (dir) win?.webContents.send('team:pull', dir, pull); });
  counter.setup({ dir: app.getPath('userData'), friends: friends.actions, dirOf, repoOf: (dir) => localRepos.get(dir) || null, enabled: counterOn, maybe: counterMaybe, issues: (repo) => openIssues(repo).catch(() => ''), activity: hubActivity, notify: onCounter, workOf: async (dir) => (await gitInfo.work(dir).catch(() => null))?.branch || '' });
  await counter.start();
  await findRepos().catch(() => {});
  setTimeout(shareTokens, 60e3);
  setInterval(shareTokens, 3600e3);
  const splash = settings.splash !== false && !process.env.FAIERBALL_NO_SPLASH ? playSplash() : Promise.resolve();
  if (isMac) await refreshPath(); // before the first terminal or gh call
  if (settings.aboutApp) claudeVersion(); // known by the time the first tab opens
  createWindow();
  const ready = new Promise((r) => win.once('ready-to-show', r));
  await Promise.all([splash, ready]);
  if (win && !win.isDestroyed()) { win.show(); win.focus(); }
  setupAutoUpdate();
});
app.on('window-all-closed', () => { if (win !== undefined) app.quit(); }); // undefined: only the splash was open so far

// ---------- Auto-update via GitHub Releases (only in the installed app) ----------
let updateReady = null; // { v, link }: link = the user has to download it
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  if (isMac) { setupMacUpdate(); return; }
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = false; // see update-available
  autoUpdater.autoInstallOnAppQuit = true; // also installs when the user just closes the app
  // Download each version once: otherwise every check verifies the installer again and brings back a dismissed toast.
  autoUpdater.on('update-available', (info) => { if (info.version !== updateReady?.v) autoUpdater.downloadUpdate().catch(() => {}); });
  autoUpdater.on('update-downloaded', (info) => {
    updateReady = { v: info.version, link: false };
    win?.webContents.send('update:ready', updateReady);
  });
  // The new version is put in place without a window, and until then the shortcut doesn't work: say so
  app.on('before-quit', () => {
    if (!updateReady || !Notification.isSupported()) return;
    new Notification({ title: tr('🔥 fAIerball is being updated'), body: tr('Wait half a minute before you open it again.'), silent: true }).show();
  });
  autoUpdater.on('error', () => {}); // offline etc. → try again later
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 5000);
  setInterval(check, 30 * 60 * 1000);
  ipcMain.handle('update:install', () => autoUpdater.quitAndInstall());
}

/** The app replaces itself (lib/mac-update.js). Where that is not possible we point to the download. */
function setupMacUpdate() {
  const place = { app: path.resolve(process.execPath, '..', '..', '..'), dir: path.join(app.getPath('userData'), 'update') };
  let url = ''; // the download, if the user has to do it
  let busy = false;
  let tries = 0;
  let started = false;
  const check = async () => {
    if (busy || started) return;
    busy = true;
    try {
      const r = await fetch('https://api.github.com/repos/MK-Mees/faierball/releases/latest', { headers: { 'User-Agent': 'faierball' } });
      if (!r.ok) return;
      const rel = await r.json();
      const v = rel.tag_name.replace(/^v/, '');
      const asset = rel.assets.find((a) => a.name === `fAIerball-${v}-${process.arch}.dmg`); // built a bit later than the Windows version
      if (!asset || v === updateReady?.v || !macUpdate.newer(v, app.getVersion())) return;
      updateReady = null; // an older one that was ready is replaced
      let link = false;
      try { await macUpdate.prepare({ ...place, v, asset }); tries = 0; } catch (e) {
        if (!e.link && ++tries < 3) return; // the connection was lost, for example → try again later
        link = true;
      }
      url = link ? asset.browser_download_url : '';
      updateReady = { v, link };
      win?.webContents.send('update:ready', updateReady);
    } catch {} finally { busy = false; } // offline etc. → try again later
  };
  setTimeout(check, 5000);
  setInterval(check, 30 * 60 * 1000);
  const install = (again) => {
    if (started || !updateReady || updateReady.link) return;
    started = true;
    macUpdate.install({ ...place, v: updateReady.v, again });
  };
  let again = false;
  app.on('will-quit', () => install(again)); // also when the user just closes the app
  ipcMain.handle('update:install', () => {
    if (url) return shell.openExternal(url);
    again = true;
    app.quit();
  });
}
ipcMain.handle('update:pending', () => updateReady);
