// Tests watching along with someone's Claude: npm run test:watch
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { watch, report } = require('../lib/watch');
const { fakeServer, client } = require('./fake-friends');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'faierball watch '));
const ok = (what) => console.log('✓ ' + what);
const until = async (what, check, ms = 5000) => { for (const t = Date.now(); !(await check());) { if (Date.now() - t > ms) throw new Error('Not in time: ' + what); await new Promise((r) => setTimeout(r, 20)); } };
const dir = path.join(tmp, 'shop');
fs.mkdirSync(dir);
const pre = (tool_name, tool_input, more = {}) => ({ hook_event_name: 'PreToolUse', tool_use_id: 'toolu_1', tool_name, tool_input, ...more });

{
  const edit = (file, a, b) => report(pre('Edit', { file_path: path.join(dir, file), old_string: a, new_string: b }), dir)[0];
  assert.deepEqual(edit('app/User.php', 'a\nb\nc', 'a\nB\nc'), { k: 'edit', id: 'toolu_1', file: 'app/User.php', lines: [' a', '-b', '+B'] });
  for (const f of ['.env', '../other/x.php', 'keys/server.pem']) { const x = edit(f, 'GEHEIM', 'GEHEIM2'); assert(x.hidden && !JSON.stringify(x).includes('GEHEIM'), f); }
  assert(!JSON.stringify(edit('../other/x.php', 'a', 'b')).includes('other'));
  assert(!JSON.stringify([edit('a.php', '', "$token = 'geheim12345';"), report(pre('Bash', { command: 'curl -H ghp_' + 'a1B2'.repeat(9) }), dir)]).match(/geheim12345|ghp_/));
  assert.deepEqual(report({ hook_event_name: 'PostToolUse', tool_use_id: 'toolu_1', tool_response: { stdout: 'UITVOER' } }, dir), [{ k: 'ok', id: 'toolu_1' }]);
  assert.deepEqual(report({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>x' }, dir), []);
  ok('no secrets, no output of commands, nothing outside the project');
}

(async () => {
  const s = fakeServer();
  s.live = true;
  s.friendships.push({ id: 'L1', from: 'Ann', to: 'Kim', ok: true }, { id: 'L2', from: 'Ann', to: 'Bob', ok: true });
  const [ann, kim, bob] = ['Ann', 'Kim', 'Bob'].map((u) => client(s, u, fs.mkdtempSync(path.join(tmp, u))));
  for (const c of [ann, kim, bob]) c.start();
  await until('everyone is there', () => s.devices.length === 3 && s.sockets.filter((x) => x.channel).length === 3);
  await Promise.all([ann, kim, bob].map((c) => c.sync()));
  const T = (await ann.do('teamCreate', { name: 'Frituur', repo: 'Acme/shop' })).id;
  for (const [c, f] of [[kim, 'L1'], [bob, 'L2']]) { assert((await ann.do('teamInvite', { id: T, friend: f })).ok); await c.sync(); assert((await c.do('teamAccept', { id: T })).ok); }
  await until('everyone has the key', async () => { await Promise.all([ann, kim, bob].map((c) => c.sync())); return [ann, kim, bob].every((c) => c.state.teams[0]?.members.every((m) => m.joined) && !c.state.teams[0].locked); });
  const side = (c) => {
    const x = { items: [], ends: [], asks: [], st: { watchers: [], watching: [] } };
    x.w = watch({ send: (d) => c.friends.whisper(d), teams: () => c.friends.actions.state().teams, dirOf: (r) => (r.toLowerCase() === 'acme/shop' ? dir : null), onChange: (st) => { x.st = st; }, onItems: (sid, items) => x.items.push(...items), onEnd: (e) => x.ends.push(e.why), onAsk: (a) => x.asks.push(a) });
    c.onLive = (m) => x.w.hear(m);
    return x;
  };
  const [a, k, b] = [ann, kim, bob].map(side);
  await kim.do('teamStatus', { id: T, projects: [{ repo: 'Acme/shop', branch: 'main', files: [], claude: 'busy', watch: true }] });
  await until('Ann sees that Kim can be asked', () => ann.state.teams[0].work[0]?.watch);
  const work = ann.state.teams[0].work[0];
  const ask = () => a.w.ask({ team: T, member: work.member, key: work.key, username: 'Kim', repo: 'Acme/shop' });
  const script = path.join(tmp, 'talk.jsonl');
  const say = (text, more = {}) => fs.appendFileSync(script, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] }, ...more }) + '\n');
  say('OUD GESPREK');
  const happens = (e) => k.w.event(dir, { transcript_path: script, ...e });

  // no
  assert((await ask()).ok);
  await until('Kim is asked', () => k.asks.length === 1);
  assert.equal(k.asks[0].username, 'Ann');
  happens({ hook_event_name: 'UserPromptSubmit', prompt: 'VOOR HET JA' });
  await k.w.answer({ sid: k.asks[0].sid, yes: false });
  await until('Ann hears no', () => a.ends.join() === 'no');
  assert.deepEqual([a.items, k.st.watchers], [[], []]);
  ok('nothing is seen without a yes');

  // yes
  await ask();
  await until('Kim is asked again', () => k.asks.length === 2);
  await k.w.answer({ sid: k.asks[1].sid, yes: true });
  await until('Ann watches', () => a.st.watching[0]?.state === 'on');
  assert(k.st.watchers[0].on && k.st.watchers[0].username === 'Ann');
  happens({ hook_event_name: 'UserPromptSubmit', prompt: 'Maak de knop groen' });
  await new Promise((r) => setTimeout(r, 50));
  say('Ik kijk even.');
  say('VAN EEN AGENT', { isSidechain: true });
  happens(pre('Edit', { file_path: path.join(dir, 'knop.css'), old_string: 'color: red', new_string: 'color: green' }));
  happens({ hook_event_name: 'PostToolUse', tool_use_id: 'toolu_1' });
  k.w.event(path.join(tmp, 'other'), { hook_event_name: 'UserPromptSubmit', prompt: 'ANDER PROJECT' });
  happens({ hook_event_name: 'Stop', last_assistant_message: 'Klaar!' });
  await until('Ann sees it', () => a.items.at(-1)?.k === 'done');
  assert.deepEqual(a.items, [{ k: 'you', text: 'Maak de knop groen' }, { k: 'say', text: 'Ik kijk even.' }, { k: 'edit', id: 'toolu_1', file: 'knop.css', lines: ['-color: red', '+color: green'] }, { k: 'ok', id: 'toolu_1' }, { k: 'say', text: 'Klaar!' }, { k: 'done' }]);
  assert.equal(b.items.length + b.asks.length, 0);
  assert(!s.lives.some((x) => /knop|groen|Acme/.test(Buffer.from(x, 'base64').toString('latin1'))));
  ok('from the yes on you see what happens, in this project only, and the server can not read it');

  // a lot at once
  a.items.length = 0;
  happens(pre('Write', { file_path: path.join(dir, 'groot.txt'), content: '"é\\"'.repeat(60).concat('\n').repeat(500) }));
  for (let i = 0; i < 40; i++) happens(pre('Bash', { command: `echo ${i} ` + '"ü"'.repeat(150) }));
  await until('all of it arrives', () => a.items.filter((x) => x.k === 'run').length === 40, 25000);
  assert(a.items[0].lines.length > 3 && a.items[0].more > 400 && !a.items.some((x) => x.k === 'gap'));
  assert(s.lives.every((x) => x.length <= 8000));
  ok('a lot at once fits, in the right order');

  // someone else can't get in between, and stopping stops
  const sid = a.st.watching[0].sid;
  const kimInBob = bob.state.teams[0].members.find((m) => m.username === 'Kim').id;
  const annInBob = bob.state.teams[0].members.find((m) => m.username === 'Ann').id;
  a.items.length = 0;
  await bob.friends.whisper({ team: T, member: annInBob, key: s.devices.find((x) => x.user === 'Ann').key, data: { sid, t: 'feed', n: 9999, items: [{ k: 'say', text: 'NEP' }] } });
  await bob.friends.whisper({ team: T, member: kimInBob, key: work.key, data: { sid, t: 'end' } });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual([a.items, k.st.watchers.length], [[], 1]);
  k.w.stop({ sid });
  happens({ hook_event_name: 'UserPromptSubmit', prompt: 'NA HET STOPPEN' });
  await until('Ann hears that it stopped', () => a.ends.at(-1) === 'ended');
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(a.items, []);
  ok('nobody else can join in, and after stopping nothing goes out');

  // out of the project
  await ask();
  await until('Kim is asked a third time', () => k.asks.length === 3);
  await k.w.answer({ sid: k.asks[2].sid, yes: true });
  await until('Ann watches again', () => a.st.watching[0]?.state === 'on');
  assert((await ann.do('teamUnshare', { id: T, repo: 'Acme/shop' })).ok);
  await until('Kim knows', async () => { await kim.sync(); return !kim.state.teams[0].projects.length; });
  k.w.check();
  assert.deepEqual(k.st.watchers, []);
  a.w.check();
  assert.deepEqual(a.st.watching, []);
  assert.equal((await ask()).ok, false);
  for (const x of [a, k, b]) x.w.close();
  ok('it stops when the project is no longer shared');
  console.log('All good.');
  process.exit(0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
