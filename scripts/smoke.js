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
if (process.argv.includes('-p')) { // the closed-off one that answers a teammate
  let q = '';
  process.stdin.on('data', (d) => { q += d; }).on('end', async () => {
    const url = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.team.url;
    const t = await (await fetch(url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: q.includes('<chat>') ? (q.split('<question')[1].includes('onthoud') ? { name: 'remember', arguments: { text: 'Bedragen in centen' } } : q.split('<question')[1].includes('verdeel') ? { name: 'propose_plan', arguments: { title: 'Planning', tasks: [{ name: 'Kim', title: 'De API', task: 'Maak de routes' }, { name: 'Mees', title: 'Het scherm', task: 'Maak het scherm' }] } } : q.split('<question')[1].includes('maak') ? { name: 'propose_issue', arguments: { title: 'Migratie naar de cloud', body: 'Alles **over**' } } : { name: 'teammates', arguments: {} }) : { name: 'read_file', arguments: { file: 'a.txt' } } }) })).text();
    console.log(JSON.stringify({ result: (process.argv.includes('--tools=') && q.includes('Wat staat er? één 🍟') ? 'Ik lees: ' : q.includes('Mees: Hoi Kim') && q.includes('Kim: Hoi! Ik doe') ? '**Zo zit het:** ' : q.includes('<question from="Mees">') ? 'Kaartje: ' : 'FOUT ') + JSON.parse(/data: (.*)/.exec(t)[1]).result.content[0].text, usage: { input_tokens: 1000, output_tokens: 234 } }));
  });
  return;
}
if (process.argv.includes('--mcp-config')) console.log('HAS' + '-TEAM');
const about = process.argv.indexOf('--append-system-prompt-file') + 1;
if (about && fs.readFileSync(process.argv[about], 'utf8').includes('Oppakken met Claude')) console.log('KNOWS' + '-APP');
const file = process.argv[process.argv.indexOf('--settings') + 1];
const url = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0].url;
fs.writeFileSync(require('path').join(__dirname, require('path').basename(process.cwd()) + '.url'), url);
fetch(url, { method: 'POST', body: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }) }).then(() => console.log('FAKE' + '-READY'));
process.stdin.setRawMode?.(true);
process.stdin.on('data', (d) => d.includes(3) ? process.exit() : fs.appendFileSync(require('path').join(__dirname, require('path').basename(process.cwd()) + '.in'), d)); // what is typed to it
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

const { fakeServer, client } = require('./fake-friends');
const chatServer = fakeServer();
/** Text frames of a WebSocket, just enough for the open connection of the app. */
function socket(req, s) {
  s.on('error', () => {});
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + require('crypto').createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  const app = new chatServer.Socket(req.url);
  app.onmessage = ({ data }) => { const b = Buffer.from(data); s.write(Buffer.concat([b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]), b])); };
  app.onclose = () => s.destroy();
  s.on('close', () => app.close());
  s.on('data', (d) => {
    while (d.length >= 6) {
      const long = (d[1] & 127) === 126;
      const n = long ? d.readUInt16BE(2) : d[1] & 127;
      const at = long ? 4 : 2;
      const text = d.subarray(at + 4, at + 4 + n).map((x, i) => x ^ d[at + (i % 4)]);
      if ((d[0] & 15) === 8) { s.end(Buffer.from([0x88, 0])); return; } // the app closes it
      if ((d[0] & 15) === 1) app.send(text.toString());
      d = d.subarray(at + 4 + n);
    }
  });
}
// The account server: one name is taken, everything else is fine
let member = null;
const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-'); };
const myProfile = { bio: null, github: null, instagram: null, linkedin: null, photo: null, friends: 2, tokens: null, days: [ago(9), ago(2), ago(1), ago(0)], show_tokens: false, show_days: true };
let profileFace = null;
let sharedTokens = null;
const profileFaceOfKim = fs.readFileSync(path.join(repo, 'build', 'icon-64.png')).toString('base64');
const server = require('http').createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const d = body ? JSON.parse(body) : {};
  const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(status === 204 ? undefined : JSON.stringify(data)); };
  if (req.url === '/v1/account/code') return d.username === 'taken' ? send(422, { errors: { username: ['Bezet: ' + req.headers['accept-language']] } }) : send(202, { sent: true });
  if (req.url === '/v1/password/code') return send(202, { sent: true });
  if (d.code && d.code !== '012345') return send(422, { errors: { code: ['Code fout'] } });
  if (req.url === '/v1/password/reset') return d.email === 'a@b.nl' && d.password === 'nieuw12345' ? send(200, { token: 'fball_secret', account: member }) : send(422, { errors: { form: ['?'] } });
  if (req.url === '/v1/account' && req.method === 'POST') {
    if (!d.code || !d.password) return send(422, { errors: { form: ['incomplete'] } });
    member = { username: d.username, email: d.email, icon: d.icon };
    return send(201, { token: 'fball_secret', account: member });
  }
  if (req.headers.authorization !== 'Bearer fball_secret' || !member) return send(401, {});
  if (/^\/v1\/(sync|device|friends|teams|messages|photos|broadcasting)/.test(req.url)) return send(...chatServer.handle({ user: member.username, session: 'app' }, req.method, req.url.slice(3), d));
  if (req.url === '/v1/profile/photo') {
    if (req.method === 'GET') return send(200, { body: profileFace });
    profileFace = d.body;
    myProfile.photo = d.body ? 'me' + d.body.length : null;
    return send(200, { profile: myProfile });
  }
  if (req.url === '/v1/profile/tokens') { sharedTokens = d.tokens; return send(204); }
  if (req.url === '/v1/profile') {
    if (d.github === 'fout') return send(422, { errors: { github: ['Fout: github'] } });
    if (req.method === 'PUT') Object.assign(myProfile, d);
    return send(200, { profile: myProfile });
  }
  if (req.method === 'PATCH') member.icon = d.icon;
  if (req.method === 'DELETE') return send(204);
  return send(200, { account: member });
});

const PORT = 9377;
const built = process.argv[2];
fs.mkdirSync(path.join(tmp, 'claude', 'projects', 'x'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'claude', 'projects', 'x', 'a.jsonl'), JSON.stringify({ type: 'assistant', message: { id: 'm', usage: { input_tokens: 1000, output_tokens: 234567 } } }) + '\n');
const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), PATH: bin + path.delimiter + process.env.PATH };
delete env.ELECTRON_RUN_AS_NODE;
server.on('upgrade', socket);
server.listen(PORT + 1, '127.0.0.1');
env.FAIERBALL_API = `http://127.0.0.1:${PORT + 1}`;
// GitHub has three projects; the one of the team can be fetched (only when not built: an installed app takes no --require)
const stub = path.join(bin, 'github.js');
fs.writeFileSync(stub, `
const cp = require('child_process');
const real = { execFile: cp.execFile, fetch: globalThis.fetch };
cp.execFile = (file, args, ...rest) => (file === 'gh' && args.join() === 'auth,token' ? rest.at(-1)(null, 'fake', '')
  : file === 'git' && args.includes('get-url') && args[1].endsWith('gedeeld') ? rest.at(-1)(null, 'https://github.com/Team/gedeeld.git', '') : real.execFile(file, args, ...rest));
const repo = (owner, name, more) => ({ full_name: owner + '/' + name, name, owner: { login: owner }, description: 'Over ' + name, private: true, pushed_at: '', ...more });
const issue = { number: 7, title: 'Inloggen', state: 'open', user: { login: 'kim' }, comments: 0, labels: [], assignees: [], created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', html_url: 'https://github.com/Team/gedeeld/issues/7' };
const given = [];
globalThis.fetch = async (url, o) => (String(url).includes('/repos/Team/gedeeld/issues?') ? Response.json([issue])
  : String(url).endsWith('/repos/Team/gedeeld/issues') && o.method === 'POST' ? (issue.number === 7 ? Response.json({ number: 21, title: JSON.parse(o.body).title, html_url: 'https://github.com/Team/gedeeld/issues/21' }, { status: 201 }) : null)
  : String(url).includes('/repos/Team/gedeeld/collaborators/') ? (o.method === 'PUT' ? (given.push(url), new Response(null, { status: 204 })) : new Response(given.length ? null : '{}', { status: given.length ? 204 : 404 }))
  : String(url).startsWith('https://api.github.com/user/repos') ? Response.json([repo('Team', 'gedeeld'), repo('Mees', 'hobby', { private: false }), repo('Team', 'weg', { archived: true }), repo('Team', 'bestaatniet')]) : real.fetch(url, o));
`);
Object.assign(env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: `url.${remote}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/Team/gedeeld.git', GIT_CONFIG_KEY_1: `url.${path.join(tmp, 'nothing')}.insteadOf`, GIT_CONFIG_VALUE_1: 'https://github.com/Team/bestaatniet.git' });
const app = spawn(built || require('electron'), [...(built ? [] : ['-r', stub, repo]), `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--disable-features=CalculateNativeWinOcclusion'], { env, stdio: 'inherit' }); // it must not pause when another window covers it

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const began = Date.now();
const typedTo = (project) => { try { return fs.readFileSync(path.join(bin, project + '.in'), 'utf8'); } catch { return ''; } };
async function until(what, fn, ms = 12000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) { console.log('✓ ' + what + (process.env.SMOKE_TIMES ? ` @${Math.round((Date.now() - began) / 1000)}` : '')); return last; } } catch (e) { last = e.message; }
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
    // GitHub's Apple Silicon machines have a small screen, and then the window is small too
    if (await js('innerWidth < 1400')) await send('Emulation.setDeviceMetricsOverride', { width: 1484, height: 861, deviceScaleFactor: 0, mobile: false });
    // the account
    const fill = (form, values) => js(`(() => { const f = document.querySelector('#acc-${form}'); for (const [k, v] of Object.entries(${JSON.stringify(values)})) { f.elements[k].value = v; } f.dispatchEvent(new Event('input')); f.requestSubmit(); })()`);
    const shown = (q) => js(`document.querySelector('${q}').getClientRects().length > 0`);
    const newbie = { username: 'taken', email: 'a@b.nl', icon: 'fries', password: 'geheim123', again: 'geheim123' };
    await until('without an account the app is locked', () => shown('#acc-register'));
    if (await js(`rootNodes.length || tabs.length || !document.querySelector('#app').inert`)) throw new Error('the app already started');
    await js(`document.querySelector('#acc-register').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    if (!(await shown('#account')) || (await shown('#acc-close'))) throw new Error('the account screen can be closed');
    await until('with a link to the privacy statement', () => shown('#acc-register [data-privacy]'));
    await fill('register', { ...newbie, again: 'anders123' });
    await until('typos in the password are caught', () => js(`document.querySelector('#acc-register [data-for=again]').textContent.includes('niet gelijk')`));
    await fill('register', newbie);
    await until('errors from the server are at the field', () => js(`document.querySelector('#acc-register [data-for=username]').textContent === 'Bezet: nl'`));
    await sleep(300);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-register.png'));
    await fill('register', { ...newbie, username: 'Mees' });
    await until('a code is asked for', () => js(`document.querySelector('#acc-code').getClientRects().length > 0 && document.querySelector('#acc-code .acc-sent').textContent.includes('a@b.nl') && document.activeElement.name === 'code'`));
    await sleep(300);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-code.png'));
    await fill('code', { code: '999999' });
    await until('a wrong code is refused', () => js(`document.querySelector('#acc-code [data-for=code]').textContent === 'Code fout'`));
    await fill('code', { code: '012 345' });
    await until('registered', () => js(`!document.querySelector('#app').inert && document.querySelector('#account').hidden && document.querySelector('#me-label').textContent === '🍟Mees'`));
    if ((await js(`api.account('state').then(JSON.stringify)`)).includes('fball_')) throw new Error('the page can see the token');
    if (fs.readFileSync(path.join(profile, 'account'), 'utf8').includes('fball_') || Buffer.from(fs.readFileSync(path.join(profile, 'account'), 'utf8'), 'base64').includes('fball_')) throw new Error('the token is readable on disk');
    await until('project tree is filled', () => js(`rootNodes.length === 2 && rootNodes[0].name === 'demo'`));
    await js('void openProject(rootNodes[0].path)');
    await until('claude starts with our settings file', async () => (await js(SCREEN)).includes('FAKE-READY'));
    await until('claude is told about the app', async () => (await js(SCREEN)).includes('KNOWS-APP'));
    await until('live status arrives', () => js(`activeTab.status === 'busy'`));
    // friends: Kim is a second app, with the real encryption
    const kimDir = path.join(tmp, 'kim');
    fs.mkdirSync(kimDir);
    const kim = client(chatServer, 'Kim', kimDir);
    kim.start();
    const press = (q) => js(`document.querySelector('${q}').click()`);
    const enter = (q, v) => js(`(() => { const x = document.querySelector('${q}'); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event('input', { bubbles: true })); x.form.requestSubmit(); })()`);
    const keep = async (name) => { await sleep(300); await shot(); fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', name)); };
    // the menu above your name
    const key = (k) => js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true, cancelable: true }))`);
    await press('#account-btn');
    await until('your name opens a menu', () => js(`document.querySelectorAll('#me-menu button:not([hidden])').length === 5 && document.activeElement.id === 'account-open'`));
    await keep('smoke-menu.png');
    await key('ArrowUp');
    if ((await js('document.activeElement.id')) !== 'logout-btn') throw new Error('the arrow keys do not work in the menu');
    await key('Escape');
    if ((await shown('#me-menu')) || (await js('document.activeElement.id')) !== 'account-btn') throw new Error('Escape does not close the menu');
    await press('#account-btn');
    await press('#settings-btn');
    await until('settings open from the menu', async () => (await js('settingsOpen()')) && !(await shown('#me-menu')));
    await js('closeSettings()');
    await press('#account-btn');
    await press('#friends-btn');
    if (await shown('#me-menu')) throw new Error('the menu stays open');
    await until('the friends panel opens', () => js(`document.activeElement.name === 'username' && document.querySelector('#fr-list').textContent.includes('Nog geen vrienden')`));
    await enter('#fr-add input', 'nobody');
    await until('an unknown name is refused', () => js(`document.querySelector('#fr-add .error').textContent === 'Niemand heet zo'`));
    await enter('#fr-add input', 'Kim');
    await until('a request is sent', () => js(`document.querySelector('#fr-list').textContent.includes('Verzoek verstuurd')`));
    await kim.sync();
    chatServer.friendships.push({ id: 'F99', from: 'Sam', to: 'Mees', ok: false });
    const chat = kim.state.people[0].id;
    await kim.do('accept', { id: chat });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('accepted, and a request from someone else', () => js(`document.querySelector('#fr-list button.fr-row b')?.textContent === 'Kim' && document.querySelector('#friends-btn .fr-count')?.textContent === '1'`));
    await until('Kim is online', () => js(`document.querySelector('#fr-list button.fr-row .fr-when').textContent === 'online' && !!document.querySelector('#fr-list button.fr-row .avatar.online')`));
    await keep('smoke-friends.png');
    await press('#fr-list div.fr-row .primary');
    await until('accepting it', () => js(`document.querySelectorAll('#fr-list button.fr-row').length === 2`));
    await press('#fr-list button.fr-row[data-id="' + chat + '"]');
    await until('the message field has its full height right away', () => js(`document.querySelector('#fr-form').getClientRects().length > 0 && document.querySelector('#fr-form textarea').offsetHeight >= 34`));
    await enter('#fr-form textarea', 'Hoi <b>Kim</b> 👋');
    await until('a message is sent', () => js(`document.querySelector('.fr-msg.own:not(.sending):not(.failed) span')?.textContent === 'Hoi <b>Kim</b> 👋'`));
    await kim.sync();
    if (kim.chat(chat).join() !== '<Hoi <b>Kim</b> 👋') throw new Error('Kim got: ' + kim.chat(chat));
    kim.do('send', { id: chat, text: 'Ha! Alles goed?\nIk zit in de keuken 🔥' });
    await until('and the answer appears', () => js(`document.querySelector('.fr-msg:not(.own) span')?.textContent.includes('keuken 🔥')`));
    await until('Kim has it: two ticks', async () => { await js(`api.friends('watch', { id: '${chat}', focused: true })`); return js(`document.querySelector('.fr-msg.own .fr-tick').textContent === '✓✓' && !document.querySelector('.fr-tick.read')`); });
    kim.do('watch', { id: chat, focused: true });
    await sleep(300);
    await until('and has read it', async () => { await js(`api.friends('watch', { id: '${chat}', focused: true })`); return js(`!!document.querySelector('.fr-msg.own .fr-tick.read')`); });
    // over an open connection
    chatServer.live = `ws://127.0.0.1:${PORT + 1}`;
    await kim.sync();
    await js(`api.friends('watch', { id: '${chat}', focused: true })`);
    await until('the app has an open connection', () => chatServer.sockets.filter((x) => x.channel).length === 2);
    await sleep(1100);
    await kim.sync();
    kim.do('typing', { id: chat });
    await until('you see that Kim is typing', () => js(`document.querySelectorAll('#fr-log > .fr-dots:last-child i').length === 3 && document.querySelector('#fr-title .fr-when').textContent === 'aan het typen…'`));
    await keep('smoke-typing.png');
    await js(`(() => { const t = document.querySelector('#fr-form textarea'); t.value = 'H'; t.dispatchEvent(new InputEvent('input', { bubbles: true })); })()`);
    await until('and Kim sees it of you', () => kim.state.people.find((x) => x.id === chat).typing);
    await until('it goes away', () => js(`!document.querySelector('.fr-dots')`));
    await js(`document.querySelector('#fr-form textarea').value = ''`);
    chatServer.live = false;
    await kim.sync();
    await js(`api.friends('watch', { id: '${chat}', focused: true })`);
    await press('#fr-emoji-btn');
    await js(`(() => { const t = document.querySelector('#fr-form textarea'); t.value = 'ab'; t.setSelectionRange(1, 1); [...document.querySelectorAll('#fr-emoji button')].find((b) => b.textContent === '🍟').click(); })()`);
    if ((await js(`document.querySelector('#fr-form textarea').value`)) !== 'a🍟b') throw new Error('the emoji is not at the cursor');
    await keep('smoke-emoji.png');
    await press('#fr-emoji-btn');
    await js(`(async () => {
      const c = document.createElement('canvas'); c.width = 3000; c.height = 2000;
      const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 3000, 2000); g.addColorStop(0, '#fc6'); g.addColorStop(1, '#63f'); x.fillStyle = g; x.fillRect(0, 0, 3000, 2000);
      const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => c.toBlob(r))], 'x.png', { type: 'image/png' }));
      document.querySelector('#fr-options').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    })()`);
    await until('a pasted photo waits for a caption', () => js(`!document.querySelector('#fr-photo').hidden && document.querySelector('#fr-photo img').naturalWidth === 1600 && document.querySelector('#fr-form textarea').placeholder.includes('onderschrift')`));
    await keep('smoke-paste.png');
    await enter('#fr-form textarea', 'Mooi hè');
    await until('and is sent', () => js(`document.querySelector('#fr-photo').hidden && document.querySelector('.fr-msg.own.photo:not(.sending):not(.failed) .fr-pic img')?.naturalWidth === 1600`));
    await kim.sync();
    await sleep(200);
    const got = kim.do('thread', { id: chat }).items.at(-1);
    if (got.text !== 'Mooi hè' || got.photo?.w !== 1600 || kim.do('photo', { id: chat, message: got.id })?.type !== 'image/webp') throw new Error('Kim got: ' + JSON.stringify(got));
    chatServer.profiles.Kim = { bio: 'Kroketten en Laravel 🍟', github: 'kim', instagram: 'kim.eet', linkedin: 'kim-kroket', photo: 'k1', face: profileFaceOfKim, friends: 12, tokens: 54493914, days: [...Array(60).keys()].filter((n) => n < 8 || n % 3).map(ago) };
    await js(`api.friends('watch', { id: '${chat}', focused: true })`);
    await until('Kim has a photo', () => js(`!!document.querySelector('#fr-title .face')?.naturalWidth`));
    await js(`document.querySelector('#fr-title').click()`);
    await until('a click shows the profile', () => js(`(() => { const p = document.querySelector('#fr-profile'); return p.getClientRects().length > 0 && p.textContent.includes('Kroketten') && p.querySelectorAll('.pf-links button').length === 3 && p.querySelector('.pf-stats').textContent.includes('54,5') && !document.querySelector('#fr-chat').getClientRects().length; })()`));
    await keep('smoke-friend.png');
    await press('#fr-back');
    await until('and back to the conversation', () => js(`!!document.querySelector('.fr-pic img')?.src && document.querySelector('#fr-chat').getClientRects().length > 0`));
    await press('.fr-pic');
    await until('a click enlarges it', () => js(`document.querySelector('#fr-big').getClientRects().length > 0 && document.querySelector('#fr-big img').naturalWidth === 1600`));
    await press('#fr-big');
    await keep('smoke-photo.png');
    await press('#fr-options');
    await press('#fr-safety summary');
    await until('the safety code is the same for both', async () => (await js(`document.querySelector('#fr-code').textContent`)) === kim.do('thread', { id: chat }).code);
    if ((await js(`document.querySelector('#fr-receipts').offsetWidth`)) < 12) throw new Error('the checkbox is not visible');
    await keep('smoke-chat.png');
    await press('#fr-options');
    if (chatServer.seen.some((m) => Buffer.from(m.body, 'base64').includes('keuken'))) throw new Error('the server can read it');
    const stored = fs.readdirSync(profile).filter((f) => f.startsWith('chat-'));
    if (stored.length !== 1 || Buffer.from(fs.readFileSync(path.join(profile, stored[0]), 'utf8'), 'base64').includes('keuken')) throw new Error('the conversation is readable on disk');
    await js(`document.querySelector('#fr-form textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await js(`api.setSettings({ notify: true })`);
    kim.do('send', { id: chat, text: 'Nog iets' });
    await sleep(300);
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('unread messages are counted', () => js(`document.querySelector('#me-count').textContent === '1' && document.querySelector('#friends-btn .fr-count')?.textContent === '1' && document.querySelector('#fr-list').textContent.includes('Nog iets')`));
    if ((await js(`document.querySelector('#me-count').getClientRects().length`)) < 1) throw new Error('the count is not visible behind your name');
    await until('and when Kim was last online', async () => {
      chatServer.last.Kim = Date.now() - 40 * 86400e3;
      await js(`api.friends('watch', { id: 'x', focused: true })`);
      return js(`document.querySelector('#fr-list button.fr-row[data-id="${chat}"] .fr-when').textContent.startsWith('laatst online ') && !document.querySelector('#fr-list button.fr-row[data-id="${chat}"] .avatar.online')`);
    });
    await keep('smoke-offline.png');
    await until('a pop-up shows the message', () => js(`document.querySelector('#msg-toast').getClientRects().length > 0 && document.querySelector('#msg-open').textContent.includes('Nog iets')`));
    await keep('smoke-message.png');
    await press('#msg-open');
    await until('and opens the conversation', () => js(`document.querySelector('#msg-toast').hidden && document.querySelector('#fr-log').textContent.includes('Nog iets')`));
    await js(`api.setSettings({ notify: false })`);
    await js(`document.querySelector('#fr-close').click()`);
    kim.do('send', { id: chat, text: 'Stil' });
    await sleep(300);
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('no pop-up when notifications are off', () => js(`!document.querySelector('#me-count').hidden && document.querySelector('#msg-toast').hidden`));
    await js(`document.querySelector('#friends-btn').click()`);
    await send('Page.bringToFront');
    await sleep(300);
    chatServer.last.Kim = Date.now() - 3600e3;
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('Kim leaves', () => js(`!document.querySelector('#fr-list button.fr-row[data-id="${chat}"] .avatar.online')`));
    chatServer.last.Kim = Date.now();
    await js(`window.popups = []; api.onFriendsPopup((id, kind) => popups.push(kind))`);
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('and comes online', () => js(`!!document.querySelector('#fr-list button.fr-row[data-id="${chat}"] .avatar.online')`));
    // Without focus (often on GitHub) it is a system notification, which we can't see from here
    if (await js('document.hasFocus()')) {
      await until('with a pop-up', () => js(`popups.join() === 'online' && document.querySelector('#msg-toast').getClientRects().length > 0 && document.querySelector('#msg-open').textContent.includes('is nu online')`));
      await keep('smoke-online.png');
      await press('#msg-close');
    } else console.log('- no focus: pop-up for coming online not checked');
    // managing the account
    // teams
    const kimsFriend = kim.state.people[0].id;
    const kimsTeam = (await kim.do('teamCreate', { name: 'Frituurclub' })).id;
    await kim.do('teamShare', { id: kimsTeam, repo: 'Team/gedeeld' });
    await kim.do('teamInvite', { id: kimsTeam, friend: kimsFriend });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('an invitation is counted', () => js(`document.querySelector('#teams-btn .fr-count')?.textContent === '1' && !document.querySelector('#me-count').hidden && !document.querySelector('.tree-group')`));
    await js(`document.querySelector('#teams-btn').click()`);
    const pressText = (text, box = '#teams-body') => js(`[...document.querySelectorAll('${box} button')].find((b) => b.textContent === '${text}').click()`);
    await until('you see who invites you', () => js(`document.querySelector('.team-row.invited')?.textContent.includes('Kim nodigt je uit')`));
    await pressText('Meedoen');
    await until('you choose once what you do in this team', () => js(`document.querySelector('[data-pref=tell]')?.checked === true && document.querySelector('[data-pref=counter]')?.checked === false`));
    if (kim.state.teams[0]?.members.some((m) => !m.me && m.joined)) throw new Error('you are in before you chose');
    await keep('smoke-join.png');
    await js(`document.querySelector('[data-pref=counter]').click()`);
    await pressText('Meedoen');
    await until('which is kept for the team', async () => (await js(`api.counterTeams().then((x) => x.length)`)) === 1 && (await js(`document.querySelector('[data-pref=counter]')?.checked && !!document.querySelector('#teams-body .team-end')`)));
    await js(`document.querySelector('[data-pref=counter]').click()`);
    await until('and can be changed there', async () => (await js(`api.counterTeams().then((x) => x.length)`)) === 0);
    await js(`document.querySelector('#teams-back').click()`);
    await until('the team is a group on the left', () => js(`[...document.querySelectorAll('.tree-group b')].map((b) => b.textContent).join() === 'Mijn projecten,Frituurclub' && document.querySelector('.tree-away')?.textContent === 'gedeeldOphalen'`));
    await js(`document.querySelector('#teams-close').click()`);
    await pressText('Ophalen', '.tree-away');
    await until('a shared project comes with one click', () => js(`!document.querySelector('.tree-away') && [...treeEl.children].at(-1).querySelector('b').textContent === 'gedeeld' && visible.length === 3 && treeEl.children.length === 5`));
    // who works on what
    await js(`window.teams.reveal(rootNodes.find((n) => n.name === 'gedeeld').path)`);
    await js(`setFocus('tree')`);
    await js(`document.dispatchEvent(new Event('ctxchange'))`);
    await until('the panel follows', () => js(`issuesPanel.project()?.endsWith('gedeeld')`));
    await js(`document.querySelector('[data-kind=together]').click()`);
    await until('nobody else is working on it', () => js(`document.querySelector('#together').textContent.includes('niemand anders')`));
    fs.appendFileSync(path.join(root, 'gedeeld', 'a.txt'), 'mine\n');
    await js(`openTerminal(issuesPanel.project())`);
    await until('Claude is open there', () => js(`tabs.some((t) => t.project.endsWith('gedeeld') && t.status === 'busy')`));
    await js(`document.dispatchEvent(new Event('claudedone'))`);
    await until('Kim hears what you do', async () => { await kim.sync(); const w = kim.state.teams[0].work[0]; return w?.files.join() === 'a.txt' && w.branch === 'main' && w.claude === 'busy'; });
    const fileHook = async () => (await (await fetch(fs.readFileSync(path.join(bin, 'gedeeld.url'), 'utf8'), { method: 'POST', body: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's', cwd: path.join(root, 'gedeeld'), tool_name: 'Edit', tool_use_id: 'z', tool_input: { file_path: path.join(root, 'gedeeld', 'A.txt') } }) })).json()).hookSpecificOutput?.additionalContext || '';
    if (await fileHook()) throw new Error('a warning without a reason');
    const say = (prompt) => fetch(fs.readFileSync(path.join(bin, 'gedeeld.url'), 'utf8'), { method: 'POST', body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt }) });
    const kimSees = async () => { await kim.sync(); const w = kim.state.teams[0].work[0]; return `${w?.issue} ${w?.branch}`; };
    const gitIn = (...a) => execFileSync('git', ['-C', path.join(root, 'gedeeld'), ...a], { stdio: 'ignore' });
    const lookAgain = () => js(`document.dispatchEvent(new Event('claudedone'))`);
    await say('Pak #9 even op');
    await until('Kim sees the issue that you give to Claude in the chat', async () => (await kimSees()) === '9 main');
    await until('and it is in the timeline', async () => { await kim.sync(); return kim.do('teamTalk', { repo: 'Team/gedeeld' }).some((x) => x.kind === 'event' && x.text === 'start' && x.number === 9) && (await js(`document.querySelector('.tg-event')?.textContent.includes('begon aan #9')`)); });
    await fetch(fs.readFileSync(path.join(bin, 'gedeeld.url'), 'utf8'), { method: 'POST', body: JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: 'https://github.com/Team/gedeeld/pull/30' } }) });
    await until('a pull request too', () => js(`[...document.querySelectorAll('.tg-event')].some((x) => x.textContent.includes('zette #30 klaar'))`));
    gitIn('switch', '-c', 'inlogscherm');
    await lookAgain();
    await until('also on the branch he makes for it', async () => (await kimSees()) === '9 inlogscherm');
    gitIn('switch', 'main');
    await lookAgain();
    await until('and no longer when you are back', async () => (await kimSees()) === 'null main');
    await kim.do('teamStatus', { id: kimsTeam, projects: [{ repo: 'Team/gedeeld', branch: '7-inloggen', issue: 7, title: 'Inloggen', files: ['a.txt', 'app/Login.php'], claude: 'waiting' }] });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('you see what Kim does, and the same file', () => js(`(() => { const t = document.querySelector('#together').innerText; return ['Kim', '#7 Inloggen', '7-inloggen', 'wacht op antwoord', 'allebei in dit bestand', 'Login.php'].every((x) => t.includes(x)) && document.querySelector('#cnt-together.warn')?.textContent === '1' && [...document.querySelectorAll('.tree-group small')].some((x) => x.textContent.includes('🟢 1')); })()`));
    if (!(await fileHook()).includes('Kim')) throw new Error('Claude does not hear it');
    if (await fileHook()) throw new Error('Claude hears it twice');
    await js(`document.querySelector('#friends').style.visibility = 'hidden'`);
    await keep('smoke-together.png');
    await js(`document.querySelector('#friends').style.visibility = ''`);
    if (!built) {
      await js(`issuesPanel.switchKind('issues')`);
      await until('the issue says who works on it', () => js(`document.querySelector('.iss-who')?.textContent === '✋ Kim ⎇ 7-inloggen'`));
      await until('above the list you see who is on which branch', () => js(`(() => { const t = document.querySelector('#iss-team'); return t.getClientRects().length > 0 && ['Kim', '#7 Inloggen', '7-inloggen'].every((x) => t.textContent.includes(x)); })()`));
      await keep('smoke-issues-team.png');
      await js(`issuesPanel.switchKind('together')`);
      chatServer.profiles.Kim.github = 'kim-gh';
      await js(`document.querySelector('.tg-head button').click()`);
      await until('the people of the team open from here', () => js(`document.querySelector('#teams-body').textContent.includes('🔑 GitHub')`));
      await pressText('🔑 GitHub');
      await until('access is asked for first', () => js(`!document.querySelector('#ask').hidden && document.querySelector('#ask-body').textContent.includes('@kim-gh')`));
      await js(`document.querySelector('#ask-ok').click()`);
      await until('and given', () => js(`document.querySelector('#flash').textContent.includes('Kim heeft toegang')`));
      await js(`document.querySelector('#teams-close').click()`);
    }
    await js(`document.querySelector('.tg-head button').click()`);
    await until('the settings of the team open from here', () => js(`document.querySelector('#teams-title').textContent === 'Frituurclub' && !!document.querySelector('[data-pref=tell]')`));
    await js(`document.querySelector('[data-pref=tell]').click()`);
    await until('not telling the whole team', async () => { await kim.sync(); return !kim.state.teams[0].work.length; });
    await js(`document.querySelector('[data-pref=tell]').click()`);
    await until('and telling again', async () => { await kim.sync(); return kim.state.teams[0].work.length === 1; });
    await js(`document.querySelector('#teams-close').click()`);
    // Claudes that consult each other
    const myId = kim.state.teams[0].members.find((m) => m.me === false).id;
    const asked = await kim.do('teamSay', { id: kimsTeam, repo: 'Team/gedeeld', kind: 'ask', to: myId, text: 'Wat staat er? één 🍟', claude: true });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('a question waits until you allow it', () => js(`document.querySelector('.tg-talk')?.textContent.includes('Wacht tot je antwoorden aanzet')`));
    const allow = (counter, tell = true) => js(`window.together.setTeamPrefs('${kimsTeam}', { tell: ${tell}, counter: ${counter} })`);
    await allow(true);
    await until('then a separate Claude answers', async () => { await kim.sync(); return kim.do('teamTalk', { repo: 'Team/gedeeld' }).some((x) => x.kind === 'answer' && x.re === asked.id && /Ik lees: 1\t1\r?\n2\tmine/.test(x.text) && x.tokens === 1234); }, 25000);
    await until('and you can read along', () => js(`document.querySelector('.tg-talk').textContent.includes('Ik lees') && document.querySelector('#together').textContent.includes('1 van maximaal 30')`));
    const again = `[...document.querySelectorAll('#together .tg-person button')].find((b) => b.textContent === 'Herstarten')`;
    if (!(await js(SCREEN)).includes('HAS-TEAM')) throw new Error('Claude in a shared project has no tools for the team');
    const gitConfig = path.join(await js('activeTab.path'), '.git', 'config'); // as if he was started before it was shared
    const remote = fs.readFileSync(gitConfig, 'utf8');
    fs.writeFileSync(gitConfig, remote.replace(/\[remote [^[]*/, ''));
    await js('api.repoLocal()');
    await allow(false);
    await js(`(() => { restartClaude(activeTab); })()`);
    await until('Claude starts again in the same tab', async () => { if (await shown('#ask')) await js(`document.querySelector('#ask-ok').click()`); const x = await js(SCREEN); return x.includes('FAKE-READY') && !x.includes('HAS-TEAM'); }, 15000);
    fs.writeFileSync(gitConfig, remote);
    await js('api.repoLocal()');
    await allow(true);
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await js(`window.together.render()`);
    await until('a Claude from before can be started again', () => js(`!!${again}`));
    await js(`${again}.click()`);
    await until('it asks when he is busy, or starts right away', async () => { if (await shown('#ask')) await js(`document.querySelector('#ask-ok').click()`); return (await js(SCREEN)).includes('HAS-TEAM'); }, 15000);
    await until('and then that is gone', () => js(`!${again}`));
    await kim.do('teamSay', { id: kimsTeam, repo: 'Team/gedeeld', kind: 'request', to: myId, text: 'Voeg een veld toe', claude: true });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('a proposal waits for you', () => js(`document.querySelectorAll('.tg-do button').length === 2`));
    // the chat of the team
    const chatType = (text) => js(`(() => { const t = document.querySelector('.tg-ask textarea'); t.value = ${JSON.stringify(text)}; t.form.requestSubmit(); })()`);
    const kimTalk = async () => { await kim.sync(); return kim.do('teamTalk', { repo: 'Team/gedeeld' }); };
    await chatType('Hoi Kim');
    await until('you can talk with the team', async () => (await kimTalk()).at(-1).text === 'Hoi Kim' && (await js(`document.querySelector('.tg-ask textarea').value === ''`)));
    await js(`issuesPanel.switchKind('changes')`);
    await kim.do('teamSay', { id: kimsTeam, repo: 'Team/gedeeld', kind: 'chat', text: 'Hoi! Ik doe het inloggen <b>nu</b>' });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('the tab tells that there is a message', () => js(`document.querySelector('#cnt-together').textContent.startsWith('💬')`));
    await until('and so does the project on the left', () => js(`[...document.querySelectorAll('.cook-news')].filter((b) => !b.hidden).map((b) => b.textContent.replace(/[12]$/, 'n')).join() === '💬 n'`)); // 2 when the proposal wasn't seen yet
    await keep('smoke-news.png');
    await js(`[...document.querySelectorAll('.cook-news')].find((b) => !b.hidden).click()`);
    await until('which you read there, as text', () => js(`document.querySelector('.tg-talk').textContent.includes('inloggen <b>nu</b>')`));
    await js(`window.dispatchEvent(new Event('focus'))`);
    await chatType('@claude welke branche staat Kim nu?');
    await until('and @claude knows what everyone does', async () => { const x = (await kimTalk()).find((y) => y.kind === 'answer' && !y.to); return x && x.text.startsWith('**Zo zit het:** Kim: branch 7-inloggen') && x.tokens === 1234; }, 25000);
    await until('which everyone sees', () => js(`(() => { const x = document.querySelector('.tg-say.claude'); return !!x && x.querySelector('.tg-md strong, .tg-md b')?.textContent === 'Zo zit het:' && !x.textContent.includes('denkt na') && document.querySelector('.tg-at').textContent === '@claude' && getComputedStyle(x.querySelector('.tg-md p')).textAlign !== 'center' && document.querySelector('.tg-used').textContent.includes('1.234 tokens'); })()`));
    await until('then the badge is gone', () => js(`[...document.querySelectorAll('.cook-news')].every((b) => b.hidden)`));
    await chatType('@claude maak hier een issue van');
    await until('Claude makes a card of an issue', () => js(`document.querySelector('.tg-new')?.textContent.includes('Migratie naar de cloud') && document.querySelectorAll('.tg-new button').length === 3`), 25000);
    await chatType('@claude onthoud dat bedragen in centen zijn');
    await until('an agreement waits for a click', () => js(`!![...document.querySelectorAll('.tg-new button')].find((b) => b.textContent === 'Vastpinnen')`), 25000);
    await js(`[...document.querySelectorAll('.tg-new button')].find((b) => b.textContent === 'Vastpinnen').click()`);
    await until('and then every Claude knows it', async () => { await kim.sync(); return kim.state.teams[0].rules['team/gedeeld']?.[0].text === 'Bedragen in centen' && (await js(`document.querySelector('.tg-rules summary').textContent.includes('1 afspraak')`)); });
    const tellsRules = async () => (await (await fetch(fs.readFileSync(path.join(bin, 'gedeeld.url'), 'utf8'), { method: 'POST', body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt: 'hoi' }) })).json()).hookSpecificOutput?.additionalContext || '';
    if (!(await tellsRules()).includes('- Bedragen in centen')) throw new Error('a running Claude does not hear the agreement');
    if ((await tellsRules()).includes('centen')) throw new Error('he hears it again and again');
    await chatType('@claude verdeel de planning over ons');
    await until('a plan has a part for everyone', () => js(`(() => { const x = [...document.querySelectorAll('.tg-new')].find((c) => c.textContent.includes('Planning')); return !!x && ['Kim', 'De API', 'Jij', 'Het scherm', 'Wacht op'].every((y) => x.textContent.includes(y)); })()`), 25000);
    const planButton = (text) => `[...document.querySelectorAll('.tg-new button')].find((b) => b.textContent === '${text}')`;
    await js(`${planButton('Akkoord')}.click()`);
    const thePlan = async () => (await kimTalk()).find((x) => x.kind === 'plan');
    await until('you agree', async () => (await kimTalk()).some((x) => x.kind === 'agree' && x.ok) && !(await js(`!!${planButton('▶ Start mijn deel')}`)));
    await kim.do('teamSay', { id: kimsTeam, repo: 'Team/gedeeld', kind: 'agree', re: (await thePlan()).id, ok: true, text: '' });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('and when Kim does too you can start', () => js(`!!${planButton('▶ Start mijn deel')}`));
    await js(`document.querySelector('#friends').style.visibility = 'hidden'; document.querySelector('.tg-talk').scrollTop = 1e6`);
    await keep('smoke-plan.png');
    await js(`document.querySelector('#friends').style.visibility = ''; ${planButton('▶ Start mijn deel')}.click()`);
    await until('which gives your part to Claude', async () => typedTo('gedeeld').includes('Maak het scherm') && !typedTo('gedeeld').includes('Maak de routes') && (await kimTalk()).some((x) => x.kind === 'event' && x.text === 'task' && x.title === 'Het scherm'));
    // a picture: paste it, make an issue of it, and give it to your own Claude
    await js(`(async () => { const c = document.createElement('canvas'); c.width = 300; c.height = 160; const x = c.getContext('2d'); x.fillStyle = '#e8a33d'; x.fillRect(40, 40, 200, 70); const blob = await new Promise((r) => c.toBlob(r)); const d = new DataTransfer(); d.items.add(new File([blob], 'a.png', { type: 'image/png' })); document.querySelector('.tg-ask textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
    await until('a pasted picture waits to be sent', () => js(`!document.querySelector('.tg-strip').hidden`));
    await chatType('Deze knop staat scheef');
    await until('and is in the chat', async () => (await js(`document.querySelector('.tg-pic img')?.naturalWidth === 300 && document.querySelector('.tg-strip').hidden`)) && (await kimTalk()).some((x) => x.photo?.w === 300));
    const kims = (await kimTalk()).find((x) => x.photo);
    if ((await kim.do('teamPhoto', { id: kimsTeam, post: kims.id }))?.type !== 'image/webp') throw new Error('Kim can not open the picture');
    await js(`[...document.querySelectorAll('.tg-say button')].find((b) => b.textContent === '▶ Aan Claude geven').click()`);
    await until('your own Claude gets it as a file', () => { const f = /\x1b\[200~([^\x1b]+\.webp)\x1b\[201~/.exec(typedTo('gedeeld'))?.[1]; return f && fs.existsSync(f) && typedTo('gedeeld').includes('Deze knop staat scheef'); });
    await js(`document.querySelector('#friends').style.visibility = 'hidden'; document.querySelector('.tg-talk').scrollTop = 1e6`);
    await keep('smoke-picture.png');
    await js(`document.querySelector('#friends').style.visibility = ''`);
    // watching along: Kim with you, and you with Kim
    chatServer.live = `ws://127.0.0.1:${PORT + 1}`;
    await kim.sync();
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('both are connected again', () => chatServer.sockets.filter((x) => x.channel).length === 2);
    const seen = [];
    let kimAsked = null;
    let kimWatch = {};
    const kw = require('../lib/watch').watch({ send: (d) => kim.friends.whisper(d), teams: () => kim.friends.actions.state().teams, dirOf: () => bin, onChange: (x) => { kimWatch = x; }, onItems: (_s, items) => seen.push(...items), onAsk: (x) => { kimAsked = x; } });
    kim.onLive = (m) => kw.hear(m);
    const you = kim.state.teams[0].work.find((x) => !x.me);
    if (!you?.watch) throw new Error('Kim does not see that you can be watched');
    await kw.ask({ team: kimsTeam, member: you.member, key: you.key, username: 'Mees', repo: 'Team/gedeeld' });
    await until('Kim asks to watch along', () => js(`!document.querySelector('#watch-bar').hidden && document.querySelector('#watch-bar').textContent.includes('Kim wil meekijken met je Claude in gedeeld')`));
    await js(`document.querySelector('#friends').style.visibility = 'hidden'`);
    await keep('smoke-watch-ask.png');
    await js(`document.querySelector('#friends').style.visibility = ''; document.querySelector('#watch-bar .primary').click()`);
    await until('you see that Kim watches', () => js(`document.querySelector('#watch-bar .on')?.textContent.includes('Kim kijkt mee')`));
    await until('Kim may watch', () => kimWatch.watching?.[0]?.state === 'on');
    await fetch(fs.readFileSync(path.join(bin, 'gedeeld.url'), 'utf8'), { method: 'POST', body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt: 'maak de knop recht' }) });
    await until('and sees what you ask', () => seen.some((x) => x.k === 'you' && x.text === 'maak de knop recht'));
    await js(`document.querySelector('#watch-bar button').click()`);
    await until('you stop it', async () => (await js(`document.querySelector('#watch-bar').hidden`)) && !kimWatch.watching.length);
    await kim.do('teamStatus', { id: kimsTeam, projects: [{ repo: 'Team/gedeeld', branch: '7-inloggen', issue: 7, title: 'Inloggen', files: ['a.txt'], claude: 'busy', watch: true }] });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('you can ask Kim too', () => js(`!!document.querySelector('.tg-watch')`));
    await js(`document.querySelector('.tg-watch').click()`);
    await until('Kim is asked', async () => !!kimAsked && (await js(`document.querySelector('.tg-watch').textContent.includes('Gevraagd')`)));
    await kw.answer({ sid: kimAsked.sid, yes: true });
    await until('you watch along', () => js(`!!document.querySelector('.w-live') && !document.querySelector('.tg-ask')`));
    for (const e of [{ hook_event_name: 'UserPromptSubmit', prompt: 'Maak de inlogpagina af, met een foutmelding bij een verkeerd wachtwoord' }, { hook_event_name: 'PreToolUse', tool_use_id: 'r1', tool_name: 'Read', tool_input: { file_path: path.join(bin, 'app/Login.php') } }, { hook_event_name: 'PostToolUse', tool_use_id: 'r1' }, { hook_event_name: 'PreToolUse', tool_use_id: 'e1', tool_name: 'Edit', tool_input: { file_path: path.join(bin, 'app/Login.php'), old_string: '    return false;', new_string: "    return back()->withErrors(['email' => 'Dit klopt niet.']);" } }, { hook_event_name: 'PostToolUse', tool_use_id: 'e1' }, { hook_event_name: 'PreToolUse', tool_use_id: 'b1', tool_name: 'Bash', tool_input: { command: 'php artisan test --filter=Login', description: 'Test het inloggen' } }, { hook_event_name: 'PostToolUseFailure', tool_use_id: 'b1' }, { hook_event_name: 'Stop', last_assistant_message: 'De foutmelding werkt, maar één test faalt nog.' }]) kw.event(bin, e);
    await until('live, with the lines that change', () => js(`document.querySelector('.w-diff .add')?.textContent.includes('withErrors') && document.querySelectorAll('.w-row.ok').length === 2 && document.querySelectorAll('.w-row.bad').length === 1 && !!document.querySelector('.w-done')`));
    await js(`document.querySelector('#friends').style.visibility = 'hidden'`);
    await keep('smoke-watch.png');
    await js(`document.querySelector('#friends').style.visibility = ''`);
    kw.stop({ sid: kimAsked.sid });
    await until('Kim stops it', () => js(`document.querySelector('.watch-top').textContent.includes('Kim is gestopt met delen')`));
    await js(`document.querySelector('.watch-top button').click()`);
    await until('and you are back in the chat', () => js(`!!document.querySelector('.tg-ask') && !document.querySelector('.w-feed')`));
    kw.close();
    chatServer.live = false;
    await kim.sync();
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    // in a narrow panel, with long names, everything stays in view
    await kim.do('teamStatus', { id: kimsTeam, projects: [{ repo: 'Team/gedeeld', branch: 'feature/een-hele-lange-branch-zonder-spaties-want-die-bestaan-ook', issue: 7, title: 'Een lange titel van een issue die nooit op een regel past', files: ['a.txt', 'app/Http/Controllers/Auth/EenHeleLangeBestandsnaamController.php'], claude: 'waiting' }] });
    await kim.do('teamSay', { id: kimsTeam, repo: 'Team/gedeeld', kind: 'chat', text: 'https://example.com/' + 'lang'.repeat(40) });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('the long message is there', () => js(`document.querySelector('.tg-talk').textContent.includes('langlang') && document.querySelector('.tg-now').textContent.includes('lange titel')`));
    const wide = await js(`(() => { const panel = document.querySelector('#issues'); const was = panel.style.width; const out = []; for (const w of [260, 280, 380]) { panel.style.width = w + 'px'; const r = panel.getBoundingClientRect(); for (const x of document.querySelectorAll('#together *, .iss-kinds *')) { const b = x.getBoundingClientRect(); if (b.width && !x.closest('pre, .tg-file') && (b.right > r.right + 1 || b.left < r.left - 1)) out.push(w + ' ' + x.tagName + '.' + x.className + ' ' + Math.round(b.right - r.right)); } } const c = document.querySelector('.tg-claude'); if (c.scrollWidth > c.clientWidth + 1) out.push('status cut off'); if (panel.getBoundingClientRect().right > innerWidth + 1) out.push('panel outside the window'); panel.style.width = '280px'; return out.slice(0, 8).join(' | '); })()`);
    await js(`document.querySelector('#friends').style.visibility = 'hidden'`);
    await keep('smoke-narrow.png');
    await js(`document.querySelector('#friends').style.visibility = ''; document.querySelector('#issues').style.width = ''`);
    if (wide) throw new Error('this falls out of the panel: ' + wide);
    if (!built) {
      await js(`document.querySelector('.tg-new button.primary').click()`);
      await until('one click puts it on GitHub', async () => (await kimTalk()).some((x) => x.kind === 'made' && x.number === 21) && (await js(`document.querySelector('.tg-new').textContent.includes('#21 Migratie') && document.querySelector('.tg-new').textContent.includes('Door jou aangemaakt')`)));
    }
    await js(`document.querySelector('#friends').style.visibility = 'hidden'; document.querySelector('.tg-talk').scrollTop = 1e6`);
    await until('the ball spins behind Claude', () => js(`[...document.querySelectorAll('.chat-bg.ball i')].some((i) => i.offsetWidth > 200 && getComputedStyle(i).animationName === 'spin')`));
    await keep('smoke-counter.png');
    await js(`document.querySelector('#friends').style.visibility = ''`);
    await js(`document.querySelector('.tg-do .ghost').click()`);
    await until('and say no', async () => { await kim.sync(); return kim.do('teamTalk', { repo: 'Team/gedeeld' }).some((x) => x.kind === 'reply' && x.ok === false); });
    if (/centen|Planning|Ik lees|Voeg een veld|Hoi Kim|Zo zit het/.test(JSON.stringify(chatServer.posts))) throw new Error('the server can read what the Claudes say');
    await allow(false, false);
    await until('you can keep it to yourself', async () => { await kim.sync(); return kim.state.teams[0].work.length === 0; });
    await js(`Promise.all(tabs.filter((t) => t.project.endsWith('gedeeld')).map((t) => closeTab(t, { skipConfirm: true })))`);
    await js(`issuesPanel.switchKind('issues')`);
    await js(`document.querySelector('#teams-btn').click()`);
    await until('the window can make a team', () => js(`!!document.querySelector('#teams-body form')`));
    await js(`(() => { const f = document.querySelector('#teams-body form'); f.elements.name.value = 'Eigen team'; f.requestSubmit(); })()`);
    await until('and opens it', () => js(`document.querySelector('#teams-title').textContent === 'Eigen team' && !!document.querySelector('#teams-body [name=repo]') && !!document.querySelector('#teams-body [name=friend]')`));
    await js(`(() => { const s = document.querySelector('#teams-body [name=repo]'); s.value = 'Team/gedeeld'; s.form.requestSubmit(); })()`);
    await until('share a project', () => js(`document.querySelector('#teams-body').textContent.includes('gedeeldTeam') && !document.querySelector('#teams-body [name=repo]')`));
    await js(`(() => { const s = document.querySelector('#teams-body [name=friend]'); s.value = s.options[1].value; s.form.requestSubmit(); })()`);
    await until('invite a friend', () => js(`document.querySelector('#teams-body').textContent.includes('KimUitgenodigd')`));
    await kim.sync();
    if (!kim.invited.includes('Eigen team')) throw new Error('Kim did not get the invitation');
    await kim.do('teamAccept', { id: kim.state.teams.at(-1).id });
    await js(`api.friends('watch', { id: 'x', focused: true })`);
    await until('and make them an admin', () => js(`!!document.querySelector('.team-row select')`));
    await keep('smoke-team.png');
    await js(`(() => { const s = document.querySelector('.team-row select'); s.value = 'admin'; s.dispatchEvent(new Event('change')); })()`);
    await until('which is kept', () => js(`document.querySelector('.team-row select')?.value === 'admin' && !document.querySelector('.team-row select').disabled`));
    if (chatServer.teams.at(-1).members[1].role !== 'admin') throw new Error('the server does not know the role');
    if (/Frituurclub|Eigen team|gedeeld/.test(JSON.stringify([chatServer.teams, chatServer.seen]))) throw new Error('the server can read the team');
    await js(`document.querySelector('#teams-close').click()`);
    await js(`document.querySelector('#friends').style.visibility = 'hidden'`);
    await keep('smoke-groups.png');
    const foldGroup = (name) => js(`[...document.querySelectorAll('.tree-fold')].find((b) => b.textContent.includes('${name}')).click()`);
    await foldGroup('Mijn projecten');
    await foldGroup('Frituurclub');
    await until('groups fold in, and still show that Claude is busy', () => js(`visible.length === 0 && !document.querySelector('.cook') && document.querySelectorAll('.tree-group').length === 3 && !!document.querySelector('.tree-group .mark.busy') && localStorage.getItem('folded').includes('T')`));
    await keep('smoke-folded.png');
    await js(`window.teams.reveal(rootNodes.find((n) => n.name === 'gedeeld').path)`);
    await until('and unfold to show a project', () => js(`visible.length === 1 && visible[selIdx].name === 'gedeeld'`));
    await foldGroup('Mijn projecten');
    await until('or with a click', () => js(`document.querySelectorAll('.cook').length === 3`));
    await js(`document.querySelector('#friends').style.visibility = ''`);
    await js(`document.querySelector('#teams-btn').click()`);
    for (const name of ['Eigen team', 'Frituurclub']) {
      await js(`[...document.querySelectorAll('#teams-body button.team-row')].find((b) => b.textContent.includes('${name}')).click()`);
      await pressText('Team verlaten');
      await js(`document.querySelector('#ask-ok').click()`);
      await until('you can leave ' + name, () => js(`document.querySelector('#teams-title').textContent === 'Teams' && !document.querySelector('#teams-body').textContent.includes('${name}')`));
    }
    await js(`document.querySelector('#teams-close').click()`);
    await js(`setFocus('tree')`);
    await js(`window.teams.reveal(rootNodes.find((n) => n.name === 'gedeeld').path)`);
    await js(`document.dispatchEvent(new Event('ctxchange'))`);
    await until('the panel is back at the project', () => js(`issuesPanel.project()?.endsWith('gedeeld')`));
    await js(`issuesPanel.switchKind('together')`);
    await until('a project of your own can be shared', () => js(`!!document.querySelector('#together .row-input select')`));
    await js(`(() => { const s = document.querySelector('#together select'); s.value = [...s.options].find((o) => o.text === 'Sam').value; s.form.requestSubmit(); })()`);
    await until('you can share with just one friend', () => js(`window.teams.all().some((t) => t.loose && t.projects.join() === 'Team/gedeeld' && t.members.length === 2)`));
    await js(`(() => { const t = window.teams.all().find((x) => x.loose); return api.friends('teamDelete', { id: t.id }); })()`);
    await until('and stop with it', () => js(`!window.teams.all().length`));
    await js(`issuesPanel.switchKind('issues')`);
    fs.rmSync(path.join(root, 'gedeeld'), { recursive: true, force: true });
    await js(`refreshTree()`);
    await until('without teams there are no groups', () => js(`!document.querySelector('.tree-group') && treeEl.children.length === 2`));
    await js(`document.querySelector('#account-open').click()`);
    await until('your name and address are shown, not editable', () => js(`document.querySelector('#acc-name').textContent === 'Mees' && !document.querySelector('#acc-view').hidden`));
    await press('#acc-menu [data-pane=profile]');
    await until('and your address when you edit it', () => js(`document.querySelector('#acc-view').hidden && document.querySelector('#acc-email').textContent === 'a@b.nl' && !document.querySelector('#acc-profile [name=username], #acc-profile [name=email]')`));
    await sleep(300);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-account.png'));
    const png = (w, h) => js(`(async () => {
      const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h};
      const x = c.getContext('2d'); x.fillStyle = '#285'; x.fillRect(0, 0, ${w}, ${h}); x.fillStyle = '#fd8'; x.beginPath(); x.arc(${w} / 2, ${h} / 2, ${h} / 3, 0, 7); x.fill();
      const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => c.toBlob(r))], 'x.png', { type: 'image/png' }));
      document.querySelector('#acc-photo').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    })()`);
    await until('your profile is there, with your streak', () => js(`document.querySelector('#acc-card .pf-stats b')?.textContent === '🔥 3' && document.querySelectorAll('#acc-card .pf-days .on').length === 4 && document.querySelector('#acc-tokens').textContent === '235.567'`));
    await png(900, 600);
    await until('a pasted photo becomes your profile photo', () => js(`document.querySelector('#acc-face .face')?.naturalWidth === 256 && document.querySelector('#me-label .face')?.naturalWidth === 256`));
    if (Buffer.from(profileFace, 'base64').toString('latin1', 8, 12) !== 'WEBP') throw new Error('not a webp');
    await fill('profile', { github: 'fout' });
    await until('a wrong name is refused', () => js(`document.querySelector('#acc-profile [data-for=github]').textContent === 'Fout: github'`));
    await js(`document.querySelector('#acc-profile').elements.show_tokens.checked = true`);
    await fill('profile', { bio: 'Frituurt code', github: 'https://github.com/MK-Mees/', instagram: '@mees' });
    await until('links are stored as names, and tokens are shared', () => myProfile.github === 'MK-Mees' && myProfile.instagram === 'mees' && myProfile.bio === 'Frituurt code' && sharedTokens === 235567);
    await until('and you see your profile the way friends do', () => js(`!document.querySelector('#acc-view').hidden && ['Frituurt code', '235,6', 'GitHub', 'Instagram'].every((t) => document.querySelector('#acc-card').textContent.includes(t)) && !document.querySelector('#acc-card').textContent.includes('LinkedIn')`));
    await sleep(1500);
    await keep('smoke-profile.png');
    await press('#acc-photo');
    await until('your picture opens the menu', () => js(`document.querySelector('#acc-menu').getClientRects().length > 0 && document.activeElement.dataset.pane === 'profile'`));
    await keep('smoke-profile-menu.png');
    await press('#acc-menu [data-pane=profile]');
    await until('to edit it', () => js(`document.querySelector('#acc-profile').getClientRects().length > 0 && document.querySelector('#acc-profile').elements.github.value === 'MK-Mees' && !document.querySelector('#acc-view').getClientRects().length`));
    await keep('smoke-profile-edit.png');
    await fill('profile', { icon: 'owl' });
    await until('and saves', () => js(`document.querySelector('#me-label').textContent === '🦉Mees'`));
    if (sharedTokens !== 235567 || myProfile.github !== 'MK-Mees') throw new Error('saving again changed the profile');
    await js(`document.querySelector('#acc-logout').click()`);
    await until('logging out locks the app again', async () => (await shown('#acc-login')) && !(await shown('#acc-close')) && (await js(`document.querySelector('#app').inert && tabs.length === 1`)));
    if ((await shown('#friends')) || (await js(`!document.querySelector('#friends-btn').hidden || !document.querySelector('#me-count').hidden`)) || (await js(`document.querySelector('#fr-log').textContent + document.querySelector('#fr-list').textContent + document.querySelector('#msg-open').textContent`))) throw new Error('friends are still visible after logging out');
    if (fs.existsSync(path.join(profile, 'account'))) throw new Error('the token is still there after logging out');
    await js(`document.querySelector('#acc-login [data-go=forgot]').click()`);
    await fill('forgot', { email: 'a@b.nl' });
    await until('forgot your password: a code, if there is an account', async () => (await shown('#acc-reset')) && (await js(`document.querySelector('#acc-reset .acc-sent').textContent.startsWith('Is er een account met a@b.nl?')`)));
    await sleep(300);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-reset.png'));
    await fill('reset', { code: '012345', password: 'nieuw12345', again: 'nieuw12345' });
    await until('and you are in with a new password', () => js(`!document.querySelector('#app').inert && document.querySelector('#me-label').textContent === '🦉Mees'`));
    if (await js(`[...document.querySelectorAll('#account [type=password], #account [name=code]')].some((x) => x.value)`)) throw new Error('passwords stay in the page');
    await press('#account-btn');
    await press('#logout-btn');
    await until('logging out from the menu asks first', () => shown('#ask'));
    await press('#ask-cancel');
    await sleep(200);
    if (await js(`document.querySelector('#app').inert`)) throw new Error('cancel logs out anyway');
    await press('#account-btn');
    await press('#logout-btn');
    await until('and again', () => shown('#ask'));
    await press('#ask-ok');
    await until('locked again', () => shown('#acc-login'));
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fill('login', { login: 'mees', password: 'geheim123' });
    await until('without a server you can go on', () => shown('#acc-later'));
    await js(`document.querySelector('#acc-later button').click()`);
    await until('and the app opens', () => js(`!document.querySelector('#app').inert && document.querySelector('#account').hidden`));
    // the kitchen
    const hook = (name, event, more = {}) => fetch(fs.readFileSync(path.join(bin, name + '.url'), 'utf8'), { method: 'POST', body: JSON.stringify({ hook_event_name: event, ...more }) });
    const cook = (name) => js(`[...document.querySelectorAll('.cook')].find((e) => e.querySelector('b').textContent === '${name}')?.innerText || ''`);
    const status = (name) => js(`tabs.find((t) => t.project.endsWith('${name}')).status`);
    await until('every project is a block, with its files folded in', async () => (await js(`document.querySelectorAll('.cook').length === 2 && treeEl.children.length === 2`)) && (await cook('shared')).includes('Bestanden'));
    await until('with its initials in its own color', () => js(`(() => { const d = [...document.querySelectorAll('.cook .disc')]; return d.map((x) => x.textContent).join() === 'DE,SH' && d[0].style.cssText !== d[1].style.cssText; })()`));
    await until('the kitchen shows the session', async () => (await cook('demo')).includes('nadenken'));
    await hook('demo', 'PreToolUse', { tool_name: 'Edit', tool_input: { file_path: 'C:\\x\\kaas.js' }, tool_use_id: '1' });
    await until('and the file it works on', async () => (await cook('demo')).includes('✎ kaas.js') && (await status('demo')) === 'busy');
    await hook('demo', 'PostToolUse', { tool_name: 'Edit', tool_use_id: '1' });
    await until('a finished tool goes away', async () => (await cook('demo')).includes('nadenken'));
    await hook('demo', 'PreToolUse', { tool_name: 'Agent', tool_input: { description: 'find hooks', subagent_type: 'Explore' }, tool_use_id: '2' });
    await hook('demo', 'SubagentStart', { agent_id: 'a1', agent_type: 'Explore' });
    await hook('demo', 'PreToolUse', { agent_id: 'a1', agent_type: 'Explore', tool_name: 'Grep', tool_input: { pattern: 'frituur' }, tool_use_id: '3' });
    await until('subagents are listed with their work', async () => (await cook('demo')).includes('🍤 find hooks · 🔍 frituur'));
    await hook('demo', 'Stop', { last_assistant_message: 'Started it.', background_tasks: [{ id: 'a1', type: 'subagent', status: 'running', description: 'find hooks', agent_type: 'Explore' }] });
    await sleep(500);
    if ((await status('demo')) !== 'busy') throw new Error('done while a subagent is still working');
    await hook('demo', 'PostToolUse', { agent_id: 'a1', agent_type: 'Explore', tool_name: 'Grep', tool_use_id: '3' });
    await until('an answer shows while an agent still works', async () => { const c = await cook('demo'); return c.includes('💬 Started it.') && c.includes('🍤 find hooks'); });
    await js('void openProject(rootNodes[1].path)');
    await until('a second session', async () => (await status('shared')) === 'busy' && !!(await cook('shared')));
    await hook('demo', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf patat' } });
    await hook('demo', 'Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' });
    await until('who waits is on top, with the question', () => js(`document.querySelector('.cook').innerText.includes('Mag dit? $ rm -rf patat')`));
    await sleep(300);
    await shot();
    fs.copyFileSync(path.join(repo, 'dist', 'smoke.png'), path.join(repo, 'dist', 'smoke-kitchen.png'));
    await js(`runShortcut('next-waiting')`);
    await until('F4 goes there', () => js(`activeTab.project.endsWith('demo') && focusSide === 'term'`));
    await js(`runShortcut('next-waiting')`);
    await until('and says when nobody else waits', () => js(`document.querySelector('#flash').textContent.includes('niemand')`));
    await js(`document.querySelectorAll('.cook')[1].click()`);
    await until('a click goes there too', () => js(`activeTab.project.endsWith('shared')`));
    await hook('demo', 'SubagentStop', { agent_id: 'a1', agent_type: 'Explore' });
    await hook('demo', 'Stop', { last_assistant_message: '**Klaar** met `frituren`.', background_tasks: [] });
    await until('done, with the result', async () => (await status('demo')) === 'done' && (await cook('demo')).includes('Klaar met frituren.') && !(await cook('demo')).includes('🍤'));
    await js(`closeTab(activeTab)`);
    await until('a closed session leaves the kitchen', async () => !(await cook('shared')).includes('nadenken') && (await js(`activeTab.project.endsWith('demo')`)));
    await hook('demo', 'UserPromptSubmit', { prompt: 'again' });
    await shot();
    await js(`api.ptyWrite(activeTab.id, '\\x03')`);
    await sleep(1000);
    if (!isMac) await js(`api.ptyWrite(activeTab.id, 'y\\r')`); // "Terminate batch job?"
    await answers('prompt is back after Ctrl+C', 41);
    await js(`void openTerminal(rootNodes[0].path, '')`);
    await until('second tab', () => js(`activeTab.command === ''`));
    await answers('plain terminal works', 70);
    await js(`window.block = document.querySelector('.cook'); block.querySelector('.files').click()`);
    await until('Files folds out the folders', () => js(`rootNodes[0].expanded && [...treeEl.querySelectorAll('.row.in')].some((r) => r.innerText.includes('.env')) && activeTab.command === ''`));
    await js('refreshTree()');
    await until('a refresh keeps the block', () => js(`document.querySelector('.cook') === window.block && window.block.isConnected`));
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
    // A slow machine may still be drawing the page at its old size, and then a click misses: try again, like a person would
    for (let i = 0; i < 4; i++) {
      if (i) { void send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 300 }); await sleep(1000); }
      const spot = await page(`(() => { const r = document.querySelector('#two').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      const at = await js(`(() => { const r = document.querySelector('webview').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        void send('Input.dispatchMouseEvent', { type, x: at.x + spot.x, y: at.y + spot.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
        await sleep(150);
      }
      if (await grown()) throw new Error('it grew during the click');
      await sleep(1200);
      if (await js(`document.querySelector('webview').getURL().endsWith('/two')`)) break;
      console.log(`  (click ${i + 1} missed)`);
    }
    await until('you can click through it', () => js(`document.querySelector('webview').getURL().endsWith('/two') && document.querySelector('#pv-url').value.endsWith('/two')`));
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
    // Ctrl+scroll zooms
    const wheel = async (deltaY, modifiers) => {
      const p = await js(`(() => { const r = document.querySelector('webview').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      void send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...p, deltaX: 0, deltaY, modifiers });
      await sleep(250);
    };
    const zoomed = () => js(`(() => { const b = document.querySelector('#pv-zoom'); return b.hidden ? '' : b.textContent; })()`);
    await page(`document.body.style.minHeight = '5000px'`);
    for (let i = 0; i < 3; i++) await wheel(-100, 2);
    await until('Ctrl+scroll zooms in', async () => (await zoomed()) === '135%' && Math.abs((await page('innerWidth')) - 948) < 30);
    await keep('smoke-preview-zoom.png');
    await wheel(100, 2);
    await until('and out', async () => (await zoomed()) === '122%');
    if (await page('scrollY')) throw new Error('it scrolled as well');
    await wheel(100, 0);
    await until('without Ctrl it scrolls', async () => (await page('scrollY')) > 0 && (await zoomed()) === '122%');
    await page(`window.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true }))`);
    await page(`document.body.addEventListener('wheel', (e) => e.preventDefault(), { passive: false })`);
    await wheel(-100, 2);
    if ((await zoomed()) !== '122%') throw new Error('the page may keep Ctrl+scroll for itself, and not fake it');
    if ((await page('typeof api + typeof require + typeof ipcRenderer')) !== 'undefinedundefinedundefined') throw new Error('the page sees something of the app');
    await js(`document.querySelector('#pv-zoom').click()`);
    await until('a click on the percentage resets it', async () => !(await zoomed()) && Math.abs((await page('innerWidth')) - 1280) < 30);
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
    // a project from GitHub
    if (!built) {
      const repoRow = (name) => `[...document.querySelectorAll('.np-repo')].find((r) => r.querySelector('b').textContent.includes('${name}'))`;
      await js(`document.querySelector('#newproj-btn').click()`);
      await js(`document.querySelector('#newproj-form [value=github]').click()`);
      await until('your projects on GitHub are listed per owner', () => js(`[...document.querySelectorAll('#np-repos h4')].map((h) => h.textContent).join() === 'Team,Mees' && document.querySelectorAll('.np-repo').length === 3 && !document.querySelector('#np-create').getClientRects().length`));
      await keep('smoke-github.png');
      await js(`(() => { const s = document.querySelector('#newproj-form').elements.search; s.value = 'over HOB'; s.dispatchEvent(new Event('input')); })()`);
      await until('you can search', () => js(`document.querySelectorAll('.np-repo').length === 1 && !!${repoRow('hobby')}`));
      await js(`(() => { const s = document.querySelector('#newproj-form').elements.search; s.value = ''; s.dispatchEvent(new Event('input')); })()`);
      await js(`${repoRow('bestaatniet')}.querySelector('button').click()`);
      await until('you hear it when it fails', () => js(`document.querySelector('#np-error').textContent !== '' && !${repoRow('bestaatniet')}.querySelector('button').disabled`));
      if (fs.existsSync(path.join(root, 'bestaatniet'))) throw new Error('half a project stays behind');
      await js(`${repoRow('gedeeld')}.querySelector('button').click()`);
      await until('and it is on this computer', () => js(`${repoRow('gedeeld')}.querySelector('button').textContent === 'Openen' && visible.some((n) => n.name === 'gedeeld')`));
      if (!/^3/.test(fs.readFileSync(path.join(root, 'gedeeld', 'a.txt'), 'utf8'))) throw new Error('the files are not there');
      if (!execFileSync('git', ['-C', path.join(root, 'gedeeld'), 'config', '--get-all', 'credential.https://github.com.helper'], { encoding: 'utf8' }).includes('gh auth git-credential')) throw new Error('pushing would ask for a password');
      await js(`document.querySelector('#newproj-form [value=empty]').click()`);
      await js(`document.querySelector('#newproj-form [value=github]').click()`);
      await until('the list knows that it is here', () => js(`${repoRow('gedeeld')}?.querySelector('button').textContent === 'Openen' && ${repoRow('hobby')}.querySelector('button').textContent === 'Ophalen'`));
      await js(`${repoRow('gedeeld')}.querySelector('button').click()`);
      await until('and opens it', () => js(`document.querySelector('#newproj').hidden && issuesPanel.project()?.endsWith('gedeeld')`));
    }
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
