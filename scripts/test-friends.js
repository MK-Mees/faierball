// Tests the encryption and the conversations, without a window: npm run test:friends
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hpke = require('../lib/hpke');
const v = require('./hpke-vector.json'); // from https://github.com/cfrg/draft-irtf-cfrg-hpke (RFC 9180): auth mode, X25519, SHA-256, AES-256-GCM
const { fakeServer, client } = require('./fake-friends');

const hex = (k) => Buffer.from(v[k], 'hex');
const pair = (d, x) => hpke.fromJwk({ kty: 'OKP', crv: 'X25519', d: hex(d).toString('base64url'), x: hex(x).toString('base64url') });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'faierball friends '));
let n = 0;
const dir = () => { const d = path.join(tmp, String(++n)); fs.mkdirSync(d); return d; };
const ok = (what) => console.log('✓ ' + what);

(async () => {
  // the encryption
  const [S, R] = [pair('skSm', 'pkSm'), pair('skRm', 'pkRm')];
  const sealed = hpke.seal(S, R.pub, hex('info'), hex('aad'), hex('pt'), pair('skEm', 'pkEm'));
  assert.equal(sealed.toString('hex'), v.enc + v.ct);
  assert.deepEqual(hpke.open(R, S.pub, hex('info'), hex('aad'), sealed), hex('pt'));
  ok('same result as the official test vector');
  const E = hpke.fromJwk(hpke.newJwk());
  const bad = (to, from, aad, data) => assert.throws(() => hpke.open(to, from, hex('info'), aad, data));
  for (let i = 0; i < sealed.length; i++) { const c = Buffer.from(sealed); c[i] ^= 1; bad(R, S.pub, hex('aad'), c); }
  bad(E, S.pub, hex('aad'), sealed);
  bad(R, E.pub, hex('aad'), sealed);
  bad(R, S.pub, Buffer.from('other chat'), sealed);
  bad(R, S.pub, hex('aad'), sealed.subarray(0, 40));
  assert.throws(() => hpke.seal(S, Buffer.alloc(32), hex('info'), hex('aad'), hex('pt')));
  assert.notDeepEqual(hpke.seal(S, R.pub, hex('info'), hex('aad'), hex('pt')), hpke.seal(S, R.pub, hex('info'), hex('aad'), hex('pt')));
  ok('changed, misdirected and forged messages are refused');

  // two people, three computers
  const s = fakeServer();
  const [ann, mac, bob] = [client(s, 'Ann', dir()), client(s, 'Ann', dir()), client(s, 'Bob', dir())];
  for (const c of [ann, bob]) { c.start(); await wait(20); }
  assert.equal((await ann.do('add', { username: 'nobody' })).errors.username, 'Niemand heet zo');
  assert((await ann.do('add', { username: 'Bob' })).ok);
  await bob.sync();
  const id = bob.state.people[0].id;
  assert.equal(bob.state.people[0].status, 'incoming');
  await bob.do('accept', { id });
  await ann.sync();
  assert.deepEqual([ann.state.people[0].online, Math.abs(ann.state.people[0].seen - Date.now()) < 5000], [true, true]);
  s.last.Bob = Date.now() - 3600e3;
  await ann.sync();
  assert.deepEqual([ann.state.people[0].online, ann.state.people[0].seen], [false, s.last.Bob]);
  await bob.sync();
  await ann.sync();
  assert.deepEqual([ann.came, bob.came], [['Bob'], []]);
  s.last.Bob = Date.now() - 120e3; // just a restart
  await ann.sync();
  assert.equal(ann.state.people[0].online, false);
  await bob.sync();
  await ann.sync();
  assert.equal(ann.state.people[0].online, true);
  assert.deepEqual(ann.came, ['Bob']);
  ok('you hear it when a friend comes online, but not after a short break');
  ann.offline = true;
  await ann.sync();
  assert.equal(ann.state.people[0].online, false); // without a connection we don't know
  ann.offline = false;
  await ann.sync();
  ok('you see whether a friend is online, or when they last were');
  const secret = 'Frikandel speciaal 🍟 om 12:30?';
  assert(ann.do('send', { id, text: secret }));
  ann.do('send', { id, text: 'x' });
  await wait(30);
  await bob.sync();
  assert.deepEqual(bob.chat(id), ['<' + secret, '<x']);
  assert.deepEqual([bob.news, bob.state.people[0].unread, s.mail.filter((m) => m.v !== 2).length], [['Ann'], 2, 0]);
  bob.do('watch', { id, focused: true });
  assert.equal(bob.state.people[0].unread, 0);
  bob.do('watch', { id: null, focused: false });
  assert.equal(s.seen[0].body.length, s.seen[1].body.length); // padded
  await wait(30); // the receipt
  assert(!JSON.stringify(s).includes('Frikandel') && !s.seen.some((m) => Buffer.from(m.body, 'base64').includes('Frikandel')));
  ok('a message arrives, and the server never has the text');
  await ann.sync();
  const code = ann.do('thread', { id }).code;
  assert.match(code, /^(\d{5} ){5}\d{5}$/);
  assert.equal(code, bob.do('thread', { id }).code);
  ok('both see the same safety code');

  // profiles
  s.profiles.Bob = { bio: 'hoi', photo: 'v1', face: Buffer.from('RIFF\0\0\0\0WEBPVP8 ').toString('base64') };
  await ann.sync();
  assert.equal(ann.state.people[0].photo, 'v1');
  assert.equal((await ann.do('face', { id })).type, 'image/webp');
  assert.equal((await ann.do('profile', { id })).bio, 'hoi');
  s.profiles.Bob.face = Buffer.from('<svg/>').toString('base64');
  assert.equal(await ann.do('face', { id }), null);
  assert.equal(await bob.do('profile', { id }), null);
  ok('the profile of a friend');

  // the open connection
  {
    const f = fakeServer();
    f.live = true;
    const [kim, sam] = [client(f, 'Kim', dir()), client(f, 'Sam', dir())];
    for (const c of [kim, sam]) c.start();
    f.friendships.push({ id: 'L1', from: 'Kim', to: 'Sam', ok: true });
    await wait(150);
    assert.equal(f.sockets.length, 2);
    await kim.sync();
    await sam.sync();
    await wait(1600); // news is fetched at most every 1.5 seconds
    const began = Date.now();
    kim.do('send', { id: 'L1', text: 'meteen' });
    while (!sam.chat('L1').includes('<meteen') && Date.now() - began < 3000) await wait(10);
    assert.deepEqual(sam.chat('L1'), ['<meteen']);
    assert(Date.now() - began < 500, 'slow: ' + (Date.now() - began));
    ok('with an open connection a message arrives right away');
    const before = f.syncs;
    for (let i = 0; i < 30; i++) f.sockets.forEach((x) => x.say('news'));
    await wait(1800);
    assert(f.syncs - before <= 6, 'asked ' + (f.syncs - before) + ' times');
    ok('and a lot of news is fetched in one go');
    // typing
    const typing = () => sam.state.people[0].typing;
    for (let i = 0; i < 20; i++) kim.do('typing', { id: 'L1' });
    await wait(50);
    assert.deepEqual([typing(), f.typed], [true, 1]);
    kim.do('send', { id: 'L1', text: 'klaar' });
    while (!sam.chat('L1').includes('<klaar')) await wait(10);
    assert.equal(typing(), false);
    f.sockets.forEach((x) => x.say('typing', { friend: 'L1' })); // came later than the message it was about
    assert.equal(typing(), false);
    await wait(1100);
    f.sockets.forEach((x) => x.say('typing', { friend: 'nobody' }));
    assert.equal(typing(), false);
    kim.do('typing', { id: 'L1' });
    await wait(50);
    assert.equal(typing(), true);
    await wait(6100);
    assert.equal(typing(), false);
    kim.do('receipts', { id: 'L1', on: false });
    kim.do('typing', { id: 'L1' });
    await wait(50);
    assert.deepEqual([typing(), f.typed], [false, 2]);
    ok('you see that a friend is typing, until the message is there or they stop');
    const old = f.sockets.find((x) => x.channel.includes('Sam'));
    old.lost();
    await wait(200);
    assert.equal(f.sockets.length, 2);
    assert(f.sockets.every((x) => x !== old && x.channel));
    ok('a lost connection comes back');
    f.live = false;
    await kim.sync();
    await sam.sync();
    await wait(50);
    assert.equal(f.sockets.length, 0);
    kim.do('send', { id: 'L1', text: 'zonder' });
    await wait(50);
    await sam.sync();
    assert(sam.chat('L1').includes('<zonder'));
    ok('without it everything still works');
    const { live } = require('../lib/live');
    for (const url of ['ws://example.com:80', 'https://example.com', 'nonsense']) live({ Socket: class { constructor() { throw new Error('connected to ' + url); } }, wait: () => { throw new Error('tried ' + url); } }).use({ url, key: 'k', channel: 'c' });
    ok('only a secure address is used');
  }

  // tokens
  const { count } = require('../lib/tokens');
  const logs = dir();
  const answer = (mid, out) => JSON.stringify({ type: 'assistant', message: { id: mid, usage: { input_tokens: 1, output_tokens: out, cache_creation_input_tokens: 10, cache_read_input_tokens: 1e6 } } }) + '\n';
  const total = async () => (await count({ dir: logs, file: path.join(tmp, 'tokens.json') })).tokens;
  assert.equal(await count({ dir: path.join(logs, 'nothing'), file: path.join(tmp, 'none.json') }).then((x) => x.tokens), 0);
  fs.mkdirSync(path.join(logs, 'p', 'sub'), { recursive: true });
  const [one, two] = [path.join(logs, 'p', 'a.jsonl'), path.join(logs, 'p', 'sub', 'b.jsonl')];
  fs.writeFileSync(one, answer('m1', 100) + answer('m1', 100) + 'broken "usage"\n' + JSON.stringify({ type: 'user', text: '"usage"' }) + '\n' + answer('m2', 200).slice(0, 30));
  assert.equal(await total(), 111); // m2 is still being written
  fs.appendFileSync(one, answer('m2', 200).slice(30));
  fs.writeFileSync(two, answer('m1', 100) + answer('m3', 300)); // resumed: m1 was copied
  assert.equal(await total(), 111 + 211 + 311);
  assert.equal(await total(), 633);
  fs.rmSync(one);
  assert.equal(await total(), 633);
  ok('tokens are counted once, and stay counted');

  // receipts
  const ticks = (c) => c.do('thread', { id }).items.filter((x) => x.mine).map((x) => x.tick || 0);
  assert.deepEqual(ticks(ann), [2, 2]);
  ann.do('send', { id, text: 'y' });
  await wait(30);
  assert.deepEqual(ticks(ann), [2, 2, 0]);
  await bob.sync();
  await ann.sync();
  assert.deepEqual(ticks(ann), [2, 2, 1]);
  bob.do('receipts', { id, on: false });
  bob.do('watch', { id, focused: true });
  await wait(30);
  bob.do('watch', { id: null, focused: false });
  await ann.sync();
  assert.deepEqual([ticks(ann), bob.state.people[0].unread, bob.do('thread', { id }).receipts], [[2, 2, 1], 0, false]);
  bob.do('receipts', { id, on: true });
  ok('you see when a message has arrived and is read, unless your friend turned that off');

  // photos
  const webp = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.from('zonsondergang'.repeat(1000))]);
  assert(!ann.do('send', { id, text: '', photo: { bytes: Buffer.from('<svg/>'), w: 1, h: 1 } }));
  assert(!ann.do('send', { id, text: '', photo: { bytes: Buffer.concat([webp, Buffer.alloc(700e3)]), w: 1, h: 1 } }));
  assert(ann.do('send', { id, text: 'kijk', photo: { bytes: new Uint8Array(webp), w: 800, h: 600 } }));
  await wait(40);
  assert.equal(Object.keys(s.photos).length, 1);
  assert(!Object.values(s.photos).some((x) => Buffer.from(x, 'base64').includes('zonsondergang')));
  const real = s.handle;
  s.handle = (who, method, url, d) => (url.startsWith('/photos/') ? [500, {}] : real(who, method, url, d));
  await bob.sync();
  assert.notEqual(bob.chat(id).at(-1), '<[photo] kijk'); // the server keeps it until the photo is here too
  s.handle = real;
  await bob.sync();
  assert.equal(bob.chat(id).at(-1), '<[photo] kijk');
  const pic = bob.do('thread', { id }).items.at(-1);
  assert.deepEqual(pic.photo, { w: 800, h: 600, gone: false });
  assert.deepEqual(bob.do('photo', { id, message: pic.id }), { type: 'image/webp', bytes: webp });
  assert.deepEqual(ann.do('photo', { id, message: ann.do('thread', { id }).items.at(-1).id }).bytes, webp);
  assert.equal(Object.keys(s.photos).length, 0);
  const onDisk = (c) => fs.readdirSync(c.dir).filter((f) => f.startsWith('photos-')).flatMap((f) => fs.readdirSync(path.join(c.dir, f)).map((x) => path.join(c.dir, f, x)));
  assert.equal(onDisk(bob).length, 1);
  assert(!fs.readFileSync(onDisk(bob)[0]).includes('zonsondergang'));
  assert(ann.do('send', { id, text: '', photo: { bytes: webp, w: 8, h: 6 } }));
  await wait(40);
  for (const k of Object.keys(s.photos)) s.photos[k] = Buffer.from('changed by the server, or damaged').toString('base64');
  await bob.sync();
  assert.equal(bob.do('thread', { id }).items.at(-1).photo.gone, true);
  ok('photos with a caption arrive, encrypted on the server and on disk');

  mac.start();
  await wait(30);
  ann.do('send', { id, text: 'from ann' }); // she doesn't know about the new device yet: 409, look again, send
  await wait(60);
  assert.deepEqual(ann.chat(id).at(-1), '>from ann');
  assert(ann.state.ownNote);
  await Promise.all([mac.sync(), bob.sync()]);
  assert.deepEqual(mac.chat(id), ['>from ann']);
  assert.deepEqual(bob.chat(id).slice(-2).sort(), ['<from ann', '[device]']);
  mac.do('send', { id, text: 'from mac' });
  await wait(40);
  await Promise.all([ann.sync(), bob.sync()]);
  assert.equal(ann.chat(id).at(-1), '>from mac');
  assert.equal(bob.chat(id).at(-1), '<from mac');
  assert.notEqual(bob.do('thread', { id }).code, code);
  assert.equal(bob.do('thread', { id }).code, ann.do('thread', { id }).code);
  ok('a second computer joins in, and everybody hears about it');

  // a server that cheats
  const before = bob.chat(id).length;
  const last = s.seen.filter((m) => m.to === s.devices.find((x) => x.user === 'Bob').key).at(-1);
  s.mail.push({ ...last, id: 9001 });
  await bob.sync();
  assert.equal(bob.chat(id).length, before);
  s.mail.push({ ...last, id: 9002, user: 'Bob' }); // "you wrote this yourself"
  s.mail.push({ ...last, id: 9003, key: s.devices.find((x) => x.user === 'Bob').key });
  s.mail.push({ ...last, id: 9004, body: 'AAAA' });
  await bob.sync();
  assert.deepEqual(bob.chat(id).slice(before), ['[unreadable]', '[unreadable]', '[unreadable]']);
  const friendship = s.friendships[0];
  s.devices.push({ user: 'Bob', session: 'fake', key: hpke.fromJwk(hpke.newJwk()).pub.toString('base64') });
  await ann.sync();
  s.devices.pop();
  await bob.sync();
  assert.equal(ann.chat(id).at(-1), '[device]');
  assert.notEqual(ann.do('thread', { id }).code, bob.do('thread', { id }).code);
  await ann.sync();
  ok('replayed, swapped and slipped-in messages and devices are noticed');

  ann.offline = true;
  await ann.sync();
  ann.do('send', { id, text: 'later' });
  await wait(30);
  assert.equal(ann.chat(id).at(-1), '>later failed');
  ann.offline = false;
  ann.do('retry', { id, message: ann.do('thread', { id }).items.at(-1).id });
  await wait(60);
  assert.equal(ann.chat(id).at(-1), '>later');
  await bob.sync();
  assert.equal(bob.chat(id).at(-1), '<later');
  ok('without a connection a message waits for "try again"');

  const again = client(s, 'Bob', bob.dir);
  again.session = bob.session;
  again.start();
  assert.deepEqual(again.chat(id), bob.chat(id));
  ok('conversations are still there after a restart');
  await wait(40);
  const broken = client(s, 'Ann', dir());
  broken.start();
  await wait(40);
  const saved = path.join(broken.dir, fs.readdirSync(broken.dir)[0]);
  fs.writeFileSync(saved, 'garbage');
  const fresh = client(s, 'Ann', broken.dir);
  fresh.start();
  await wait(40);
  assert.equal(fs.readFileSync(saved + '.unreadable', 'utf8'), 'garbage');
  ok('a file that can\'t be read is put aside, not overwritten');
  s.devices = s.devices.filter((x) => x.user !== 'Bob' && x.session !== broken.session && x.session !== fresh.session);
  await ann.sync();
  ann.do('send', { id, text: 'anyone?' });
  await wait(60);
  assert.equal(ann.do('thread', { id }).items.at(-1).error, 'away');
  ok('a friend who is logged out can\'t receive, and you hear that');
  friendship.ok = true;
  await ann.do('remove', { id });
  assert.equal(ann.do('thread', { id }), null);
  assert.equal(onDisk(ann).length, 0);
  assert(!fs.readFileSync(path.join(ann.dir, fs.readdirSync(ann.dir)[0]), 'utf8').includes(Buffer.from('from ann').toString('base64').slice(0, 8)));
  await again.sync();
  assert.equal(again.state.people[0].status, 'gone');
  ok('no longer friends: gone here, still readable for the other');

  // teams: Ann (with a laptop), Kim and Bas
  const w = fakeServer();
  const [ann1, kim, bas] = ['Ann', 'Kim', 'Bas'].map((u) => client(w, u, dir()));
  for (const c of [ann1, kim, bas]) { c.start(); await wait(20); }
  for (const c of [kim, bas]) {
    await ann1.do('add', { username: c.user });
    await c.sync();
    await c.do('accept', { id: c.state.people[0].id });
  }
  await ann1.sync();
  const friendOf = (name) => ann1.state.people.find((p) => p.username === name).id;
  const team = (c) => c.state.teams[0];
  const T = (await ann1.do('teamCreate', { name: '  Geheim team ' })).id;
  assert((await ann1.do('teamShare', { id: T, repo: 'Acme/webshop' })).ok);
  assert.equal((await ann1.do('teamShare', { id: T, repo: '../x' })).reason, 'invalid');
  assert((await ann1.do('teamInvite', { id: T, friend: friendOf('Kim') })).ok);
  assert.equal((await ann1.do('teamInvite', { id: T, friend: friendOf('Kim') })).errors.form, 'Zit er al in');
  await kim.sync();
  await kim.sync();
  assert.deepEqual([kim.invited, team(kim).joined, team(kim).name], [['Geheim team'], false, 'Geheim team']);
  assert((await kim.do('teamAccept', { id: T })).ok);
  assert.deepEqual([team(kim).joined, team(kim).projects, team(kim).members.length], [true, ['Acme/webshop'], 2]);
  ok('a team: make it, share a project, invite and join');

  // both change the list at the same time
  const [x, y] = await Promise.all([ann1.do('teamShare', { id: T, repo: 'Acme/api' }), kim.do('teamShare', { id: T, repo: 'Acme/docs' })]);
  assert(x.ok && y.ok);
  await ann1.sync();
  assert.deepEqual([...team(ann1).projects].sort(), ['Acme/api', 'Acme/docs', 'Acme/webshop']);
  await kim.do('teamUnshare', { id: T, repo: 'acme/DOCS' });
  await kim.do('teamRename', { id: T, name: 'Nieuw' });
  await ann1.sync();
  assert.deepEqual([team(ann1).name, team(ann1).projects.length], ['Nieuw', 2]);
  assert(!JSON.stringify(w.seen).match(/Geheim|webshop|Nieuw/) && !JSON.stringify(w.teams).includes('Acme'));
  ok('two changes at the same time are both kept, and the server can read nothing');

  const laptop = client(w, 'Ann', dir());
  laptop.start();
  await wait(30);
  assert.equal(team(laptop).locked, true);
  await kim.sync(); // the first one whose app is open
  await laptop.sync();
  assert.deepEqual([team(laptop).locked, team(laptop).name, team(kim).fresh], [false, 'Nieuw', ['Ann']]);
  kim.do('teamSeen', { id: T });
  assert.deepEqual(team(kim).fresh, []);
  // a key that can't be used is given back, and comes again from someone else
  const third = client(w, 'Ann', dir());
  third.start();
  await wait(30);
  const its = w.devices.at(-1).key;
  w.teams[0].keys[its] = { from: w.devices[1].key, body: 'AAAA' };
  await third.sync();
  assert.equal(w.teams[0].keys[its], undefined);
  await laptop.sync();
  await third.sync();
  assert.equal(team(third).name, 'Nieuw');
  ok('a new computer gets the key from someone in the team');

  // what everybody is working on
  const work = { repo: 'Acme/webshop', branch: 'login', issue: 7, title: 'Inloggen', files: ['app/Login.php'], claude: 'busy', answers: true, watch: true };
  await kim.do('teamStatus', { id: T, projects: [work, { ...work, repo: 'Kim/prive' }] });
  await ann1.sync();
  assert.deepEqual(team(ann1).work, [{ ...work, key: w.devices.find((x) => x.user === 'Kim').key, member: team(ann1).members[1].id, username: 'Kim', icon: 'robot', me: false }]);
  assert.deepEqual(team(kim).work, []);
  assert(!JSON.stringify([w.teams, w.seen]).match(/Login|Inloggen|prive/));
  const n1 = w.told;
  await kim.do('teamStatus', { id: T, projects: [work] });
  assert.equal(w.told, n1); // nothing new
  const [kimKey, annKey] = [w.devices[1].key, w.devices[0].key];
  w.teams[0].status[annKey] = w.teams[0].status[kimKey]; // passed off as Ann's
  await kim.sync();
  assert.deepEqual(team(kim).work, []);
  delete w.teams[0].status[annKey];
  ann1.offline = true;
  await ann1.sync();
  assert.deepEqual(team(ann1).work, []);
  ann1.offline = false;
  await kim.do('teamStatus', { id: T, projects: [] });
  await ann1.sync();
  assert.deepEqual([team(ann1).work, w.teams[0].status], [[], {}]);
  await kim.do('teamStatus', { id: T, projects: [work] });
  ok('you see what the others are working on, and the server does not');

  // talking about a project
  const kimIn = team(ann1).members.find((m) => m.username === 'Kim').id;
  const q = await ann1.do('teamSay', { id: T, repo: 'acme/webshop', kind: 'ask', to: kimIn, text: 'Welke velden?', claude: true });
  assert(q.ok);
  await kim.sync();
  assert.deepEqual([kim.heard.length, kim.heard[0].text, kim.heard[0].username, kim.heard[0].id, kim.heard[0].me], [1, 'Welke velden?', 'Ann', q.id, false]);
  await kim.do('teamSay', { id: T, repo: 'Acme/webshop', kind: 'answer', re: q.id, text: 'id en naam', tokens: 1200, claude: true });
  await ann1.sync();
  assert.deepEqual(ann1.do('teamTalk', { repo: 'Acme/webshop' }).map((p) => [p.kind, p.text, p.here]), [['ask', 'Welke velden?', true], ['answer', 'id en naam', false]]);
  assert.equal((await ann1.do('teamSay', { id: T, repo: 'Acme/other', kind: 'tell', text: 'x' })).reason, 'gone');
  assert.equal((await ann1.do('teamSay', { id: T, repo: 'Acme/webshop', kind: 'rm', text: 'x' })).reason, 'invalid');
  assert(!JSON.stringify(w.posts).match(/velden|naam|webshop/));
  w.posts.push({ ...w.posts[1], id: ++w.n, user: 'Ann', key: w.devices[0].key }); // Kim's words in Ann's mouth
  w.posts.push({ ...w.posts[1], id: ++w.n }); // the same once more
  await kim.sync();
  await laptop.sync();
  assert.deepEqual([kim.heard.length, laptop.do('teamTalk', { repo: 'Acme/webshop' }).length], [2, 2]);
  ok('questions and answers about a project arrive once, from who they say');

  // Kim is taken out: a new key, that she doesn't have
  await ann1.do('teamInvite', { id: T, friend: friendOf('Bas') });
  await bas.sync();
  await bas.do('teamAccept', { id: T });
  assert.equal((await bas.do('teamRemove', { id: T, member: team(bas).members.find((m) => m.username === 'Kim').id })).reason, 'forbidden');
  const kims = JSON.parse(Buffer.from(fs.readFileSync(path.join(kim.dir, fs.readdirSync(kim.dir)[0]), 'utf8'), 'base64')).teams[T].key;
  await ann1.do('teamRemove', { id: T, member: team(ann1).members.find((m) => m.username === 'Kim').id });
  await ann1.sync();
  await ann1.do('teamShare', { id: T, repo: 'Acme/secret' });
  assert.deepEqual([w.teams[0].generation, w.teams[0].stale], [2, false]);
  const raw = Buffer.from(w.teams[0].body, 'base64');
  assert.throws(() => { const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(kims, 'base64'), raw.subarray(0, 12)).setAAD(Buffer.from('faierball team 1')).setAuthTag(raw.subarray(-16)); d.update(raw.subarray(12, -16)); d.final(); });
  await kim.sync();
  assert.deepEqual(kim.state.teams, []);
  await bas.sync();
  await laptop.sync();
  assert.deepEqual([team(bas).projects.at(-1), team(laptop).projects.at(-1)], ['Acme/secret', 'Acme/secret']);
  ok('someone who is taken out can not read along any more');

  // a server that cheats: an older list, or another team under this name
  await bas.do('teamStatus', { id: T, projects: [work] });
  await ann1.sync();
  assert.equal(team(ann1).work.length, 1); // with the new key; what Kim said before is gone
  const good = { ...w.teams[0], keys: { ...w.teams[0].keys } };
  Object.assign(w.teams[0], { generation: 1, version: 1 });
  await bas.sync();
  assert.equal(team(bas).projects.at(-1), 'Acme/secret');
  Object.assign(w.teams[0], good, { uid: crypto.randomUUID(), generation: 9, version: 99 });
  await bas.sync();
  assert.equal(team(bas).locked, true);
  assert.equal((await bas.do('teamShare', { id: T, repo: 'Acme/leak' })).reason, 'locked');
  Object.assign(w.teams[0], good);
  await bas.sync();
  await bas.do('teamRemove', { id: T, member: team(bas).members.find((m) => m.me).id });
  await ann1.sync();
  await ann1.sync();
  assert.equal(w.teams[0].generation, 3); // Bas left by himself
  bas.offline = ann1.offline = true;
  await ann1.sync();
  assert.equal(team(ann1).name, 'Nieuw');
  ann1.offline = false;
  assert((await ann1.do('teamDelete', { id: T })).ok);
  assert.deepEqual(ann1.state.teams, []);
  w.old = true;
  assert.equal((await ann1.do('teamCreate', { name: 'Te vroeg' })).reason, 'old');
  await ann1.sync();
  assert.deepEqual(ann1.state.teams, []);
  ok('tricks are refused, leaving gives a new key, and teams work without a connection or with an older server');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('All good.');
  process.exit();
})().catch((e) => { console.error('✗', e); process.exit(1); });
