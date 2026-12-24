// How many tokens has Claude used on this computer? Claude Code writes the usage of every answer in its session files. Those
// disappear after a while, so we remember the total and only read what is new. Nothing else in those files is looked at.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DAY = 86400e3;
const KEEP = 60; // days that we remember which answers were counted: a session that is resumed copies the old ones
let running = null;

/** New text, and what Claude wrote. Not what it read again from its cache: that is the same text over and over. */
const used = (u) => ['input_tokens', 'output_tokens', 'cache_creation_input_tokens'].reduce((n, k) => n + (Number.isFinite(u[k]) && u[k] > 0 ? u[k] : 0), 0);

function load(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s.source && Number.isFinite(s.total) && s.files && s.ids) return s;
  } catch {}
  return { source: crypto.randomUUID(), total: 0, files: {}, ids: {} };
}

async function read(file, from, line) {
  let rest = Buffer.alloc(0);
  let done = from;
  for await (const chunk of fs.createReadStream(file, { start: from, highWaterMark: 1 << 19 })) {
    const buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const end = buf.lastIndexOf(10) + 1; // the last line may still be written
    for (const l of buf.toString('utf8', 0, end).split('\n')) if (l.includes('"usage"')) line(l);
    done += end;
    rest = buf.subarray(end);
  }
  return done;
}

async function run({ dir, file }) {
  const s = load(file);
  const today = Math.floor(Date.now() / DAY);
  const names = (await fs.promises.readdir(dir, { recursive: true }).catch(() => [])).filter((n) => n.endsWith('.jsonl'));
  const files = {};
  for (const name of names) {
    const full = path.join(dir, name);
    const from = s.files[name] || 0;
    try {
      const { size } = await fs.promises.stat(full);
      files[name] = size === from ? from : await read(full, size < from ? 0 : from, (l) => {
        let d;
        try { d = JSON.parse(l); } catch { return; }
        const m = d.type === 'assistant' && d.message;
        if (!m?.usage || typeof m.id !== 'string') return;
        const id = crypto.createHash('sha1').update(m.id).digest('base64').slice(0, 10);
        if (!Object.hasOwn(s.ids, id)) s.total += used(m.usage);
        s.ids[id] = today; // an answer is written in pieces, each with the same usage
      });
    } catch { if (from) files[name] = from; }
  }
  s.files = files;
  for (const [id, day] of Object.entries(s.ids)) if (day < today - KEEP) delete s.ids[id];
  await fs.promises.writeFile(file + '.new', JSON.stringify(s));
  await fs.promises.rename(file + '.new', file);
  return { source: s.source, tokens: s.total };
}
/** { source, tokens }. The first time takes a few seconds. */
const count = (options) => (running ||= run(options).finally(() => { running = null; }));

module.exports = { count };
