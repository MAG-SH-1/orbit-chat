import {
  APP_ACCOUNT, generateWallet, walletFromSeed, isValidAddress,
  decodeAddress, encodeAddress, utf8, fromUtf8, toHex, fromHex, toB64, fromB64,
  bytesEq, rpc, submitInvoke
} from './xahau.js';
import {
  directory, publicName, latestRegistration, refreshDirectory, remember,
  registrationBlob, validateNick, history, position, param, hadFailedRegistration
} from './directory.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  deriveIdentityKeys, initSenderSession, initReceiverSession,
  ratchetEncrypt, ratchetDecrypt, serializeState, deserializeState
} from './crypto.js';
import { openStore } from './store.js';
import { sealArchive, openArchive, sealDeletion, openDeletion, createBackup, readBackup } from './archive.js';

const SEED_KEY = 'orbit_chat_seed_v1';
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const lsDel = k => { try { localStorage.removeItem(k); } catch {} };
const RIPPLE_EPOCH = 946684800;

const paths = {
  chat: '<path d="M21 18H7l-4 3V3h18z"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-4 4 3 3m-6 0 2 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M16 14h2M6 5V3h12v2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z M22 2 11 13"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
};
const ic = (n, c = '') => '<svg class="' + c + '" viewBox="0 0 24 24" aria-hidden="true">' + paths[n] + '</svg>';
const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortAddr = a => a && a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-5) : (a || '');
const fmtXah = drops => (Number(drops || 0) / 1e6).toFixed(4);
const fmtTime = rDate => {
  const d = rDate ? new Date((rDate + RIPPLE_EPOCH) * 1000) : new Date();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const S = {
  wallet: null,
  id: null,
  store: null,
  screen: 'login', // login | activate | register | chats | chat | wallet
  activePeer: null,
  balanceDrops: 0,
  activated: false,
  keyRegistered: false,
  registering: false,
  sending: false,
  statusMsg: '',
  errorMsg: '',
  search: '',
  sessions: {}, // peerAddr -> { peerAddr, nickname, stateObj, dhSteps, lastTime }
  messages: [], // { txHash, peerAddr, from, to, text, date, out, ledger, hs, n, dhShort, mkFp }
  seenTx: new Set(),
  modal: null, // null | 'key' | 'newchat'
  pollTimer: null,
  polling: false,
  keepHistory: false,
  historyCache: null,
  importing: false,
};

function setStatus(m, err = false) {
  S.statusMsg = err ? '' : m;
  S.errorMsg = err ? m : '';
  render(true);
}

async function initWallet(w) {
  clearDraft('inp-seed');
  document.getElementById('inp-seed')?.removeAttribute('data-draft-key');
  S.registrationFailed = false;
  S.registering = false;
  S.wallet = w;
  S.id = deriveIdentityKeys(w.entropy);
  lsSet(SEED_KEY, w.seed);
  S.store = await openStore(w.address);
  S.sessions = {};
  for (const row of await S.store.getAll('sessions')) {
    S.sessions[row.peerAddr] = row;
  }
  S.messages = (await S.store.getAll('messages')).sort((a, b) => (a.ledger - b.ledger) || (a.date - b.date));
  S.seenTx = new Set(S.messages.map(m => m.txHash));
  S.historyCache = (await S.store.get('meta', 'history-v1:' + APP_ACCOUNT)) || {
    key: 'history-v1:' + APP_ACCOUNT, own: -1, app: -1, position: [0, 0], entries: []
  };
  S.historySetting = await S.store.get('meta', 'settings');
  S.keepHistory = S.historySetting?.keepHistory === true;
  S.lastSent = null;
  S.historyDiscovered = false;
  const hiddenSettings = await S.store.get('meta', 'hidden-chats');
  S.hiddenChats = { ...(hiddenSettings?.peers || {}) };
  S.unhiddenChats = { ...(hiddenSettings?.unhidden || {}) };
  S.deletedChats = deletionMap(S.historyCache.deletes || []);
  S.hideMarks = { ...(hiddenSettings?.marks || {}) };
  S.showHidden = false;
  S.emojiOpen = false;
  S.emojiCat = 0;
  S.recentEmoji = (await S.store.get('meta', 'recent-emoji'))?.items || [];
  S.screen = 'activate';
  render();
  await syncAll();
  startPolling();
}

function registrationFormShown() {
  return !!document.getElementById('reg-form');
}

function startPolling() {
  if (S.pollTimer) clearInterval(S.pollTimer);
  S.pollTimer = setInterval(() => { if (!S.polling && S.wallet) syncAll(); }, 4000);
}

async function fetchPeerKeys(addr, before = null) {
  const reg = await latestRegistration(addr, before);
  if (reg) remember(reg);
  return reg;
}

function matchesIdentity(reg, id) {
  return !!reg && !reg.legacy && bytesEq(reg.xPub, id.xPub) && bytesEq(reg.kemPub, id.kemPub);
}

function finishRegistration(reg) {
  remember(reg);
  for (const id of ['reg-nick', 'wallet-nick']) clearDraft(id);
  S.keyRegistered = true;
  S.registrationFailed = false;
  S.registrationChecked = S.wallet.address;
  S.modal = null;
  if (S.screen === 'register' || S.screen === 'activate') S.screen = 'chats';
  S.directoryFor = S.wallet.address;
}

async function publishRegistration(nick) {
  if (S.registering) return;
  validateNick(nick);
  if (!S.activated) throw new Error('Activate your wallet first.');
  const w = S.wallet, id = S.id;
  const retry = S.registrationFailed;
  S.registering = true;
  setStatus('Publishing your registration on Xahau…');
  try {
    let reg = null;
    if (retry) {
      // An earlier attempt may have reached the ledger even if its response was lost.
      const existing = await latestRegistration(w.address);
      if (S.wallet !== w) return;
      if (matchesIdentity(existing, id) && existing.nick === nick) reg = existing;
    }
    if (!reg) {
      const res = await submitInvoke(w, {
        destination: APP_ACCOUNT,
        hookParameters: [{ name: utf8('OP'), value: utf8('REG') }],
        blob: registrationBlob(id, nick),
      });
      if (S.wallet !== w) return;
      for (let n = 0; n < 4; n++) {
        const latest = await latestRegistration(w.address);
        if (S.wallet !== w) return;
        if (latest?.regTxHash === res.hash) { reg = latest; break; }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      if (!reg) throw new Error('Registration is confirmed but not yet visible. Try again shortly.');
    }
    finishRegistration(reg);
    const ai = await rpc('account_info', { account: w.address, ledger_index: 'validated' }).catch(() => null);
    if (S.wallet !== w) return;
    if (ai?.account_data) S.balanceDrops = Number(ai.account_data.Balance || 0);
    setStatus('Registration published on Xahau ✓');
  } catch (e) {
    if (S.wallet === w) {
      S.registrationFailed = true;
      setStatus('Registration failed: ' + (e.message || e) + '. You can retry with this wallet.', true);
    }
  } finally {
    if (S.wallet === w) {
      S.registering = false;
      render(true);
    }
  }
}

async function checkMyRegistration() {
  if (S.keyRegistered) return;
  const w = S.wallet;
  // Check once per login; the registration screen lets the user choose a public nickname.
  if (S.registrationChecked === w.address) return;
  const id = S.id;
  const reg = await fetchPeerKeys(w.address);
  if (S.wallet !== w) return;
  S.keyRegistered = matchesIdentity(reg, id);
  if (!S.keyRegistered) {
    S.registrationFailed = await hadFailedRegistration(w.address).catch(() => false);
    if (S.wallet !== w) return;
    if (S.registrationFailed) {
      S.errorMsg = 'Your previous registration was rejected. You can retry with this wallet.';
    }
  }
  S.registrationChecked = w.address;
}

let directoryTask = null;
function loadDirectory(force = false) {
  if (directoryTask) return directoryTask;
  const p = refreshDirectory(S.store, force);
  // A fresh cache resolves without network access; still show feedback while work is pending.
  S.directoryLoading = true;
  directoryTask = p.then(() => {
    S.directoryError = '';
  }).catch(e => {
    S.directoryError = 'Could not load public nicknames: ' + (e.message || e);
  }).finally(() => {
    S.directoryLoading = false;
    directoryTask = null;
    if (S.wallet && S.keyRegistered) {
      if (S.screen === 'chats' && document.activeElement?.id === 'inp-search') updateSearchResults();
      else render(true);
    }
  });
  return directoryTask;
}

function updateSearchResults() {
  const results = document.getElementById('search-results');
  if (!results || !S.wallet) return;
  results.innerHTML = peopleResults();
  const convos = getConversationList();
  const list = document.getElementById('conversation-results');
  if (list) list.innerHTML = conversationRows(convos);
  const count = document.getElementById('chat-count');
  if (count) count.textContent = convos.filter(c => !c.hidden).length + ' conversation' + (convos.filter(c => !c.hidden).length === 1 ? '' : 's');
  wirePeerLinks(document.getElementById('app'));
}

function wirePeerLinks(scope) {
  const toggle = scope.querySelector('#hidden-chats');
  if (toggle) toggle.onclick = () => { S.showHidden = !S.showHidden; updateSearchResults(); };
  for (const el of scope.querySelectorAll('[data-hide]')) {
    el.onclick = async e => {
      e.stopPropagation();
      const peer = el.getAttribute('data-hide');
      if (isChatHidden(peer)) {
        delete S.hiddenChats[peer];
        S.unhiddenChats[peer] = Math.floor(Date.now() / 1000) - RIPPLE_EPOCH;
      } else {
        S.hiddenChats[peer] = lastIncoming(peer);
        if (S.deletedChats[peer]) S.hideMarks[peer] = S.deletedChats[peer];
        else delete S.hideMarks[peer];
        delete S.unhiddenChats[peer];
      }
      updateSearchResults();
      try { await saveHidden(); }
      catch { S.errorMsg = 'Could not save hidden chats on this device.'; render(true); return; }
      updateSearchResults();
    };
  }
  for (const el of scope.querySelectorAll('[data-open-peer], [data-start-peer]')) {
    el.onclick = () => {
      const start = el.getAttribute('data-start-peer');
      const addr = start || el.getAttribute('data-open-peer');
      if ((start || el.hasAttribute('data-person')) && !S.sessions[addr]) {
        S.sessions[addr] = { peerAddr: addr, nickname: '', state: null, dhSteps: 0, lastTime: Math.floor(Date.now() / 1000) - RIPPLE_EPOCH };
        S.store.put('sessions', S.sessions[addr]).catch(console.warn);
      }
      if (start || el.hasAttribute('data-person')) S.search = '';
      S.activePeer = addr;
      S.screen = 'chat';
      S.statusMsg = '';
      S.errorMsg = '';
      render();
    };
  }
}

const parseParam = param;
const fingerprint = k => toHex(sha256(k.xPub)) + ':' + toHex(sha256(k.kemPub));

function parseMemo(tx) {
  const list = tx.Memos || [];
  for (const item of list) {
    const m = item.Memo;
    if (!m || !m.MemoData) continue;
    if (m.MemoType && m.MemoType !== '4F4331') continue; // OC1
    try {
      const obj = JSON.parse(fromUtf8(fromHex(m.MemoData)));
      if (obj && obj.v === 1 && obj.ct && obj.dh && obj.iv) return obj;
    } catch {}
  }
  return null;
}

const PLACEHOLDER = '🔒 Older message — not on this device';
const beforePos = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);
const sortMessages = () => S.messages.sort((a, b) => (a.ledger - b.ledger) || ((a.index || 0) - (b.index || 0)) || (a.date - b.date));

async function saveMessage(msg) {
  const i = S.messages.findIndex(m => m.txHash === msg.txHash);
  if (i >= 0) {
    if (msg.unavailable && !S.messages[i].unavailable) return;
    S.messages[i] = msg;
  } else S.messages.push(msg);
  S.seenTx.add(msg.txHash);
  await S.store.put('messages', msg);
}

function ownMessage(entry) {
  const tx = entry.tx || entry.tx_json;
  if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false) return null;
  if (tx.TransactionType !== 'Invoke' || !tx.Destination) return null;
  if (parseParam(tx, 'OP') !== '4D5347') return null; // MSG
  let toAddr = tx.Destination;
  if (tx.Destination === APP_ACCOUNT) {
    // Messages sent before direct delivery named the recipient in TO.
    const to = parseParam(tx, 'TO');
    if (!to || !/^[0-9A-Fa-f]{40}$/.test(to)) return null;
    toAddr = encodeAddress(fromHex(to));
  } else {
    const memos = tx.Memos || [];
    if (tx.Account === tx.Destination || (tx.HookParameters || []).length !== 1 ||
        (tx.Blob && tx.Blob.length !== 2176) ||
        !memos.some(m => m.Memo?.MemoType === '4F4331' && m.Memo?.MemoData) ||
        memos.reduce((n, m) => n + (m.Memo?.MemoData?.length || 0) / 2, 0) > 980 ||
        !parseMemo(tx)) return null;
  }
  if (tx.Account !== S.wallet.address && toAddr !== S.wallet.address) return null;
  const h = tx.hash || entry.hash;
  const [ledger, index] = position(entry);
  return {
    h, from: tx.Account, to: toAddr, ledger, index, date: tx.date || 0,
    Memos: tx.Memos || [], ...(tx.Blob ? { Blob: tx.Blob } : {}),
  };
}

async function processMessage(e, senderLookups, replay = false, historical = false) {
  const w = S.wallet;
  const outgoing = e.from === w.address;
  const peerAddr = outgoing ? e.to : e.from;
  let sessRow = S.sessions[peerAddr];
  if (!sessRow) {
    sessRow = { peerAddr, nickname: '', state: null, dhSteps: 0, lastTime: e.date };
    S.sessions[peerAddr] = sessRow;
    await S.store.put('sessions', sessRow);
  } else if (e.date > (sessRow.lastTime || 0)) {
    sessRow.lastTime = e.date;
  }
  if (S.seenTx.has(e.h) && !replay) return;

  const env = parseMemo(e);
  const msg = {
    txHash: e.h, peerAddr, from: e.from, to: e.to,
    text: PLACEHOLDER, unavailable: true,
    date: e.date, out: outgoing, ledger: e.ledger, index: e.index,
    hs: env?.hs || 0, n: env?.n || 0, dhShort: env?.dh?.slice(0, 8) || '',
  };

  if (outgoing) {
    const archived = (e.Memos || []).find(m => m.Memo?.MemoType === '4F4341')?.Memo?.MemoData;
    if (archived) {
      try {
        msg.text = openArchive(w, e.from, e.to, fromHex(archived));
        delete msg.unavailable;
        msg.archived = true;
      } catch (err) { console.warn('Archive decryption failed for', e.h); }
    }
  } else if (env) {
    let peerKeys = null;
    if (env.hs === 1 && e.Blob) {
      if (!senderLookups.has(peerAddr)) senderLookups.set(peerAddr, await fetchPeerKeys(peerAddr));
      peerKeys = senderLookups.get(peerAddr);
      const at = [e.ledger, e.index];
      if (peerKeys && beforePos([peerKeys.ledger, peerKeys.index], at) > 0)
        peerKeys = await latestRegistration(peerAddr, at);
      if (S.wallet !== w) return;
    }
    try {
      let st;
      if (env.hs === 1 && e.Blob) {
        if (!peerKeys) throw new Error('Sender registration not found');
        st = initReceiverSession(S.id, peerKeys.xPub, fromB64(env.dh), fromHex(e.Blob), peerAddr, w.address);
      } else if (sessRow.state) {
        st = deserializeState(sessRow.state);
      } else throw new Error('No ratchet state on this device');
      const { text, mkFp } = ratchetDecrypt(st, env);
      const nextRow = {
        ...sessRow,
        // Historical state may belong to a ratchet that another device has since moved past.
        recovered: historical || ((env.hs === 1 && e.Blob) ? false : !!sessRow.recovered),
        peerKeyId: peerKeys ? fingerprint(peerKeys) : (sessRow.peerKeyId || ''),
        myKeyId: peerKeys ? fingerprint(S.id) : (sessRow.myKeyId || ''),
        state: serializeState(st),
        dhSteps: st.dhSteps || 0,
        lastTime: Math.max(sessRow.lastTime || 0, e.date),
      };
      S.sessions[peerAddr] = nextRow;
      await S.store.put('sessions', nextRow);
      msg.text = text;
      msg.mkFp = mkFp;
      delete msg.unavailable;
    } catch (err) {
      console.warn('Decrypt failed for', e.h, err);
    }
  }
  if (S.wallet !== w) return;
  // A message sent by another device, or one this device could not decrypt,
  // means the local ratchet should not be reused for the next outgoing message.
  const current = S.sessions[peerAddr];
  if (current?.state && !current.recovered && (outgoing ? !S.sending : !!msg.unavailable)) {
    S.sessions[peerAddr] = { ...current, recovered: true };
    await S.store.put('sessions', S.sessions[peerAddr]);
  }
  await saveMessage(msg);
}

async function readUserHistory() {
  const w = S.wallet, cache = S.historyCache;
  // Direct messages appear in both the sender's and the recipient's histories.
  const own = await history(w.address, { forward: true, min: cache.own });
  if (S.wallet !== w) throw new Error('Wallet changed.');
  const known = new Set(cache.entries.map(e => e.h));
  const merged = new Map(cache.entries.map(e => [e.h, e]));
  for (const entry of own) {
    const e = ownMessage(entry);
    if (e && !known.has(e.h)) { merged.set(e.h, e); known.add(e.h); }
  }
  const deletes = new Map((cache.deletes || []).map(e => [e.h, e]));
  for (const entry of own) {
    const tx = entry.tx || entry.tx_json;
    if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS' || entry.validated === false ||
        tx.Account !== w.address || tx.TransactionType !== 'Invoke' || tx.Destination !== APP_ACCOUNT ||
        parseParam(tx, 'OP') !== '44454C') continue;
    const h = tx.hash || entry.hash;
    if (deletes.has(h)) continue;
    try {
      const data = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F4344')?.Memo?.MemoData;
      if (data) deletes.set(h, { h, peer: openDeletion(w, fromHex(data)), pos: position(entry) });
    } catch (err) { console.warn('Could not read deletion marker', h); }
  }
  const last = (list, old) => list.reduce((n, e) => e.validated === false ? n : Math.max(n, position(e)[0]), old);
  return {
    cache,
    deletes: [...deletes.values()],
    own: last(own, cache.own),
    app: cache.app,
    entries: [...merged.values()].sort((a, b) => beforePos([a.ledger, a.index], [b.ledger, b.index])),
  };
}

function latestSentHistory() {
  let latest = S.lastSent || null;
  for (const e of S.historyCache?.entries || []) {
    if (e.from === S.wallet?.address && (!latest || beforePos([e.ledger, e.index], latest.pos) > 0)) {
      latest = {
        pos: [e.ledger, e.index],
        archived: (e.Memos || []).some(m => m.Memo?.MemoType === '4F4341'),
      };
    }
  }
  return latest;
}

function restoreHistorySetting() {
  const latest = latestSentHistory();
  const local = S.historySetting;
  const pos = latest?.pos || [0, 0];
  if (local?.pending) {
    S.historySetting = { key: 'settings', keepHistory: local.keepHistory, after: pos };
    S.store.put('meta', S.historySetting).catch(console.warn);
  } else if (latest) {
    S.keepHistory = local?.after && beforePos(pos, local.after) <= 0
      ? local.keepHistory === true : latest.archived;
  }
  S.historyDiscovered = true;
  const el = document.getElementById('keep-history');
  if (el) el.checked = S.keepHistory;
}

async function saveHistory(cache, data) {
  const changed = cache.entries.length !== data.entries.length || cache.own !== data.own || cache.app !== data.app ||
      (cache.deletes || []).length !== data.deletes.length;
  cache.deletes = data.deletes;
  S.deletedChats = deletionMap(cache.deletes);
  cache.own = data.own; cache.app = data.app; cache.entries = data.entries;
  const last = data.entries[data.entries.length - 1];
  if (last) cache.position = [last.ledger, last.index];
  if (changed || cache.ratchetVersion !== 2) {
    cache.ratchetVersion = 2;
    await S.store.put('meta', cache);
  }
  if (!S.wallet) return;
  restoreHistorySetting();
  await refreshHidden();
}

function saveHidden() {
  return S.store.put('meta', { key: 'hidden-chats', peers: { ...S.hiddenChats }, unhidden: { ...S.unhiddenChats }, marks: { ...S.hideMarks } });
}
function deletionMap(deletes) {
  const map = {};
  for (const e of deletes)
    if (!map[e.peer] || beforePos(e.pos, map[e.peer]) > 0) map[e.peer] = e.pos;
  return map;
}
function chatDeleted(peer, activity) {
  const deleted = S.deletedChats[peer];
  if (!deleted) return false;
  const recent = activity.get(peer);
  return !recent || beforePos([recent.ledger, recent.index], deleted) <= 0;
}
function chatActivity() {
  const activity = new Map();
  const add = (peer, h, date, ledger = 0, index = 0) => {
    const prev = activity.get(peer);
    if (!prev || prev.h === h || beforePos([ledger, index], [prev.ledger, prev.index]) > 0)
      activity.set(peer, { h, date, ledger, index });
  };
  for (const m of S.messages) add(m.peerAddr, m.txHash, m.date, m.ledger, m.index);
  for (const e of S.historyCache?.entries || [])
    add(e.from === S.wallet.address ? e.to : e.from, e.h, e.date, e.ledger, e.index);
  return activity;
}
function isChatHidden(peer, activity = chatActivity()) {
  const recent = activity.get(peer);
  const deleted = S.deletedChats[peer];
  const manual = !!S.hiddenChats[peer] && (!deleted ||
      (S.hideMarks[peer] && beforePos(S.hideMarks[peer], deleted) >= 0));
  return manual || !!(recent?.date &&
    Date.now() / 1000 - RIPPLE_EPOCH - Math.max(recent.date, S.unhiddenChats[peer] || 0) > 432000);
}
function lastIncoming(peer) {
  let pos = [0, 0];
  for (const m of S.messages) {
    const at = [m.ledger || 0, m.index || 0];
    if (m.from === peer && m.to === S.wallet.address && m.from !== m.to && beforePos(at, pos) > 0) pos = at;
  }
  return pos;
}
async function refreshHidden() {
  let changed = false;
  for (const peer of Object.keys(S.hiddenChats)) {
    if (beforePos(lastIncoming(peer), S.hiddenChats[peer]) > 0) {
      delete S.hiddenChats[peer];
      changed = true;
    }
  }
  if (changed) await saveHidden();
}

async function syncAll() {
  if (!S.wallet || S.polling || S.importing) return;
  S.polling = true;
  try {
    const ai = await rpc('account_info', { account: S.wallet.address, ledger_index: 'validated' });
    if (ai.account_data) {
      S.activated = true;
      S.balanceDrops = Number(ai.account_data.Balance || 0);
      const wasWaiting = !S.keyRegistered;
      await checkMyRegistration();
       if (!S.keyRegistered) {
        S.screen = 'register';
        // Render the registration form only once so the nickname input is not reset.
        if (!registrationFormShown()) render(true);
        return;
      }
      if (S.screen === 'activate' || S.screen === 'register') S.screen = 'chats';
      S.directoryFor = S.wallet.address;
    } else {
      S.activated = false;
      S.balanceDrops = 0;
      if (S.screen !== 'login') S.screen = 'activate';
      render(true);
      return;
    }

    const w = S.wallet;
    const data = await readUserHistory();
    // Check cached history once on devices that used the first discovery version.
    if (data.cache.entries.length && !data.cache.ratchetVersion) {
      for (const row of Object.values(S.sessions)) {
        const msgs = S.messages.filter(m => m.peerAddr === row.peerAddr);
        if (row.state && msgs.some(m => m.unavailable)) {
          row.recovered = true;
          await S.store.put('sessions', row);
        }
      }
    }
    const historical = data.cache.entries.length === 0;
    const senderLookups = new Map();
    const count = S.messages.length;
    const cached = new Set(data.cache.entries.map(e => e.h));
    for (const e of data.entries) {
      if (S.wallet !== w) return;
      if (!cached.has(e.h) || !S.seenTx.has(e.h)) await processMessage(e, senderLookups, false, historical);
    }
    if (S.wallet !== w) return;
    await saveHistory(data.cache, data);
    if (S.messages.length !== count || data.entries.length) sortMessages();

    render(true);
    loadContactNames();
  } catch (e) {
    console.warn('Sync error:', e);
  } finally {
    S.polling = false;
  }
}

async function sendMessage(peerAddr, text) {
  const clean = text.trim();
  if (!clean || S.sending || S.importing) return;
  S.sending = true;
  setStatus('Encrypting & sealing on ledger…');
  try {
    if (!S.keyRegistered) throw new Error('Register your keys first.');
    if (!S.historyDiscovered) throw new Error('Your history has not loaded yet. Try sending again shortly.');
    const settingAtSend = S.historySetting;
    let sessRow = S.sessions[peerAddr];
    let st;
    let kemCt = null;
    let isHs = false;

    const peerKeys = await fetchPeerKeys(peerAddr);
    if (!peerKeys) throw new Error('Recipient has not registered keys in Orbit Chat yet.');
    const peerKeyId = fingerprint(peerKeys);
    const myKeyId = fingerprint(S.id);
    const rotated = !!sessRow?.state && (
      (sessRow.peerKeyId && sessRow.peerKeyId !== peerKeyId) ||
      (sessRow.myKeyId && sessRow.myKeyId !== myKeyId)
    );
    if (!sessRow || !sessRow.state || rotated || sessRow.recovered) {
      const init = initSenderSession(S.id, peerKeys.xPub, peerKeys.kemPub, S.wallet.address, peerAddr);
      st = init.state;
      kemCt = init.kemCt;
      isHs = true;
    } else {
      st = deserializeState(sessRow.state);
    }

    const { envelope, mkFp } = ratchetEncrypt(st, clean, isHs);
    const memoBytes = utf8(JSON.stringify(envelope));
    const memos = [{ type: utf8('OC1'), data: memoBytes }];
    const archived = S.keepHistory;
    if (archived) memos.push({ type: utf8('OCA'), data: sealArchive(S.wallet, peerAddr, clean) });
    const memoSize = memos.reduce((n, m) => n + m.data.length, 0);
    if (memoSize > 980) throw new Error('Message too long (' + memoSize + ' of 980 B)' + (archived ? '. Archived messages have less room; shorten the message or turn off Keep history in ledger.' : '.'));

    const res = await submitInvoke(S.wallet, {
      destination: peerAddr,
      hookParameters: [{ name: utf8('OP'), value: utf8('MSG') }],
      memos,
      blob: kemCt || undefined,
    });

    const nextRow = {
      peerAddr,
      peerKeyId,
      myKeyId,
      nickname: sessRow?.nickname || '',
      state: serializeState(st),
      dhSteps: st.dhSteps || 0,
      lastTime: res.date || Math.floor(Date.now() / 1000) - RIPPLE_EPOCH,
    };
    S.sessions[peerAddr] = nextRow;
    await S.store.put('sessions', nextRow);

    await saveMessage({
      txHash: res.hash,
      peerAddr,
      from: S.wallet.address,
      to: peerAddr,
      text: clean,
      date: nextRow.lastTime,
      out: true,
      ledger: res.ledger,
      hs: isHs ? 1 : 0,
      n: envelope.n,
      dhShort: envelope.dh.slice(0, 8),
      mkFp,
      fee: res.fee,
      ...(archived ? { archived: true } : {}),
    });
    const pos = [res.ledger, res.index || 0];
    const latest = latestSentHistory();
    if (!latest || beforePos(pos, latest.pos) > 0) S.lastSent = { pos, archived };
    if (S.historySetting !== settingAtSend && S.historySetting?.after) {
      // Preserve a change made while this message was being sent.
      S.historySetting = { ...S.historySetting, after: pos };
      await S.store.put('meta', S.historySetting).catch(console.warn);
    }
    restoreHistorySetting();
    sortMessages();
    setStatus('Sealed on ledger ✓ (' + (res.fee / 1e6).toFixed(6) + ' XAH)');
    // refresh balance
    const ai = await rpc('account_info', { account: S.wallet.address, ledger_index: 'validated' });
    if (ai.account_data) S.balanceDrops = Number(ai.account_data.Balance || 0);
  } catch (e) {
    S.failedSend = peerAddr;
    setStatus('Send failed: ' + (e.message || e), true);
  } finally {
    S.sending = false;
    render(true);
  }
}

const nameLookups = new Set();
async function loadContactNames() {
  const w = S.wallet;
  let changed = false;
  for (const peer of Object.keys(S.sessions)) {
    if (!w || S.wallet !== w) return;
    const key = w.address + ':' + peer;
    if (directory.has(peer) || nameLookups.has(key)) continue;
    nameLookups.add(key);
    try { if (await fetchPeerKeys(peer)) changed = true; }
    catch { nameLookups.delete(key); }
  }
  if (changed && S.wallet === w) {
    if (S.screen === 'chats' && document.activeElement?.id === 'inp-search') updateSearchResults();
    else render(true);
  }
}

async function lockHistory() {
  if (S.sending || S.importing) throw new Error('Wait for the current action to finish, then try again.');
  S.importing = true;
  try {
    const until = Date.now() + 30000;
    while (S.polling) {
      if (Date.now() > until) throw new Error('Still reading the ledger. Try again shortly.');
      await new Promise(r => setTimeout(r, 100));
    }
    if (!S.wallet) throw new Error('Log in first.');
  } catch (e) {
    S.importing = false;
    throw e;
  }
}
function unlockHistory() {
  S.importing = false;
}

async function exportHistory() {
  await lockHistory();
  try {
    const w = S.wallet;
    const content = createBackup(w, {
      sessions: Object.values(S.sessions),
      messages: S.messages,
      position: S.historyCache.position,
      hiddenChats: S.hiddenChats,
      hideMarks: S.hideMarks,
      created: Date.now(),
    });
    if (window.self !== window.top) {
      S.backupText = content;
      S.modal = 'backup-export';
      S.statusMsg = ''; S.errorMsg = '';
      return;
    }
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'orbit-chat-history-' + w.address.slice(-6) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    setStatus('Encrypted history file created ✓');
  } finally {
    unlockHistory();
    if (S.modal === 'backup-export') render();
  }
}

async function importHistory(file) {
  if (!file) return;
  await lockHistory();
  try {
    const w = S.wallet;
    if (file.size > 20 * 1024 * 1024) throw new Error('History file is too large.');
    const data = readBackup(w, await file.text());
    if (S.wallet !== w) throw new Error('Wallet changed.');
    if (!Array.isArray(data?.sessions) || !Array.isArray(data.messages) || !Array.isArray(data.position))
      throw new Error('Invalid history file.');
    // Validate before changing anything on this device.
    for (const row of data.sessions) {
      if (!row || !isValidAddress(row.peerAddr)) throw new Error('Invalid history file.');
      if (row.state) deserializeState(row.state);
    }
    for (const m of data.messages) {
      if (!m || typeof m.txHash !== 'string' || !isValidAddress(m.peerAddr) || typeof m.text !== 'string' ||
          (m.from !== w.address && m.to !== w.address)) throw new Error('Invalid history file.');
    }

    if (data.hiddenChats !== undefined && (!data.hiddenChats || typeof data.hiddenChats !== 'object' ||
        Array.isArray(data.hiddenChats) || Object.entries(data.hiddenChats).some(([peer, pos]) =>
          !isValidAddress(peer) || !Array.isArray(pos) || pos.length !== 2 || pos.some(n => !Number.isFinite(n)))))
      throw new Error('Invalid history file.');
    // Include anything that arrived since this device last read the ledger.
    const latest = await readUserHistory();
    if (S.wallet !== w) throw new Error('Wallet changed.');

    for (const row of data.sessions) {
      const local = S.sessions[row.peerAddr];
      const next = row.state || !local?.state ? row : local;
      S.sessions[row.peerAddr] = { ...next, nickname: row.nickname || local?.nickname || '' };
      await S.store.put('sessions', S.sessions[row.peerAddr]);
    }
    const imported = new Map(data.messages.map(m => [m.txHash, m]));
    for (const m of data.messages) {
      const local = S.messages.find(x => x.txHash === m.txHash);
      if (!local || local.unavailable || !m.unavailable) await saveMessage(m);
    }

    // Apply incoming messages sent after the backup to the restored ratchet.
    const lookups = new Map();
    for (const e of latest.entries) {
      if (e.to === w.address && e.from !== w.address &&
          beforePos([e.ledger, e.index], data.position) > 0 && !imported.has(e.h)) {
        await processMessage(e, lookups, true);
      } else if (!S.seenTx.has(e.h)) {
        await processMessage(e, lookups);
      }
    }
    if (data.hiddenChats !== undefined) {
      S.hiddenChats = { ...data.hiddenChats };
      S.hideMarks = {};
      for (const peer of Object.keys(S.hiddenChats)) {
        const mark = data.hideMarks?.[peer];
        if (Array.isArray(mark) && mark.length === 2 && mark.every(Number.isFinite)) S.hideMarks[peer] = mark;
      }
      await saveHidden();
    }
    await saveHistory(latest.cache, latest);
    sortMessages();
    S.modal = null;
    setStatus('History imported ✓');
  } finally {
    unlockHistory();
    render(true);
  }
}

function downloadKeyBackup() {
  if (!S.wallet) return;
  const txt = [
    'Orbit Chat — Xahau Testnet Encrypted Messenger',
    'Address: ' + S.wallet.address,
    'Key (sEd...): ' + S.wallet.seed,
    '',
    'Keep this file safe. Your key never leaves your device.',
    'If you lose this key, you lose access to your wallet and messages.',
    'You can also import this sEd... key into Xaman (Family Seed).',
  ].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
  a.download = 'orbit-chat-key-' + S.wallet.address.slice(0, 8) + '.txt';
  a.click();
}

function peerName(addr) {
  const row = S.sessions[addr];
  return row?.nickname ? row.nickname : publicName(addr, shortAddr(addr));
}
function normalizeSearch(q) {
  return q.trim().replace(/^@/, '');
}

function peopleResults() {
  const raw = S.search.trim();
  if (!raw) return '';
  const q = normalizeSearch(raw);
  if (isValidAddress(q)) {
    if (q === S.wallet.address) return '<div class="card center muted small" style="margin-top:10px">This is your own wallet address.</div>';
    return '<div class="chat search-result" id="search-address" data-start-peer="' + esc(q) + '" style="margin-top:10px">' +
      '<div class="avatar">' + ic('plus') + '</div><div class="chatbody">' +
      '<div class="name">Start chat with ' + esc(shortAddr(q)) + '</div>' +
      '<div class="preview mono">' + esc(publicName(q, q)) + '</div></div></div>';
  }
  const lower = q.toLowerCase();
  const people = [...directory.values()]
    .filter(r => r.addr !== S.wallet.address && r.nick && publicName(r.addr, '').toLowerCase().includes(lower))
    .sort((a, b) => a.nick.localeCompare(b.nick))
    .slice(0, 30);
  let html = '<div class="section"><span>People</span><span>' +
    (S.directoryLoading ? '<span class="loading" role="status"><i class="spinner"></i>Searching…</span>' : people.length + ' found') +
    '</span></div>';
  if (S.directoryError) html += '<div class="banner err">' + esc(S.directoryError) + '</div>';
  html += people.map(r =>
    '<div class="chat" data-person="' + esc(r.addr) + '" data-open-peer="' + esc(r.addr) + '"><div class="avatar">' + esc(publicName(r.addr, r.addr)[0].toUpperCase()) + '</div>' +
    '<div class="chatbody"><div class="line"><span class="name">' + esc(publicName(r.addr, shortAddr(r.addr))) + '</span>' + ic('lock', 'lock') + '</div>' +
    '<div class="preview">' + esc(shortAddr(r.addr)) + (S.sessions[r.addr]?.nickname ? ' · saved as ' + esc(S.sessions[r.addr].nickname) : '') + '</div></div></div>'
  ).join('');
  if (!people.length && !S.directoryLoading && !S.directoryError) html += '<div class="card center muted small">No public nickname matches your search.</div>';
  return html;
}

function peerInitial(addr) {
  const n = peerName(addr);
  return (n[0] || 'R').toUpperCase();
}

function getConversationList() {
  const activity = chatActivity();
  const peers = new Set([...Object.keys(S.sessions), ...activity.keys()]);
  const list = [...peers].map(addr => {
    let last = null;
    for (const m of S.messages) {
      if (m.peerAddr === addr && (!last || beforePos([m.ledger || 0, m.index || 0], [last.ledger || 0, last.index || 0]) >= 0)) last = m;
    }
    const recent = activity.get(addr);
    const time = recent?.date || last?.date || 0;
    return {
      addr,
      name: peerName(addr),
      preview: last ? (last.out ? 'You: ' : '') + last.text : 'No messages yet',
      time: time ? fmtTime(time) : '',
      sortKey: time || (S.sessions[addr]?.lastTime || 0),
      ledger: recent?.ledger || 0,
      index: recent?.index || 0,
      hidden: isChatHidden(addr, activity),
    };
  });
  const q = S.search.trim().toLowerCase();
  return list
    .filter(c => !chatDeleted(c.addr, activity))
    .filter(c => !q || c.name.toLowerCase().includes(q) || c.addr.toLowerCase().includes(q) || publicName(c.addr, '').toLowerCase().includes(q))
    .sort((a, b) => (b.sortKey - a.sortKey) || (b.ledger - a.ledger) || (b.index - a.index));
}

function conversationRows(convos) {
  const visible = convos.filter(c => !c.hidden);
  const hidden = convos.filter(c => c.hidden);
  const row = (c, idx) =>
    '<div class="chat" data-open-peer="' + esc(c.addr) + '"><div class="avatar av' + ((idx % 4) + 1) + '">' + esc(peerInitial(c.addr)) + '</div>' +
    '<div class="chatbody"><div class="line"><span class="name">' + esc(c.name) + '</span>' + ic('lock') + '<span class="time">' + esc(c.time) + '</span></div>' +
    '<div class="preview"><span>' + esc(c.preview) + '</span></div></div>' +
    '<button type="button" class="hide-chat" data-hide="' + esc(c.addr) + '" aria-label="' + (c.hidden ? 'Unhide chat ' : 'Hide chat ') + esc(c.name) + '">' +
    (c.hidden ? 'Unhide' : 'Hide') + '</button></div>';
  const expanded = S.showHidden || (S.search.trim() && hidden.length);
  return (visible.length ? visible.map(row).join('') : hidden.length ? '' :
      '<div class="card center muted small">No conversations yet. Tap + New chat or search for a person.</div>') +
    (hidden.length ? '<button type="button" class="btn secondary hidden-toggle" id="hidden-chats" aria-expanded="' + !!expanded + '">' +
      (expanded ? '▾' : '▸') + ' Hidden chats (' + hidden.length + ')</button>' + (expanded ? hidden.map(row).join('') : '') : '');
}

function renderNav(active) {
  return '<div class="nav">' +
    [['chats', 'chat', 'Chats'], ['wallet', 'wallet', 'Wallet']]
      .map(([id, icon, label]) => '<button class="navbtn ' + (active === id ? 'active' : '') + '" data-nav="' + id + '">' + ic(icon) + '<span>' + label + '</span></button>')
      .join('') + '</div>';
}

async function deleteChat(peer) {
  if (S.deleting) return;
  const w = S.wallet;
  S.deleting = true;
  let locked = false;
  try {
    await lockHistory();
    locked = true;
    const res = await submitInvoke(w, {
      destination: APP_ACCOUNT,
      hookParameters: [{ name: utf8('OP'), value: utf8('DEL') }],
      memos: [{ type: utf8('OCD'), data: sealDeletion(w, peer) }],
    });
    if (S.wallet !== w) return;
    const cache = S.historyCache;
    cache.deletes = [...(cache.deletes || []), { h: res.hash, peer, pos: [res.ledger, res.index || 0] }];
    S.deletedChats = deletionMap(cache.deletes);
    S.balanceDrops -= Number(res.fee || 0);
    S.modal = null;
    S.screen = 'chats';
    await S.store.put('meta', cache).catch(console.warn);
    setStatus('Chat deleted from Orbit Chat ✓');
  } catch (err) {
    S.modal = null;
    setStatus('Could not confirm chat deletion: ' + (err.message || err), true);
  } finally {
    if (locked) unlockHistory();
    S.deleting = false;
    render(true);
  }
}

function renderModal() {
  if (!S.modal) return '';
  if (S.modal === 'delete-chat') {
    return '<div class="modal-bg"><div class="modal"><h3>Delete chat</h3>' +
      '<p class="small muted" style="margin:10px 0">Delete your chat with ' + esc(peerName(S.deletePeer)) + ' from Orbit Chat on all your devices after they sync. Messages stay on the ledger forever; this only hides the chat in Orbit Chat.</p>' +
      '<p class="small muted" style="margin:10px 0">A new message in either direction restores the chat with its full history.</p>' +
      '<p class="small" style="margin:10px 0">Cost: one transaction, currently about 0.0031 XAH, or 0.005 XAH if the fee estimate is unavailable. Network conditions can change the fee.</p>' +
      '<div style="display:flex;gap:8px"><button type="button" class="btn secondary" data-close-modal="1">Cancel</button>' +
      '<button type="button" class="btn key" id="btn-confirm-delete" ' + (S.deleting ? 'disabled' : '') + '>Delete chat</button></div></div></div>';
  }
  if (S.modal === 'key') {
    return '<div class="modal-bg" data-close-modal="1"><div class="modal">' +
      '<h3>Your Wallet Key</h3>' +
      '<p class="small muted" style="margin:8px 0 12px">Your key never leaves this device. Save it now — if you lose it, your wallet and messages cannot be recovered.</p>' +
      '<div class="card"><div class="muted small">Address</div><div class="mono" style="margin:4px 0 10px;word-break:break-all">' + esc(S.wallet?.address || 'Not created yet') + '</div>' +
      '<div class="muted small">Secret Key (sEd…)</div><div class="mono" id="seed-val" style="margin-top:4px;word-break:break-all;color:#ffd166">' + esc(S.wallet?.seed || 'Create a wallet first') + '</div></div>' +
      (S.wallet ? '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn secondary" id="btn-copy-seed">' + ic('copy') + 'Copy key</button><button class="btn key" id="btn-dl-seed">' + ic('key') + 'Download .txt</button></div>' : '') +
      '<div style="display:flex;gap:8px;margin-top:10px"><button class="btn secondary" data-close-modal="1">Close</button>' +
      (S.wallet ? '<button class="btn secondary" id="btn-logout" style="color:#ff8a8a;border-color:#5b2323">Switch wallet</button>' : '') + '</div>' +
      '</div></div>';
  }
  if (S.modal === 'backup-export' || S.modal === 'backup-import') {
    const exporting = S.modal === 'backup-export';
    return '<div class="modal-bg"><div class="modal"><h3>' + (exporting ? 'Encrypted history backup' : 'Import history') + '</h3>' +
      '<p class="small muted" style="margin:8px 0">' + (exporting
        ? 'This embedded page cannot download files. Copy all of this encrypted text and save it for the other device.'
        : 'Choose a backup file or paste the encrypted text from the other device.') + '</p>' +
      '<textarea class="input" id="backup-text" style="height:150px;padding:8px;margin-bottom:8px" ' + (exporting ? 'readonly' : '') + '>' + (exporting ? esc(S.backupText) : '') + '</textarea>' +
      (exporting
        ? '<button class="btn" id="btn-copy-backup">Copy backup</button><p class="small muted" id="backup-copy-status"></p>'
        : '<button class="btn secondary" id="btn-backup-file" style="margin-bottom:8px">Choose file</button><button class="btn" id="btn-paste-import">Import pasted backup</button>') +
      '<button class="btn secondary" data-close-modal="1" style="margin-top:8px">Close</button></div></div>';
  }
  if (S.modal === 'newchat') {
    return '<div class="modal-bg" data-close-modal="1"><div class="modal">' +
      '<h3>New Encrypted Chat</h3>' +
      '<p class="small muted" style="margin:8px 0 12px">Enter the recipient’s Xahau Testnet wallet address.</p>' +
      '<input class="input" id="nc-addr" placeholder="rXXXX… (Xahau address)" autocomplete="off">' +
      '<input class="input" id="nc-nick" placeholder="Private nickname (optional, only on this device)" style="margin-top:8px" autocomplete="off">' +
      '<div style="display:flex;gap:8px;margin-top:14px"><button class="btn secondary" data-close-modal="1">Cancel</button><button class="btn" id="btn-start-chat">Open chat</button></div>' +
      '</div></div>';
  }
  return '';
}


const EMOJI = [
 ['😀','Smileys','😀😃😄😁😅😂🤣😊🙂😉😍🥰😗😋😛😜😝🤗🤭🤔😑😶🙄😏😴😟😕'],
 ['👍','Gestures','👍👎👋🤚🤌🤞🤟🤘👈👉👆👇👏🤝🙏💪👂🧠'],
 ['💖','Hearts','💖💕💞💓💘💝💌💋🧡💛💚💙🖤🤍🤎'],
 ['🐶','Animals','🐶🐱🐭🐹🦊🐻🐼🐨🦁🐮🐷🐸🐔🐧🐦🐤🦅🦉🐺🐴🐝🦋🐢🐍'],
 ['🍎','Food','🍏🍎🍐🍊🍌🍉🍇🍓🍒🍑🥭🍍🥝🍅🥑🥦🌽🥒🍄🥜🧀🥚🍳🥞🍔'],
 ['🚀','Objects and symbols','🚀🚗🚲⚽🏀🎮🎲🎵🎧💻📱📷💡🔑🔒🔓💰🎁🎉🎈🏆⏰📚✅❌❓❗']
].map(([icon,name,list])=>[icon,name,[...new Set(Array.from(list))]]);
const emojiCarets = new Map();
for (const ev of ['input','select','click']) {
 document.addEventListener(ev,e=>{
   const el=e.target;
   if(el?.id==='inp-msg') emojiCarets.set(messageDraftKey(S.activePeer),[el.selectionStart,el.selectionEnd]);
 });
}
function emojiPanel() {
 if(!S.emojiOpen)return '';
 const button=e=>'<button type="button" data-emoji="'+e+'" aria-label="'+e+'">'+e+'</button>';
 return '<div class="emoji-tabs">'+EMOJI.map(([icon,name],i)=>
   '<button type="button" data-emoji-cat="'+i+'" aria-label="'+name+'" aria-pressed="'+(S.emojiCat===i)+'">'+icon+'</button>').join('')+'</div>'+
   (S.recentEmoji?.length?'<div class="emoji-recent"><span class="small muted">Recent</span>'+S.recentEmoji.map(button).join('')+'</div>':'')+
   '<div class="emoji-grid">'+EMOJI[S.emojiCat||0][2].map(button).join('')+'</div>';
}
function refreshEmoji() {
 const panel=document.getElementById('emoji-panel');
 const button=document.getElementById('btn-emoji');
 if(panel)panel.innerHTML=emojiPanel();
 if(button)button.setAttribute('aria-expanded',String(!!S.emojiOpen));
}
document.getElementById('app').addEventListener('pointerdown',e=>{
 if(e.target.closest('#btn-emoji,[data-emoji],[data-emoji-cat]'))e.preventDefault();
});
document.getElementById('app').addEventListener('click',e=>{
 const b=e.target.closest('#btn-emoji,[data-emoji],[data-emoji-cat]');
 if(!b||!S.wallet)return;
 if(b.id==='btn-emoji')S.emojiOpen=!S.emojiOpen;
 else if(b.hasAttribute('data-emoji-cat'))S.emojiCat=Number(b.getAttribute('data-emoji-cat'));
 else {
   const em=b.getAttribute('data-emoji');
   const inp=document.getElementById('inp-msg');
   if(!inp)return;
   const key=messageDraftKey(S.activePeer);
   const saved=emojiCarets.get(key)||[inp.value.length,inp.value.length];
   const start=Math.min(saved[0]??inp.value.length,inp.value.length);
   const end=Math.min(saved[1]??start,inp.value.length);
   inp.setRangeText(em,start,Math.max(start,end),'end');
   drafts.set(key,inp.value);
   emojiCarets.set(key,[start+em.length,start+em.length]);
   S.recentEmoji=[em,...(S.recentEmoji||[]).filter(x=>x!==em)].slice(0,8);
   S.store.put('meta',{key:'recent-emoji',items:S.recentEmoji}).catch(console.warn);
 }
 refreshEmoji();
});

let lastView = '';
const drafts = new Map();

function currentView() {
  return (S.wallet?.address || '') + ':' + S.screen + ':' + (S.screen === 'chat' ? S.activePeer : '') + ':' + (S.modal || '');
}
function messageDraftKey(peer) {
  return (S.wallet?.address || '') + ':message:' + peer;
}
function draftKey(id) {
  if (id === 'inp-msg') return messageDraftKey(S.activePeer);
  return (S.wallet?.address || '') + ':' + id;
}
function captureDrafts(root) {
  for (const el of root.querySelectorAll('input[id]')) {
    if (el.id !== 'inp-search' && el.id !== 'wallet-nick' && el.dataset.draftKey !== undefined)
      drafts.set(el.dataset.draftKey, el.value);
  }
}
document.getElementById('app').addEventListener('input', e => {
  const el = e.target;
  if (el.tagName === 'INPUT' && el.dataset.draftKey !== undefined) drafts.set(el.dataset.draftKey, el.value);
});
function clearDraft(id) {
  const el = document.getElementById(id);
  drafts.delete(el?.dataset.draftKey || draftKey(id));
  if (el) el.value = '';
}

function render(background = false) {
  const root = document.getElementById('app');
  let body = '';

  const banner = '<div class="banner-slot" data-live="banner">' + (S.errorMsg ? '<div class="banner err">' + esc(S.errorMsg) + '</div>' : '') +
                 (S.statusMsg ? '<div class="banner ok">' + esc(S.statusMsg) + '</div>' : '') + '</div>';

  if (S.screen === 'login') {
    body = '<div class="content">' +
      '<div class="brand">Orbit Chat</div>' +
      '<div class="sub">One messenger on Xahau Testnet. Your own key.</div>' +
      '<div class="hero"><i class="dot"></i>' + ic('lock') + '</div>' +
      '<h1 class="center">Private messages.<br>One shared app.</h1>' +
      '<p class="center muted small" style="margin:10px 8px 18px">A shared on-ledger app.<br>Use your own wallet key.</p>' +
      banner +
      '<button class="btn" id="btn-create">' + ic('plus') + 'Create wallet</button>' +
      '<div class="hint">Generates a new sEd… key in your browser</div>' +
      '<div class="or">or</div>' +
      '<input class="input" id="inp-seed" placeholder="Paste your sEd… wallet key" autocomplete="off">' +
      '<button class="btn secondary" id="btn-import" style="margin-top:8px;min-height:42px;padding:9px">Enter my key</button>' +
      '<div class="spacer"></div>' +
      '<div class="save"><div class="txt">After creating your wallet,<br>save a backup of your key.</div><button class="btn key" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button></div>' +
      '<button class="help-link" id="btn-help">How it works</button>' +
      '</div>';
  } else if (S.screen === 'activate') {
    const addr = S.wallet.address;
    const xamanUrl = 'https://xaman.app/detect/request:' + addr + '?amount=1.5';
    body = '<div class="content">' +
      '<div class="brand">Orbit Chat</div>' +
      '<div class="sub">Xahau Testnet · Activate your wallet</div>' +
      '<div class="hero" style="width:84px;height:84px;margin:14px auto 16px">' + ic('wallet') + '</div>' +
      '<div class="center"><span class="pill warn">● Wallet not activated</span></div>' +
      '<h1 class="center" style="margin-top:14px;font-size:21px">Activate your wallet:<br>send 1.5 XAH to ' + esc(shortAddr(addr)) + '</h1>' +
      '<p class="center muted small" style="margin:8px 8px 14px">You fund your own wallet on Xahau Testnet.</p>' +
      banner +
      '<div class="card">' +
        '<div class="muted small">Your new wallet address</div>' +
        '<div class="address"><span class="mono" style="font-size:11.5px;word-break:break-all">' + esc(addr) + '</span><button class="copy" id="btn-copy-addr">' + ic('copy') + 'Copy</button></div>' +
        '<div class="row"><span class="k">Current balance</span><span class="mono">0.0000 XAH</span></div>' +
        '<div class="row"><span class="k">Recommended top-up</span><span class="mono">1.5000 XAH</span></div>' +
        '<div class="row"><span class="k">Account reserve (locked)</span><span class="mono">1.0000 XAH</span></div>' +
        '<div class="row"><span class="k">Available for fees</span><span class="mono">0.5000 XAH</span></div>' +
      '</div>' +
      '<a class="btn xaman" style="margin-top:14px;text-decoration:none" target="_blank" rel="noopener" href="' + xamanUrl + '">' + ic('wallet') + 'Top up from Xaman</a>' +
      '<div class="hint">or send 1.5 XAH manually to the address above</div>' +
      '<div class="spacer"></div>' +
      '<div class="save"><div class="txt">Save your key before adding funds.</div><button class="btn key" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button></div>' +
      '<p class="note" style="margin-top:10px">Chats open automatically when your payment is confirmed on Xahau.</p>' +
      '</div>';
  } else if (S.screen === 'register') {
    body = '<div class="content">' +
      '<div class="brand">Orbit Chat</div><div class="sub">Xahau Testnet · Register</div>' +
      '<div class="hero" style="width:96px;height:96px;margin:28px auto 24px">' + ic('lock') + '</div>' +
      '<h1 class="center">Publish your keys</h1>' +
      '<p class="center muted small" style="margin:10px 6px 22px">Registration publishes your public encryption keys so other people can send you encrypted messages.</p>' +
      banner +
      '<form id="reg-form" class="card">' +
      '<div class="row"><span class="k">Your wallet</span><span class="mono">' + esc(shortAddr(S.wallet.address)) + '</span></div>' +
      '<label class="label-field" for="reg-nick">Public nickname (optional)</label>' +
      '<input class="input" id="reg-nick" maxlength="24" placeholder="e.g. MAG" autocomplete="off">' +
      '<p class="small muted" style="margin:8px 0 16px">Anyone can see this nickname. Up to 24 bytes: A–Z, 0–9, spaces, _ or -. Nicknames are not unique; the last two characters of your address are added.</p>' +
      '<button class="btn" type="submit" ' + (S.registering ? 'disabled' : '') + '>' + (S.registering ? 'Publishing…' : S.registrationFailed ? 'Retry' : 'Register') + '</button>' +
      '</form><div class="spacer"></div>' +
      '<div class="save" style="margin-top:14px"><div class="txt">Save a backup of your key.</div><button class="btn key" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button></div>' +
      '</div>';
  } else if (S.screen === 'chats') {
    const convos = getConversationList();
    body = '<div class="content" style="padding-bottom:4px">' +
      '<div class="top"><div class="top-title"><div class="brand" style="text-align:left;margin:0">Orbit Chat</div><div class="sub" style="text-align:left">Xahau Testnet · ' + (S.keyRegistered ? 'Encrypted ✓' : 'Registering keys…') + '</div></div>' +
      '<button class="btn newchat-btn" id="btn-new-chat">+ New chat</button></div>' +
      '<div class="me"><div data-live="me"><div class="mono">' + esc(publicName(S.wallet.address, shortAddr(S.wallet.address))) + '</div><div class="muted" style="font-size:10.5px;margin-top:3px">Balance ' + fmtXah(S.balanceDrops) + ' XAH</div></div>' +
      '<button class="keybtn" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button></div>' +
      banner +
      '<div class="searchbox">' + ic('search') + '<input id="inp-search" placeholder="Search nickname or wallet address" autocomplete="off" value="' + esc(S.search) + '"></div>' +
      '<div id="search-results" data-live="search-results">' + peopleResults() + '</div>' +
      '<div class="section"><span>Your chats</span><span id="chat-count" data-live="chat-count">' + convos.filter(c => !c.hidden).length + ' conversation' + (convos.filter(c => !c.hidden).length === 1 ? '' : 's') + '</span></div>' +
      '<div class="scroll">' +
      
      '<div id="conversation-results" data-live="conversations">' + conversationRows(convos) + '</div>' +
      '</div></div>' + renderNav('chats');
  } else if (S.screen === 'wallet') {
    body = '<div class="content wallet-content" style="padding-bottom:4px">' +
      '<div class="top"><div class="brand" style="text-align:left;margin:0">Wallet & Settings</div><button class="help-link" id="btn-help">How it works</button></div>' +
      '<div class="sub" style="text-align:left">Xahau Testnet · NetworkID 21338</div>' +
      '<div class="card" data-live="wallet" style="margin-top:14px">' +
        '<div class="row"><span class="k">Address</span><span class="mono" style="font-size:10.5px">' + esc(shortAddr(S.wallet.address)) + '</span></div>' +
        '<div class="row"><span class="k">Balance</span><span class="mono">' + fmtXah(S.balanceDrops) + ' XAH</span></div>' +
        '<div class="row"><span class="k">Account reserve</span><span class="mono">1.0000 XAH</span></div>' +
        '<div class="row"><span class="k">Key status</span><span class="mono">' + (S.keyRegistered ? 'Registered ✓' : 'Pending') + '</span></div>' +
        '<div class="row"><span class="k">Handshake</span><span class="mono">X25519 + ML-KEM-768</span></div>' +
        '<div class="row"><span class="k">Ratchet</span><span class="mono">Signal Double Ratchet</span></div>' +
        '<div class="row"><span class="k">AEAD</span><span class="mono">XChaCha20-Poly1305</span></div>' +
      '</div>' +
      '<form id="nick-form" class="card" style="margin-top:12px">' +
      '<label class="label-field" for="wallet-nick" style="margin-top:0">Public nickname (optional)</label>' +
      '<input class="input" id="wallet-nick" maxlength="24" autocomplete="off" value="' + esc(directory.get(S.wallet.address)?.nick || '') + '">' +
      '<p class="small muted" style="margin:8px 0 10px">Leave empty to remove your public nickname. Saving publishes a new registration.</p>' +
      '<button class="btn secondary" type="submit" ' + (S.registering ? 'disabled' : '') + '>' + (S.registering ? 'Publishing…' : S.registrationFailed ? 'Retry' : 'Save public nickname') + '</button>' +
      '</form>' + banner +
      '<div class="card history-card" style="margin-top:12px">' +
      '<h3>Message history</h3>' +
      '<label class="toggle"><span>Keep history in ledger</span><input type="checkbox" id="keep-history" role="switch" ' + (S.keepHistory ? 'checked' : '') + '></label>' +
      '<p class="small muted">Saves an encrypted copy of each message you send, readable on any device with your wallet key.</p>' +
      '<p class="small muted">Restored at login from your last sent message (off if you have sent none). Changing it costs nothing; send a message to record the change on the ledger. Only covers messages you send while it is on. Received messages and earlier messages are not archived; use an export file for those.</p>' +
      '<p class="small muted">Extra cost: about 0.00009 XAH for a short message (32 bytes), about 0.0002 XAH for 128 bytes.</p>' +
      '<p class="small warn-text">Warning: anyone who steals your wallet key can read your archived messages. Archives stay on the public ledger permanently; turning this off does not delete them.</p>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn secondary" id="btn-export-history">Export history</button><button class="btn secondary" id="btn-import-history">Import history</button></div>' +
      '<input type="file" id="history-file" accept=".json,application/json" hidden>' +
      '<p class="small muted" style="margin-top:8px">Moves all sent and received messages on this device, plus encryption state and hidden chats, in a file only your wallet key can open.</p>' +
      '<p class="small muted">After exporting, stop chatting on this device and import the latest file on the new one. Using the same chats on two devices can break decryption.</p>' +
      '</div>' +
      '<button class="btn key" id="btn-key-modal" style="margin-top:14px">' + ic('key') + 'Key (save it!)</button>' +
      '<div class="spacer"></div>' +
      '<p class="note">App Hook: ' + esc(APP_ACCOUNT) + '<br>Double Ratchet state is kept in IndexedDB on this device for forward secrecy.</p>' +
      '</div>' + renderNav('wallet');
  } else if (S.screen === 'help') {
    const sections = [
      ['Your wallet and key', 'Your wallet key is created here. Save a backup with Key (save it!). A lost key cannot be restored; anyone with your key can use your wallet.'],
      ['Activation', 'Send XAH on Xahau Testnet to activate a new wallet (recommended: 1.5 XAH; 1 XAH stays locked as reserve). Then publish your public encryption keys, which costs a transaction fee, so others can write to you.'],
      ['What is public', 'Xahau shows the sender, recipient, time, fee and size of every transaction. Message text is encrypted. Only you and the recipient can read it, unless your wallet key or a device holding the messages is compromised.'],
      ['Why older messages may be missing', 'The app changes encryption keys during a conversation and deletes old keys. Messages already decrypted are stored on that device. A new device discovers your chats automatically and shows a placeholder for messages it cannot decrypt. Messages received through the app account before direct delivery are available only if saved on that device or imported. Inside the xahauwin preview, browser storage may be unavailable; messages and encryption state may then be lost when the page closes.'],
      ['Keep history in ledger', 'Off by default. At login, the app restores this switch from your latest sent message: on if it has an archive copy, otherwise off. Changing the switch is free. This device keeps your change until your next send records it on the ledger. If browser data is lost, a new login restores the ledger setting. When on, each sent message includes a copy encrypted with a separate key derived from your wallet key, readable on your other devices. Extra cost is about 0.00009 XAH for 32 bytes of text and grows with message length. Received messages are not archived. Archived messages can be shorter because the copy takes space. A stolen wallet key reveals all your archived messages, and archives cannot be deleted from the ledger.'],
      ['Hidden chats', 'Messages cannot be deleted from the Xahau ledger; they stay there permanently. After 5 days without a sent or received message, a chat is hidden automatically, based on ledger time and on every login. Any new message brings it back. Both lists show newest chats first. Hide and Unhide also work manually. Unhiding an old chat keeps it visible for 5 days on this device, or until 5 days after a newer message. Manual choices stay on this device; manual hiding can be transferred by export. They may be lost in the xahauwin preview, but automatic hiding still works. Hiding is free and separate from Keep history in ledger.'],
      ['Delete chat', 'Delete chat records an encrypted marker on the ledger, removing the chat from both lists on every device after syncing. It costs one transaction, currently about 0.0031 XAH. Messages remain on the ledger forever. Sending or receiving a new message restores the chat with its full history. Use search or + New chat to write again.'],
      ['Export and import', 'Wallet & Settings exports this device’s messages, including received ones, and encryption state as encrypted backup data. Import the file or paste the data on another device with the same wallet key; the embedded xahauwin page uses copy and paste. Export and import are free.'],
      ['Public nickname', 'Optional and non-unique. Everyone can see it with the end of your address, such as MAG·Vr. Change or remove it in Wallet & Settings by publishing a new registration. Private nicknames stay on your device unless exported. Nickname search covers recent app transactions; use a full address to find anyone else.'],
      ['Cost per message', 'Each message costs a Xahau transaction fee. A short message currently costs about 0.00024 XAH; a new encrypted conversation costs about 0.0015 XAH. Longer messages, archiving and network conditions can increase the fee. Reading messages costs nothing.'],
    ];
    body = '<div class="content"><div class="top"><h1>How it works</h1><button class="help-link" id="btn-help-back">Back</button></div>' +
      '<div class="scroll help">' + sections.map(([title, text]) => '<h3>' + title + '</h3><p>' + text + '</p>').join('') + '</div></div>' +
      (S.wallet && S.keyRegistered ? renderNav('wallet') : '');
  } else if (S.screen === 'chat') {
    const peer = S.activePeer;
    const msgs = S.messages.filter(m => m.peerAddr === peer);
    const sess = S.sessions[peer];
    body = '<div class="chathead">' +
      '<button class="back" id="btn-back">' + ic('back') + '</button>' +
      '<div class="avatar">' + esc(peerInitial(peer)) + '</div>' +
      '<div data-live="chat-peer" style="flex:1;min-width:0"><div class="line"><span class="name" style="font-size:15px">' + esc(peerName(peer)) + '</span>' + ic('lock', 'lock') + '</div>' +
      '<div class="mono muted" style="font-size:10px;margin-top:2px">' + esc(shortAddr(peer)) + (sess ? ' · DR step ' + (sess.dhSteps || 0) : '') + '</div></div>' +
      '<button type="button" class="hide-chat" id="btn-delete-chat">Delete chat</button>' +
      '</div>' +
      banner +
      '<div class="messages" id="msg-list" data-live="messages">' +
      '<div class="info">' + ic('lock') + '<div>End-to-end encrypted (X25519 + ML-KEM-768 + Double Ratchet). Senders, recipients and times are public on Xahau.</div></div>' +
      (msgs.map(m =>
        '<div class="bubble ' + (m.out ? 'out' : '') + (m.unavailable ? ' unavailable' : '') + '">' + esc(m.text) +
        '<div class="meta"><span>' + fmtTime(m.date) + '</span><span>#' + m.n + ' · ' + esc(m.dhShort) + '</span><span class="ok">sealed on ledger ✓</span></div></div>'
      ).join('') || '<div class="day">Send the first message to start an encrypted conversation.</div>') +
      '</div>' +
      '<div class="composer">' +
      '<div id="emoji-panel">' + emojiPanel() + '</div>' +
      '<form class="compose" id="send-form"><input class="input msg-in" id="inp-msg" placeholder="Write an encrypted message…" autocomplete="off">' +
      '<button class="emoji-btn" type="button" id="btn-emoji" aria-label="Emoji" aria-expanded="' + !!S.emojiOpen + '">😊</button>' +
      '<button class="btn send" type="submit" ' + (S.sending ? 'disabled' : '') + '>' + ic('send') + '</button></form>' +
      '<div class="cost" data-live="cost"><span>' + (S.keepHistory ? '≈ 0.00031 XAH / msg with archive (first ≈ 0.0016)' : '≈ 0.00024 XAH / msg (first ≈ 0.0015)') + '</span><span>' + ic('lock') + ' Signed on device</span></div>' +
      '</div>';
  }

  const view = currentView();
  if (background && lastView === view) {
    const template = document.createElement('template');
    template.innerHTML = '<div class="phone">' + body + renderModal() + '</div>';
    for (const next of template.content.querySelectorAll('[data-live]')) {
      const current = root.querySelector('[data-live="' + next.getAttribute('data-live') + '"]');
      if (!current || current.innerHTML === next.innerHTML) continue;
      const isMessages = next.id === 'msg-list';
      const follow = isMessages && current.scrollHeight - current.scrollTop - current.clientHeight < 80;
      current.innerHTML = next.innerHTML;
      wirePeerLinks(current);
      if (follow) current.scrollTop = current.scrollHeight;
    }
    for (const selector of ['#reg-form button[type=submit]', '#nick-form button[type=submit]', '.send']) {
      const current = root.querySelector(selector), next = template.content.querySelector(selector);
      if (current && next) {
        current.disabled = next.disabled;
        if (current.innerHTML !== next.innerHTML) current.innerHTML = next.innerHTML;
      }
    }
    return;
  }

  const active = document.activeElement;
  const focused = active && root.contains(active) && active.id ? active.id : null;
  const selection = focused && active.tagName === 'INPUT'
    ? { start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection } : null;
  captureDrafts(root);
  const oldScroll = lastView === view ? root.querySelector('.scroll')?.scrollTop : 0;
  const oldMessages = lastView === view ? root.querySelector('#msg-list') : null;
  const messageScroll = oldMessages ? oldMessages.scrollTop : null;
  const follow = !oldMessages || oldMessages.scrollHeight - oldMessages.scrollTop - oldMessages.clientHeight < 80;

  root.innerHTML = '<div class="phone">' + body + renderModal() + '</div>';
  for (const el of root.querySelectorAll('input[id]:not([type=file]):not([type=checkbox])')) {
    const key = draftKey(el.id);
    el.dataset.draftKey = key;
    if (el.id === 'inp-search') el.value = S.search;
    else if (drafts.has(key)) el.value = drafts.get(key);
  }
  if (lastView === view && focused) {
    const el = document.getElementById(focused);
    if (el && !el.disabled) {
      el.focus({ preventScroll: true });
      if (selection && selection.start !== null) el.setSelectionRange(selection.start, selection.end, selection.direction || 'none');
    }
  }
  const sc = root.querySelector('.scroll');
  if (sc && oldScroll) sc.scrollTop = oldScroll;
  lastView = view;
  wireEvents();
  const ml = document.getElementById('msg-list');
  if (ml) ml.scrollTop = follow || messageScroll === null ? ml.scrollHeight : messageScroll;
}

function wireEvents() {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  on('btn-create', 'click', async () => {
    try {
      const w = await generateWallet();
      await initWallet(w);
    } catch (e) {
      setStatus(e.message || String(e), true);
    }
  });
  on('btn-import', 'click', async () => {
    const val = (document.getElementById('inp-seed')?.value || '').trim();
    try {
      const w = await walletFromSeed(val);
      S.errorMsg = '';
      await initWallet(w);
    } catch (e) {
      setStatus(e.message || String(e), true);
    }
  });
  on('btn-key-modal', 'click', () => { S.modal = 'key'; render(); });
  on('btn-copy-seed', 'click', () => { if (S.wallet) navigator.clipboard?.writeText(S.wallet.seed); setStatus('Key copied to clipboard'); });
  on('btn-dl-seed', 'click', downloadKeyBackup);
  on('btn-copy-addr', 'click', () => { if (S.wallet) navigator.clipboard?.writeText(S.wallet.address); setStatus('Address copied'); });
  const submitRegistration = (formId, inputId) => on(formId, 'submit', async e => {
    e.preventDefault();
    try {
      const nick = (document.getElementById(inputId)?.value || '').trim();
      validateNick(nick);
      await publishRegistration(nick);
    } catch (err) {
      setStatus(err.message || String(err), true);
    }
  });
  submitRegistration('reg-form', 'reg-nick');
  submitRegistration('nick-form', 'wallet-nick');
  on('btn-logout', 'click', () => {
    if (S.pollTimer) clearInterval(S.pollTimer);
    lsDel(SEED_KEY);
    for (const key of [...drafts.keys()]) {
      if (!S.wallet || key.startsWith(S.wallet.address + ':')) drafts.delete(key);
    }
    for (const el of document.querySelectorAll('#app input[data-draft-key]')) delete el.dataset.draftKey;
    S.wallet = null; S.id = null; S.store = null; S.modal = null; S.screen = 'login';
    S.registrationFailed = false; S.registering = false;
    S.keyRegistered = false; S.registrationChecked = null; S.directoryFor = null; S.search = ''; S.activated = false; S.statusMsg = ''; S.errorMsg = '';
    render();
  });
  on('btn-new-chat', 'click', () => { S.modal = 'newchat'; render(); });
  on('btn-help', 'click', () => { S.helpReturn = S.screen; S.screen = 'help'; render(); });
  on('btn-help-back', 'click', () => {
    const back = S.helpReturn || 'login';
    S.screen = S.wallet && (back === 'activate' || back === 'register')
      ? (S.keyRegistered ? 'chats' : S.activated ? 'register' : 'activate') : back;
    render();
  });
  on('keep-history', 'change', async e => {
    const enabled = e.target.checked;
    try {
      const setting = { key: 'settings', keepHistory: enabled,
        ...(S.historyDiscovered ? { after: latestSentHistory()?.pos || [0, 0] } : { pending: true }) };
      await S.store.put('meta', setting);
      S.historySetting = setting;
      S.keepHistory = enabled;
      setStatus(enabled ? 'Archive enabled for messages you send from now on.' : 'Archive disabled for new messages.');
    } catch (err) {
      e.target.checked = S.keepHistory;
      setStatus('Could not save this setting.', true);
    }
  });
  on('btn-export-history', 'click', () => exportHistory().catch(e => setStatus('Export failed: ' + (e.message || e), true)));
  on('btn-import-history', 'click', () => {
    if (window.self !== window.top) { S.modal = 'backup-import'; render(); }
    else document.getElementById('history-file')?.click();
  });
  on('btn-backup-file', 'click', () => document.getElementById('history-file')?.click());
  on('btn-copy-backup', 'click', async () => {
    const el = document.getElementById('backup-text');
    el.focus(); el.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch {}
    if (!copied) {
      try { await navigator.clipboard.writeText(el.value); copied = true; } catch {}
    }
    document.getElementById('backup-copy-status').textContent = copied ? 'Copied ✓' : 'Text selected. Copy it manually.';
  });
  on('btn-paste-import', 'click', async () => {
    try { await importHistory(new Blob([document.getElementById('backup-text').value])); }
    catch (err) { S.modal = null; setStatus('Import failed: ' + (err.message || err), true); }
  });
  on('history-file', 'change', async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    try { await importHistory(file); }
    catch (err) { setStatus('Import failed: ' + (err.message || err), true); }
  });
  on('btn-start-chat', 'click', async () => {
    const addr = (document.getElementById('nc-addr')?.value || '').trim();
    const nick = (document.getElementById('nc-nick')?.value || '').trim();
    if (!isValidAddress(addr)) { setStatus('Invalid Xahau address', true); return; }
    if (addr === S.wallet.address) { setStatus('Cannot chat with your own wallet', true); return; }
    if (!S.sessions[addr]) {
      S.sessions[addr] = { peerAddr: addr, nickname: nick, state: null, dhSteps: 0, lastTime: Math.floor(Date.now() / 1000) - RIPPLE_EPOCH };
      await S.store.put('sessions', S.sessions[addr]);
    } else if (nick) {
      S.sessions[addr].nickname = nick;
      await S.store.put('sessions', S.sessions[addr]);
    }
    clearDraft('nc-addr');
    clearDraft('nc-nick');
    S.modal = null;
    S.activePeer = addr;
    S.screen = 'chat';
    S.errorMsg = '';
    render();
  });
  on('btn-delete-chat', 'click', () => { S.deletePeer = S.activePeer; S.modal = 'delete-chat'; render(); });
  on('btn-confirm-delete', 'click', e => {
    e.target.disabled = true;
    deleteChat(S.deletePeer);
  });
  on('btn-back', 'click', () => { S.screen = 'chats'; S.statusMsg = ''; S.errorMsg = ''; render(); });
  on('inp-search', 'input', e => {
    S.search = e.target.value;
    const q = normalizeSearch(S.search);
    if (q && !isValidAddress(q)) loadDirectory();
    updateSearchResults();
  });
  on('send-form', 'submit', async e => {
    e.preventDefault();
    const inp = document.getElementById('inp-msg');
    const txt = inp?.value || '';
    if (!txt.trim() || S.sending) return;
    const peer = S.activePeer;
    const key = messageDraftKey(peer);
    clearDraft('inp-msg');
    await sendMessage(peer, txt);
    // Restore an unsent message unless the user has already written another draft.
    if (S.failedSend === peer) {
      S.failedSend = null;
      if (!drafts.get(key)) {
        drafts.set(key, txt);
        const current = document.getElementById('inp-msg');
        if (current && current.dataset.draftKey === key) current.value = txt;
      }
    }
  });
  wirePeerLinks(document);
  for (const el of document.querySelectorAll('[data-nav]')) {
    el.addEventListener('click', () => {
      S.screen = el.getAttribute('data-nav');
      S.statusMsg = '';
      S.errorMsg = '';
      render();
    });
  }
  for (const el of document.querySelectorAll('[data-close-modal]')) {
    el.addEventListener('click', e => {
      if (e.target === el) { S.modal = null; render(); }
    });
  }
}

// Expose read-only inspection & test helpers on window.__ORBIT__
window.__ORBIT__ = {
  getState: () => ({
    screen: S.screen,
    address: S.wallet?.address,
    activated: S.activated,
    keyRegistered: S.keyRegistered,
    publicNick: directory.get(S.wallet?.address)?.nick || '',
    directoryLoading: !!S.directoryLoading,
    balanceDrops: S.balanceDrops,
    sessions: S.sessions,
    messages: S.messages,
    errorMsg: S.errorMsg,
    statusMsg: S.statusMsg,
  }),
  syncNow: () => syncAll(),
};

// Boot: restore wallet from localStorage if present
const savedSeed = lsGet(SEED_KEY);
if (savedSeed) {
  (async () => {
    let w;
    try {
      w = await walletFromSeed(savedSeed);
    } catch (e) {
      render();
      setStatus(e.message || String(e), true);
      return;
    }
    await initWallet(w);
  })();
} else {
  render();
}
