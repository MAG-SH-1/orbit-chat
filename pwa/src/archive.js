import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { utf8, fromUtf8, concat, toB64, fromB64, decodeAddress, encodeAddress } from './xahau.js';

function seal(w, purpose, data, aad) {
  const key = hkdf(sha256, w.entropy, utf8('OrbitChat-v1'), utf8(purpose), 32);
  const nonce = new Uint8Array(24);
  crypto.getRandomValues(nonce);
  return concat(nonce, xchacha20poly1305(key, nonce, aad).encrypt(data));
}
function open(w, purpose, data, aad) {
  if (data.length < 40) throw new Error('Encrypted data is too short.');
  const key = hkdf(sha256, w.entropy, utf8('OrbitChat-v1'), utf8(purpose), 32);
  return xchacha20poly1305(key, data.slice(0, 24), aad).decrypt(data.slice(24));
}
const archiveAad = (from, to) => utf8(JSON.stringify(['OrbitChat-archive-v1', from, to]));

export function sealArchive(w, to, text) {
  return seal(w, 'ledger-archive-v1', utf8(text), archiveAad(w.address, to));
}
export function openArchive(w, from, to, data) {
  return fromUtf8(open(w, 'ledger-archive-v1', data, archiveAad(from, to)));
}

export function sealPairKem(w, peer, kemSs) {
  return seal(w, 'ledger-archive-v1', kemSs, utf8('OrbitChat-pair-kem-v2:' + w.address + ':' + peer));
}
export function openPairKem(w, peer, data) {
  const plain = open(w, 'ledger-archive-v1', data, utf8('OrbitChat-pair-kem-v2:' + w.address + ':' + peer));
  if (plain.length !== 32) throw new Error('Invalid pair KEM archive.');
  return plain;
}

export function sealGroupSelf(w, groupAddr, obj) {
  return seal(w, 'ledger-archive-v1', utf8(JSON.stringify(obj)), utf8('OrbitChat-group-self-v1:' + w.address + ':' + groupAddr));
}
export function openGroupSelf(w, groupAddr, data) {
  return JSON.parse(fromUtf8(open(w, 'ledger-archive-v1', data, utf8('OrbitChat-group-self-v1:' + w.address + ':' + groupAddr))));
}

// Compact recovery copy of a rotated group key, readable by one admin or moderator.
const recoveryAad = (group, epoch, sender, recipient) =>
  utf8(JSON.stringify(['OrbitGroup-recovery-v1', group, epoch, sender, recipient]));

export function sealRotationKey(peerXPub, group, epoch, sender, recipient, key) {
  const ephPriv = crypto.getRandomValues(new Uint8Array(32));
  const ephPub = x25519.getPublicKey(ephPriv);
  const aad = recoveryAad(group, epoch, sender, recipient);
  const shared = hkdf(sha256, x25519.getSharedSecret(ephPriv, peerXPub), ephPub, aad, 32);
  const nonce = crypto.getRandomValues(new Uint8Array(24));
  return concat(decodeAddress(recipient), ephPub, nonce, xchacha20poly1305(shared, nonce, aad).encrypt(key));
}
export function openRotationKey(id, me, group, epoch, sender, data) {
  const size = 124;
  if (data.length % size !== 0) throw new Error('Invalid group key recovery data.');
  for (let i = 0; i < data.length; i += size) {
    const r = data.slice(i, i + size);
    if (encodeAddress(r.slice(0, 20)) !== me) continue;
    const ephPub = r.slice(20, 52);
    const aad = recoveryAad(group, epoch, sender, me);
    const shared = hkdf(sha256, x25519.getSharedSecret(id.xPriv, ephPub), ephPub, aad, 32);
    const key = xchacha20poly1305(shared, r.slice(52, 76), aad).decrypt(r.slice(76));
    if (key.length === 32) return toB64(key);
  }
  return null;
}

// Ephemeral X25519 sealed box for optional join-request note to group admin.
export function sealNoteToPeer(peerXPub, groupAddr, senderAddr, text) {
  const ephPriv = new Uint8Array(32);
  crypto.getRandomValues(ephPriv);
  const ephPub = x25519.getPublicKey(ephPriv);
  const dh = x25519.getSharedSecret(ephPriv, peerXPub);
  const key = hkdf(sha256, dh, utf8('OrbitGroup-join-v1:' + groupAddr), utf8(senderAddr), 32);
  const nonce = new Uint8Array(24);
  crypto.getRandomValues(nonce);
  const aad = utf8('OrbitGroup-join-v1:' + groupAddr + ':' + senderAddr);
  return concat(ephPub, nonce, xchacha20poly1305(key, nonce, aad).encrypt(utf8(text)));
}
export function openNoteFromPeer(myXPriv, groupAddr, senderAddr, data) {
  if (data.length < 72) throw new Error('Join note too short.');
  const ephPub = data.slice(0, 32);
  const nonce = data.slice(32, 56);
  const dh = x25519.getSharedSecret(myXPriv, ephPub);
  const key = hkdf(sha256, dh, utf8('OrbitGroup-join-v1:' + groupAddr), utf8(senderAddr), 32);
  const aad = utf8('OrbitGroup-join-v1:' + groupAddr + ':' + senderAddr);
  return fromUtf8(xchacha20poly1305(key, nonce, aad).decrypt(data.slice(56)));
}

export function sealGroupRestore(w, peer) {
  const time = new Uint8Array(4);
  new DataView(time.buffer).setUint32(0, Math.floor(Date.now() / 1000));
  return seal(w, 'ledger-archive-v1', concat(decodeAddress(peer), time), utf8('OrbitChat-restore-group-v1:' + w.address));
}
export function openDeletionMarker(w, data) {
  try { return { peer: openDeletion(w, data), restore: false }; }
  catch {
    const plain = open(w, 'ledger-archive-v1', data, utf8('OrbitChat-restore-group-v1:' + w.address));
    if (plain.length !== 24) throw new Error('Invalid deletion marker.');
    return { peer: encodeAddress(plain.slice(0, 20)), restore: true };
  }
}

export function createBackup(w, payload) {
  const aad = utf8('OrbitChat-backup-v1:' + w.address);
  const data = seal(w, 'history-backup-v1', utf8(JSON.stringify(payload)), aad);
  return JSON.stringify({ format: 'OrbitChat-history', v: 1, account: w.address, data: toB64(data) });
}
export function readBackup(w, text) {
  let f;
  try { f = JSON.parse(text); } catch { throw new Error('This is not an Orbit Chat history file.'); }
  if (f?.format !== 'OrbitChat-history' || f.v !== 1 || typeof f.data !== 'string')
    throw new Error('This is not an Orbit Chat history file.');
  if (f.account !== w.address) throw new Error('This history file belongs to another wallet.');
  try {
    return JSON.parse(fromUtf8(open(w, 'history-backup-v1', fromB64(f.data), utf8('OrbitChat-backup-v1:' + w.address))));
  } catch {
    throw new Error('Could not decrypt this history file. It may be damaged.');
  }
}

export function sealDeletion(w, peer) {
  const time = new Uint8Array(4);
  new DataView(time.buffer).setUint32(0, Math.floor(Date.now() / 1000));
  return seal(w, 'ledger-archive-v1', concat(decodeAddress(peer), time), utf8('OrbitChat-delete-v1:' + w.address));
}
export function openDeletion(w, data) {
  const plain = open(w, 'ledger-archive-v1', data, utf8('OrbitChat-delete-v1:' + w.address));
  if (plain.length !== 24) throw new Error('Invalid deletion marker.');
  return encodeAddress(plain.slice(0, 20));
}
