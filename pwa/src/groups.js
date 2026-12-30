import {
  APP_ACCOUNT, BLACKHOLE_ADDR, encodeAddress, generateWallet, isValidAddress,
  utf8, fromUtf8, fromHex, toB64, fromB64, rpc,
  submitInvoke, submitPayment, submitSetRegularKey, submitAccountSetFlag
} from './xahau.js';
import { history, position, param } from './directory.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from './ripemd160.js';
import {
  groupEncrypt, groupDecrypt, sealGroupState, openGroupState,
  signGroupPayload, verifyGroupPayload
} from './crypto.js';
import { sealGroupSelf, openGroupSelf, sealNoteToPeer, openNoteFromPeer } from './archive.js';

export const DEFAULT_GROUP = {
  addr: 'r4djMiKF9v5at26HcMhsPfawheRTEmdYcz',
  name: 'Orbit Chat',
  desc: 'General public chat on Xahau Testnet',
  isPublic: true,
  epoch: 1,
  keys: { 1: 'S2t2b7x++bUj3ofV4r2IlLXhvVwrsEo8cuIZ0moGO94=' },
  admins: ['rJyRugfFfuMafspUqCy7uY3zPoYYr9SWWU'],
  members: [],
  isDefault: true,
};

const OP_GST = '475354';  // GST
const OP_GMSG = '474D5347'; // GMSG
const OP_JOIN = '4A4F494E'; // JOIN
const OP_BAN = '42414E';    // BAN
const OP_UNBAN = '554E42414E'; // UNBAN
const OP_GRP = '475250';  // GRP
const beforePos = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);

const toB64Url = b => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64Url = s => {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return fromB64(b + '='.repeat((4 - b.length % 4) % 4));
};

export function makeInviteLink(grp) {
  const key = grp.keys?.[grp.epoch];
  if (!key) return '';
  return 'https://testnet.xahauwin.com/account/' + APP_ACCOUNT + '#webapp#g=' + grp.addr +
    '&k=' + toB64Url(fromB64(key)) + '&e=' + (grp.epoch || 1) +
    '&n=' + encodeURIComponent(grp.name || 'Group') + (grp.isPublic ? '&p=1' : '');
}

export function parseInviteLink(raw) {
  const s = String(raw || '').trim();
  const idx = s.lastIndexOf('#g=');
  const query = idx >= 0 ? s.slice(idx + 1) : (s.startsWith('g=') ? s : '');
  if (!query) return null;
  const p = new URLSearchParams(query);
  const addr = p.get('g') || '';
  const k = p.get('k') || '';
  const e = Number(p.get('e') || '1');
  const name = p.get('n') || 'Group';
  const isPublic = p.get('p') === '1';
  if (!isValidAddress(addr) || !k || !Number.isInteger(e) || e < 1) return null;
  const secretBytes = fromB64Url(k);
  if (secretBytes.length !== 32) return null;
  return { addr, secretB64: toB64(secretBytes), epoch: e, name, isPublic };
}

export function parseGroupControl(text) {
  if (!text || text[0] !== '{') return null;
  try {
    const o = JSON.parse(text);
    if ((o._oc === 'ginv' || o._oc === 'gkey') && isValidAddress(o.g) && typeof o.k === 'string' && Number.isInteger(o.e) && o.e >= 1) {
      if (fromB64(o.k).length !== 32) return null;
      return o;
    }
  } catch {}
  return null;
}

export function ensureDefaultGroup(groups) {
  if (!groups[DEFAULT_GROUP.addr]) {
    groups[DEFAULT_GROUP.addr] = {
      ...DEFAULT_GROUP,
      keys: { ...DEFAULT_GROUP.keys },
      admins: [...DEFAULT_GROUP.admins],
      members: [],
      muted: false,
      hidden: false,
      left: false,
      lastLedger: -1,
      requests: [],
      dismissedReq: [],
    };
  } else {
    groups[DEFAULT_GROUP.addr].isDefault = true;
    groups[DEFAULT_GROUP.addr].keys = { ...DEFAULT_GROUP.keys, ...(groups[DEFAULT_GROUP.addr].keys || {}) };
  }
}

export function recoverCreatedGroupsFromOwn(wallet, ownEntries, groups) {
  let changed = false;
  for (const entry of ownEntries) {
    const tx = entry.tx || entry.tx_json;
    if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) continue;
    if (tx.Account !== wallet.address || tx.TransactionType !== 'Invoke' || !tx.Destination) continue;
    if (param(tx, 'OP') !== OP_GST) continue;
    const oca = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4341')?.Memo?.MemoData;
    if (!oca) continue;
    try {
      const info = openGroupSelf(wallet, tx.Destination, fromHex(oca));
      if (!isValidAddress(info.g) || typeof info.k !== 'string' || !Number.isInteger(info.e)) continue;
      const g = groups[info.g] || {
        addr: info.g, name: info.n || 'Group', desc: info.d || '', isPublic: !!info.p,
        epoch: info.e, keys: {}, admins: [wallet.address], members: [wallet.address],
        muted: false, hidden: false, left: false, lastLedger: -1, requests: [], dismissedReq: [],
      };
      if (!g.keys[info.e]) { g.keys[info.e] = info.k; changed = true; }
      if (info.e > (g.epoch || 0)) { g.epoch = info.e; changed = true; }
      if (!groups[info.g]) { groups[info.g] = g; changed = true; }
    } catch {}
  }
  return changed;
}

export async function createGroup(wallet, { name, desc, isPublic, enhancedSecurity }) {
  const cleanName = String(name || '').trim().slice(0, 32);
  const cleanDesc = String(desc || '').trim().slice(0, 80);
  if (!cleanName) throw new Error('Enter a group name.');
  const gw = generateWallet();
  const secret = new Uint8Array(32);
  crypto.getRandomValues(secret);
  const secretB64 = toB64(secret);

  // 1. Activate group account (1 XAH reserve + 200 drops for blackholing)
  const fundRes = await submitPayment(wallet, gw.address, 1000200);
  // 2. Permanently blackhole the group account so nobody controls it
  await submitSetRegularKey(gw, BLACKHOLE_ADDR);
  await submitAccountSetFlag(gw, 4); // asfDisableMaster

  // 3. Post admin-signed initial group state (epoch 1)
  const stateObj = { n: cleanName, d: cleanDesc, admins: [wallet.address], members: [wallet.address] };
  let ogsObj;
  if (isPublic) {
    const canon = JSON.stringify({ e: 1, pub: 1, ...stateObj });
    ogsObj = { v: 1, e: 1, pub: 1, ...stateObj, sig: signGroupPayload(wallet, gw.address, 1, canon) };
  } else {
    const enc = sealGroupState(secret, gw.address, 1, stateObj);
    ogsObj = { v: 1, e: 1, pub: 0, iv: enc.iv, ct: enc.ct, sig: signGroupPayload(wallet, gw.address, 1, enc.ct) };
  }
  const gstMemos = [{ type: utf8('OGS'), data: utf8(JSON.stringify(ogsObj)) }];
  if (!enhancedSecurity) {
    gstMemos.push({
      type: utf8('OCA'),
      data: sealGroupSelf(wallet, gw.address, { g: gw.address, n: cleanName, d: cleanDesc, e: 1, k: secretB64, p: isPublic ? 1 : 0 }),
    });
  }
  const gstRes = await submitInvoke(wallet, {
    destination: gw.address,
    hookParameters: [{ name: utf8('OP'), value: utf8('GST') }],
    memos: gstMemos,
  });

  // 4. If public, announce in app-account catalog (OP=GRP, validated by stateless hook)
  let grpRes = null;
  if (isPublic) {
    const payload = JSON.stringify({ v: 1, g: gw.address, n: cleanName, d: cleanDesc, k: secretB64 });
    grpRes = await submitInvoke(wallet, {
      destination: APP_ACCOUNT,
      hookParameters: [{ name: utf8('OP'), value: utf8('GRP') }],
      memos: [{ type: utf8('OGR'), data: utf8(payload) }],
    });
  }

  return {
    group: {
      addr: gw.address,
      name: cleanName,
      desc: cleanDesc,
      isPublic: !!isPublic,
      epoch: 1,
      keys: { 1: secretB64 },
      admins: [wallet.address],
      members: [wallet.address],
      muted: false,
      hidden: false,
      left: false,
      lastLedger: -1,
      requests: [],
      dismissedReq: [],
    },
    fees: Number(fundRes.fee || 0) + Number(gstRes.fee || 0) + Number(grpRes?.fee || 0),
    reserveDrops: 1000200,
    txs: { fund: fundRes.hash, gst: gstRes.hash, grp: grpRes?.hash || null },
  };
}

export const isGroupBanned = (grp, addr) => !!grp && (grp.banned || []).includes(addr);

function banPayload(action, admin, user) {
  return JSON.stringify({ type: 'OrbitGroup-moderation-v1', action, admin, user });
}
function banMemo(wallet, grp, user, banned) {
  const action = banned ? 'BAN' : 'UNBAN';
  const o = { v: 1, u: user, sig: signGroupPayload(wallet, grp.addr, 0, banPayload(action, wallet.address, user)) };
  return { type: utf8('OGB'), data: utf8(JSON.stringify(o)) };
}
export function recordGroupBan(grp, user, banned, at) {
  if (at && grp.modPos && beforePos(at, grp.modPos) <= 0) return false;
  const next = new Set(grp.banned || []);
  if (banned) next.add(user); else next.delete(user);
  const changed = JSON.stringify([...next]) !== JSON.stringify(grp.banned || []);
  grp.banned = [...next];
  if (banned) grp.requests = (grp.requests || []).filter(r => r.addr !== user);
  if (at) grp.modPos = at;
  return changed;
}
export async function postGroupBan(wallet, grp, user, banned, estimateOnly = false) {
  if (!(grp.admins || []).includes(wallet.address)) throw new Error('Only a group admin can ban or unban users.');
  if (!isValidAddress(user) || user === wallet.address || (grp.admins || []).includes(user)) throw new Error('Choose a valid user who is not a group admin.');
  const action = banned ? 'BAN' : 'UNBAN';
  return submitInvoke(wallet, {
    destination: grp.addr,
    hookParameters: [{ name: utf8('OP'), value: utf8(action) }],
    memos: [banMemo(wallet, grp, user, banned)],
    estimateOnly,
  });
}

export async function postGroupState(wallet, grp, secretBytes, enhancedSecurity, { banUser = null, estimateOnly = false } = {}) {
  const stateObj = { n: grp.name, d: grp.desc || '', admins: grp.admins, members: grp.members };
  let ogsObj;
  if (grp.isPublic) {
    const canon = JSON.stringify({ e: grp.epoch, pub: 1, ...stateObj });
    ogsObj = { v: 1, e: grp.epoch, pub: 1, ...stateObj, sig: signGroupPayload(wallet, grp.addr, grp.epoch, canon) };
  } else {
    const enc = sealGroupState(secretBytes, grp.addr, grp.epoch, stateObj);
    ogsObj = { v: 1, e: grp.epoch, pub: 0, iv: enc.iv, ct: enc.ct, sig: signGroupPayload(wallet, grp.addr, grp.epoch, enc.ct) };
  }
  const memos = [{ type: utf8('OGS'), data: utf8(JSON.stringify(ogsObj)) }];
  if (!enhancedSecurity) {
    memos.push({
      type: utf8('OCA'),
      data: sealGroupSelf(wallet, grp.addr, { g: grp.addr, n: grp.name, d: grp.desc || '', e: grp.epoch, k: toB64(secretBytes), p: grp.isPublic ? 1 : 0 }),
    });
  }
  if (banUser) memos.push(banMemo(wallet, grp, banUser, true));
  return submitInvoke(wallet, {
    destination: grp.addr,
    hookParameters: [{ name: utf8('OP'), value: utf8('GST') }],
    memos,
    estimateOnly,
  });
}

function closePayload(grpAddr, e, admin) {
  return JSON.stringify({ type: 'OrbitGroup-close-v1', g: grpAddr, e, closed: true, admin });
}
export async function closeGroup(wallet, grp, estimateOnly = false) {
  if (!(grp.admins || []).includes(wallet.address)) throw new Error('Only a group admin can delete the group for everyone.');
  if (grp.closed) throw new Error('This group is already deleted.');
  const e = grp.epoch || 1;
  const o = { v: 1, e, pub: grp.isPublic ? 1 : 0, closed: true,
    sig: signGroupPayload(wallet, grp.addr, e, closePayload(grp.addr, e, wallet.address)) };
  return submitInvoke(wallet, {
    destination: grp.addr,
    hookParameters: [{ name: utf8('OP'), value: utf8('GST') }],
    memos: [{ type: utf8('OGS'), data: utf8(JSON.stringify(o)) }],
    estimateOnly,
  });
}
function signerMatches(tx) {
  try {
    const pk = fromHex(tx.SigningPubKey || '');
    return encodeAddress(ripemd160(sha256(pk))) === tx.Account ? pk : null;
  } catch { return null; }
}
function readGroupState(tx) {
  const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4753')?.Memo?.MemoData;
  try { return raw ? JSON.parse(fromUtf8(fromHex(raw))) : null; } catch { return null; }
}
export function verifiedClose(tx, addr, admins) {
  if (tx?.TransactionType !== 'Invoke' || tx.Destination !== addr || param(tx, 'OP') !== OP_GST) return false;
  const st = readGroupState(tx);
  if (!st || st.v !== 1 || st.closed !== true || !(admins || []).includes(tx.Account)) return false;
  const pk = signerMatches(tx);
  return !!pk && verifyGroupPayload(pk, addr, st.e, closePayload(addr, st.e, tx.Account), st.sig);
}

export async function sendGroupMessage(wallet, grp, text, existingMsgs) {
  if (grp.closed) throw new Error('This group was deleted by an admin. You cannot send messages here.');
  if (grp.left) throw new Error('You left this group. Rejoin it before sending messages.');
  if (isGroupBanned(grp, wallet.address)) throw new Error('You are banned in this group. Orbit Chat blocks you from sending messages here.');
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Empty message.');
  const epoch = grp.epoch || 1;
  const keyB64 = grp.keys?.[epoch];
  if (!keyB64) throw new Error('You do not have the current encryption key for this group.');
  let nextN = 0;
  for (const m of existingMsgs) {
    if (m.peerAddr === grp.addr && m.isGroup && m.from === wallet.address && m.epoch === epoch) {
      nextN = Math.max(nextN, (m.n || 0) + 1);
    }
  }
  const { envelope, mkFp } = groupEncrypt(fromB64(keyB64), grp.addr, epoch, wallet.address, nextN, clean);
  const memoBytes = utf8(JSON.stringify(envelope));
  if (memoBytes.length > 1200) throw new Error('Group message is too long.');
  const res = await submitInvoke(wallet, {
    destination: grp.addr,
    hookParameters: [{ name: utf8('OP'), value: utf8('GMSG') }],
    memos: [{ type: utf8('OGM'), data: memoBytes }],
  });
  return {
    res,
    msg: {
      txHash: res.hash,
      peerAddr: grp.addr,
      isGroup: true,
      from: wallet.address,
      to: grp.addr,
      text: clean,
      date: res.date || Math.floor(Date.now() / 1000) - 946684800,
      out: true,
      ledger: res.ledger,
      index: res.index || 0,
      epoch,
      n: nextN,
      mkFp,
      fee: res.fee,
    },
  };
}

export async function sendJoinRequest(wallet, groupAddr, adminXPub, noteText) {
  if (!isValidAddress(groupAddr)) throw new Error('Invalid group address.');
  const memos = [];
  const cleanNote = String(noteText || '').trim().slice(0, 140);
  if (cleanNote && adminXPub) {
    memos.push({ type: utf8('OGJ'), data: sealNoteToPeer(adminXPub, groupAddr, wallet.address, cleanNote) });
  } else if (cleanNote) {
    memos.push({ type: utf8('OGJ'), data: utf8(cleanNote) });
  }
  return submitInvoke(wallet, {
    destination: groupAddr,
    hookParameters: [{ name: utf8('OP'), value: utf8('JOIN') }],
    memos: memos.length ? memos : undefined,
  });
}

export async function syncGroup(wallet, id, grp, seenTx, saveMessage, unavailableSet = new Set()) {
  const entries = await history(grp.addr, { forward: true, min: grp.lastLedger });
  let maxLedger = grp.lastLedger;
  let stateChanged = false;
  let newMsgs = 0;

  entries.sort((a, b) => beforePos(position(a), position(b)));
  for (const entry of entries) {
    const tx = entry.tx || entry.tx_json;
    if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) continue;
    const [ledger, index] = position(entry);
    maxLedger = Math.max(maxLedger, ledger);
    if (tx.TransactionType !== 'Invoke' || tx.Destination !== grp.addr) continue;
    const op = param(tx, 'OP');
    const h = tx.hash || entry.hash;

    if (op === OP_GST && readGroupState(tx)?.closed === true) {
      if (!grp.closed && verifiedClose(tx, grp.addr, grp.admins || [])) {
        grp.closed = true;
        stateChanged = true;
      }
      continue;
    }
    if (grp.closed) continue;

    if (op === OP_GST) {
      const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4753')?.Memo?.MemoData;
      if (!raw) continue;
      try {
        const st = JSON.parse(fromUtf8(fromHex(raw)));
        if (st?.v !== 1 || !Number.isInteger(st.e) || st.e < 1) continue;
        // Verify sender is an authorized admin (or initial creator if admins empty)
        if (grp.admins.length > 0 && !grp.admins.includes(tx.Account)) continue;
        const pubKey = tx.SigningPubKey ? fromHex(tx.SigningPubKey) : null;
        if (st.pub === 1) {
          if (st.sig && pubKey) {
            const canon = JSON.stringify({ e: st.e, pub: 1, n: st.n, d: st.d, admins: st.admins, members: st.members });
            if (!verifyGroupPayload(pubKey, grp.addr, st.e, canon, st.sig)) continue;
          }
          if (st.e >= (grp.stateEpoch || 0)) {
            if (st.n) grp.name = st.n;
            if (typeof st.d === 'string') grp.desc = st.d;
            if (Array.isArray(st.admins) && st.admins.length) grp.admins = st.admins;
            if (Array.isArray(st.members)) grp.members = st.members;
            grp.stateEpoch = st.e;
            grp.epoch = Math.max(grp.epoch || 1, st.e);
            stateChanged = true;
          }
        } else if (st.pub === 0 && st.iv && st.ct) {
          if (st.sig && pubKey && !verifyGroupPayload(pubKey, grp.addr, st.e, st.ct, st.sig)) continue;
          const keyB64 = grp.keys?.[st.e];
          if (keyB64) {
            const dec = openGroupState(fromB64(keyB64), grp.addr, st.e, st.iv, st.ct);
            if (st.e >= (grp.stateEpoch || 0)) {
              if (dec.n) grp.name = dec.n;
              if (typeof dec.d === 'string') grp.desc = dec.d;
              if (Array.isArray(dec.admins) && dec.admins.length) grp.admins = dec.admins;
              if (Array.isArray(dec.members)) grp.members = dec.members;
              grp.stateEpoch = st.e;
              grp.epoch = Math.max(grp.epoch || 1, st.e);
              delete grp.removedEpoch;
              stateChanged = true;
            }
          } else if (st.e > (grp.epoch || 0)) {
            grp.removedEpoch = st.e;
            stateChanged = true;
          }
        }
      } catch {}
    }
    if (op === OP_BAN || op === OP_UNBAN || op === OP_GST) {
      const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4742')?.Memo?.MemoData;
      if (raw) {
        try {
          const b = JSON.parse(fromUtf8(fromHex(raw)));
          const pk = tx.SigningPubKey ? fromHex(tx.SigningPubKey) : null;
          const banned = op !== OP_UNBAN;
          // Authorization is checked against the admins at this point in the ledger.
          const authorized = (grp.admins || []).includes(tx.Account);
          if (b?.v === 1 && isValidAddress(b.u) && pk && authorized &&
              encodeAddress(ripemd160(sha256(pk))) === tx.Account &&
              !(grp.admins || []).includes(b.u) &&
              verifyGroupPayload(pk, grp.addr, 0, banPayload(banned ? 'BAN' : 'UNBAN', tx.Account, b.u), b.sig)) {
            if (recordGroupBan(grp, b.u, banned, [ledger, index])) stateChanged = true;
          }
        } catch {}
      }
    }
    if (op === OP_GMSG) {
      if (seenTx.has(h) && !unavailableSet.has(h)) continue;
      const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F474D')?.Memo?.MemoData;
      if (!raw) continue;
      try {
        const env = JSON.parse(fromUtf8(fromHex(raw)));
        if (env?.v !== 1 || !Number.isInteger(env.e) || !Number.isInteger(env.n) || !env.iv || !env.ct) continue;
        const msg = {
          txHash: h,
          peerAddr: grp.addr,
          isGroup: true,
          from: tx.Account,
          to: grp.addr,
          text: '🔒 Encrypted group message — key unavailable',
          unavailable: true,
          date: tx.date || 0,
          out: tx.Account === wallet.address,
          ledger,
          index,
          epoch: env.e,
          n: env.n,
        };
        const keyB64 = grp.keys?.[env.e];
        if (keyB64) {
          try {
            const dec = groupDecrypt(fromB64(keyB64), grp.addr, env.e, tx.Account, env);
            msg.text = dec.text;
            msg.mkFp = dec.mkFp;
            delete msg.unavailable;
          } catch {}
        }
        await saveMessage(msg);
        newMsgs++;
      } catch {}
    } else if (op === OP_JOIN) {
      if (tx.Account === grp.addr || isGroupBanned(grp, tx.Account)) continue;
      const dismissed = new Set(grp.dismissedReq || []);
      if (dismissed.has(tx.Account) || (grp.members || []).includes(tx.Account)) continue;
      const existing = (grp.requests || []).find(r => r.addr === tx.Account);
      if (existing) continue;
      let note = '';
      const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F474A')?.Memo?.MemoData;
      if (raw && (grp.admins || []).includes(wallet.address)) {
        try { note = openNoteFromPeer(id.xPriv, grp.addr, tx.Account, fromHex(raw)); }
        catch {
          try { const t = fromUtf8(fromHex(raw)); if (t.length <= 140 && /^[\x20-\x7e\u00a0-\uffff]+$/.test(t)) note = t; } catch {}
        }
      }
      grp.requests = [...(grp.requests || []), { addr: tx.Account, note, hash: h, date: tx.date || 0, ledger, index }];
      stateChanged = true;
    }
  }

  if (maxLedger > grp.lastLedger) { grp.lastLedger = maxLedger; stateChanged = true; }
  return { stateChanged, newMsgs };
}

// On-demand public group catalog (paginated, cached, newest first, max 3 pages; NEVER called at login).
let catalogCache = [];
let catalogLedger = -1;
let catalogLoadedAt = 0;
let catalogQueue = Promise.resolve();

// Serialize reads so overlapping requests cannot overwrite the shared catalog cache.
function readCatalog(store, force = false) {
  const run = catalogQueue.then(() => readCatalogNow(store, force));
  catalogQueue = run.catch(() => {});
  return run;
}

async function readCatalogNow(store, force = false) {
  if (!force && catalogLoadedAt && Date.now() - catalogLoadedAt < 20000) return catalogCache;
  if (store && catalogLedger < 0) {
    try {
      const c = await store.get('meta', 'catalog-v1:' + APP_ACCOUNT);
      if (c) { catalogCache = c.items || []; catalogLedger = c.ledger ?? -1; }
    } catch {}
  }
  const byAddr = new Map(catalogCache.map(x => [x.addr, x]));
  if (!byAddr.has(DEFAULT_GROUP.addr)) {
    byAddr.set(DEFAULT_GROUP.addr, {
      addr: DEFAULT_GROUP.addr, name: DEFAULT_GROUP.name, desc: DEFAULT_GROUP.desc,
      secretB64: DEFAULT_GROUP.keys[1], ledger: 0,
    });
  }
  let marker, newest = catalogLedger;
  for (let page = 0; page < 3; page++) {
    const r = await rpc('account_tx', {
      account: APP_ACCOUNT, ledger_index_min: -1, ledger_index_max: -1,
      limit: 100, forward: false, ...(marker ? { marker } : {}),
    });
    if (!r.transactions) throw new Error('Could not load public groups.');
    let reached = false;
    for (const e of r.transactions) {
      const tx = e.tx || e.tx_json;
      if (!tx || e.meta?.TransactionResult !== 'tesSUCCESS' || e.validated === false) continue;
      const [ledger] = position(e);
      newest = Math.max(newest, ledger);
      if (ledger < catalogLedger) { reached = true; break; }
      if (tx.TransactionType !== 'Invoke' || tx.Destination !== APP_ACCOUNT || param(tx, 'OP') !== OP_GRP) continue;
      const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4752')?.Memo?.MemoData;
      if (!raw) continue;
      try {
        const o = JSON.parse(fromUtf8(fromHex(raw)));
        if (o?.v === 1 && isValidAddress(o.g) && typeof o.n === 'string' && typeof o.k === 'string' && fromB64(o.k).length === 32) {
          if (!byAddr.has(o.g) || ledger >= (byAddr.get(o.g).ledger || 0)) {
            byAddr.set(o.g, { addr: o.g, name: o.n.slice(0, 32), desc: String(o.d || '').slice(0, 80), secretB64: o.k, creator: tx.Account, ledger });
          }
        }
      } catch {}
    }
    marker = r.marker;
    if (reached || !marker) break;
  }
  catalogLedger = newest;
  catalogLoadedAt = Date.now();
  catalogCache = [...byAddr.values()].sort((a, b) => (b.ledger || 0) - (a.ledger || 0));
  if (store) {
    await store.put('meta', { key: 'catalog-v1:' + APP_ACCOUNT, ledger: catalogLedger, items: catalogCache }).catch(() => {});
  }
  return catalogCache;
}

const closedCatalog = new Set();
export async function loadCatalog(store, force = false) {
  const items = await readCatalog(store, force);
  const visible = [];
  // Check each catalog entry's group history only when the user opens the catalog.
  for (let i = 0; i < items.length; i += 4) {
    const batch = items.slice(i, i + 4);
    const closed = await Promise.all(batch.map(async item => {
      if (closedCatalog.has(item.addr)) return true;
      const entries = await history(item.addr, { forward: true });
      entries.sort((a, b) => beforePos(position(a), position(b)));
      let admins = item.addr === DEFAULT_GROUP.addr ? [...DEFAULT_GROUP.admins] : [];
      for (const entry of entries) {
        const tx = entry.tx || entry.tx_json;
        if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) continue;
        if (tx.TransactionType !== 'Invoke' || tx.Destination !== item.addr || param(tx, 'OP') !== OP_GST) continue;
        if (verifiedClose(tx, item.addr, admins)) {
          closedCatalog.add(item.addr);
          return true;
        }
        const st = readGroupState(tx);
        const pk = signerMatches(tx);
        if (!st || st.v !== 1 || st.pub !== 1 || !pk || !st.sig) continue;
        if (admins.length && !admins.includes(tx.Account)) continue;
        const canon = JSON.stringify({ e: st.e, pub: 1, n: st.n, d: st.d, admins: st.admins, members: st.members });
        if (verifyGroupPayload(pk, item.addr, st.e, canon, st.sig) && Array.isArray(st.admins) && st.admins.length) admins = st.admins;
      }
      return false;
    }));
    batch.forEach((item, j) => { if (!closed[j]) visible.push(item); });
  }
  return visible;
}
