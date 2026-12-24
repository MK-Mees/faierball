// Updates on macOS. Electron's own updater only takes apps signed with an Apple certificate, which we don't have. So we do it
// ourselves: download the .dmg of the release, check it, and swap the app once it has closed.
// What can't be done safely throws an error with `link`: then the user gets the download instead.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 180e3 }, (err, out) => (err ? reject(err) : resolve(String(out).trim()))));
const no = (why) => Object.assign(new Error(why), { link: true });
const inside = (dir) => ({ dmg: path.join(dir, 'new.dmg'), mount: path.join(dir, 'mount'), next: path.join(dir, 'new.app'), old: path.join(dir, 'old.app'), failed: path.join(dir, 'failed') });
const plist = (app, key) => run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')]);

function newer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x.findIndex((n, j) => n !== y[j]);
  return i >= 0 && x[i] > y[i];
}

/** Can the app at this place be replaced, by renaming only? */
function replaceable(app, dir) {
  if (!app.endsWith('.app') || app.includes('/AppTranslocation/')) return false; // started from the download, or not from an app at all
  try {
    fs.accessSync(app, fs.constants.W_OK);
    fs.accessSync(path.dirname(app), fs.constants.W_OK);
    return fs.statSync(app).dev === fs.statSync(dir).dev;
  } catch { return false; }
}

async function download(asset, to) {
  const want = /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '')?.[1];
  if (!want) throw no('no checksum');
  const r = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(20 * 60e3) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const hash = crypto.createHash('sha256');
  const file = await fs.promises.open(to, 'w');
  try { for await (const chunk of r.body) { hash.update(chunk); await file.writeFile(chunk); } } finally { await file.close(); }
  if (hash.digest('hex') !== want) throw no('wrong checksum');
}

/** Get version `v` ready in `dir`, to replace the app at `app`. */
async function prepare({ app, dir, v, asset }) {
  const p = inside(dir);
  fs.mkdirSync(dir, { recursive: true });
  let failed = '';
  try { failed = fs.readFileSync(p.failed, 'utf8').trim(); } catch {}
  if (failed === v) throw no('it failed before');
  if (!replaceable(app, dir)) throw no('the app can not be replaced here');
  const clean = async () => {
    await run('/usr/bin/hdiutil', ['detach', p.mount, '-force']).catch(() => {}); // usually not mounted
    fs.rmSync(p.dmg, { force: true });
  };
  await clean();
  for (const x of [p.next, p.old]) fs.rmSync(x, { recursive: true, force: true });
  try {
    await download(asset, p.dmg);
    await run('/usr/bin/hdiutil', ['attach', p.dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', p.mount]);
    await run('/usr/bin/ditto', [path.join(p.mount, 'fAIerball.app'), p.next]);
    let good = false;
    try {
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', p.next]); // complete and undamaged
      good = (await plist(p.next, 'CFBundleShortVersionString')) === v && (await plist(p.next, 'CFBundleIdentifier')) === (await plist(app, 'CFBundleIdentifier'));
    } catch {}
    if (!good) throw no('not the app we expected');
  } catch (e) {
    fs.rmSync(p.next, { recursive: true, force: true });
    throw e;
  } finally { await clean(); }
}

// Waits until the app has closed. Both moves are renames on the same disk; if the second fails, the old app goes back.
const SWAP = `
pid=$1 app=$2 new=$3 old=$4 failed=$5 v=$6 again=$7
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1)); [ $i -gt 300 ] && exit 1
  sleep 0.2
done
if [ -d "$new" ] && mv "$app" "$old" && mv "$new" "$app"; then
  rm -rf "$old" "$failed"
else
  [ ! -e "$app" ] && [ -e "$old" ] && mv "$old" "$app"
  echo "$v" > "$failed"
fi
[ "$again" = 1 ] && open "$app"
exit 0
`;
/** Swap the app after process `pid` has ended, and start it again if `again`. */
function install({ app, dir, v, again, pid = process.pid }) {
  const p = inside(dir);
  spawn('/bin/sh', ['-c', SWAP, 'sh', String(pid), app, p.next, p.old, p.failed, v, again ? '1' : '0'], { detached: true, stdio: 'ignore', cwd: '/' }).unref();
}

module.exports = { newer, prepare, install };
