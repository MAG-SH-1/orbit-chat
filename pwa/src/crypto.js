import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8, fromUtf8, toB64, fromB64, toHex, concat, bytesEq } from './xahau.js';

const SALT_ID = utf8('OrbitChat-v1');
const SALT_HS = utf8('OrbitChat-Handshake-v1');
const INFO_RK = utf8('OrbitChat-DR-RK-v1');
const MAX_SKIP = 64;

function randBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function deriveIdentityKeys(entropy16) {
  const xPriv = hkdf(sha256, entropy16, SALT_ID, utf8('x25519-identity'), 32);
  const xPub = x25519.getPublicKey(xPriv);
  const kemSeed = hkdf(sha256, entropy16, SALT_ID, utf8('mlkem768-identity'), 64);
  const kem = ml_kem768.keygen(kemSeed);
  const kemPubHash = sha256(kem.publicKey);
  return {
    xPriv,
    xPub,
    kemPub: kem.publicKey,
    kemSec: kem.secretKey,
    kemPubHash,
  };
}

function genDH() {
  const priv = randBytes(32);
  const pub = x25519.getPublicKey(priv);
  return { priv, pub };
}

function kdfRK(rk, dhOut) {
  const out = hkdf(sha256, dhOut, rk, INFO_RK, 64);
  return { rk: out.slice(0, 32), ck: out.slice(32, 64) };
}

function kdfCK(ck) {
  const mk = hmac(sha256, ck, new Uint8Array([0x01]));
  const nextCk = hmac(sha256, ck, new Uint8Array([0x02]));
  return { mk, nextCk };
}

export function initSenderSession(myId, peerXPub, peerKemPub, myAddr, peerAddr) {
  const dhs = genDH();
  const dh1 = x25519.getSharedSecret(myId.xPriv, peerXPub);
  const dh2 = x25519.getSharedSecret(dhs.priv, peerXPub);
  const { cipherText: kemCt, sharedSecret: kemSs } = ml_kem768.encapsulate(peerKemPub);
  const info = utf8('OrbitChat-HS:' + myAddr + '>' + peerAddr);
  const sk = hkdf(sha256, concat(dh1, dh2, kemSs), SALT_HS, info, 32);
  const { rk, ck: cks } = kdfRK(sk, x25519.getSharedSecret(dhs.priv, peerXPub));
  return {
    state: {
      rk,
      cks,
      ckr: null,
      dhs,
      dhr: peerXPub,
      ns: 0,
      nr: 0,
      pn: 0,
      skipped: {},
      dhSteps: 1,
    },
    kemCt,
  };
}

export function initReceiverSession(myId, peerXPub, headerDh, kemCt, peerAddr, myAddr) {
  const dh1 = x25519.getSharedSecret(myId.xPriv, peerXPub);
  const dh2 = x25519.getSharedSecret(myId.xPriv, headerDh);
  const kemSs = ml_kem768.decapsulate(kemCt, myId.kemSec);
  const info = utf8('OrbitChat-HS:' + peerAddr + '>' + myAddr);
  const sk = hkdf(sha256, concat(dh1, dh2, kemSs), SALT_HS, info, 32);
  return {
    rk: sk,
    cks: null,
    ckr: null,
    dhs: { priv: myId.xPriv, pub: myId.xPub },
    dhr: null,
    ns: 0,
    nr: 0,
    pn: 0,
    skipped: {},
    dhSteps: 0,
  };
}

function skipMessageKeys(state, until) {
  if (!state.ckr) return;
  if (state.nr + MAX_SKIP < until) throw new Error('Too many skipped messages');
  while (state.nr < until) {
    const { mk, nextCk } = kdfCK(state.ckr);
    state.ckr = nextCk;
    state.skipped[toB64(state.dhr) + ':' + state.nr] = toB64(mk);
    state.nr += 1;
  }
}

function dhRatchet(state, newDhr) {
  state.pn = state.ns;
  state.ns = 0;
  state.nr = 0;
  state.dhr = newDhr;
  const r1 = kdfRK(state.rk, x25519.getSharedSecret(state.dhs.priv, state.dhr));
  state.rk = r1.rk;
  state.ckr = r1.ck;
  state.dhs = genDH();
  const r2 = kdfRK(state.rk, x25519.getSharedSecret(state.dhs.priv, state.dhr));
  state.rk = r2.rk;
  state.cks = r2.ck;
  state.dhSteps = (state.dhSteps || 0) + 1;
}

export function ratchetEncrypt(state, plaintext, isHandshake = false) {
  const { mk, nextCk } = kdfCK(state.cks);
  state.cks = nextCk;
  const header = { dh: toB64(state.dhs.pub), pn: state.pn, n: state.ns };
  state.ns += 1;
  const nonce = randBytes(24);
  const aad = utf8(JSON.stringify(header));
  const ct = xchacha20poly1305(mk, nonce, aad).encrypt(utf8(plaintext));
  return {
    envelope: {
      v: 1,
      hs: isHandshake ? 1 : 0,
      dh: header.dh,
      pn: header.pn,
      n: header.n,
      iv: toB64(nonce),
      ct: toB64(ct),
    },
    mkFp: toHex(sha256(mk)).slice(0, 12),
  };
}

export function ratchetDecrypt(state, env) {
  const header = { dh: env.dh, pn: env.pn, n: env.n };
  const aad = utf8(JSON.stringify(header));
  const nonce = fromB64(env.iv);
  const ct = fromB64(env.ct);
  const skipKey = env.dh + ':' + env.n;
  if (state.skipped && state.skipped[skipKey]) {
    const mk = fromB64(state.skipped[skipKey]);
    delete state.skipped[skipKey];
    const pt = xchacha20poly1305(mk, nonce, aad).decrypt(ct);
    return { text: fromUtf8(pt), mkFp: toHex(sha256(mk)).slice(0, 12) };
  }
  const hdrDh = fromB64(env.dh);
  if (!state.dhr || !bytesEq(hdrDh, state.dhr)) {
    skipMessageKeys(state, env.pn);
    dhRatchet(state, hdrDh);
  }
  skipMessageKeys(state, env.n);
  const { mk, nextCk } = kdfCK(state.ckr);
  state.ckr = nextCk;
  state.nr += 1;
  const pt = xchacha20poly1305(mk, nonce, aad).decrypt(ct);
  return { text: fromUtf8(pt), mkFp: toHex(sha256(mk)).slice(0, 12) };
}

export function serializeState(s) {
  return {
    rk: toB64(s.rk),
    cks: s.cks ? toB64(s.cks) : null,
    ckr: s.ckr ? toB64(s.ckr) : null,
    dhs: { priv: toB64(s.dhs.priv), pub: toB64(s.dhs.pub) },
    dhr: s.dhr ? toB64(s.dhr) : null,
    ns: s.ns,
    nr: s.nr,
    pn: s.pn,
    skipped: s.skipped || {},
    dhSteps: s.dhSteps || 0,
  };
}

export function deserializeState(j) {
  return {
    rk: fromB64(j.rk),
    cks: j.cks ? fromB64(j.cks) : null,
    ckr: j.ckr ? fromB64(j.ckr) : null,
    dhs: { priv: fromB64(j.dhs.priv), pub: fromB64(j.dhs.pub) },
    dhr: j.dhr ? fromB64(j.dhr) : null,
    ns: j.ns,
    nr: j.nr,
    pn: j.pn,
    skipped: j.skipped || {},
    dhSteps: j.dhSteps || 0,
  };
}
