import { x25519, ed25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8, fromUtf8, toB64, fromB64, toHex, concat, bytesEq, isValidAddress } from './xahau.js';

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

// Reply metadata is separately authenticated and encrypted with the message key.
// Older clients ignore this optional envelope field and still display the message.
function attachReply(envelope, key, nonce, aad, reply) {
  if (!reply) return envelope;
  const replyNonce = nonce;
  const replyKey = hkdf(sha256, key, SALT_ID, utf8('OrbitChat-reply-v1'), 32);
  const extra = new Uint8Array([...aad, ...utf8(':reply:' + envelope.ct)]);
  const data = utf8(JSON.stringify({ h: reply.h, s: reply.s, a: reply.a }));
  return { ...envelope, rp: { ct: toB64(xchacha20poly1305(replyKey, replyNonce, extra).encrypt(data)) } };
}
function extractReply(env, key, aad) {
  if (!env.rp) return {};
  try {
    const extra = new Uint8Array([...aad, ...utf8(':reply:' + env.ct)]);
    const replyKey = hkdf(sha256, key, SALT_ID, utf8('OrbitChat-reply-v1'), 32);
    const r = JSON.parse(fromUtf8(xchacha20poly1305(replyKey, fromB64(env.iv), extra).decrypt(fromB64(env.rp.ct))));
    if (!r || typeof r.h !== 'string' || !/^[A-Fa-f0-9]{64}$/.test(r.h)) return {};
    return { reply: { h: r.h.toUpperCase(), s: String(r.s || '').slice(0, 80), a: String(r.a || '').slice(0, 80) } };
  } catch { return {}; }
}

export function ratchetEncrypt(state, plaintext, isHandshake = false, reply = null) {
  const { mk, nextCk } = kdfCK(state.cks);
  state.cks = nextCk;
  const header = { dh: toB64(state.dhs.pub), pn: state.pn, n: state.ns };
  state.ns += 1;
  const nonce = randBytes(24);
  const aad = utf8(JSON.stringify(header));
  const ct = xchacha20poly1305(mk, nonce, aad).encrypt(utf8(plaintext));
  return {
    envelope: attachReply({
      v: 1,
      hs: isHandshake ? 1 : 0,
      dh: header.dh,
      pn: header.pn,
      n: header.n,
      iv: toB64(nonce),
      ct: toB64(ct),
    }, mk, nonce, aad, reply),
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
    return { text: fromUtf8(pt), mkFp: toHex(sha256(mk)).slice(0, 12), ...extractReply(env, mk, aad) };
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
  return { text: fromUtf8(pt), mkFp: toHex(sha256(mk)).slice(0, 12), ...extractReply(env, mk, aad) };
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

// ===== Default "Saved history" static pair key (X25519 + one-time ML-KEM-768) =====
export function establishPairKem(peerKemPub) {
  return ml_kem768.encapsulate(peerKemPub); // { cipherText, sharedSecret }
}
export function recoverPairKem(myId, kemCt) {
  return ml_kem768.decapsulate(kemCt, myId.kemSec);
}
export function derivePairKey(myId, peerXPub, kemSs, addrA, addrB) {
  const dh = x25519.getSharedSecret(myId.xPriv, peerXPub);
  const pair = addrA < addrB ? addrA + ':' + addrB : addrB + ':' + addrA;
  return hkdf(sha256, concat(dh, kemSs), utf8('OrbitChat-pair-v2:' + pair), utf8('pair-key'), 32);
}
export function pairEncrypt(pairKey, from, to, plaintext, isHandshake = false, reply = null) {
  const nonce = new Uint8Array(24);
  crypto.getRandomValues(nonce);
  const mk = hkdf(sha256, pairKey, nonce, utf8('OrbitChat-msg-v2:' + from + ':' + to), 32);
  const aad = utf8(JSON.stringify(['OrbitChat-v2', from, to, toB64(nonce)]));
  const ct = xchacha20poly1305(mk, nonce, aad).encrypt(utf8(plaintext));
  return {
    envelope: attachReply({ v: 2, ...(isHandshake ? { hs: 1 } : {}), iv: toB64(nonce), ct: toB64(ct) }, mk, nonce, aad, reply),
    mkFp: toHex(sha256(mk)).slice(0, 12),
  };
}
export function pairDecrypt(pairKey, from, to, env) {
  const nonce = fromB64(env.iv);
  const mk = hkdf(sha256, pairKey, nonce, utf8('OrbitChat-msg-v2:' + from + ':' + to), 32);
  const aad = utf8(JSON.stringify(['OrbitChat-v2', from, to, env.iv]));
  const pt = xchacha20poly1305(mk, nonce, aad).decrypt(fromB64(env.ct));
  return { text: fromUtf8(pt), mkFp: toHex(sha256(mk)).slice(0, 12), ...extractReply(env, mk, aad) };
}

// ===== Groups: Signal-style Sender Keys (per-member ratcheted chain key) =====
export function senderChainKey0(groupSecret, groupAddr, epoch, senderAddr) {
  return hkdf(sha256, groupSecret, utf8('OrbitGroup-v1:' + groupAddr + ':' + epoch), utf8('sender:' + senderAddr), 32);
}
export function senderStep(ck) {
  const mk = hmac(sha256, ck, new Uint8Array([0x01]));
  const nextCk = hmac(sha256, ck, new Uint8Array([0x02]));
  return { mk, nextCk };
}
export function senderMessageKey(groupSecret, groupAddr, epoch, senderAddr, n) {
  if (!Number.isInteger(n) || n < 0 || n > 10000) throw new Error('Invalid group message index');
  let ck = senderChainKey0(groupSecret, groupAddr, epoch, senderAddr);
  let mk;
  for (let i = 0; i <= n; i++) {
    const step = senderStep(ck);
    mk = step.mk;
    ck = step.nextCk;
  }
  return mk;
}
export function groupEncrypt(groupSecret, groupAddr, epoch, senderAddr, n, text, reply = null, mentions = []) {
  const mk = senderMessageKey(groupSecret, groupAddr, epoch, senderAddr, n);
  const nonce = new Uint8Array(24);
  crypto.getRandomValues(nonce);
  const aad = utf8(JSON.stringify(['OrbitGroup-msg-v1', groupAddr, senderAddr, epoch, n]));
  const ct = xchacha20poly1305(mk, nonce, aad).encrypt(utf8(text));
  const envelope = attachReply({ v: 1, e: epoch, n, iv: toB64(nonce), ct: toB64(ct) }, mk, nonce, aad, reply);
  if (mentions?.length) {
    const mentionKey = hkdf(sha256, mk, SALT_ID, utf8('OrbitChat-mentions-v1'), 32);
    const extra = new Uint8Array([...aad, ...utf8(':mentions:' + envelope.ct)]);
    envelope.mn = toB64(xchacha20poly1305(mentionKey, nonce, extra).encrypt(utf8(JSON.stringify(mentions))));
  }
  return { envelope, mkFp: toHex(sha256(mk)).slice(0, 12) };
}
function extractMentions(env, key, aad) {
  if (!env.mn) return {};
  try {
    const mentionKey = hkdf(sha256, key, SALT_ID, utf8('OrbitChat-mentions-v1'), 32);
    const extra = new Uint8Array([...aad, ...utf8(':mentions:' + env.ct)]);
    const list = JSON.parse(fromUtf8(xchacha20poly1305(mentionKey, fromB64(env.iv), extra).decrypt(fromB64(env.mn))));
    if (!Array.isArray(list) || list.length > 10) return {};
    const mentions = list.filter(x => Array.isArray(x) && x.length === 3 && isValidAddress(x[0]) &&
      Number.isInteger(x[1]) && x[1] >= 0 && Number.isInteger(x[2]) && x[2] >= 2);
    return mentions.length ? { mentions } : {};
  } catch { return {}; }
}
export function groupDecrypt(groupSecret, groupAddr, epoch, senderAddr, env) {
  const mk = senderMessageKey(groupSecret, groupAddr, epoch, senderAddr, env.n);
  const nonce = fromB64(env.iv);
  const aad = utf8(JSON.stringify(['OrbitGroup-msg-v1', groupAddr, senderAddr, epoch, env.n]));
  const pt = xchacha20poly1305(mk, nonce, aad).decrypt(fromB64(env.ct));
  return { text: fromUtf8(pt), mkFp: toHex(sha256(mk)).slice(0, 12), ...extractReply(env, mk, aad), ...extractMentions(env, mk, aad) };
}
export function sealGroupState(groupSecret, groupAddr, epoch, obj) {
  const key = hkdf(sha256, groupSecret, utf8('OrbitGroup-state-v1:' + groupAddr), utf8('epoch:' + epoch), 32);
  const nonce = new Uint8Array(24);
  crypto.getRandomValues(nonce);
  const aad = utf8('OrbitGroup-state-v1:' + groupAddr + ':' + epoch);
  const ct = xchacha20poly1305(key, nonce, aad).encrypt(utf8(JSON.stringify(obj)));
  return { iv: toB64(nonce), ct: toB64(ct) };
}
export function openGroupState(groupSecret, groupAddr, epoch, ivB64, ctB64) {
  const key = hkdf(sha256, groupSecret, utf8('OrbitGroup-state-v1:' + groupAddr), utf8('epoch:' + epoch), 32);
  const aad = utf8('OrbitGroup-state-v1:' + groupAddr + ':' + epoch);
  return JSON.parse(fromUtf8(xchacha20poly1305(key, fromB64(ivB64), aad).decrypt(fromB64(ctB64))));
}
export function signGroupPayload(wallet, groupAddr, epoch, payloadStr) {
  const msg = sha256(utf8('OrbitGroup-sig-v1:' + groupAddr + ':' + epoch + ':' + payloadStr));
  return toB64(wallet.sign(msg));
}
export function verifyGroupPayload(pubKey33, groupAddr, epoch, payloadStr, sigB64) {
  if (!pubKey33 || pubKey33.length !== 33 || pubKey33[0] !== 0xED) return false;
  const msg = sha256(utf8('OrbitGroup-sig-v1:' + groupAddr + ':' + epoch + ':' + payloadStr));
  try { return ed25519.verify(fromB64(sigB64), msg, pubKey33.slice(1)); } catch { return false; }
}
