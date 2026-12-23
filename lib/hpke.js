// Encrypts something for one receiver, who can also tell who it is from: HPKE (RFC 9180), "auth" mode, single-shot,
// with X25519, HKDF-SHA256 and AES-256-GCM. scripts/test-friends.js checks it against the official test vector.
const crypto = require('crypto');

const VERSION = Buffer.from('HPKE-v1');
const KEM = Buffer.from([...Buffer.from('KEM'), 0x00, 0x20]);
const SUITE = Buffer.from([...Buffer.from('HPKE'), 0x00, 0x20, 0x00, 0x01, 0x00, 0x02]);
const NONE = Buffer.alloc(0);
const TAG = 16;

const hmac = (key, ...parts) => { const h = crypto.createHmac('sha256', key); parts.forEach((p) => h.update(p)); return h.digest(); };
const extract = (suite, salt, label, ikm) => hmac(salt.length ? salt : Buffer.alloc(32), VERSION, suite, Buffer.from(label), ikm);
/** At most 32 bytes, so one round of HKDF-Expand is enough. */
const expand = (suite, prk, label, info, length) => hmac(prk, Buffer.from([0, length]), VERSION, suite, Buffer.from(label), info, Buffer.from([1])).subarray(0, length);

const publicKey = (raw) => {
  if (raw.length !== 32) throw new Error('Bad key');
  return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: raw.toString('base64url') }, format: 'jwk' });
};
function dh(priv, pub) {
  const secret = crypto.diffieHellman({ privateKey: priv, publicKey: publicKey(pub) });
  if (secret.equals(Buffer.alloc(32))) throw new Error('Bad key');
  return secret;
}

/** { priv, pub }: `priv` is a KeyObject, `pub` 32 bytes. */
function fromJwk(jwk) {
  return { priv: crypto.createPrivateKey({ key: jwk, format: 'jwk' }), pub: Buffer.from(jwk.x, 'base64url') };
}
const newJwk = () => crypto.generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' });

function schedule(secrets, enc, pubR, pubS, info) {
  const shared = expand(KEM, extract(KEM, NONE, 'eae_prk', Buffer.concat(secrets)), 'shared_secret', Buffer.concat([enc, pubR, pubS]), 32);
  const context = Buffer.concat([Buffer.from([2]), extract(SUITE, NONE, 'psk_id_hash', NONE), extract(SUITE, NONE, 'info_hash', info)]);
  const secret = extract(SUITE, shared, 'secret', NONE);
  return { key: expand(SUITE, secret, 'key', context, 32), nonce: expand(SUITE, secret, 'base_nonce', context, 12) };
}

/** `ephemeral` is only for the test vector: every message needs a fresh one. */
function seal(from, pubR, info, aad, plain, ephemeral = fromJwk(newJwk())) {
  const { key, nonce } = schedule([dh(ephemeral.priv, pubR), dh(from.priv, pubR)], ephemeral.pub, pubR, from.pub, info);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(aad);
  return Buffer.concat([ephemeral.pub, c.update(plain), c.final(), c.getAuthTag()]);
}

/** Throws when it isn't from `pubS`, isn't for `to`, or was changed on the way. */
function open(to, pubS, info, aad, sealed) {
  if (sealed.length < 32 + TAG) throw new Error('Too short');
  const enc = sealed.subarray(0, 32);
  const { key, nonce } = schedule([dh(to.priv, enc), dh(to.priv, pubS)], enc, to.pub, pubS, info);
  const d = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG });
  d.setAAD(aad);
  d.setAuthTag(sealed.subarray(-TAG));
  return Buffer.concat([d.update(sealed.subarray(32, -TAG)), d.final()]);
}

module.exports = { newJwk, fromJwk, seal, open };
