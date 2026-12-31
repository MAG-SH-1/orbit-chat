import { IS_MAINNET, MAINNET_GROUP, EXPLORER_BASE } from './network.js';
import { verifySender, loadRoleBindings, delegatedMains } from './chatbind.js';
import {
  APP_ACCOUNT, BLACKHOLE_ADDR, encodeAddress, concat, generateWallet, isValidAddress,
  utf8, fromUtf8, fromHex, toHex, toB64, fromB64, rpc, walletFromSeed,
  submitInvoke, submitPayment, submitSetRegularKey, submitAccountSetFlag
} from './xahau.js';
import { history, position, param, latestRegistration } from './directory.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from './ripemd160.js';
import {
  groupEncrypt, groupDecrypt, sealGroupState, openGroupState,
  signGroupPayload, verifyGroupPayload
} from './crypto.js';
import { sealGroupSelf, openGroupSelf, sealNoteToPeer, openNoteFromPeer, sealRotationKey, openRotationKey } from './archive.js';

export const DEFAULT_GROUP = IS_MAINNET ? MAINNET_GROUP : {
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
  return EXPLORER_BASE + '/account/' + APP_ACCOUNT + '#webapp#g=' + grp.addr +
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
    let oca = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4341')?.Memo?.MemoData;
    const savedRotation = rotationBlob(tx);
    if (!oca && savedRotation?.self.length) {
      oca = Array.from(savedRotation.self, b => b.toString(16).padStart(2, '0')).join('');
    }
    if (!oca) continue;
    try {
      const info = openGroupSelf(wallet, tx.Destination, fromHex(oca));
      if (!isValidAddress(info.g) || typeof info.k !== 'string' || !Number.isInteger(info.e)) continue;
      const g = groups[info.g] || {
        addr: info.g, name: info.n || 'Group', desc: info.d || '', isPublic: !!info.p,
        epoch: info.e, keys: {}, admins: [wallet.address], members: [wallet.address],
        muted: false, hidden: false, left: false, lastLedger: -1, requests: [], dismissedReq: [],
      };
      g.keys = g.keys || {};
      if (!g.keys[info.e]) {
        g.keys[info.e] = info.k;
        g.lastLedger = -1;
        changed = true;
      }
      if (info.e > (g.epoch || 0)) { g.epoch = info.e; g.lastLedger = -1; changed = true; }
      if (!groups[info.g]) { groups[info.g] = g; changed = true; }
    } catch {}
  }
  return changed;
}

const pendingGroupsKey = 'pending-groups-v1:' + APP_ACCOUNT;

export async function loadPendingGroups(store) {
  return (await store.get('meta', pendingGroupsKey))?.items || [];
}
async function savePendingGroup(store, pending, remove = false) {
  const items = (await loadPendingGroups(store)).filter(p => p.addr !== pending.addr);
  if (!remove) items.push(pending);
  await store.put('meta', { key: pendingGroupsKey, items: structuredClone(items) });
}
export async function removePendingGroup(store, pending) {
  await savePendingGroup(store, pending, true);
}

async function creationAccount(addr) {
  const r = await rpc('account_info', { account: addr, ledger_index: 'validated' });
  if (r.account_data) return r.account_data;
  if (r.error === 'actNotFound') return null;
  throw new Error('Could not read the group account: ' + (r.error || 'unknown ledger error'));
}

// Returns the confirmed transaction, or null if no earlier transaction can still succeed.
async function creationAttempt(previous) {
  if (!previous?.hash) return null;
  const t = await rpc('tx', { transaction: previous.hash });
  if (t.validated) {
    if (t.meta?.TransactionResult === 'tesSUCCESS')
      return { hash: previous.hash, fee: Number((t.tx_json || t).Fee || 0) };
    return null;
  }
  if (t.error && t.error !== 'txnNotFound')
    throw new Error('Could not check an earlier setup transaction: ' + t.error);
  const l = await rpc('ledger', { ledger_index: 'validated' });
  const current = Number(l.ledger_index || l.ledger?.ledger_index);
  if (!current) throw new Error('Could not check the current ledger. Try again.');
  if (current <= previous.lastLedger + 5)
    throw new Error('An earlier setup transaction is still awaiting confirmation. Retry shortly.');
  return null;
}

export async function createGroup(wallet, { name, desc, isPublic, enhancedSecurity, store, pending = null }) {
  const cleanName = String(name || '').trim().slice(0, 32);
  const cleanDesc = String(desc || '').trim().slice(0, 80);
  if (!pending && !cleanName) throw new Error('Enter a group name.');

  let gw, secret, saved;
  if (pending) {
    saved = openGroupSelf(wallet, pending.addr, fromHex(pending.sealed));
    gw = walletFromSeed(saved.groupSeed);
    if (gw.address !== pending.addr) throw new Error('Saved group setup does not match its address.');
    secret = fromB64(saved.k);
  } else {
    gw = generateWallet();
    secret = new Uint8Array(32);
    crypto.getRandomValues(secret);
    saved = { n: cleanName, d: cleanDesc, p: isPublic ? 1 : 0, k: toB64(secret), groupSeed: gw.seed, enhanced: !!enhancedSecurity };
    pending = {
      addr: gw.address, name: cleanName, isPublic: !!isPublic,
      sealed: toHex(sealGroupSelf(wallet, gw.address, saved)), steps: {}, error: '',
    };
  }
  isPublic = !!pending.isPublic;
  const secretB64 = toB64(secret);
  const persist = async () => { if (store) await store.put('meta', {
    key: pendingGroupsKey,
    items: [...(await loadPendingGroups(store)).filter(p => p.addr !== pending.addr), structuredClone(pending)],
  }); };
  await persist();

  let fees = 0, reserveDrops = 0;
  async function step(name, send) {
    const previous = pending.steps[name];
    const confirmed = await creationAttempt(previous);
    if (confirmed) return confirmed;
    const result = await send(async tx => {
      pending.steps[name] = { hash: tx.hash, lastLedger: tx.lastLedger };
      await persist();
    });
    pending.steps[name] = { ...pending.steps[name], done: true };
    fees += Number(result.fee || 0);
    if (name === 'fund') reserveDrops = 1000200;
    await persist();
    return result;
  }

  try {
    // 1. Always use the same saved account. An existing account is never funded again.
    let account = await creationAccount(gw.address);
    let fundRes = { fee: 0, hash: pending.steps.fund?.hash || null };
    if (!account) {
      fundRes = await step('fund', onSubmit => submitPayment(wallet, gw.address, 1000200, onSubmit));
      account = await creationAccount(gw.address);
      if (!account) throw new Error('The funded group account is not visible yet. Retry shortly.');
    }

    // 2. Permanently blackhole the group account so nobody controls it.
    if (account.RegularKey !== BLACKHOLE_ADDR && !(Number(account.Flags || 0) & 0x00100000)) {
      await step('regularKey', onSubmit => submitSetRegularKey(gw, BLACKHOLE_ADDR, onSubmit));
    }
    account = await creationAccount(gw.address);
    if (!account) throw new Error('The group account is not visible yet. Retry shortly.');
    if (!(Number(account.Flags || 0) & 0x00100000)) {
      if (account.RegularKey !== BLACKHOLE_ADDR) throw new Error('The group account is not ready to be blackholed.');
      await step('disableMaster', onSubmit => submitAccountSetFlag(gw, 4, onSubmit));
    }
    account = await creationAccount(gw.address);
    if (!account || account.RegularKey !== BLACKHOLE_ADDR || !(Number(account.Flags || 0) & 0x00100000))
      throw new Error('Could not verify that the group account is blackholed. Retry shortly.');

    // 3. Reuse the initial signed state if an earlier attempt reached the ledger.
    const entries = await history(gw.address, { forward: true });
    entries.sort((a, b) => beforePos(position(a), position(b)));
    let gstRes = null;
    for (const entry of entries) {
      const tx = entry.tx || entry.tx_json;
      if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || tx.Account !== wallet.address ||
          tx.TransactionType !== 'Invoke' || tx.Destination !== gw.address || param(tx, 'OP') !== OP_GST) continue;
      const st = readGroupState(tx);
      const pk = signerMatches(tx);
      if (!st || st.v !== 1 || st.e !== 1 || !pk || !st.sig || st.closed) continue;
      try {
        if (isPublic) {
          if (st.pub === 1 && verifyGroupPayload(pk, gw.address, 1, publicCanon(st), st.sig) && (st.admins || []).includes(wallet.address))
            gstRes = { hash: tx.hash || entry.hash, fee: 0 };
        } else if (st.pub === 0 && verifyGroupPayload(pk, gw.address, 1, st.ct, st.sig)) {
          const data = openGroupState(secret, gw.address, 1, st.iv, st.ct);
          if ((data.admins || []).includes(wallet.address)) gstRes = { hash: tx.hash || entry.hash, fee: 0 };
        }
      } catch {}
      if (gstRes) break;
    }
    if (!gstRes) {
      const stateObj = { n: saved.n, d: saved.d, admins: [wallet.address], members: [wallet.address] };
      let ogsObj;
      if (isPublic) {
        ogsObj = { v: 1, e: 1, pub: 1, ...stateObj };
        ogsObj.sig = signGroupPayload(wallet, gw.address, 1, publicCanon(ogsObj));
      } else {
        const enc = sealGroupState(secret, gw.address, 1, stateObj);
        ogsObj = { v: 1, e: 1, pub: 0, iv: enc.iv, ct: enc.ct, sig: signGroupPayload(wallet, gw.address, 1, enc.ct) };
      }
      const memos = [{ type: utf8('OGS'), data: utf8(JSON.stringify(ogsObj)) }];
      if (!saved.enhanced) {
        memos.push({
          type: utf8('OCA'),
          data: sealGroupSelf(wallet, gw.address, { g: gw.address, n: saved.n, d: saved.d, e: 1, k: secretB64, p: isPublic ? 1 : 0 }),
        });
      }
      gstRes = await step('gst', onSubmit => submitInvoke(wallet, {
        destination: gw.address,
        hookParameters: [{ name: utf8('OP'), value: utf8('GST') }],
        memos, onSubmit,
      }));
    }

    // 4. If public, announce in the app-account catalog.
    let grpRes = null;
    if (isPublic) {
      const payload = JSON.stringify({ v: 1, g: gw.address, n: saved.n, d: saved.d, k: secretB64 });
      if (pending.steps.grp?.done) grpRes = { hash: pending.steps.grp.hash, fee: 0 };
      else grpRes = await step('grp', onSubmit => submitInvoke(wallet, {
        destination: APP_ACCOUNT,
        hookParameters: [{ name: utf8('OP'), value: utf8('GRP') }],
        memos: [{ type: utf8('OGR'), data: utf8(payload) }], onSubmit,
      }));
    }

    return {
      pending,
      group: {
        addr: gw.address, name: saved.n, desc: saved.d, isPublic: !!isPublic,
        epoch: 1, keys: { 1: secretB64 }, admins: [wallet.address], members: [wallet.address],
        muted: false, hidden: false, left: false, lastLedger: -1, requests: [], dismissedReq: [],
      },
      fees, reserveDrops,
      txs: { fund: fundRes.hash, gst: gstRes.hash, grp: grpRes?.hash || null },
    };
  } catch (err) {
    pending.error = String(err.message || err);
    try { await persist(); } catch {}
    throw err;
  }
}

export const isGroupBanned = (grp, addr) => !!grp &&
  ((grp.banned || []).includes(addr) || delegatedMains(addr).some(m => (grp.banned || []).includes(m)));

export function groupRole(grp, addr, at = null) {
  if (!grp || !addr) return '';
  const ids = [addr, ...delegatedMains(addr, at).filter(m => !(grp.banned || []).includes(m))];
  if (ids.some(u => (grp.admins || []).includes(u))) return 'admin';
  if (ids.some(u => (grp.mods || []).includes(u))) return 'moderator';
  return '';
}
async function loadGroupRoleBindings(grp, entries, initial = []) {
  const users = new Set([...initial, ...(grp?.admins || []), ...(grp?.mods || [])]);
  for (const s of grp?.pollHistory || []) {
    for (const u of [...(s.admins || []), ...(s.mods || [])]) users.add(u);
  }
  for (const entry of entries) {
    const tx = entry.tx || entry.tx_json;
    if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || tx.TransactionType !== 'Invoke' || param(tx, 'OP') !== OP_GST) continue;
    let st = readGroupState(tx);
    if (!st || st.closed) continue;
    if (st.pub === 0) {
      const keys = [...Object.entries(grp?.keys || {}).filter(([e]) => Number(e) === st.e).map(([, k]) => k),
        ...(grp?.keyCandidates || []).filter(c => c.e === st.e).map(c => c.k)];
      let decoded = null;
      for (const k of keys) {
        try { decoded = openGroupState(fromB64(k), tx.Destination, st.e, st.iv, st.ct); break; } catch {}
      }
      st = decoded;
    }
    if (!st) continue;
    for (const list of [st.admins, st.mods]) if (Array.isArray(list)) for (const u of list) if (typeof u === 'string') users.add(u);
  }
  await loadRoleBindings([...users]);
}
export function mayBan(grp, actor, user) {
  const role = groupRole(grp, actor, grp?.actionAt || null), target = groupRole(grp, user, grp?.actionAt || null);
  if (!isValidAddress(user) || actor === user || target === 'admin') return false;
  if (role === 'admin') return true;
  return role === 'moderator' && target === '';
}
export function mayInvite(grp, actor) {
  return groupRole(grp, actor) === 'admin' || (!!grp && !grp.isPublic && groupRole(grp, actor) === 'moderator');
}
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
  if (banned) {
    grp.requests = (grp.requests || []).filter(r => r.addr !== user);
    if ((grp.mods || []).includes(user)) grp.mods = grp.mods.filter(m => m !== user);
  }
  if (at) grp.modPos = at;
  return changed;
}
export async function postGroupBan(wallet, grp, user, banned, estimateOnly = false) {
  if (!['admin', 'moderator'].includes(groupRole(grp, wallet.address))) throw new Error('Only a group admin or moderator can ban or unban users.');
  if (!mayBan(grp, wallet.address, user)) throw new Error('You cannot ban or unban this user with your role.');
  const action = banned ? 'BAN' : 'UNBAN';
  return submitInvoke(wallet, {
    destination: grp.addr,
    hookParameters: [{ name: utf8('OP'), value: utf8(action) }],
    memos: [banMemo(wallet, grp, user, banned)],
    estimateOnly,
  });
}

function stateContent(st) {
  return {
    n: st.n, d: st.d, admins: st.admins, members: st.members,
    ...(st.mods !== undefined ? { mods: st.mods } : {}),
    ...(st.act !== undefined ? { act: st.act } : {}),
    ...(st.av != null ? { av: st.av } : {}),
  };
}
function publicCanon(st) {
  return JSON.stringify({ e: st.e, pub: 1, ...stateContent(st) });
}
function withoutUser(grp, user) {
  return {
    admins: (grp.admins || []).filter(a => a !== user),
    mods: (grp.mods || []).filter(a => a !== user),
    members: (grp.members || []).filter(a => a !== user),
  };
}
export function stateWithoutUser(grp, user) {
  return { ...grp, ...withoutUser(grp, user) };
}

export async function postGroupState(wallet, grp, secretBytes, enhancedSecurity, { banUser = null, rejectUser = null, leave = false, estimateOnly = false, rotate = false } = {}) {
  if (!leave && !groupRole(grp, wallet.address)) throw new Error('Only a group admin or moderator can change this group.');
  const stateObj = {
    n: grp.name, d: grp.desc || '', admins: grp.admins, members: grp.members,
    ...((grp.mods || []).length || grp.mods !== undefined ? { mods: (grp.mods || []).filter(m => !grp.admins.includes(m)) } : {}),
    ...(grp.av != null ? { av: grp.av } : {}),
    ...(leave ? { act: { t: 'leave' } } : rejectUser ? { act: { t: 'reject', u: rejectUser } } : {}),
  };
  let ogsObj;
  if (grp.isPublic) {
    ogsObj = { v: 1, e: grp.epoch, pub: 1, ...stateObj };
    ogsObj.sig = signGroupPayload(wallet, grp.addr, grp.epoch, publicCanon(ogsObj));
  } else {
    const enc = sealGroupState(secretBytes, grp.addr, grp.epoch, stateObj);
    ogsObj = { v: 1, e: grp.epoch, pub: 0, iv: enc.iv, ct: enc.ct };
    ogsObj.sig = signGroupPayload(wallet, grp.addr, grp.epoch, enc.ct);
  }
  const memos = [{ type: utf8('OGS'), data: utf8(JSON.stringify(ogsObj)) }];
  const rotation = rotate && !grp.isPublic;
  let blob;
  if (!rotation && !enhancedSecurity) {
    memos.push({
      type: utf8('OCA'),
      data: sealGroupSelf(wallet, grp.addr, { g: grp.addr, n: grp.name, d: grp.desc || '', e: grp.epoch, k: toB64(secretBytes), p: grp.isPublic ? 1 : 0 }),
    });
  }
  if (banUser) memos.push(banMemo(wallet, grp, banUser, true));
  if (rotation) {
    // Store recovery copies in Blob because the combined Memos field is limited in size.
    const recipients = [...new Set([...(grp.admins || []), ...(grp.mods || [])])].filter(u =>
      u !== wallet.address && u !== banUser && !isGroupBanned(grp, u));
    const copies = await Promise.all(recipients.map(async u => {
      const reg = await latestRegistration(u);
      if (!reg) throw new Error('Cannot save a recovery copy of the new group key: ' + u + ' is not registered.');
      return sealRotationKey(reg.xPub, grp.addr, grp.epoch, wallet.address, u, secretBytes);
    }));
    const self = leave ? new Uint8Array(0) : sealGroupSelf(wallet, grp.addr,
      { g: grp.addr, n: grp.name, d: '', e: grp.epoch, k: toB64(secretBytes), p: 0 });
    blob = concat(utf8('OGK1'), new Uint8Array([self.length >> 8, self.length & 255]), self, ...copies);
  }
  return submitInvoke(wallet, {
    destination: grp.addr,
    hookParameters: [{ name: utf8('OP'), value: utf8('GST') }],
    memos,
    ...(blob ? { blob } : {}),
    estimateOnly,
  });
}
function rotationBlob(tx) {
  if (!tx.Blob || !tx.Blob.startsWith('4F474B31')) return null;
  try {
    const b = fromHex(tx.Blob);
    if (b.length < 6) return null;
    const n = (b[4] << 8) | b[5];
    if (b.length < 6 + n) return null;
    return { self: b.slice(6, 6 + n), copies: b.slice(6 + n) };
  } catch { return null; }
}
const sameList = (a = [], b = []) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const validList = a => Array.isArray(a) && a.every(x => isValidAddress(x)) && new Set(a).size === a.length;

export function isGroupMember(grp, user) {
  return !!grp && !grp.closed && !!user && !isGroupBanned(grp, user) &&
    [user, ...delegatedMains(user)].some(u => [...(grp.admins || []), ...(grp.mods || []), ...(grp.members || [])].includes(u));
}
const candidateId = c => JSON.stringify([c.from, c.e, c.k]);
const sameCandidate = (c, from, e, k) => c.from === from && c.e === e && c.k === k;

export function receiveGroupKey(grp, from, ctrl, at = null) {
  const candidates = grp.keyCandidates || [];
  const existing = candidates.find(c => sameCandidate(c, from, ctrl.e, ctrl.k));
  if (existing) {
    if (!existing.dm && !existing.ledgerCopy) {
      existing.dm = true;
      if (at) existing.at = at;
      if (ctrl.r) existing.response = true;
      return true;
    }
    if (existing.dm && !existing.at && at) {
      existing.at = at;
      return true;
    }
    return false;
  }
  if (grp.keys?.[ctrl.e] === ctrl.k && grp.stateEpoch >= ctrl.e) return false;
  grp.keyCandidates = [...candidates, { from, e: ctrl.e, k: ctrl.k, dm: true,
    ...(at ? { at } : {}), ...(ctrl.r ? { response: true } : {}) }];
  grp.lastLedger = -1;
  return true;
}
function keyDeliveryAllowed(grp, c, departures) {
  if (isGroupBanned(grp, c.from)) return false;
  const departure = departures?.get(c.e);
  if (!c.response && departure && departure.from === c.from &&
      (!c.at || beforePos(departure.at, c.at) <= 0)) return true;
  if (!groupRole(grp, c.from)) return false;
  if (c.at) {
    let role = null;
    for (const t of grp.roleTimeline || []) if (beforePos(t[0], c.at) <= 0) role = t;
    const ids = [c.from, ...delegatedMains(c.from, c.at)];
    if (!role || !ids.some(u => role[1].includes(u) || role[2].includes(u))) return false;
  }
  return true;
}
function decodeState(tx, grp, recovery = [], context = null) {
  const st = readGroupState(tx);
  if (!st || st.v !== 1 || !Number.isInteger(st.e) || st.e < 1 || st.closed === true) return null;
  const pk = signerMatches(tx);
  if (!pk || !st.sig) return null;
  let data, receivedKey;
  if (st.pub === 1) {
    if (!verifyGroupPayload(pk, grp.addr, st.e, publicCanon(st), st.sig)) return null;
    data = stateContent(st);
  } else if (st.pub === 0 && st.iv && st.ct) {
    if (!verifyGroupPayload(pk, grp.addr, st.e, st.ct, st.sig)) return null;
    const keys = [];
    if (grp.keys?.[st.e]) keys.push({ k: grp.keys[st.e], existing: true });
    // A delivered key is usable only if its sender held the role when sending and still holds it.
    for (const c of grp.keyCandidates || []) {
      if (c.e !== st.e) continue;
      if (c.dm) {
        if (context?.provisional || c.ledgerCopy) keys.push(c);
        else if (context?.policy) {
          if (context.policy.has(candidateId(c))) keys.push(c);
        } else if (!c.rejected && keyDeliveryAllowed(grp, c, context?.departures)) keys.push(c);
      } else if (!isGroupBanned(grp, c.from) || c.ledgerCopy) {
        // Recovery copies written with the signed group state itself.
        if (c.ledgerCopy || c.from === tx.Account || groupRole(grp, c.from)) keys.push(c);
      }
    }
    for (const c of recovery) if (c.e === undefined || c.e === st.e) keys.push(c);
    for (const c of keys) {
      try {
        data = openGroupState(fromB64(c.k), grp.addr, st.e, st.iv, st.ct);
        if (!c.existing) receivedKey = c.k;
        break;
      } catch {}
    }
    if (!data) return keys.length ? null : { unreadable: true, e: st.e };
  } else return null;
  if (!data || !validList(data.admins) || !data.admins.length || !Array.isArray(data.members)) return null;
  if (data.mods !== undefined && !validList(data.mods)) return null;
  if (data.av != null) {
    const a = data.av;
    if (!(a.t === 'nft' && new RegExp('^[A-F0-9]{64}$','i').test(a.id || '') && isValidAddress(a.o)) &&
        !(a.t === 'gravatar' && new RegExp('^[a-f0-9]{32}$').test(a.h || ''))) return null;
    data = { ...data, av: a.t === 'nft' ? { t: 'nft', id: a.id, o: a.o } : { t: 'gravatar', h: a.h } };
  }
  return { e: st.e, ...data, mods: data.mods || [], receivedKey };
}

function readBan(tx, grpAddr) {
  try {
    const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4742')?.Memo?.MemoData;
    if (!raw) return null;
    const b = JSON.parse(fromUtf8(fromHex(raw)));
    const pk = signerMatches(tx);
    const banned = param(tx, 'OP') !== OP_UNBAN;
    if (b?.v !== 1 || !isValidAddress(b.u) || !pk) return null;
    return verifyGroupPayload(pk, grpAddr, 0, banPayload(banned ? 'BAN' : 'UNBAN', tx.Account, b.u), b.sig)
      ? { user: b.u, banned } : null;
  } catch { return null; }
}

function allowedTransition(grp, tx, next) {
  const actor = tx.Account;
  if (!(grp.admins || []).length) return !next.act;
  if (next.e < (grp.stateEpoch || 0)) return false;
  const role = groupRole(grp, actor, grp.actionAt || null);
  if (JSON.stringify(next.av || null) !== JSON.stringify(grp.av || null)) {
    if (role !== 'admin' || next.act) return false;
    if (next.av?.t === 'nft' && next.av.o !== actor && !delegatedMains(actor, grp.actionAt || null).includes(next.av.o)) return false;
  }
  const oldMembers = grp.members || [], oldMods = grp.mods || [], oldAdmins = grp.admins || [];
  const curEpoch = grp.stateEpoch || grp.epoch || 1;
  const sameSettings = next.n === grp.name && (next.d || '') === (grp.desc || '');

  if (next.act?.t === 'leave') {
    if (!sameSettings) return false;
    if (next.members.includes(actor) || next.admins.includes(actor) || next.mods.includes(actor)) return false;
    if (!sameList(next.members, oldMembers.filter(m => m !== actor))) return false;
    const expectedMods = oldMods.filter(m => m !== actor);
    let expectedAdmins = oldAdmins.filter(a => a !== actor);
    if (role === 'admin' && !expectedAdmins.length) {
      const added = next.admins;
      if (added.length !== 1 || added[0] === actor || isGroupBanned(grp, added[0])) return false;
      expectedAdmins = added;
      if (!oldMembers.includes(added[0]) && !grp.isPublic) return false;
    }
    if (!sameList(next.admins, expectedAdmins)) return false;
    if (!sameList(next.mods, expectedMods.filter(m => !expectedAdmins.includes(m)))) return false;
    if (next.e !== (!grp.isPublic && role === 'admin' ? curEpoch + 1 : curEpoch)) return false;
    return !isGroupBanned(grp, actor) && (role !== '' || oldMembers.includes(actor));
  }
  if (role === 'admin') return true;
  if (role !== 'moderator' || !sameSettings || !sameList(next.admins, oldAdmins)) return false;

  if (next.act?.t === 'reject') {
    return next.e === curEpoch && sameList(next.members, oldMembers) && sameList(next.mods, oldMods);
  }
  if (next.act) return false;
  const ban = readBan(tx, grp.addr);
  if (ban?.banned) {
    const u = ban.user;
    return !grp.isPublic && mayBan(grp, actor, u) && next.e === curEpoch + 1 &&
      sameList(next.mods, oldMods) && sameList(next.members, oldMembers.filter(m => m !== u));
  }
  if (next.e !== curEpoch || !sameList(next.mods, oldMods)) return false;
  const added = next.members.filter(m => !oldMembers.includes(m));
  if (grp.isPublic && !added.every(m => (grp.joinHistory || []).includes(m))) return false;
  return added.length > 0 && oldMembers.every(m => next.members.includes(m)) &&
    added.every(m => isValidAddress(m) && !isGroupBanned(grp, m));
}

function closePayload(grpAddr, e, admin) {
  return JSON.stringify({ type: 'OrbitGroup-close-v1', g: grpAddr, e, closed: true, admin });
}
export async function closeGroup(wallet, grp, estimateOnly = false) {
  if (groupRole(grp, wallet.address) !== 'admin') throw new Error('Only a group admin can delete the group for everyone.');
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
export function verifiedClose(tx, addr, admins, at = null) {
  if (tx?.TransactionType !== 'Invoke' || tx.Destination !== addr || param(tx, 'OP') !== OP_GST) return false;
  const st = readGroupState(tx);
  if (!st || st.v !== 1 || st.closed !== true || ![tx.Account, ...delegatedMains(tx.Account, at)].some(u => (admins || []).includes(u))) return false;
  const pk = signerMatches(tx);
  return !!pk && verifyGroupPayload(pk, addr, st.e, closePayload(addr, st.e, tx.Account), st.sig);
}

export async function sendGroupMessage(wallet, grp, text, existingMsgs, reply = null, mentions = [], extraMemos = []) {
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
  const { envelope, mkFp } = groupEncrypt(fromB64(keyB64), grp.addr, epoch, wallet.address, nextN, clean, reply, mentions);
  const memoBytes = utf8(JSON.stringify(envelope));
  if (memoBytes.length > 1200) throw new Error('Group message is too long.');
  const res = await submitInvoke(wallet, {
    destination: grp.addr,
    hookParameters: [{ name: utf8('OP'), value: utf8('GMSG') }],
    memos: [{ type: utf8('OGM'), data: memoBytes }, ...(extraMemos || [])],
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
      ...(reply ? { reply: { h: reply.h, s: reply.s, a: reply.a } } : {}),
      ...(mentions.length ? { mentions } : {}),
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

async function syncGroupInner(wallet, id, grp, seenTx, saveMessage, unavailableSet = new Set(), context = null) {
  // Rebuild once for groups saved by earlier versions.
  if (grp.rolesVersion !== 2 || grp.keyRecoveryVersion !== 2 || grp.pollHistoryVersion !== 1) {
    grp.lastLedger = -1;
  }
  const full = !(grp.lastLedger >= 0);
  const entries = context?.entries || await history(grp.addr, { forward: true, min: full ? -1 : grp.lastLedger });
  if (context) context.entries = entries;
  let maxLedger = full ? -1 : grp.lastLedger;
  let stateChanged = false;
  let newMsgs = 0;
  entries.sort((a, b) => beforePos(position(a), position(b)));

  await loadGroupRoleBindings(grp, entries, grp.addr === DEFAULT_GROUP.addr ? DEFAULT_GROUP.admins : []);

  if (full) {
    grp.admins = grp.addr === DEFAULT_GROUP.addr ? [...DEFAULT_GROUP.admins] : [];
    grp.mods = [];
    grp.banned = [];
    grp.stateEpoch = 0;
    delete grp.modPos;
    delete grp.rolePos;
    delete grp.joinPos;
    delete grp.missedPrivate;
    delete grp.removedEpoch;
    grp.joinHistory = [];
    grp.roleTimeline = [];
    grp.pollHistory = grp.addr === DEFAULT_GROUP.addr ? [{ at: [-1, 0], time: 0, admins: [...grp.admins], mods: [], members: [], banned: [], closed: false }] : [];
    grp.pollHistoryVersion = 1;
    grp.av = null;
    grp.requests = [];
    grp.closed = false;
    grp.rolesVersion = 2;
    stateChanged = true;
  }

  for (const entry of entries) {
    const tx = entry.tx || entry.tx_json;
    if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) continue;
    const [ledger, index] = position(entry);
    maxLedger = Math.max(maxLedger, ledger);
    if (tx.TransactionType !== 'Invoke' || tx.Destination !== grp.addr) continue;
    const op = param(tx, 'OP');
    const h = tx.hash || entry.hash;
    const at = [ledger, index];
    const seenRole = grp.rolePos && beforePos(at, grp.rolePos) <= 0;

    if (!seenRole && (op === OP_GST || op === OP_BAN || op === OP_UNBAN)) {
      grp.rolePos = at;
      stateChanged = true;
      if (!grp.closed) {
        const before = { admins: [...(grp.admins || [])], mods: [...(grp.mods || [])], isPublic: grp.isPublic, actionAt: at };
        const ban = readBan(tx, grp.addr);
        const banAllowed = !!ban && mayBan(before, tx.Account, ban.user);
        let acceptedState = op !== OP_GST;
        if (op === OP_GST && readGroupState(tx)?.closed === true) {
          acceptedState = false;
          if (verifiedClose(tx, grp.addr, grp.admins || [], at)) grp.closed = true;
        } else if (op === OP_GST) {
          const outer = readGroupState(tx);
          const recovery = [];
          if (outer && outer.pub === 0 && tx.Account === wallet.address) {
            const saved = rotationBlob(tx);
            const oca = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4341')?.Memo?.MemoData;
            for (const copy of [oca ? fromHex(oca) : null, saved?.self?.length ? saved.self : null]) {
              if (!copy) continue;
              try {
                const info = openGroupSelf(wallet, grp.addr, copy);
                if (info.g === grp.addr && info.e === outer.e && typeof info.k === 'string' && fromB64(info.k).length === 32)
                  recovery.push({ k: info.k, e: outer.e, from: tx.Account });
              } catch {}
            }
          }
          if (outer && outer.pub === 0 && id?.xPriv) {
            const saved = rotationBlob(tx);
            if (saved?.copies.length) {
              try {
                const k = openRotationKey(id, wallet.address, grp.addr, outer.e, tx.Account, saved.copies);
                if (k) recovery.push({ k, e: outer.e, from: tx.Account });
              } catch {}
            }
          }
          const st = decodeState(tx, grp, recovery, context);
          if (st?.unreadable) {
            if (!(grp.admins || []).length) grp.missedPrivate = true;
            else if (!grp.isPublic && groupRole(before, tx.Account, at) && st.e > (grp.stateEpoch || 1)) {
              grp.removedEpoch = st.e;
            }
          } else if (st && (grp.isPublic === undefined || !!outer.pub === !!grp.isPublic)) {
            if (grp.missedPrivate && !(grp.admins || []).length) {
              // Later invitees receive only the current private key.
              acceptedState = true;
            } else acceptedState = allowedTransition({ ...grp, actionAt: at }, tx, st);
            if (acceptedState) {
              // Keep decrypted recovery copies for any later verification of this signed state.
              for (const c of recovery) {
                const previous = (grp.keyCandidates || []).find(x => sameCandidate(x, c.from, c.e, c.k));
                if (previous) previous.ledgerCopy = true;
                else grp.keyCandidates = [...(grp.keyCandidates || []), { ...c, ledgerCopy: true }];
              }
              if (context && st.act?.t === 'leave') context.departures.set(st.e, { from: tx.Account, at });
              delete grp.missedPrivate;
              if (st.n) grp.name = st.n;
              if (typeof st.d === 'string') grp.desc = st.d;
              grp.admins = st.admins;
              grp.mods = st.mods.filter(m => !st.admins.includes(m) && !isGroupBanned(grp, m));
              grp.members = st.members;
              grp.requests = (grp.requests || []).filter(r => !st.members.includes(r.addr) &&
                !(st.act?.t === 'reject' && st.act.u === r.addr));
              grp.av = st.av || null;
              grp.stateEpoch = st.e;
              grp.epoch = Math.max(grp.epoch || 1, st.e);
              if (st.receivedKey) {
                let replace = !grp.keys[st.e];
                if (!replace && grp.keys[st.e] !== st.receivedKey && outer.pub === 0) {
                  try { openGroupState(fromB64(grp.keys[st.e]), grp.addr, st.e, outer.iv, outer.ct); }
                  catch { replace = true; }
                }
                if (replace) grp.keys[st.e] = st.receivedKey;
              }
              if (!grp.isPublic && !grp.keys[st.e]) grp.removedEpoch = st.e;
              else if (!grp.isPublic && st.e >= grp.epoch) delete grp.removedEpoch;
            }
          }
        }
        if (ban && banAllowed && (acceptedState || (op === OP_GST && !grp.closed && decodeState(tx, grp)?.unreadable))) {
          const st = op === OP_GST ? decodeState(tx, grp) : null;
          if (!st?.act && (op !== OP_GST || ban.banned)) recordGroupBan(grp, ban.user, ban.banned, at);
        }
        const timeline = grp.roleTimeline || [];
        const last = timeline[timeline.length - 1];
        const roles = [grp.admins || [], grp.mods || []];
        if (!last || JSON.stringify(last.slice(1)) !== JSON.stringify(roles)) {
          grp.roleTimeline = [...timeline, [at, ...roles]];
        }
        const ph = grp.pollHistory || [];
        const snapshot = {
          at,
          time: (tx.date || (entry.close_time_iso ? Math.floor(Date.parse(entry.close_time_iso) / 1000) - 946684800 : 0)) + 946684800,
          admins: [...(grp.admins || [])], mods: [...(grp.mods || [])],
          members: [...(grp.members || [])], banned: [...(grp.banned || [])], closed: !!grp.closed,
        };
        const previous = ph[ph.length - 1];
        const content = x => JSON.stringify([x.admins, x.mods, x.members, x.banned, x.closed]);
        if (!previous || content(previous) !== content(snapshot)) grp.pollHistory = [...ph, snapshot];
      }
    }
    if (grp.closed) continue;

    if (op === OP_GMSG) {
      if (seenTx.has(h) && !unavailableSet.has(h)) continue;
      const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F474D')?.Memo?.MemoData;
      if (!raw) continue;
      let parsedMessage = null;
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
          date: tx.date || (entry.close_time_iso ? Math.floor(Date.parse(entry.close_time_iso) / 1000) - 946684800 : 0),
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
            if (dec.reply) msg.reply = dec.reply;
            if (dec.mentions) msg.mentions = dec.mentions;
            msg.mkFp = dec.mkFp;
            delete msg.unavailable;
          } catch {}
        }
        parsedMessage = msg;
      } catch {}
      if (parsedMessage) {
        if (tx.Account !== wallet.address) {
          let verdict;
          try { verdict = await verifySender(tx.Account, tx, [ledger || 0, index || 0]); }
          catch (err) { grp.lastLedger = -1; throw err; }
          if (!verdict.ok) { seenTx.add(h); continue; }
          if (verdict.main) parsedMessage.linkedMain = verdict.main;
        }
        try { await saveMessage(parsedMessage); }
        catch (err) { grp.lastLedger = -1; throw err; }
        newMsgs++;
      }
    } else if (op === OP_JOIN) {
      if (grp.joinPos && beforePos(at, grp.joinPos) <= 0) continue;
      grp.joinPos = at;
      stateChanged = true;
      if (!(grp.joinHistory || []).includes(tx.Account)) grp.joinHistory = [...(grp.joinHistory || []), tx.Account];
      if (tx.Account === grp.addr || isGroupBanned(grp, tx.Account)) continue;
      const dismissed = new Set(grp.dismissedReq || []);
      if (dismissed.has(tx.Account) || (grp.members || []).includes(tx.Account)) continue;
      const existing = (grp.requests || []).find(r => r.addr === tx.Account);
      if (existing) continue;
      let note = '';
      const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F474A')?.Memo?.MemoData;
      if (raw && groupRole(grp, wallet.address)) {
        try { note = openNoteFromPeer(id.xPriv, grp.addr, tx.Account, fromHex(raw)); }
        catch {
          try { const t = fromUtf8(fromHex(raw)); if (t.length <= 140 && /^[\x20-\x7e\u00a0-\uffff]+$/.test(t)) note = t; } catch {}
        }
      }
      grp.requests = [...(grp.requests || []), { addr: tx.Account, note, hash: h, date: tx.date || 0, ledger, index }];
      stateChanged = true;
    }
  }

  if (grp.keyRecoveryVersion !== 2) {
    grp.keyRecoveryVersion = 2;
    stateChanged = true;
  }
  const latestRoles = (grp.roleTimeline || []).at(-1);
  if (latestRoles) {
    const admins = [...latestRoles[1]];
    const mods = latestRoles[2].filter(u => !admins.includes(u) && !isGroupBanned(grp, u));
    if (JSON.stringify(grp.admins || []) !== JSON.stringify(admins) || JSON.stringify(grp.mods || []) !== JSON.stringify(mods)) {
      grp.admins = admins;
      grp.mods = mods;
      stateChanged = true;
    }
  }
  if (!grp.isPublic && grp.removedEpoch && grp.stateEpoch >= grp.removedEpoch && grp.keys?.[grp.stateEpoch]) {
    delete grp.removedEpoch;
    stateChanged = true;
  }
  if (maxLedger > grp.lastLedger) { grp.lastLedger = maxLedger; stateChanged = true; }
  return { stateChanged, newMsgs };
}

const groupSyncQueues = new WeakMap();
const lastRoleReconciliation = new WeakMap();
async function syncWithKeyChecks(wallet, id, grp, seenTx, saveMessage, unavailableSet) {
  // Periodically replay the ledger so cached roles cannot remain stale on either side.
  const reconcile = Date.now() - (lastRoleReconciliation.get(grp) || 0) >= 20000;
  if (reconcile) grp.lastLedger = -1;
  const context = { departures: new Map(), provisional: false };
  // Identify deliveries saved by earlier versions.
  const pending = (grp.keyCandidates || []).filter(c => c.dm && !c.ledgerCopy && !grp.keys?.[c.e]);
  if (!grp.isPublic && pending.length) {
    const full = !(grp.lastLedger >= 0) || grp.rolesVersion !== 2 || grp.keyRecoveryVersion !== 2 || grp.pollHistoryVersion !== 1;
    if (full || pending.some(c => !c.rejected)) {
      const draft = structuredClone(grp);
      const probe = { departures: new Map(), provisional: true };
      await syncGroupInner(wallet, id, draft, new Set(seenTx), async () => {}, new Set(unavailableSet), probe);
      context.entries = probe.entries;
      context.departures = probe.departures;
      context.policy = new Set();
      for (const c of grp.keyCandidates || []) {
        if (!c.dm) continue;
        const allowed = c.ledgerCopy || keyDeliveryAllowed(draft, c, probe.departures);
        if (allowed) {
          context.policy.add(candidateId(c));
          delete c.rejected;
        } else c.rejected = true;
      }
    }
  }
  const result = await syncGroupInner(wallet, id, grp, seenTx, saveMessage, unavailableSet, context);
  if (reconcile) lastRoleReconciliation.set(grp, Date.now());
  return result;
}
export async function syncGroup(wallet, id, grp, seenTx, saveMessage, unavailableSet = new Set()) {
  const previous = groupSyncQueues.get(grp) || Promise.resolve();
  const run = previous.catch(() => {}).then(() => syncWithKeyChecks(wallet, id, grp, seenTx, saveMessage, unavailableSet));
  groupSyncQueues.set(grp, run);
  try { return await run; }
  finally { if (groupSyncQueues.get(grp) === run) groupSyncQueues.delete(grp); }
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
const catalogAvatars = new Map();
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
      await loadGroupRoleBindings(null, entries, item.addr === DEFAULT_GROUP.addr ? DEFAULT_GROUP.admins : []);
      const catalogState = { admins: item.addr === DEFAULT_GROUP.addr ? [...DEFAULT_GROUP.admins] : [], mods: [], members: [], banned: [], stateEpoch: 0 };
      for (const entry of entries) {
        const tx = entry.tx || entry.tx_json;
        if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) continue;
        if (tx.TransactionType !== 'Invoke' || tx.Destination !== item.addr) continue;
        const op = param(tx, 'OP');
        if (op === OP_JOIN) {
          catalogState.joinHistory = [...(catalogState.joinHistory || []), tx.Account];
          continue;
        }
        if (op === OP_BAN || op === OP_UNBAN) {
          const ban = readBan(tx, item.addr);
          if (ban && mayBan(catalogState, tx.Account, ban.user)) recordGroupBan(catalogState, ban.user, ban.banned);
          continue;
        }
        if (op !== OP_GST) continue;
        if (verifiedClose(tx, item.addr, catalogState.admins, position(entry))) {
          closedCatalog.add(item.addr);
          return true;
        }
        const catalogGroup = { addr: item.addr, isPublic: true, ...catalogState };
        const st = readGroupState(tx);
        if (!st || st.v !== 1 || st.pub !== 1) continue;
        const next = decodeState(tx, catalogGroup);
        if (next && !next.unreadable && allowedTransition({ ...catalogGroup, actionAt: position(entry) }, tx, next)) {
          Object.assign(catalogState, { n: next.n, name: next.n, d: next.d, desc: next.d,
            admins: next.admins, mods: next.mods, members: next.members, stateEpoch: next.e, av: next.av || null });
        }
      }
      catalogAvatars.set(item.addr, catalogState.av || null);
      return false;
    }));
    batch.forEach((item, j) => { if (!closed[j]) visible.push({ ...item, av: catalogAvatars.get(item.addr) || null }); });
  }
  return visible;
}

export function inviteAuthorized(grp, from, at, epoch) {
  if (!grp) return false;
  const timeline = grp.roleTimeline || [];
  let entry = null;
  for (const t of timeline) {
    if (at && beforePos(t[0], at) <= 0) entry = t;
    else if (!at) entry = t;
  }
  const prior = entry ? { isPublic: grp.isPublic, admins: entry[1], mods: entry[2] } : grp;
  if (!at || !entry) return mayInvite(prior, from);
  const role = groupRole(prior, from, at);
  return role === 'admin' || (!!prior && !prior.isPublic && role === 'moderator');
}
