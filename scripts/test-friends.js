// Tests the encryption and the conversations, without a window: npm run test:friends
const assert = require('assert');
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
  assert.deepEqual([bob.news, bob.state.people[0].unread, s.mail.length], [['Ann'], 2, 0]);
  bob.do('watch', { id, focused: true });
  assert.equal(bob.state.people[0].unread, 0);
  bob.do('watch', { id: null, focused: false });
  assert.equal(s.seen[0].body.length, s.seen[1].body.length); // padded
  assert(!JSON.stringify(s).includes('Frikandel') && !s.seen.some((m) => Buffer.from(m.body, 'base64').includes('Frikandel')));
  ok('a message arrives, and the server never has the text');
  await ann.sync();
  const code = ann.do('thread', { id }).code;
  assert.match(code, /^(\d{5} ){5}\d{5}$/);
  assert.equal(code, bob.do('thread', { id }).code);
  ok('both see the same safety code');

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
  assert(!fs.readFileSync(path.join(ann.dir, fs.readdirSync(ann.dir)[0]), 'utf8').includes(Buffer.from('from ann').toString('base64').slice(0, 8)));
  await again.sync();
  assert.equal(again.state.people[0].status, 'gone');
  ok('no longer friends: gone here, still readable for the other');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('All good.');
  process.exit();
})().catch((e) => { console.error('✗', e); process.exit(1); });
