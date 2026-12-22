// node-pty ships its macOS helper without the executable bit; without it no terminal starts. Runs after `npm install`.
const fs = require('fs');
const path = require('path');

for (const arch of ['darwin-arm64', 'darwin-x64']) {
  const helper = path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds', arch, 'spawn-helper');
  if (process.platform === 'darwin' && fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
}
