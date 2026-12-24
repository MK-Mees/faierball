// Publish a new fAIerball version to GitHub Releases. Installed apps pick it up automatically.
//
//   npm run release            → 1.0.0 → 1.0.1 (patch)
//   npm run release minor      → 1.0.0 → 1.1.0
//   npm run release major      → 1.0.0 → 2.0.0
//   npm run release current    → publish the version that is in package.json now (no bump)
//
// Needs: a clean git tree and `gh auth login`.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const bump = process.argv[2] || 'patch';
const root = path.join(__dirname, '..');
const sh = (cmd, opts = {}) => execSync(cmd, { stdio: 'inherit', cwd: root, ...opts });
const out = (cmd) => execSync(cmd, { encoding: 'utf8', cwd: root }).trim();
const version = () => JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

if (!['patch', 'minor', 'major', 'current'].includes(bump)) {
  console.error(`Onbekende optie "${bump}". Gebruik patch, minor, major of current.`);
  process.exit(1);
}
if (out('git status --porcelain')) {
  console.error('✗ Je hebt nog niet-gecommitte wijzigingen. Commit die eerst (git status).');
  process.exit(1);
}

let token;
try { token = out('gh auth token'); } catch {
  console.error('✗ Niet ingelogd bij GitHub. Voer eerst `gh auth login` uit.');
  process.exit(1);
}

if (bump === 'current') {
  const tag = 'v' + version();
  if (!out(`git tag --list ${tag}`)) sh(`git tag -a ${tag} -m "Release ${tag}"`);
} else {
  sh(`npm version ${bump} -m "Release v%s"`); // bumps package.json, commits and tags vX.Y.Z
}

const v = version();
console.log(`\n🔥 fAIerball v${v} bouwen en publiceren…\n`);
sh('git push');
sh(`git push origin v${v}`); // the GitHub release needs the tag to exist remotely
// Build locally, then upload with the gh CLI (more reliable for the ~125 MB installer than electron-builder's uploader).
for (const f of fs.existsSync(path.join(root, 'dist')) ? fs.readdirSync(path.join(root, 'dist')) : []) {
  if (/^fAIerball-Setup-.*\.(exe|blockmap)$|^latest\.yml$/.test(f)) fs.rmSync(path.join(root, 'dist', f));
}
sh('npx electron-builder --win nsis --x64 --publish never');
const files = [`fAIerball-Setup-${v}.exe`, `fAIerball-Setup-${v}.exe.blockmap`, 'latest.yml'].map((f) => `"dist/${f}"`).join(' ');
const env = { ...process.env, GH_TOKEN: token };
let exists = true;
try { out(`gh release view v${v} -R MK-Mees/faierball --json tagName`); } catch { exists = false; }
if (exists) sh(`gh release upload v${v} ${files} --clobber -R MK-Mees/faierball`, { env });
else sh(`gh release create v${v} ${files} --title "fAIerball ${v}" --generate-notes -R MK-Mees/faierball`, { env });
console.log(`\n✓ v${v} staat online: https://github.com/MK-Mees/faierball/releases/tag/v${v}`);
console.log('  De versie voor Intel-Macs wordt nu door GitHub Actions gebouwd en komt er vanzelf bij: https://github.com/MK-Mees/faierball/actions');
console.log(`  Die voor Apple Silicon bouw je zelf, op een Mac met een M-chip:

    git fetch --tags && git switch --detach v${v} && npm ci && npm run dist:mac -- --arm64
    node scripts/test-mac-update.js dist/mac-arm64/fAIerball.app dist/fAIerball-${v}-arm64.dmg
    gh release upload v${v} dist/fAIerball-${v}-arm64.dmg
`);
console.log('  Geïnstalleerde apps werken zichzelf bij bij de volgende start.');
