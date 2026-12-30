import { fileURLToPath as _orbitFileURL } from 'node:url';
const _orbitPath = p => _orbitFileURL(new URL(p, import.meta.url));
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as T from '../scripts/testnet.mjs';

const req = createRequire(_orbitPath('../package.json'));
const xrpl = req('xrpl');
const codec = req('ripple-binary-codec');
const kp = req('ripple-keypairs');

const WF = _orbitPath('../testnet-wallets.json');
const NS = crypto.createHash('sha256').update('lex125:orbit-chat:v1').digest('hex').toUpperCase();
const hex = x => Buffer.from(x).toString('hex').toUpperCase();
const P = (n, v) => ({ HookParameter: { HookParameterName: hex(n), HookParameterValue: v } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

await T.assertTestnet();

let wallets = fs.existsSync(WF) ? JSON.parse(fs.readFileSync(WF, 'utf8')) : {};
let changed = false;
for (const role of ['app', 'alice', 'bob', 'carol']) {
  if (!wallets[role]) {
    const w = xrpl.Wallet.generate('ed25519');
    wallets[role] = { address: w.classicAddress, seed: w.seed };
    changed = true;
  }
}
if (changed) fs.writeFileSync(WF, JSON.stringify(wallets, null, 2), { mode: 0o600 });

const W = role => xrpl.Wallet.fromSeed(wallets[role].seed);
const A = role => wallets[role].address;

async function info(addr) {
  const r = await T.rpc('account_info', { account: addr, ledger_index: 'validated' });
  return r.account_data || null;
}

async function submitSigned(role, tx, label) {
  await T.assertTestnet();
  const w = W(role);
  const d = await T.definitions();
  const [ai, led] = await Promise.all([
    T.rpc('account_info', { account: w.address, ledger_index: 'validated' }),
    T.rpc('ledger_current'),
  ]);
  const t = {
    ...tx,
    Account: w.address,
    NetworkID: 21338,
    Sequence: ai.account_data.Sequence,
    LastLedgerSequence: led.ledger_current_index + 30,
    SigningPubKey: w.publicKey,
    Fee: '100000',
  };
  const f = await T.rpc('fee', { tx_blob: codec.encode(t, d) });
  const base = BigInt(f.drops?.base_fee || 10000);
  t.Fee = String(base + (base / 5n) + 10n);
  t.TxnSignature = kp.sign(codec.encodeForSigning(t, d), w.privateKey);
  const blob = codec.encode(t, d);
  const sub = await T.rpc('submit', { tx_blob: blob });
  const hash = sub.tx_json?.hash;
  if (!hash) throw new Error(label + ' submit failed: ' + JSON.stringify(sub));
  for (let i = 0; i < 30; i++) {
    await sleep(1200);
    const q = await T.rpc('tx', { transaction: hash });
    if (q?.validated) {
      const res = {
        label,
        hash,
        result: q.meta?.TransactionResult,
        fee: q.Fee || q.tx_json?.Fee || t.Fee,
        hooks: T.hookMsg(q.meta),
      };
      console.log(JSON.stringify(res));
      return res;
    }
  }
  throw new Error(label + ' not validated: ' + hash);
}

// 1. Fund wallets if needed
for (const [role, amt] of [['app', 30000000], ['alice', 5000000], ['bob', 5000000], ['carol', 5000000]]) {
  if (!(await info(A(role)))) {
    const r = await T.submit('player', { TransactionType: 'Payment', Destination: A(role), Amount: String(amt) }, 'fund ' + role);
    console.log('FUND', role, A(role), r.result);
    if (r.result !== 'tesSUCCESS') throw new Error('fund failed ' + role);
  }
}

// 2. Install hook on app account
const wasm = fs.readFileSync(_orbitPath('./orbit_msg.wasm'));
const setHookRes = await submitSigned('app', {
  TransactionType: 'SetHook',
  Hooks: [{
    Hook: {
      CreateCode: hex(wasm),
      Flags: 1, // hsfOVERRIDE
      HookOnIncoming: '0000000000000000000000000000000000000000000000000000000000000000',
      HookOnOutgoing: 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFFFFF',
      HookNamespace: NS,
      HookApiVersion: 0,
    },
  }],
}, 'SetHook');
if (setHookRes.result !== 'tesSUCCESS') throw new Error('SetHook failed');

// 3. Test rejections
const rejPay = await submitSigned('alice', {
  TransactionType: 'Payment',
  Destination: A('app'),
  Amount: '1000000',
}, 'reject-payment');

const rejNoOp = await submitSigned('alice', {
  TransactionType: 'Invoke',
  Destination: A('app'),
}, 'reject-invoke-no-op');

const rejNoMemo = await submitSigned('alice', {
  TransactionType: 'Invoke',
  Destination: A('app'),
  HookParameters: [P('OP', hex('MSG')), P('TO', T.idHex(A('bob')))],
}, 'reject-msg-no-memo');

// 4. Test valid REG
const fakeXpk = crypto.randomBytes(32);
const fakeKem = crypto.randomBytes(1184);
const fakeKph = crypto.createHash('sha256').update(fakeKem).digest();
const regRes = await submitSigned('alice', {
  TransactionType: 'Invoke',
  Destination: A('app'),
  HookParameters: [P('OP', hex('REG')), P('XPK', hex(fakeXpk)), P('KPH', hex(fakeKph))],
  Blob: hex(fakeKem),
}, 'valid-reg');

// Check HookState
const stateKey = '4B' + '00'.repeat(11) + T.idHex(A('alice'));
const st = await T.rpc('ledger_entry', {
  hook_state: { account: A('app'), key: stateKey, namespace_id: NS },
  ledger_index: 'validated',
});
console.log('STATE_CHECK', JSON.stringify({
  key: stateKey,
  lenBytes: (st.node?.HookStateData || '').length / 2,
  xpkMatch: (st.node?.HookStateData || '').slice(0, 64) === hex(fakeXpk),
  kphMatch: (st.node?.HookStateData || '').slice(64, 128) === hex(fakeKph),
  txMatch: (st.node?.HookStateData || '').slice(128, 192) === regRes.hash,
}));

// 5. Test valid MSG (regular, no Blob)
const msgRes = await submitSigned('alice', {
  TransactionType: 'Invoke',
  Destination: A('app'),
  HookParameters: [P('OP', hex('MSG')), P('TO', T.idHex(A('bob')))],
  Memos: [{ Memo: { MemoType: hex('OC1'), MemoData: hex(JSON.stringify({ v: 1, ct: 'test' })) } }],
}, 'valid-msg');

// 6. Test valid MSG (handshake, with 1088B Blob)
const hsRes = await submitSigned('alice', {
  TransactionType: 'Invoke',
  Destination: A('app'),
  HookParameters: [P('OP', hex('MSG')), P('TO', T.idHex(A('bob')))],
  Memos: [{ Memo: { MemoType: hex('OC1'), MemoData: hex(JSON.stringify({ v: 1, hs: 1, ct: 'test-hs' })) } }],
  Blob: hex(crypto.randomBytes(1088)),
}, 'valid-handshake-msg');

fs.writeFileSync(_orbitPath('./deploy-result.json'), JSON.stringify({
  app: A('app'),
  namespace: NS,
  accounts: { app: A('app'), alice: A('alice'), bob: A('bob'), carol: A('carol') },
  setHookRes, rejPay, rejNoOp, rejNoMemo, regRes, msgRes, hsRes,
}, null, 2));
