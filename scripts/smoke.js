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
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=smoke', '-c', 'user.email=smoke@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args]);
execFileSync('git', ['init', '-q', project]);
// A project with a remote that a colleague pushes to
const remote = path.join(tmp, 'remote.git');
const mine = path.join(root, 'shared');
const theirs = path.join(tmp, 'colleague');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
const push = (text) => { fs.writeFileSync(path.join(theirs, 'a.txt'), text); git(theirs, 'add', '.'); git(theirs, 'commit', '-qm', 'work'); git(theirs, 'push', '-q', 'origin', 'HEAD:main'); };
execFileSync('git', ['clone', '-q', remote, theirs], { stdio: 'ignore' });
push('1\n');
execFileSync('git', ['clone', '-q', remote, mine]);

// The fake claude reports "busy" through the hook in its settings file, like the real one, and then keeps running.
fs.writeFileSync(path.join(bin, 'fake.js'), `
const fs = require('fs');
if (process.argv.includes('--version')) { console.log('2.1.357 (Claude Code)'); process.exit(); }
const about = process.argv.indexOf('--append-system-prompt-file') + 1;
if (about && fs.readFileSync(process.argv[about], 'utf8').includes('Oppakken met Claude')) console.log('KNOWS' + '-APP');
const file = process.argv[process.argv.indexOf('--settings') + 1];
const url = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0].url;
fetch(url, { method: 'POST', body: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }) }).then(() => console.log('FAKE' + '-READY'));
setInterval(() => {}, 1000);
`);
const fake = path.join(bin, 'fake.js');
if (isMac) fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`, { mode: 0o755 });
else fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "${fake}" %*\r\n`);
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'nl', root, onboarded: true, splash: false, notify: false, claudeCmd: 'claude' }));

// A website for the live preview
let visits = 0;
const site = require('http').createServer((req, res) => {
  if (req.url === '/') visits++;
  res.setHeader('Content-Type', 'text/html');
  res.end(req.url === '/two' ? '<h1>Page two</h1>' : '<meta name=viewport content="width=device-width"><h1>Page one</h1><a id=two href="/two">two</a> <a id=pop href="/two" target=_blank>pop</a> <a id=file href="file:///C:/">file</a>');
});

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
    await until('project tree is filled', () => js(`rootNodes.length === 2 && rootNodes[0].name === 'demo'`));
    await js('void openProject(rootNodes[0].path)');
    await until('claude starts with our settings file', async () => (await js(SCREEN)).includes('FAKE-READY'));
    await until('claude is told about the app', async () => (await js(SCREEN)).includes('KNOWS-APP'));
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
    await until('the buttons are on the right, away from the tabs', () => js(`(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return r('#tabs').right - r('#split-btn').right < 12 && r('#new-term').left >= r('#subtabs').right && r('#subtabs').width > 300; })()`));
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-tabs.png'));
    // links
    const link = () => js(`void activeTab.term.options.linkHandler.activate(null, 'https://example.com/a?b=1')`);
    await js(`window.open = (u) => { window.opened = u; }`);
    await link();
    await until('a link asks first', () => js(`!askEl.hidden && !window.opened && document.querySelector('#ask-body').textContent === 'https://example.com/a?b=1'`));
    await sleep(400);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-link.png'));
    await js(`document.querySelector('#ask-cancel').click()`);
    // Claude also listens to the mouse and opens links itself on Ctrl+click: it must not get that click
    await js(`(() => { const t = activeTab.term; window.sent = ''; t.onData((d) => { window.sent += d; }); t.write('\\x1b[2J\\x1b[H\\x1b[?1000h\\x1b[?1006h\\x1b]8;;https://example.com/a?b=1\\x07a link\\x1b]8;;\\x07 https://example.com/plain text'); })()`);
    await sleep(500);
    const click = async (col, modifiers = 0) => {
      const p = await js(`(() => { const r = activeTab.term.element.querySelector('.xterm-screen').getBoundingClientRect(); return { x: r.left + (${col} + 0.5) * r.width / activeTab.term.cols, y: r.top + 5 }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p });
      await sleep(200);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1, modifiers });
      await sleep(200);
    };
    for (const col of [2, 12]) {
      await click(col, 2);
      await until('Ctrl+click on a link asks', () => js('!askEl.hidden && !window.opened'));
      await js(`document.querySelector('#ask-cancel').click()`);
    }
    const sent = await js('window.sent');
    if (sent.includes('[<')) throw new Error('the program in the terminal got the click too: ' + JSON.stringify(sent));
    await js('window.opened = null');
    await click(2);
    await until('a normal click asks too', () => js('!askEl.hidden && !window.opened'));
    await js(`document.querySelector('#ask-cancel').click()`);
    await js(`window.sent = ''`);
    await click(45, 2);
    await until('other clicks still reach the program', () => js(`askEl.hidden && window.sent.includes('[<16;') && window.sent.includes('m')`));
    await js(`activeTab.term.write('\\x1b[?1000l\\x1b[?1006l')`);
    await link();
    await js(`document.querySelector('#ask-ok').click()`);
    await until('and then opens', () => js(`askEl.hidden && window.opened === 'https://example.com/a?b=1'`));
    await js('window.opened = null');
    await link();
    await js(`document.querySelector('#ask-settings').click()`);
    await until('its settings button goes to the setting', () => js(`settingsOpen() && document.activeElement === form.confirmLinks && form.confirmLinks.checked`));
    await js('form.confirmLinks.checked = false; form.requestSubmit()');
    await until('the setting is saved', () => js('!settingsOpen() && SETTINGS.confirmLinks === false'));
    await link();
    await until('links now open right away', () => js(`askEl.hidden && window.opened === 'https://example.com/a?b=1'`));
    await js('openEnv(rootNodes[0].children[0])');
    await until('.env opens from a subfolder', () => js(`activeTab.kind === 'file' && activeTab.title === '.env' && activeTab.textarea.value.includes('SMOKE')`));
    await until('git changes', async () => (await js('api.gitStatus(rootNodes[0].path)')).files.length === 2);
    await js(`document.querySelector('#tree-toggle').click()`);
    await until('projects can be hidden', () => js(`sidebar.hidden && splitter.hidden && focusSide === 'term' && localStorage.getItem('treeOpen') === '0'`));
    await js(`flash('hello')`);
    await until('messages stay visible', () => js(`document.querySelector('#flash').getClientRects().length > 0`));
    await js(`runShortcut('focus-tree')`);
    await until('F1 brings them back', () => js(`!sidebar.hidden && document.activeElement === treeEl`));
    await js(`(async () => { showTree(false); for (const t of [...tabs]) await closeTab(t); })()`);
    await until('closing the last tab shows them', () => js(`!tabs.length && !sidebar.hidden && document.activeElement === treeEl`));
    // live preview
    await new Promise((r) => site.listen(0, '127.0.0.1', r));
    const address = '127.0.0.1:' + site.address().port;
    const page = (code) => js(`document.querySelector('webview').executeJavaScript(${JSON.stringify(code)}, true)`);
    const type = (text) => js(`(() => { const u = document.querySelector('#pv-url'); u.value = ${JSON.stringify(text)}; u.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await js(`select(visible.findIndex((n) => n.name === 'demo'))`);
    await until('preview is off at first', () => js(`issuesPanel.project()?.endsWith('demo') && !document.querySelector('#pv-toggle').hidden && document.querySelector('#preview').hidden && !document.querySelector('webview')`));
    await js(`document.querySelector('#pv-toggle').click()`);
    await until('it asks for an address', () => js(`document.querySelector('#pv-msg').textContent.includes('localhost:5173')`));
    await type(address);
    await until('the site is shown', async () => (await page('document.body.innerText')).includes('Page one'));
    const shape = () => js(`(() => { const v = document.querySelector('#pv-view'); return v.clientWidth / v.clientHeight; })()`);
    await until('it has the shape of a desktop screen', async () => Math.abs((await shape()) - 16 / 9) < 0.03 && Math.abs((await page('innerWidth')) - 1280) < 30);
    await js(`document.querySelector('#pv-desktop').click()`);
    await until('or the width of the panel', async () => (await page('innerWidth')) < 400);
    await until('the page gets nothing of the app', async () => (await page('typeof api + typeof require + typeof process')) === 'undefinedundefinedundefined');
    await sleep(500); // the panel has stopped moving
    const grown = () => js(`document.querySelector('#preview').classList.contains('big')`);
    if (await grown()) throw new Error('it grew without the mouse on it');
    const spot = await page(`(() => { const r = document.querySelector('#two').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const at = await js(`(() => { const r = document.querySelector('webview').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      void send('Input.dispatchMouseEvent', { type, x: at.x + spot.x, y: at.y + spot.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
      await sleep(150);
    }
    await until('you can click through it', () => js(`document.querySelector('webview').getURL().endsWith('/two') && document.querySelector('#pv-url').value.endsWith('/two')`));
    if (await grown()) throw new Error('it grew during the click');
    await js(`document.querySelector('#pv-back').click()`);
    await until('and back', () => js(`document.querySelector('webview').getURL().endsWith('/')`));
    await page(`document.querySelector('#file').click()`);
    await page(`document.querySelector('#pop').click()`);
    await until('a new window of the same site opens here', () => js(`document.querySelector('webview').getURL().endsWith('/two')`));
    await type('/');
    await until('a path works', async () => (await page('document.body.innerText')).includes('Page one'));
    await js(`document.querySelector('#pv-desktop').click()`);
    await until('desktop size', async () => Math.abs((await page('innerWidth')) - 1280) < 30);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-preview.png'));
    // it grows under the mouse, over the chat
    const size = () => js(`(() => { const r = document.querySelector('#pv-box').getBoundingClientRect(); return { w: r.width, h: r.height, x: r.x + r.width / 2, y: r.y + r.height / 2, main: mainEl.clientWidth }; })()`);
    const hover = (x, y) => { void send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); };
    hover(500, 300);
    await until('normal size', async () => (await size()).w < 400);
    await sleep(300);
    const small = await size();
    hover(small.x, small.y);
    await until('it grows under the mouse', async () => { const s = await size(); return s.w > small.w * 1.5 && s.h > small.h * 1.2 && s.main === small.main; });
    await until('desktop size stays, only larger', async () => Math.abs((await shape()) - 16 / 9) < 0.03 && Math.abs((await page('innerWidth')) - 1280) < 30);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-preview-big.png'));
    hover(small.x + 20, small.y + 20);
    await sleep(600);
    if ((await size()).w < small.w * 1.5) throw new Error('it shrank while the mouse was still on it');
    hover(500, 300);
    await until('and shrinks again', async () => (await size()).w === small.w);
    await js('treeEl.focus()');
    const before = visits;
    await js(`document.dispatchEvent(new CustomEvent('claudedone', { detail: { project: issuesPanel.project() } }))`);
    await until('reloads when Claude is done', () => visits > before);
    site.closeAllConnections();
    const port = site.address().port;
    await new Promise((r) => site.close(r));
    await js(`document.querySelector('#pv-reload').click()`);
    await until('says so when the site is down', () => js(`document.querySelector('#pv-msg').textContent.includes('reageert niet')`));
    await new Promise((r) => site.listen(port, '127.0.0.1', r));
    await until('comes back by itself', () => js(`document.querySelector('#pv-msg').hidden`));
    await js(`document.querySelector('#pv-toggle').click()`);
    await until('closing it stops the page', () => js(`document.querySelector('#preview').hidden && !document.querySelector('webview')`));
    // pulling
    push('2\n');
    await js(`select(visible.findIndex((n) => n.name === 'shared'))`);
    await until('panel follows the project', () => js(`issuesPanel.project()?.endsWith('shared')`));
    await js(`issuesPanel.switchKind('changes')`);
    const flashes = (text) => async () => (await js(`document.querySelector('#flash').textContent`)).includes(text);
    const pull = async () => { await until('pull button', () => js(`document.querySelector('#chg-head [data-act=pull]')?.disabled === false`)); await js(`document.querySelector('#chg-head [data-act=pull]').click()`); };
    await pull();
    await until('pull gets the new commit', flashes('1 nieuwe commit'));
    if (!/^2/.test(fs.readFileSync(path.join(mine, 'a.txt'), 'utf8'))) throw new Error('file was not updated');
    await pull();
    await until('nothing new', flashes('Al helemaal bij'));
    push('3\n');
    fs.writeFileSync(path.join(mine, 'a.txt'), 'my work\n');
    await pull();
    await until('uncommitted work is kept', flashes('lokale wijzigingen'));
    if (fs.readFileSync(path.join(mine, 'a.txt'), 'utf8') !== 'my work\n') throw new Error('local work was changed');
    git(mine, 'commit', '-qam', 'mine');
    await pull();
    await until('diverged is refused', flashes('allebei nieuwe commits'));
    await until('shows what is left to pull', () => js(`/nog te pullen: 1/.test(document.querySelector('#chg-head').innerText)`));
    await shot();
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
