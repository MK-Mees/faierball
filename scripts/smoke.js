// Starts the app with a throw-away profile and a fake `claude`, and checks that the basics work.
//   npm run smoke [path to the built app]     (without a path: the source, through Electron)
// Writes a screenshot to dist/smoke.png. Used by the macOS build on GitHub, but runs on Windows too.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const isMac = process.platform === 'darwin';
const repo = path.join(__dirname, '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "faierball 'smoke' "))); // spaces and quotes on purpose
const root = path.join(tmp, 'projects');
const project = path.join(root, 'demo');
const profile = path.join(tmp, 'profile');
const bin = path.join(tmp, 'bin');
for (const d of [path.join(project, 'src'), profile, bin]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(project, '.env'), 'SMOKE=1\n');
fs.writeFileSync(path.join(project, 'src', 'a.txt'), 'hello\n');
execFileSync('git', ['init', '-q', project]);

// The fake claude reports "busy" through the hook in its settings file, like the real one, and then keeps running.
fs.writeFileSync(path.join(bin, 'fake.js'), `
const fs = require('fs');
const file = process.argv[process.argv.indexOf('--settings') + 1];
const url = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0].url;
fetch(url, { method: 'POST', body: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }) }).then(() => console.log('FAKE' + '-READY'));
setInterval(() => {}, 1000);
`);
const fake = path.join(bin, 'fake.js');
if (isMac) fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`, { mode: 0o755 });
else fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "${fake}" %*\r\n`);
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'nl', root, onboarded: true, splash: false, notify: false, claudeCmd: 'claude' }));

const PORT = 9377;
const built = process.argv[2];
const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH };
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(built || require('electron'), [...(built ? [] : [repo]), `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`], { env, stdio: 'inherit' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 12000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) { console.log('✓ ' + what); return last; } } catch (e) { last = e.message; }
    await sleep(300);
  }
  throw new Error(`${what} (last: ${last})`);
}

let send;
async function connect() {
  const page = await until('window opens', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.url.includes('renderer/index.html')), 30000);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const open = new Map();
  let id = 0;
  ws.onmessage = (m) => { const d = JSON.parse(m.data); open.get(d.id)?.(d); open.delete(d.id); };
  send = (method, params = {}) => new Promise((resolve) => { open.set(++id, resolve); ws.send(JSON.stringify({ id, method, params })); });
}
async function js(expression) {
  const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
const SCREEN = `(() => { const b = activeTab.term.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += (b.getLine(i)?.translateToString(true) || '') + '\\n'; return s; })()`;
async function shot() {
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(path.join(repo, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'dist', 'smoke.png'), Buffer.from(result.data, 'base64'));
}
const answers = async (what, n) => {
  const line = isMac ? `echo back-$((${n}+1))\r` : `echo "back-$(${n}+1)"\r`;
  let typed = 0;
  await until(what, async () => {
    if (Date.now() - typed > 2000) { typed = Date.now(); await js(`api.ptyWrite(activeTab.id, ${JSON.stringify(line)})`); } // again: a starting shell may drop input
    return (await js(SCREEN)).includes(`back-${n + 1}`);
  }, 20000);
};

(async () => {
  let failed = false;
  try {
    await connect();
    await until('project tree is filled', () => js(`rootNodes.length === 1 && rootNodes[0].name === 'demo'`));
    await js('void openProject(rootNodes[0].path)');
    await until('claude starts with our settings file', async () => (await js(SCREEN)).includes('FAKE-READY'));
    await until('live status arrives', () => js(`activeTab.status === 'busy'`));
    await shot();
    await js(`api.ptyWrite(activeTab.id, '\\x03')`);
    await sleep(1000);
    if (!isMac) await js(`api.ptyWrite(activeTab.id, 'y\\r')`); // "Terminate batch job?"
    await answers('prompt is back after Ctrl+C', 41);
    await js(`void openTerminal(rootNodes[0].path, '')`);
    await until('second tab', () => js(`activeTab.command === ''`));
    await answers('plain terminal works', 70);
    await js('toggle(rootNodes[0], true)');
    await js('openEnv(rootNodes[0].children[0])');
    await until('.env opens from a subfolder', () => js(`activeTab.kind === 'file' && activeTab.title === '.env' && activeTab.textarea.value.includes('SMOKE')`));
    await until('git changes', async () => (await js('api.gitStatus(rootNodes[0].path)')).files.length === 2);
    if (isMac) await until('labels use Mac keys', () => js(`document.querySelector('#settings-btn').title.includes('⌘,')`));
    if (isMac) await until('claude is found on the PATH', async () => (await js('api.setupCheck()')).claude.ok);
    console.log('\nAll good.');
  } catch (e) {
    failed = true;
    console.error('✗ ' + e.message);
    if (send) { console.error(await js(SCREEN).catch(() => '')); await shot().catch(() => {}); }
  }
  app.kill();
  await sleep(1500);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
})();
