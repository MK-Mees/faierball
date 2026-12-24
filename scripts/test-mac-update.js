// Does the app replace itself on macOS? node scripts/test-mac-update.js dist/mac-arm64/fAIerball.app dist/fAIerball-1.2.3-arm64.dmg
// Works on copies in a temporary folder.
const assert = require('assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { newer, prepare, install } = require('../lib/mac-update');

const [built, dmg] = process.argv.slice(2).map((f) => path.resolve(f));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mac-update-')));
const app = path.join(tmp, 'Apps with a space', 'fAIerball.app');
const dir = path.join(tmp, 'data', 'update');
const sh = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const version = (a = app) => sh('plutil', '-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(a, 'Contents', 'Info.plist'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (t) => console.log('✓', t);
const until = async (what, check) => { for (let i = 0; i < 100; i++) { if (check()) { ok(what); return; } await sleep(200); } throw new Error('✗ ' + what); };
const running = () => { try { return sh('pgrep', '-f', path.join(app, 'Contents', 'MacOS')).split('\n').map(Number); } catch { return []; } };
const link = (what) => (e) => { assert.equal(e.message, what); assert.equal(e.link, true); return true; };

(async () => {
  assert.ok(newer('1.10.0', '1.9.9') && newer('2.0.0', '1.99.0') && !newer('1.9.0', '1.10.0') && !newer('1.0.0', '1.0.0'));
  const v = version(built);
  fs.mkdirSync(path.dirname(app));
  const old = () => {
    fs.rmSync(app, { recursive: true, force: true });
    sh('ditto', built, app);
    sh('plutil', '-replace', 'CFBundleShortVersionString', '-string', '0.0.1', path.join(app, 'Contents', 'Info.plist'));
    sh('codesign', '--force', '--deep', '--sign', '-', app);
  };
  old();
  const server = http.createServer((q, r) => (q.url === '/dmg' ? fs.createReadStream(dmg).pipe(r) : r.writeHead(503).end())).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const asset = { browser_download_url: `http://127.0.0.1:${server.address().port}/dmg`, digest: 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(dmg)).digest('hex') };
  const place = { app, dir, v };
  const next = path.join(dir, 'new.app');

  await assert.rejects(prepare({ ...place, asset: { ...asset, digest: 'sha256:' + '0'.repeat(64) } }), link('wrong checksum'));
  await assert.rejects(prepare({ ...place, asset: { ...asset, digest: undefined } }), link('no checksum'));
  await assert.rejects(prepare({ ...place, v: '9.9.9', asset }), link('not the app we expected'));
  await assert.rejects(prepare({ ...place, app: path.join(tmp, 'nothing.app'), asset }), link('the app can not be replaced here'));
  await assert.rejects(prepare({ ...place, asset: { ...asset, browser_download_url: asset.browser_download_url + 'x' } }), (e) => !e.link);
  assert.ok(!fs.existsSync(next) && version() === '0.0.1');
  ok('a wrong download is refused, and nothing changes');

  await prepare({ ...place, asset });
  assert.equal(version(next), v);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f !== 'mount'), ['new.app']);
  assert.ok(!sh('mount').includes(dir));
  ok('the new version is ready');

  const busy = spawn('sleep', ['600']);
  install({ ...place, again: true, pid: busy.pid });
  await sleep(1500);
  assert.equal(version(), '0.0.1');
  ok('it waits until the app has closed');
  busy.kill();
  await until('the app is replaced', () => fs.existsSync(app) && version() === v);
  sh('codesign', '--verify', '--deep', '--strict', app);
  assert.ok(!sh('xattr', app).includes('com.apple.quarantine'));
  await until('and starts again', () => running().length > 0);
  for (const pid of running()) try { process.kill(pid, 'SIGKILL'); } catch {}
  await until('the old one is gone', () => !fs.existsSync(path.join(dir, 'old.app')));

  old();
  install({ ...place, again: false, pid: 999999 }); // there is nothing ready now
  await until('if it fails that is remembered', () => fs.existsSync(path.join(dir, 'failed')));
  assert.equal(version(), '0.0.1');
  await assert.rejects(prepare({ ...place, asset }), link('it failed before'));
  ok('the old app is still there, and the user gets the download');
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('All good.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
