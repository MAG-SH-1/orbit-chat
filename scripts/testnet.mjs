// Shared TESTNET-only helpers. Seeds are read from file and never printed.
import fs from 'node:fs'; import crypto from 'node:crypto'; import xrpl from 'xrpl';
import * as codec from 'ripple-binary-codec'; import * as kp from 'ripple-keypairs'; import { decodeAccountID } from 'ripple-address-codec';
export const NET = 21338, RPC = 'https://xahau-test.net';
const walletPath = new URL('../testnet-wallets.json', import.meta.url);
export const W = fs.existsSync(walletPath) ? JSON.parse(fs.readFileSync(walletPath, 'utf8')) : {};
export const addr = (role) => W[role].address;
export const idHex = (a) => Buffer.from(decodeAccountID(a)).toString('hex').toUpperCase();
export async function rpc(method, p = {}) {
  const r = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, params: [p] }) })).json();
  return r.result;
}
let defs;
export async function definitions() { if (!defs) defs = new codec.XrplDefinitions(await rpc('server_definitions')); return defs; }
export async function assertTestnet() { const si = await rpc('server_info'); if (si.info.network_id !== NET) throw new Error('NOT TESTNET ' + si.info.network_id); }
export function wallet(role) {
  const seed = W[role].seed; let w = xrpl.Wallet.fromSeed(seed);
  if (w.address !== W[role].address) w = xrpl.Wallet.fromSeed(seed, { algorithm: 'secp256k1' });
  if (w.address !== W[role].address) throw new Error('seed mismatch ' + role);
  return w;
}
export async function submit(role, tx, label) {
  await assertTestnet();
  const d = await definitions(); const w = wallet(role);
  const ai = await rpc('account_info', { account: w.address, ledger_index: 'current' });
  const cur = (await rpc('ledger_current')).ledger_current_index;
  tx = { ...tx, Account: w.address, NetworkID: NET, Sequence: ai.account_data.Sequence, LastLedgerSequence: cur + 30, SigningPubKey: w.publicKey, Fee: '0' };
  if (tx.TransactionType === 'SetHook') {
    const blob0 = codec.encode(tx, d);
    const f = await rpc('fee', { tx_blob: blob0 });
    const base = BigInt(f.drops.base_fee); tx.Fee = String(base + base / 5n + 1n);
  } else {
    const f = await rpc('fee', { tx_blob: codec.encode(tx, d) });
    const base = BigInt(f.drops.base_fee); tx.Fee = String(base * 2n + 1000n);
  }
  const signed = kp.sign(codec.encodeForSigning(tx, d), w.privateKey);
  tx.TxnSignature = signed;
  const blob = codec.encode(tx, d);
  const hash = crypto.createHash('sha512').update(Buffer.concat([Buffer.from('54584E00', 'hex'), Buffer.from(blob, 'hex')])).digest('hex').slice(0, 64).toUpperCase();
  const s = await rpc('submit', { tx_blob: blob });
  if (s.engine_result !== 'tesSUCCESS' && s.engine_result !== 'terQUEUED') { return { label, hash, submit: s.engine_result, msg: s.engine_result_message }; }
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const t = await rpc('tx', { transaction: hash });
    if (t.validated) return { label, hash, ledger: t.ledger_index, result: t.meta.TransactionResult, meta: t.meta, tx: t };
  }
  return { label, hash, result: 'timeout' };
}
export function hookMsg(meta) {
  const out = [];
  for (const n of meta?.HookExecutions || []) { const h = n.HookExecution; let m = h.HookReturnString || ''; try { m = Buffer.from(m, 'hex').toString(); } catch {} out.push({ code: h.HookReturnCode, msg: m }); }
  return out;
}
