import { fileURLToPath as _orbitFileURL } from 'node:url';
const _orbitPath = p => _orbitFileURL(new URL(p, import.meta.url));
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as X from './pwa/src/xahau.js';
import * as C from './pwa/src/crypto.js';

const req = createRequire(_orbitPath('./package.json'));
const xrpl = req('xrpl');
const codec = req('ripple-binary-codec');
const kp = req('ripple-keypairs');
const T = await import('./scripts/testnet.mjs');

// 1. Cross-check wallet derivation against xrpl.js
const wallets = JSON.parse(fs.readFileSync(_orbitPath('./testnet-wallets.json'), 'utf8'));
for (const role of ['alice', 'bob', 'carol']) {
  const ours = await X.walletFromSeed(wallets[role].seed);
  const ref = xrpl.Wallet.fromSeed(wallets[role].seed);
  assert.equal(ours.address, ref.classicAddress, 'addr mismatch ' + role);
  assert.equal(ours.pubHex, ref.publicKey, 'pub mismatch ' + role);
}
console.log('1. Wallet derivation matches xrpl.js 100%');

// 2. Cross-check Invoke binary serialization & signature against ripple-binary-codec
const defs = await T.definitions();
const alice = await X.walletFromSeed(wallets.alice.seed);
const refAlice = xrpl.Wallet.fromSeed(wallets.alice.seed);
const fakeBlob = new Uint8Array(1184).fill(0xAB);
const memoData = X.utf8(JSON.stringify({ v: 1, hs: 1, ct: 'hello' }));
const ourSigned = await X.signInvoke(alice, {
  sequence: 42,
  lastLedgerSequence: 123456,
  fee: 2683,
  destinationId: X.decodeAddress(wallets.app.address),
  hookParameters: [
    { name: X.utf8('OP'), value: X.utf8('MSG') },
    { name: X.utf8('TO'), value: X.decodeAddress(wallets.bob.address) },
  ],
  memos: [{ type: X.utf8('OC1'), data: memoData }],
  blob: fakeBlob,
});
const refTx = {
  TransactionType: 'Invoke',
  Account: refAlice.classicAddress,
  Destination: wallets.app.address,
  NetworkID: 21338,
  Sequence: 42,
  LastLedgerSequence: 123456,
  Fee: '2683',
  SigningPubKey: refAlice.publicKey,
  Blob: X.toHex(fakeBlob),
  Memos: [{ Memo: { MemoType: X.toHex(X.utf8('OC1')), MemoData: X.toHex(memoData) } }],
  HookParameters: [
    { HookParameter: { HookParameterName: X.toHex(X.utf8('OP')), HookParameterValue: X.toHex(X.utf8('MSG')) } },
    { HookParameter: { HookParameterName: X.toHex(X.utf8('TO')), HookParameterValue: X.toHex(X.decodeAddress(wallets.bob.address)) } },
  ],
};
refTx.TxnSignature = kp.sign(codec.encodeForSigning(refTx, defs), refAlice.privateKey);
const refBlobHex = codec.encode(refTx, defs);
assert.equal(ourSigned.blobHex, refBlobHex, 'Invoke binary blob mismatch!');
console.log('2. Invoke binary serializer + Ed25519 signature matches ripple-binary-codec byte-for-byte!');

// 3. Test Hybrid ML-KEM-768 + Signal Double Ratchet + Carol cannot decrypt
const idA = C.deriveIdentityKeys(alice.entropy);
const bob = await X.walletFromSeed(wallets.bob.seed);
const idB = C.deriveIdentityKeys(bob.entropy);
const carol = await X.walletFromSeed(wallets.carol.seed);
const idC = C.deriveIdentityKeys(carol.entropy);

const { state: sA, kemCt } = C.initSenderSession(idA, idB.xPub, idB.kemPub, alice.address, bob.address);
const m1 = C.ratchetEncrypt(sA, 'Hello Bob — post-quantum sealed!', true);
const m2 = C.ratchetEncrypt(sA, 'Second message on symmetric ratchet', false);

// Carol tries to decrypt m1 -> MUST FAIL
let carolFailed = false;
try {
  const sC = C.initReceiverSession(idC, idA.xPub, X.fromB64(m1.envelope.dh), kemCt, alice.address, carol.address);
  C.ratchetDecrypt(sC, m1.envelope);
} catch { carolFailed = true; }
assert.equal(carolFailed, true, 'Carol should not decrypt');

// Bob decrypts m1 and m2
const sB = C.initReceiverSession(idB, idA.xPub, X.fromB64(m1.envelope.dh), kemCt, alice.address, bob.address);
const d1 = C.ratchetDecrypt(sB, m1.envelope);
const d2 = C.ratchetDecrypt(sB, m2.envelope);
assert.equal(d1.text, 'Hello Bob — post-quantum sealed!');
assert.equal(d2.text, 'Second message on symmetric ratchet');
assert.notEqual(d1.mkFp, d2.mkFp, 'Message keys must advance per message!');

// Bob replies -> DH ratchet advances!
const dhBefore = m1.envelope.dh;
const m3 = C.ratchetEncrypt(sB, 'Hi Alice! Ratchet turned.', false);
assert.notEqual(m3.envelope.dh, dhBefore, 'DH ratchet key must advance on reply');
const d3 = C.ratchetDecrypt(sA, m3.envelope);
assert.equal(d3.text, 'Hi Alice! Ratchet turned.');

// Alice replies -> DH ratchet advances again!
const m4 = C.ratchetEncrypt(sA, 'Confirmed, new DH key!', false);
assert.notEqual(m4.envelope.dh, dhBefore, 'Alice DH ratchet key must advance on next turn');
const d4 = C.ratchetDecrypt(sB, m4.envelope);
assert.equal(d4.text, 'Confirmed, new DH key!');
assert.equal(new Set([d1.mkFp, d2.mkFp, d3.mkFp, d4.mkFp]).size, 4, 'All 4 message keys unique!');

console.log('3. Hybrid ML-KEM-768 + Double Ratchet passed! 4 unique MKs:', [d1.mkFp, d2.mkFp, d3.mkFp, d4.mkFp]);
