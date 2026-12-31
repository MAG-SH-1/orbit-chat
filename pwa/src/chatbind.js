import { scryptAsync } from '@noble/hashes/scrypt.js';
import { NETWORK_ID } from './network.js';
import {
  rpc, utf8, fromUtf8, toHex, fromHex, toB64, fromB64, concat,
  isValidAddress, walletFromSeed, generateWallet,
  submitAccountSetMemo, submitPayment, submitAccountDelete,
} from './xahau.js';
import { history, position } from './directory.js';

export const BIND_TYPE = toHex(utf8('OCB'));
export const CLAIM_TYPE = toHex(utf8('OCI'));
export const POINTER_TYPE = toHex(utf8('OCP'));
export const RESERVE_DROPS = 1000000;

const te = new TextEncoder();

function b64urlToB64(s) { return s; }

export async function encryptChatSeed(seed, password) {
  if (typeof password !== 'string' || password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyBytes = await scryptAsync(te.encode(password), salt, { N: 16384, r: 8, p: 1, dkLen: 32 });
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(seed)));
  return toB64(concat(new Uint8Array([1, 1]), salt, iv, ct));
}

export async function decryptChatSeed(blobB64, password) {
  let raw;
  try { raw = fromB64(blobB64); } catch { throw new Error('The saved chat wallet is unreadable.'); }
  if (raw.length < 2 + 16 + 12 + 16 || raw[0] !== 1 || raw[1] !== 1) throw new Error('The saved chat wallet is unreadable.');
  const salt = raw.slice(2, 18);
  const iv = raw.slice(18, 30);
  const ct = raw.slice(30);
  const keyBytes = await scryptAsync(te.encode(password), salt, { N: 16384, r: 8, p: 1, dkLen: 32 });
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct); }
  catch { throw new Error('Wrong password.'); }
  return new TextDecoder().decode(plain);
}

export function bindMemo(chat, blob) {
  return { type: utf8('OCB'), data: utf8(JSON.stringify({ v: 1, op: 'bind', c: chat, b: blob })) };
}
export function revokeMemo() {
  return { type: utf8('OCB'), data: utf8(JSON.stringify({ v: 1, op: 'revoke' })) };
}
export function claimMemo(main) {
  return { type: utf8('OCI'), data: utf8(JSON.stringify({ v: 1, m: main })) };
}
export function pointerMemo(main) {
  return { type: utf8('OCP'), data: utf8(JSON.stringify({ v: 1, m: main })) };
}

export function bindingTxJson(chat, blob) {
  const memo = bindMemo(chat, blob);
  return {
    TransactionType: 'AccountSet',
    NetworkID: NETWORK_ID,
    Memos: [{ Memo: { MemoType: toHex(memo.type), MemoData: toHex(memo.data) } }],
  };
}
export function revokeTxJson() {
  const memo = revokeMemo();
  return {
    TransactionType: 'AccountSet',
    NetworkID: NETWORK_ID,
    Memos: [{ Memo: { MemoType: toHex(memo.type), MemoData: toHex(memo.data) } }],
  };
}

function memoObjects(tx) {
  return (Array.isArray(tx.Memos) ? tx.Memos : []).map(m => m?.Memo).filter(Boolean);
}

export function parseBindingTx(entry, main) {
  const tx = entry.tx || entry.tx_json;
  if (!tx || tx.TransactionType !== 'AccountSet' || tx.Account !== main) return null;
  if (entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) return null;
  const memo = memoObjects(tx).find(m => m.MemoType === BIND_TYPE && m.MemoData);
  if (!memo) return null;
  try {
    const o = JSON.parse(fromUtf8(fromHex(memo.MemoData)));
    if (!o || o.v !== 1) return null;
    const [ledger, index] = position(entry);
    const hash = tx.hash || entry.hash;
    if (o.op === 'revoke') return { op: 'revoke', main, ledger, index, hash };
    if (o.op === 'bind' && isValidAddress(o.c) && typeof o.b === 'string' && o.b.length > 20 && o.b.length < 2000) {
      return { op: 'bind', main, chat: o.c, blob: o.b, ledger, index, hash };
    }
  } catch {}
  return null;
}

function before(a, b) {
  return (a.ledger - b.ledger) || (a.index - b.index);
}

export async function listBindings(main) {
  const rows = await history(main, { forward: true });
  const out = [];
  for (const entry of rows) {
    const b = parseBindingTx(entry, main);
    if (b) out.push(b);
  }
  out.sort(before);
  return out;
}

export function latestOf(list, at = null) {
  let latest = null;
  for (const b of list) {
    if (at && before(b, { ledger: at[0], index: at[1] }) > 0) continue;
    latest = b;
  }
  return latest;
}

export async function latestBinding(main, at = null) {
  return latestOf(await listBindings(main), at);
}

export function parseClaim(tx) {
  const memo = memoObjects(tx).find(m => m.MemoType === CLAIM_TYPE && m.MemoData);
  if (!memo) return null;
  try {
    const o = JSON.parse(fromUtf8(fromHex(memo.MemoData)));
    if (o?.v === 1 && isValidAddress(o.m)) return o.m;
  } catch {}
  return null;
}

const pointerCache = new Map();
const TTL = 15000;

// Chat wallets announce their main address in every message (OCI) or in an OCP pointer.
export async function readPointer(chat) {
  const cached = pointerCache.get(chat);
  if (cached && Date.now() - cached.time < TTL) return cached.promise;
  const promise = (async () => {
    let marker;
    do {
      const r = await rpc('account_tx', {
        account: chat, ledger_index_min: -1, ledger_index_max: -1,
        limit: 200, forward: false, ...(marker ? { marker } : {}),
      });
      if (!r.transactions) throw new Error('Could not read ledger history: ' + (r.error || 'unknown error'));
      for (const entry of r.transactions) {
        const tx = entry.tx || entry.tx_json;
        if (!tx || tx.Account !== chat || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) continue;
        const claim = parseClaim(tx);
        if (claim) return { main: claim, pointer: memoObjects(tx).some(m => m.MemoType === POINTER_TYPE) };
        if (tx.TransactionType !== 'AccountSet') continue;
        const memo = memoObjects(tx).find(m => m.MemoType === POINTER_TYPE && m.MemoData);
        if (!memo) continue;
        try {
          const o = JSON.parse(fromUtf8(fromHex(memo.MemoData)));
          if (o?.v === 1 && isValidAddress(o.m)) return { main: o.m, pointer: true };
        } catch {}
      }
      marker = r.marker;
    } while (marker);
    return { main: null, pointer: false };
  })();
  pointerCache.set(chat, { time: Date.now(), promise });
  try { return await promise; }
  catch (e) { pointerCache.delete(chat); throw e; }
}
async function pointedMain(chat) { return (await readPointer(chat)).main; }
export async function hasPointer(chat, main) {
  const rows = await history(chat, { forward: false });
  return rows.some(entry => {
    const tx = entry.tx || entry.tx_json;
    if (!tx || tx.Account !== chat || tx.TransactionType !== 'AccountSet' || entry.meta?.TransactionResult !== 'tesSUCCESS') return false;
    return memoObjects(tx).some(m => {
      if (m.MemoType !== POINTER_TYPE || !m.MemoData) return false;
      try { return JSON.parse(fromUtf8(fromHex(m.MemoData))).m === main; } catch { return false; }
    });
  });
}

const bindCache = new Map();
export async function bindingsFor(main, fresh = false) {
  const c = bindCache.get(main);
  if (!fresh && c && Date.now() - c.time < TTL) return c.promise;
  const promise = listBindings(main);
  bindCache.set(main, { time: Date.now(), promise });
  try {
    const list = await promise;
    roleBindings.set(main, list);
    return list;
  }
  catch (e) { bindCache.delete(main); throw e; }
}
export function forgetBindings(main) {
  if (main) bindCache.delete(main); else bindCache.clear();
  pointerCache.clear();
}

export async function bindingValidAt(main, chat, at = null) {
  const list = await bindingsFor(main);
  const latest = latestOf(list);
  // The latest binding wins. A revoked or replaced chat wallet is ignored.
  if (!latest || latest.op !== 'bind' || latest.chat !== chat) return false;
  if (at && before(latest, { ledger: at[0], index: at[1] }) > 0) return false;
  return true;
}

const roleBindings = new Map();
export async function loadRoleBindings(addresses) {
  await Promise.all([...new Set(addresses)].filter(isValidAddress).map(async main => {
    roleBindings.set(main, await bindingsFor(main));
  }));
}
// A verified chat wallet inherits the group roles of its linked main address.
export function delegatedMains(chat, at = null) {
  const out = [];
  if (!chat) return out;
  for (const [main, list] of roleBindings) {
    const b = latestOf(list, at);
    if (b?.op === 'bind' && b.chat === chat && main !== chat) out.push(main);
  }
  return out;
}

// Returns { ok, main }. ok false means the message must be ignored.
export async function verifySender(sender, tx, at = null) {
  const marked = tx && memoObjects(tx).some(m => m.MemoType === CLAIM_TYPE);
  const claim = tx ? parseClaim(tx) : null;
  if (marked && !claim) {
    const known = await pointedMain(sender);
    return { ok: false, main: known || sender };
  }
  let main = claim || await pointedMain(sender);
  if (!main) return { ok: true, main: null };
  const valid = await bindingValidAt(main, sender, at);
  return { ok: valid, main };
}

export async function resolveChatForAddress(addr) {
  // If addr is a main address with a current binding, chat with that chat wallet.
  const latest = latestOf(await bindingsFor(addr, true));
  if (latest?.op === 'bind') return { chat: latest.chat, main: addr, verified: true };
  // If addr is a chat wallet that points at a main address, verify it.
  const main = await pointedMain(addr);
  if (main && await bindingValidAt(main, addr)) return { chat: addr, main, verified: true };
  if (main) return { chat: addr, main, verified: false, revoked: true };
  return { chat: addr, main: null, verified: false };
}

export async function mainAddressFor(addr) {
  const resolved = await resolveChatForAddress(addr);
  if (resolved.revoked) throw new Error('This chat wallet is no longer linked to its main address.');
  return resolved.main || addr;
}

export async function createChatWallet(password) {
  const wallet = await generateWallet();
  const blob = await encryptChatSeed(wallet.seed, password);
  return { wallet, blob };
}

export async function restoreChatWallet(main, password) {
  const latest = await latestBinding(main);
  if (!latest || latest.op !== 'bind') return { status: latest?.op === 'revoke' ? 'revoked' : 'none' };
  const seed = await decryptChatSeed(latest.blob, password);
  const wallet = await walletFromSeed(seed);
  if (wallet.address !== latest.chat) throw new Error('The saved chat wallet does not match the binding.');
  return { status: 'ok', wallet, binding: latest };
}

export async function publishBinding(mainWallet, chat, blob) {
  forgetBindings(mainWallet.address);
  return submitAccountSetMemo(mainWallet, [bindMemo(chat, blob)]);
}
export async function publishRevocation(mainWallet) {
  forgetBindings(mainWallet.address);
  return submitAccountSetMemo(mainWallet, [revokeMemo()]);
}
export async function publishPointer(chatWallet, main) {
  return submitAccountSetMemo(chatWallet, [pointerMemo(main)]);
}

export async function accountDrops(addr) {
  const ai = await rpc('account_info', { account: addr, ledger_index: 'validated' });
  if (!ai.account_data) return null;
  return { drops: Number(ai.account_data.Balance), ownerCount: Number(ai.account_data.OwnerCount || 0), sequence: ai.account_data.Sequence };
}

export async function withdrawToMain(chatWallet, linkedMain) {
  if (!isValidAddress(linkedMain)) throw new Error('No linked main address.');
  const info = await accountDrops(chatWallet.address);
  if (!info) throw new Error('The chat wallet is not activated.');
  const reserve = RESERVE_DROPS + info.ownerCount * 200000;
  const fee = 20;
  const amount = info.drops - reserve - fee;
  if (amount <= 0) throw new Error('Nothing to withdraw above the reserve.');
  let submitted = null;
  let result;
  try {
    result = await submitPayment(chatWallet, linkedMain, amount, record => { submitted = record; });
  } catch (err) {
    if (submitted && !/^(Rejected:|Failed on ledger:)/.test(err.message || '')) {
      throw new Error('Could not confirm the withdrawal (' + (err.message || String(err)) + '). Check Wallet history before trying again.');
    }
    throw err;
  }
  const tx = await rpc('tx', { transaction: result.hash }).catch(() => null);
  const delivered = tx?.validated && tx.meta?.TransactionResult === 'tesSUCCESS'
    ? (tx.meta.delivered_amount ?? tx.Amount ?? tx.tx_json?.Amount) : null;
  const drops = typeof delivered === 'string' && /^[0-9]+$/.test(delivered) ? Number(delivered) : amount;
  const after = await accountDrops(chatWallet.address).catch(() => null);
  return {
    ...result, drops,
    balanceDrops: after ? after.drops : info.drops - drops - Number(result.fee || 0),
  };
}

export async function deletableAccountsEnabled() {
  const r = await rpc('feature', { feature: 'DeletableAccounts' });
  if (r.error === 'badFeature') return false;
  const feats = r.features || r;
  for (const v of Object.values(feats)) {
    if (v && typeof v === 'object' && v.name === 'DeletableAccounts') return v.enabled === true;
  }
  if (typeof r.enabled === 'boolean') return r.enabled;
  return false;
}

export async function closeChatWallet(chatWallet, linkedMain) {
  if (!(await deletableAccountsEnabled())) {
    const err = new Error('not available on this network yet');
    err.unavailable = true;
    throw err;
  }
  if (!isValidAddress(linkedMain)) throw new Error('No linked main address.');
  return submitAccountDelete(chatWallet, linkedMain);
}
