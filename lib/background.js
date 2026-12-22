// The user's own chat background: a copy of the chosen picture in the app's data folder.
const fs = require('fs/promises');
const path = require('path');
const { tr } = require('./i18n');

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const NAME = /^background-\d+\.(png|jpe?g|gif|webp)$/;
const MAX = 25 * 1024 * 1024;

async function add(dir, file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!TYPES[ext]) throw new Error(tr('Choose a PNG, JPG, GIF or WebP picture.'));
  if ((await fs.stat(file)).size > MAX) throw new Error(tr('The picture is larger than 25 MB.'));
  const name = `background-${Date.now()}.${ext}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(file, path.join(dir, name));
  return name;
}

async function read(dir, name) {
  if (!NAME.test(name)) return null;
  return { type: TYPES[name.split('.').pop()], data: await fs.readFile(path.join(dir, name)) };
}

/** Remove our copies of pictures that are no longer used. */
async function clean(dir, keep) {
  for (const n of await fs.readdir(dir).catch(() => [])) if (NAME.test(n) && n !== keep) await fs.rm(path.join(dir, n), { force: true }).catch(() => {});
}

function normalize(bg) {
  const t = Number(bg?.transparency);
  const image = NAME.test(bg?.image) ? bg.image : '';
  const mode = ['ball', 'image', 'none'].includes(bg?.mode) ? bg.mode : 'ball';
  return { mode: mode === 'image' && !image ? 'ball' : mode, image, transparency: Number.isFinite(t) ? Math.max(0, Math.min(100, Math.round(t))) : 85 };
}

module.exports = { add, read, clean, normalize, EXTENSIONS: Object.keys(TYPES) };
