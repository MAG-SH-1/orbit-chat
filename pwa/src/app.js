import { IS_MAINNET, NETWORK_NAME, storageKey } from './network.js';
import {
  APP_ACCOUNT, NETWORK_ID, RPC_WS, generateWallet, walletFromSeed, isValidAddress,
  decodeAddress, encodeAddress, utf8, fromUtf8, toHex, fromHex, toB64, fromB64,
  bytesEq, rpc, submitInvoke, BLACKHOLE_ADDR, prepareXahPayment, submitXahPayment, checkXahPayment
} from './xahau.js';
import {
  delegatedMains,
  encryptChatSeed, createChatWallet, restoreChatWallet, latestBinding, forgetBindings,
  verifySender, resolveChatForAddress, mainAddressFor, publishPointer, claimMemo,
  withdrawToMain, closeChatWallet, deletableAccountsEnabled, bindingTxJson, revokeTxJson,
  parseClaim, bindingsFor, latestOf, hasPointer,
} from './chatbind.js';
import {
  XAMAN_API_KEY, xamanConfigured, startXamanSignIn, finishXamanSignIn, savedJwt,
  createXamanPayload, readXamanPayload, topUpLink, clearJwt,
} from './xamanauth.js';
import {
  directory, publicName, latestRegistration, refreshDirectory, remember,
  registrationBlob, validateNick, history, position, param, hadFailedRegistration
} from './directory.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  deriveIdentityKeys, initSenderSession, initReceiverSession,
  ratchetEncrypt, ratchetDecrypt, serializeState, deserializeState,
  establishPairKem, recoverPairKem, derivePairKey, pairEncrypt, pairDecrypt
} from './crypto.js';
import { openStore, deleteStore } from './store.js';
import { removeClosedWalletNotifications, wipeClosedWallet } from './close-wallet.js';
import { parsePollMessage, isPollControl, computePolls, pollEligible, currentPollState, validChoices, parsePinMessage, computePins } from './polls.js';
import {
  sealArchive, openArchive, sealPairKem, openPairKem,
  sealDeletion, openDeletion, sealGroupRestore, openDeletionMarker, createBackup, readBackup
} from './archive.js';
import {
  DEFAULT_GROUP, ensureDefaultGroup, recoverCreatedGroupsFromOwn,
  createGroup, loadPendingGroups, removePendingGroup, postGroupState, sendGroupMessage, sendJoinRequest,
  isGroupBanned, postGroupBan, recordGroupBan, closeGroup,
  groupRole, isGroupMember, mayBan, mayInvite, stateWithoutUser, receiveGroupKey, inviteAuthorized,
  syncGroup, loadCatalog, makeInviteLink, parseInviteLink, parseGroupControl
} from './groups.js';
import { qrSvg } from './qr.js';
import { themeSettings } from './theme.js';

const docsLink = '<a class="help-link" href="https://orbitchat.cloud/docs/" target="_blank" rel="noopener noreferrer">Docs</a>';
import { notificationLink, translationHtml, translationLanguageSettings } from './chat-tools.js';
import {
  setAvatarAlias, setAvatarMainLookup, refreshAvatars, avatarHtml, groupAvatarHtml, gravatarHash, avatarParameters, registrationPublished, listOwnedTokens,
  ownedToken, nftImage, decodeTokenUri
} from './avatars.js';

let closingChatWallet = false;
const SEED_KEY = storageKey('orbit_chat_seed_v1');
const XAMAN_SESSION_KEY = storageKey('orbit_chat_xaman_session_v1');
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
const shownAddresses = new Map();
const shortAddr = a => {
  if (!a || a.length <= 12) return a || '';
  const short = a.slice(0, 6) + '…' + a.slice(-5);
  shownAddresses.set(short, a);
  return short;
};
const fmtXah = drops => (Number(drops || 0) / 1e6).toFixed(4);
const fmtTime = rDate => {
  const d = rDate ? new Date((rDate + RIPPLE_EPOCH) * 1000) : new Date();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};
const messageDate = rDate => new Date((Number(rDate) + RIPPLE_EPOCH) * 1000);
function localDayKey(d) {
  return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
}
function dayOffset(d, now = new Date()) {
  const a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((b - a) / 86400000);
}
function localizedDay(d, now = new Date()) {
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}
function daySeparatorLabel(rDate) {
  if (!rDate) return '';
  const d = messageDate(rDate);
  const off = dayOffset(d);
  if (off === 0) return 'Today';
  if (off === 1) return 'Yesterday';
  return localizedDay(d);
}
function chatListTime(rDate) {
  if (!rDate) return '';
  const d = messageDate(rDate);
  const off = dayOffset(d);
  if (off === 0) return fmtTime(rDate);
  if (off === 1) return 'Yesterday';
  return localizedDay(d);
}
function withDaySeparators(msgs, renderOne) {
  let prev = '';
  return msgs.map(m => {
    const key = m.date ? localDayKey(messageDate(m.date)) : '';
    const sep = key && key !== prev ? '<div class="day-sep"><span>' + esc(daySeparatorLabel(m.date)) + '</span></div>' : '';
    if (key) prev = key;
    return sep + renderOne(m);
  }).join('');
}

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
  enhancedSecurity: false,
  historyCache: null,
  importing: false,
  groups: {},
  activeGroup: null,
  hiddenUsers: {},
  readMarkers: {},
  readInitialized: false,
  declinedInvites: {},
  catalog: [],
  catalogLoading: false,
  catalogError: '',
  joinTab: 'catalog',
  creatingGroup: false,
  groupBusy: false,
  pendingInviteLink: null,
};

function setStatus(m, err = false) {
  S.statusMsg = err ? '' : m;
  S.errorMsg = err ? m : '';
  render(true);
}

async function initWallet(w, xamanMain = null) {
  clearDraft('inp-seed');
  document.getElementById('inp-seed')?.removeAttribute('data-draft-key');
  S.registrationFailed = false;
  S.registering = false;
  S.wallet = w;
  S.id = deriveIdentityKeys(w.entropy);
  if (xamanMain) {
    lsDel(SEED_KEY);
    S.xamanMain = xamanMain;
    S.xamanSignUrl = null;
    S.xamanTopup = null;
    S.xamanTopupChoice = null;
    S.withdrawalFeedback = null;
    identityCache.set(w.address, { chat: w.address, main: xamanMain, verified: true });
    deletableAccountsEnabled().then(enabled => { S.deletableAccounts = enabled; if (S.screen === 'wallet') render(); }).catch(() => { S.deletableAccounts = false; });
    lsSet(XAMAN_SESSION_KEY, JSON.stringify({ main: xamanMain, seed: w.seed }));
  } else {
    S.xamanMain = null;
    lsDel(XAMAN_SESSION_KEY);
    lsSet(SEED_KEY, w.seed);
  }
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
  S.enhancedSecurity = S.historySetting?.enhancedSecurity === true;
  S.lastSent = null;
  S.historyDiscovered = false;
  S.tips = [];
  S.payment = null;
  S.pendingPayment = (await S.store.get('meta', 'pending-payment-v1:' + APP_ACCOUNT))?.record || null;
  const savedGroups = await S.store.get('meta', 'groups-v1:' + APP_ACCOUNT);
  S.groups = savedGroups?.items ? structuredClone(savedGroups.items) : {};
  ensureDefaultGroup(S.groups);
  S.pinnedChats = [...((await S.store.get('meta', 'pinned-chats-v1:' + APP_ACCOUNT))?.items || [])];
  S.pendingGroups = await loadPendingGroups(S.store);
  S.hiddenUsers = { ...((await S.store.get('meta', 'hidden-users'))?.peers || {}) };
  S.declinedInvites = { ...((await S.store.get('meta', 'declined-invites'))?.items || {}) };
  const rm = await S.store.get('meta', 'read-markers');
  S.readMarkers = { ...(rm?.markers || {}) };
  S.readInitialized = !!rm;
  if (S.pendingInviteLink) {
    S.bootGroupJoin = S.pendingInviteLink;
    S.pendingInviteLink = null;
  }
  const hiddenSettings = await S.store.get('meta', 'hidden-chats');
  S.hiddenChats = { ...(hiddenSettings?.peers || {}) };
  S.unhiddenChats = { ...(hiddenSettings?.unhidden || {}) };
  S.deletedChats = deletionMap(S.historyCache.deletes || []);
  if (S.bootGroupJoin) {
    const boot = S.bootGroupJoin;
    S.bootGroupJoin = null;
    if (groupPersonallyDeleted(boot.addr)) S.deferredGroupJoin = boot;
    else { applyJoinedGroup(boot); await saveGroups(); }
  }
  S.hideMarks = { ...(hiddenSettings?.marks || {}) };
  S.showHidden = false;
  S.emojiOpen = false;
  S.emojiCat = 0;
  S.recentEmoji = (await S.store.get('meta', 'recent-emoji'))?.items || [];
  restoreTopup();
  S.screen = 'activate';
  render();
  checkTopup();
  await syncAll();
  startPolling();
}

function registrationFormShown() {
  return !!document.getElementById('reg-form');
}

let liveActive = false;
let liveSocket = null;
let liveSubscribed = new Set();
let liveConnectedOnce = false;
let liveReconnectTimer = null;
let liveRetry = 0;
let liveSyncTimer = null;
let liveQueued = false;
let liveFull = false;
let liveLastSeen = 0;
let liveLastFocus = 0;
let liveAvatarRefresh = false; let liveAvatarAccounts = new Set();
let liveVersionChecking = false;
let liveVersionCheckedAt = 0;

function requestLiveSync(full = false, checkVersion = false) {
  if (!liveActive || !S.wallet) return;
  liveQueued = true;
  if (full) { liveFull = true; liveAvatarRefresh = 'all'; }
  if (checkVersion) checkAppVersion();
  updateLiveSubscriptions();
  if (liveSyncTimer) return;
  liveSyncTimer = setTimeout(flushLiveSync, 400);
}
function flushLiveSync() {
  liveSyncTimer = null;
  if (!liveActive || !S.wallet || !liveQueued) return;
  if (S.polling) return;
  if (S.importing) { liveSyncTimer = setTimeout(flushLiveSync, 1000); return; }
  liveQueued = false;
  syncAll();
}
function updateLiveSubscriptions() {
  const ws = liveSocket;
  if (!liveActive || !S.wallet || !ws || ws.readyState !== 1) return;
  const wanted = new Set([S.wallet.address, APP_ACCOUNT]);
  if (S.xamanMain) wanted.add(S.xamanMain);
  for (const g of Object.values(S.groups || {})) {
    if (g?.addr && !g.closed && !g.left && isValidAddress(g.addr)) wanted.add(g.addr);
  }
  const add = [...wanted].filter(a => !liveSubscribed.has(a));
  const remove = [...liveSubscribed].filter(a => !wanted.has(a));
  try {
    if (add.length) ws.send(JSON.stringify({ id: 'orbit-sub-' + Date.now(), command: 'subscribe', accounts: add }));
    if (remove.length) ws.send(JSON.stringify({ id: 'orbit-unsub-' + Date.now(), command: 'unsubscribe', accounts: remove }));
    liveSubscribed = wanted;
  } catch { try { ws.close(); } catch {} }
}
function connectLive() {
  if (!liveActive || !S.wallet || liveSocket) return;
  clearTimeout(liveReconnectTimer);
  liveReconnectTimer = null;
  let ws;
  try { ws = new WebSocket(RPC_WS); }
  catch { scheduleLiveReconnect(); return; }
  liveSocket = ws;
  liveSubscribed = new Set();
  liveLastSeen = Date.now();
  ws.onopen = () => {
    if (liveSocket !== ws || !liveActive) { ws.close(); return; }
    liveRetry = 0;
    liveLastSeen = Date.now();
    updateLiveSubscriptions();
    const reconnected = liveConnectedOnce;
    liveConnectedOnce = true;
    requestLiveSync(reconnected, reconnected);
  };
  ws.onmessage = e => {
    if (liveSocket !== ws || !liveActive) return;
    liveLastSeen = Date.now();
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    if (d.type === 'response' && d.status === 'error') {
      ws.close();
      return;
    }
    if (d.type !== 'transaction' || d.validated === false) return;
    const t = d.transaction || d.tx_json || d;
    const accounts = new Set([S.wallet?.address, ...Object.keys(S.groups || {})]);
    if (S.xamanMain) accounts.add(S.xamanMain);
    const related = accounts.has(t.Account) || accounts.has(t.Destination);
    const release = t.Account === APP_ACCOUNT && t.TransactionType === 'AccountSet';
    if (release) checkAppVersion();
    if (related || (t.Account !== APP_ACCOUNT && t.Destination !== APP_ACCOUNT)) {
      const refresh = new Set([t.Account, t.Destination].filter(Boolean));
      const gr = S.groups?.[t.Destination] || S.groups?.[t.Account];
      // Group activity can change the avatar of any member.
      if (gr || !t.Account) liveAvatarRefresh = 'all';
      else {
        for (const a of refresh) liveAvatarAccounts.add(a);
        if (!liveAvatarRefresh) liveAvatarRefresh = true;
      }
      requestLiveSync(false);
    }
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
  ws.onclose = () => {
    if (liveSocket !== ws) return;
    liveSocket = null;
    liveSubscribed = new Set();
    scheduleLiveReconnect();
  };
}
function scheduleLiveReconnect() {
  if (!liveActive || !S.wallet || liveReconnectTimer) return;
  const delay = Math.min(15000, 1000 * (2 ** Math.min(liveRetry++, 4)));
  liveReconnectTimer = setTimeout(() => { liveReconnectTimer = null; connectLive(); }, delay);
}
function reconnectLive() {
  if (!liveActive || !S.wallet) return;
  clearTimeout(liveReconnectTimer);
  liveReconnectTimer = null;
  if (!liveSocket) connectLive();
}
async function checkAppVersion() {
  if (liveVersionChecking || !liveActive) return;
  const current = document.querySelector('meta[name="orbit-version"]')?.getAttribute('content');
  if (!current) return;
  liveVersionChecking = true;
  liveVersionCheckedAt = Date.now();
  try {
    const r = await rpc('ledger_entry', { app_loader: APP_ACCOUNT, ledger_index: 'validated' });
    const loader = fromUtf8(fromHex(r.node?.AppLoader || ''));
    const latest = loader.match(/<!--orbit-version:([a-f0-9]{16})-->/)?.[1];
    if (!latest || !liveActive) return;
    let banner = document.getElementById('app-update-banner');
    if (latest === current) { banner?.remove(); return; }
    if (!banner) {
      banner = document.createElement('button');
      banner.id = 'app-update-banner';
      banner.type = 'button';
      banner.textContent = 'New version, tap to update';
      banner.style.cssText = 'position:fixed;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:10000;width:calc(100% - 24px);max-width:396px;padding:10px 12px;border:1px solid var(--border-8fb0ff);border-radius:10px;background:var(--update);color:var(--qr-bg);font-size:14px;font-weight:600;cursor:pointer;box-shadow:0 4px 16px var(--shadow-0008)';
      banner.onclick = () => location.reload();
      document.body.appendChild(banner);
    }
  } catch {}
  finally { liveVersionChecking = false; }
}
function liveResume() {
  if (!liveActive || !S.wallet || document.visibilityState === 'hidden') return;
  reconnectLive();
  if (Date.now() - liveLastFocus < 1500) return;
  liveLastFocus = Date.now();
  requestLiveSync(true, true);
}
window.addEventListener('focus', liveResume);
document.addEventListener('visibilitychange', liveResume);
window.addEventListener('pageshow', e => { if (e.persisted) liveResume(); });
window.addEventListener('online', () => {
  if (!liveActive || !S.wallet) return;
  liveConnectedOnce = true;
  if (liveSocket && liveSocket.readyState === 1) requestLiveSync(true, true);
  else reconnectLive();
});
window.addEventListener('offline', () => {
  if (liveSocket) { try { liveSocket.close(); } catch {} }
});
function stopLiveUpdates() {
  liveActive = false;
  clearTimeout(liveReconnectTimer);
  clearTimeout(liveSyncTimer);
  liveReconnectTimer = null;
  liveSyncTimer = null;
  liveQueued = false;
  liveFull = false;
  liveAvatarRefresh = false; liveAvatarAccounts = new Set();
  const ws = liveSocket;
  liveSocket = null;
  liveSubscribed = new Set();
  liveConnectedOnce = false;
  if (ws) { try { ws.close(); } catch {} }
}
function startPolling() {
  stopLiveUpdates();
  if (S.pollTimer) clearInterval(S.pollTimer);
  liveActive = true;
  S.pollTimer = setInterval(() => {
    if (!S.wallet) return;
    connectLive();
    updateLiveSubscriptions();
    if (liveSocket?.readyState === 1) {
      if (Date.now() - liveLastSeen > 70000) {
        try { liveSocket.close(); } catch {}
      } else {
        try { liveSocket.send(JSON.stringify({ id: 'orbit-ping', command: 'ping' })); } catch {}
      }
    }
    if (!S.polling) syncAll();
    if (Date.now() - liveVersionCheckedAt >= 60000) checkAppVersion();
  }, 20000);
  connectLive();
  checkAppVersion();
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

function registrationTx(id, nick, choice) {
  return {
    destination: APP_ACCOUNT,
    hookParameters: [{ name: utf8('OP'), value: utf8('REG') }, ...avatarParameters(choice)],
    blob: registrationBlob(id, nick),
  };
}
function sameAvatar(a, b) {
  return (a?.avatarMode || '') === (b?.avatarMode || '') &&
    (a?.uriTokenId || '') === (b?.uriTokenId || '');
}
async function publishRegistration(nick, avatarChoice = null) {
  if (S.registering) return;
  validateNick(nick);
  if (!S.activated) throw new Error('Activate your wallet first.');
  const w = S.wallet, id = S.id;
  const retry = S.registrationFailed;
  S.registering = true;
  setStatus('Publishing your registration on Xahau…');
  try {
    let reg = null;
    const existing = S.keyRegistered || retry ? await latestRegistration(w.address) : null;
    if (S.wallet !== w) return;
    const choice = avatarChoice || existing || {};
    // Avatar changes keep the latest published nickname; nickname changes keep the avatar.
    if (avatarChoice && existing) nick = existing.nick;
    if (avatarChoice?.avatarMode === 'nft' && !await ownedToken(w.address, avatarChoice.uriTokenId))
      throw new Error('This wallet no longer owns the selected NFT.');
    if (S.wallet !== w) return;
    // An earlier attempt may have reached the ledger even if its response was lost.
    if (retry && matchesIdentity(existing, id) && existing.nick === nick && sameAvatar(existing, choice) &&
        S.registrationAttempt && S.registrationAttempt.nick === nick && sameAvatar(S.registrationAttempt, choice)) reg = existing;
    if (!reg) {
      S.registrationAttempt = { nick, avatarMode: choice.avatarMode, uriTokenId: choice.uriTokenId };
      const res = await submitInvoke(w, registrationTx(id, nick, choice));
      S.lastRegistrationFee = res.fee;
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
    registrationPublished(reg);
    S.avatarPicker = null;
    const ai = await rpc('account_info', { account: w.address, ledger_index: 'validated' }).catch(() => null);
    if (S.wallet !== w) return;
    if (ai?.account_data) S.balanceDrops = Number(ai.account_data.Balance || 0);
    setStatus(avatarChoice ? 'Avatar published on Xahau ✓' : 'Registration published on Xahau ✓');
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

function avatarPicker() {
  if (!S.avatarPicker || S.avatarPicker.owner !== S.wallet.address) {
    const reg = directory.get(S.wallet.address);
    S.avatarPicker = {
      owner: S.wallet.address, mode: reg?.avatarMode || 'auto',
      token: reg?.uriTokenId || '', tokens: null, images: {}, loading: false, error: '', fee: null,
    };
  }
  return S.avatarPicker;
}
function pickerChoice(p) {
  return p.mode === 'auto' ? {} : p.mode === 'nft'
    ? { avatarMode: 'nft', uriTokenId: p.token }
    : { avatarMode: p.mode };
}
function renderAvatarSettings() {
  const p = avatarPicker();
  const reg = directory.get(S.wallet.address);
  const labels = { auto: 'Automatic', nft: 'NFT', gravatar: 'Gravatar', identicon: 'Identicon' };
  const choice = pickerChoice(p);
  const changed = !sameAvatar(reg, choice);
  const valid = p.mode !== 'nft' || (!!p.token && (!p.tokens || p.tokens.some(t => t.index === p.token)));
  const desc = {
    auto: 'Shows your NFT if one is already saved, then your Gravatar, then an identicon.',
    nft: 'Shows the NFT you choose while your wallet owns it; otherwise an identicon.',
    gravatar: S.xamanMain
      ? 'Uses the email hash recorded on your linked main Xaman wallet first, then the chat wallet. Saving Gravatar here only chooses that source. It does not write an email hash.'
      : 'Uses the email hash recorded on your Xahau account. If there is no Gravatar, an identicon is shown.',
    identicon: 'Shows a colored icon generated from your wallet address.',
  };
  let tokens = '';
  if (p.mode === 'nft') {
    if (p.loading && !p.tokens) tokens = '<p class="small muted">Loading your NFTs…</p>';
    else if (p.tokens) {
      tokens = p.tokens.length ? '<div class="avatar-nfts">' + p.tokens.map(t => {
        const m = p.images[t.index] || {};
        const uri = decodeTokenUri(t);
        const label = m.name || uri || t.index;
        return '<button type="button" class="avatar-nft ' + (p.token === t.index ? 'selected' : '') +
          '" data-avatar-token="' + esc(t.index) + '" aria-pressed="' + (p.token === t.index) + '" title="' + esc(uri) + '">' +
          (m.image ? '<img src="' + esc(m.image) + '" alt="" referrerpolicy="no-referrer">' :
            '<span class="avatar-nft-empty">' + (m.loaded ? 'Image unavailable' : 'Loading…') + '</span>') +
          '<span class="avatar-nft-name">' + esc(label) + '</span></button>';
      }).join('') + '</div>' : '<p class="small muted">This wallet owns no Xahau URIToken NFTs.</p>';
    }
  }
  return '<div class="card avatar-settings" id="avatar-settings" data-live="avatar-settings" style="margin-top:12px">' +
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">' + avatarHtml(S.wallet.address) + '<h3>Avatar</h3></div>' +
    '<div class="avatar-modes">' + Object.entries(labels).map(([id, label]) =>
      '<button type="button" class="btn secondary ' + (p.mode === id ? 'selected' : '') + '" data-avatar-mode="' + id +
      '" aria-pressed="' + (p.mode === id) + '"' + (S.registering ? ' disabled' : '') + '>' + labels[id] + '</button>').join('') + '</div>' +
    '<p class="small muted" style="margin:8px 0">' + desc[p.mode] + '</p>' + tokens +
    (p.error ? '<p class="small warn-text">' + esc(p.error) + '</p>' : '') +
    '<p class="small muted" id="avatar-cost" style="margin:8px 0">Each change publishes one registration transaction. ' +
      (p.fee !== null ? 'Estimated cost: ' + exactXah(p.fee) + '.' : 'A registration currently costs about 0.0044 XAH.') +
      ' Your choice is public and remains on the ledger.</p>' +
    '<button type="button" class="btn secondary" id="btn-save-avatar"' +
      (!changed || !valid || S.registering ? ' disabled' : '') + '>' +
      (S.registering ? 'Publishing…' : 'Save avatar') + '</button></div>';
}
function updateAvatarSettings() {
  const el = document.getElementById('avatar-settings');
  if (!el || !S.wallet) return;
  const t = document.createElement('template');
  t.innerHTML = renderAvatarSettings();
  if (el.innerHTML !== t.content.firstElementChild.innerHTML) {
    el.innerHTML = t.content.firstElementChild.innerHTML;
    wireAvatarSettings();
  }
}
async function prepareAvatarPicker(loadTokens = false) {
  const p = avatarPicker();
  const w = S.wallet;
  if (loadTokens && !p.tokens) {
    p.loading = true;
    p.error = '';
  }
  updateAvatarSettings();
  const feeTask = (async () => {
    try {
      const reg = directory.get(w.address);
      const selected = pickerChoice(p);
      // Estimate with the chosen fields; use a placeholder NFT ID only to size an unselected NFT.
      const estimate = selected.avatarMode === 'nft' && !selected.uriTokenId
        ? { avatarMode: 'nft', uriTokenId: '0'.repeat(64) } : selected;
      const r = await submitInvoke(w, { ...registrationTx(S.id, reg?.nick || '', estimate), estimateOnly: true });
      p.fee = r.fee;
    } catch {}
    if (S.avatarPicker === p) updateAvatarSettings();
  })();
  if (loadTokens && !p.tokens) {
    try {
      p.tokens = await listOwnedTokens(w.address);
      p.loading = false;
      if (S.avatarPicker !== p) return;
      updateAvatarSettings();
      let next = 0;
      const worker = async () => {
        while (next < p.tokens.length && S.avatarPicker === p) {
          const t = p.tokens[next++];
          const m = await nftImage(t);
          p.images[t.index] = { ...m, loaded: true };
          updateAvatarSettings();
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    } catch (e) {
      p.error = e.message || String(e);
    } finally {
      p.loading = false;
      if (S.avatarPicker === p) updateAvatarSettings();
    }
  }
  await feeTask;
}
function wireAvatarSettings() {
  const root = document.getElementById('avatar-settings');
  if (!root) return;
  if (!S.wallet) return;
  const p = avatarPicker();
  if (!p.prepared) {
    p.prepared = true;
    setTimeout(() => { if (S.avatarPicker === p) prepareAvatarPicker(p.mode === 'nft'); }, 0);
  }
  for (const el of root.querySelectorAll('[data-avatar-mode]')) {
    el.onclick = () => {
      p.mode = el.getAttribute('data-avatar-mode');
      updateAvatarSettings();
      prepareAvatarPicker(p.mode === 'nft');
    };
  }
  for (const el of root.querySelectorAll('[data-avatar-token]')) {
    el.onclick = () => {
      p.token = el.getAttribute('data-avatar-token');
      updateAvatarSettings();
    };
  }
  const save = root.querySelector('#btn-save-avatar');
  if (save) save.onclick = async () => {
    const choice = pickerChoice(p);
    try {
      await publishRegistration(directory.get(S.wallet.address)?.nick || '', choice);
    } catch (e) { setStatus(e.message || String(e), true); }
  };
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
  enhanceAddresses(document.getElementById('app'));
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
        if (S.groups[peer]) { S.groups[peer].hidden = false; saveGroups().catch(console.warn); }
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
    el.onclick = async () => {
      const start = el.getAttribute('data-start-peer');
      let addr = start || el.getAttribute('data-open-peer');
      let resolved = identityCache.get(addr);
      if (start || !resolved) resolved = await rememberIdentity(addr);
      if (resolved?.verified && resolved.chat) addr = resolved.chat;
      if ((start || el.hasAttribute('data-person')) && !S.sessions[addr]) {
        S.sessions[addr] = { peerAddr: addr, nickname: '', state: null, dhSteps: 0, lastTime: Math.floor(Date.now() / 1000) - RIPPLE_EPOCH };
        S.store.put('sessions', S.sessions[addr]).catch(console.warn);
      }
      if (start || el.hasAttribute('data-person')) S.search = '';
      S.activePeer = addr;
      S.screen = 'chat';
      S.statusMsg = '';
      S.errorMsg = '';
      const opened = start || el.getAttribute('data-open-peer');
      if (opened && opened !== addr) markRead(opened);
      markRead(addr);
      render();
    };
  }
  for (const el of scope.querySelectorAll('[data-open-group]')) {
    el.onclick = () => {
      const addr = el.getAttribute('data-open-group');
      S.activeGroup = addr;
      S.screen = 'group';
      S.statusMsg = '';
      S.errorMsg = '';
      markRead(addr);
      render();
      setTimeout(() => syncAll(), 0);
    };
  }
  for (const el of scope.querySelectorAll('[data-accept-inv]')) {
    el.onclick = async () => {
      const h = el.getAttribute('data-accept-inv');
      const m = S.messages.find(x => x.txHash === h);
      const ctrl = m && parseGroupControl(m.text);
      if (!ctrl || ctrl._oc !== 'ginv') return;
      const known = S.groups[ctrl.g];
      if (known && !inviteAuthorized(known, m.from, [m.ledger || 0, m.index || 0], ctrl.e)) {
        setStatus('This invitation was not sent by an authorized group admin or moderator.', true); return;
      }
      if (!await joinGroup({ addr: ctrl.g, name: ctrl.n, desc: ctrl.d, secretB64: ctrl.k, epoch: ctrl.e || 1, isPublic: !!ctrl.p, admin: ctrl.a || m.from })) return;
      await saveGroups();
      S.activeGroup = ctrl.g;
      S.screen = 'group';
      markRead(ctrl.g);
      setStatus('Joined group ' + (ctrl.n || shortAddr(ctrl.g)) + ' ✓');
      render();
      syncAll();
    };
  }
  for (const el of scope.querySelectorAll('[data-decline-inv]')) {
    el.onclick = async () => {
      const h = el.getAttribute('data-decline-inv');
      if (!h) return;
      S.declinedInvites[h] = true;
      await S.store.put('meta', { key: 'declined-invites', items: S.declinedInvites }).catch(console.warn);
      render();
    };
  }
  for (const el of scope.querySelectorAll('[data-group-menu]')) {
    el.onclick = () => openGroupMessageMenu(el.getAttribute('data-group-menu'));
  }
  for (const el of scope.querySelectorAll('[data-reveal-banned]')) {
    el.onclick = () => {
      S.revealBanned = { ...(S.revealBanned || {}), [S.activeGroup]: !S.revealBanned?.[S.activeGroup] };
      render();
    };
  }
  for (const el of scope.querySelectorAll('[data-group-action]')) {
    el.onclick = () => askGroupAction(el.getAttribute('data-group-action'), el.getAttribute('data-user') || '');
  }
  for (const el of scope.querySelectorAll('[data-hide-user]')) {
    el.onclick = async () => {
      const u = el.getAttribute('data-hide-user');
      const grp = S.groups[S.activeGroup];
      if (!u || !grp) return;
      grp.hiddenUsers = [...new Set([...(grp.hiddenUsers || []), u])];
      await saveGroups();
      setStatus('User hidden locally. Messages stay on the ledger.');
      render();
    };
  }
}

let messageMenuLink = null;
function openGroupMessageMenu(user, message = null, link = null) {
  messageMenuLink = message && safeMessageUrl(link) ? { message, url: safeMessageUrl(link).href } : null;
  if (S.groupBusy) return;
  if (message) closeTipMenu();
  if (S.screen === 'chat' && message || S.screen === 'group' && message && user === S.wallet.address) {
    S.messageMenu = message;
    S.modal = 'message-menu';
    render();
    return;
  }
  if (S.screen !== 'group' || !S.groups[S.activeGroup]) return;
  S.groupAction = { type: 'menu', user, addr: S.activeGroup, message };
  S.modal = 'group-action';
  render();
}
(() => {
  let timer = null, startX = 0, startY = 0;
  const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  const menuTarget = e => {
    if (!(e.target instanceof Element)) return null;
    if (e.target.closest('button,a:not(.message-link)')) return null;
    if (S.screen === 'group' || S.screen === 'chat') {
      const message = e.target.closest('#msg-list [data-message]');
      if (message) return message;
    }
    if (S.screen !== 'group') return null;
    return e.target.closest('#group-members [data-group-user]');
  };
  const open = (el, event = null) => {
    const h = el.getAttribute('data-message');
    if (h) {
      const m = S.messages.find(x => x.txHash === h);
      if (m) {
        const target = event ? event.target : pressedTarget;
        const a = target instanceof Element ? target.closest('a.message-link') : null;
        openGroupMessageMenu(m.from, h, a ? a.getAttribute('href') : null);
      }
    } else openGroupMessageMenu(el.getAttribute('data-group-user'));
  };
  let pressedTarget = null;
  let longPressedAt = 0;
  const originalOpen = open;
  const openMenu = (el, event = null) => {
    if (!event || event.pointerType !== 'mouse') {
      if (!event) longPressedAt = Date.now();
    }
    originalOpen(el, event);
  };
  document.addEventListener('touchend', e => {
    if (longPressedAt && Date.now() - longPressedAt < 5000 && e.cancelable) e.preventDefault();
  }, { passive: false });
  window.addEventListener('click', e => {
    if (longPressedAt && Date.now() - longPressedAt < 5000 && e.detail !== 0) {
      longPressedAt = 0;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener('pointerdown', e => {
    longPressedAt = 0;
    pressedTarget = e.target;
    cancel();
    if (e.pointerType === 'mouse') return;
    const el = menuTarget(e);
    if (!el) return;
    startX = e.clientX; startY = e.clientY;
    timer = setTimeout(() => { timer = null; openMenu(el); }, 550);
  });
  document.addEventListener('pointermove', e => { if (Math.abs(e.clientX - startX) + Math.abs(e.clientY - startY) > 12) cancel(); });
  document.addEventListener('pointerup', cancel);
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('contextmenu', e => {
    const el = menuTarget(e);
    if (!el) return;
    e.preventDefault(); cancel();
    open(el, e);
  });
})();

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
      if (obj && obj.v === 2 && obj.ct && obj.iv) return obj;
      if (obj && obj.v === 1 && obj.ct && obj.dh && obj.iv) return obj;
    } catch {}
  }
  return null;
}

// Payment notices are derived solely from the signed-in user's ledger history.
const INTERNAL_PAYMENT_MEMOS = ['OC1', 'OCK', 'OCA', 'OCD', 'OGS', 'OGR', 'OGB', 'OGM', 'OGJ', 'OGP']
  .map(t => toHex(utf8(t)));
let PUBLISHING_ACCOUNTS = [];
let publishingLoaded = false;
async function loadPublishingAccounts() {
  if (publishingLoaded) return;
  try {
    const r = await rpc('ledger_entry', { app_loader: APP_ACCOUNT, ledger_index: 'validated' });
    const loader = fromUtf8(fromHex(r.node?.AppLoader || ''));
    const list = loader.match(/="([1-9A-HJ-NP-Za-km-z ]+)"\.split\(" "\)/);
    if (list) {
      PUBLISHING_ACCOUNTS = list[1].split(' ').map(a => 'r' + a).filter(isValidAddress);
      publishingLoaded = true;
      return;
    }
    const pointer = loader.match(/<!--orbit-manifest:(r[1-9A-HJ-NP-Za-km-z]{24,34})-->/);
    if (pointer) {
      const m = await rpc('ledger_entry', { app_loader: pointer[1], ledger_index: 'validated' });
      const text = fromUtf8(fromHex(m.node?.AppLoader || ''));
      const doc = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      if (Array.isArray(doc.chunks)) {
        PUBLISHING_ACCOUNTS = [pointer[1], ...doc.chunks].filter(isValidAddress);
        publishingLoaded = true;
      }
    }
  } catch (err) { console.warn('Could not read publishing accounts', err); }
}
function ledgerPayment(entry) {
  const tx = entry.tx || entry.tx_json;
  const meta = entry.meta;
  const me = S.wallet?.address;
  const main = S.xamanMain;
  if (!me || !tx || tx.TransactionType !== 'Payment' || meta?.TransactionResult !== 'tesSUCCESS' ||
      entry.validated === false || !tx.Account || !tx.Destination || tx.Account === tx.Destination) return null;
  const outgoingMain = !!main && tx.Account === main && tx.Destination !== me &&
    (Array.isArray(tx.Memos) ? tx.Memos : []).some(m =>
      m?.Memo?.MemoType === '4F4D50' || m?.Memo?.MemoType === '4F4358');
  const out = tx.Account === me || outgoingMain;
  const incomingMain = !!main && tx.Destination === main && tx.Account !== me;
  if (!out && tx.Destination !== me && !incomingMain) return null;
  let peerAddr = out ? tx.Destination : tx.Account;
  if (out) {
    const mapped = identityCache.get(tx.Destination);
    if (mapped?.verified && mapped.chat) peerAddr = mapped.chat;
  }
  if (!isValidAddress(peerAddr) || peerAddr === APP_ACCOUNT || peerAddr === BLACKHOLE_ADDR ||
      PUBLISHING_ACCOUNTS.includes(peerAddr) || peerAddr === DEFAULT_GROUP.addr) return null;
  const memos = (Array.isArray(tx.Memos) ? tx.Memos : []).map(m => m?.Memo).filter(Boolean);
  if (memos.some(m => INTERNAL_PAYMENT_MEMOS.includes(m.MemoType))) return null;
  const delivered = meta.delivered_amount ?? meta.DeliveredAmount ?? tx.Amount ?? tx.DeliverMax;
  if (typeof delivered !== 'string' || !/^\d+$/.test(delivered)) return null;
  const drops = Number(delivered);
  if (!Number.isSafeInteger(drops) || drops < 1) return null;
  const h = tx.hash || entry.hash;
  if (typeof h !== 'string' || !/^[A-Fa-f0-9]{64}$/.test(h)) return null;
  const [ledger, index] = position(entry);
  const p = { txHash: h, peerAddr, from: tx.Account, to: tx.Destination, date: tx.date || 0,
    out, ledger, index, payment: true, drops };
  const tip = memos.find(m => m.MemoType === '4F5450')?.MemoData;
  if (tip) {
    try {
      const o = JSON.parse(fromUtf8(fromHex(tip)));
      if (o?.v === 1 && typeof o.m === 'string' && /^[A-Fa-f0-9]{64}$/.test(o.m)) {
        p.tip = o.m.toUpperCase();
        if (typeof o.c === 'string') p.tipChat = o.c;
      }
    } catch {}
  }
  return p;
}
function explorerUrl(kind, value, network = NETWORK_ID) {
  const base = Number(network) === 21337 ? 'https://xahauwin.com' :
    Number(network) === 21338 ? 'https://testnet.xahauwin.com' : '';
  return base ? base + '/' + kind + '/' + encodeURIComponent(value) : '';
}

function isOwnTopup(p) {
  return !!S.xamanMain && !!S.wallet && p.from === S.xamanMain && p.to === S.wallet.address;
}
document.addEventListener('input', e => {
  if (e.target?.id === 'pay-xaman-topup' && S.xamanTopupChoice?.chat === S.wallet?.address) {
    S.xamanTopupChoice.amount = e.target.value;
    S.xamanTopupChoice.error = '';
    const error = document.getElementById('xaman-topup-error');
    if (error) error.textContent = '';
  }
});

function isOwnWalletTransfer(p) {
  return isOwnTopup(p) || (!!S.xamanMain && !!S.wallet && p.from === S.wallet.address && p.to === S.xamanMain);
}
function paymentConversation(addr) {
  const id = identityCache.get(addr);
  if (id?.verified && id.chat) return id.chat;
  return addr;
}
function laterPos(a, b) {
  if (!a) return b;
  if (!b) return a;
  return beforePos(a, b) >= 0 ? a : b;
}
function walletHistoryHtml() {
  if (!S.xamanMain || !S.wallet) return '';
  const rows = (S.historyCache?.payments || []).filter(isOwnWalletTransfer)
    .sort((a, b) => beforePos([b.ledger || 0, b.index || 0], [a.ledger || 0, a.index || 0]));
  const lines = rows.map(p => {
    const text = isOwnTopup(p) ? '⬆ Top-up ' + xah(p.drops) + ' XAH from your main wallet' :
      '⬇ Withdrawal ' + xah(p.drops) + ' XAH to your main wallet';
    const date = new Date(((p.date || 0) + RIPPLE_EPOCH) * 1000);
    return '<div class="wallet-history-line" data-wallet-transfer="' + esc(p.txHash) + '" style="padding:8px 0;border-top:1px solid var(--border-26365e)">' +
      '<div>' + esc(text) + '</div><div class="small muted"><time title="' + esc(date.toLocaleString()) + '">' +
      esc(date.toLocaleString()) + '</time> · <a href="' + esc(explorerUrl('tx', p.txHash)) +
      '" target="_blank" rel="noopener noreferrer">View transaction</a></div></div>';
  }).join('');
  return '<div class="card" id="wallet-history" data-live="wallet-history" style="margin-top:12px"><h3>Wallet history</h3>' +
    (lines || '<div class="small muted">No transfers between your main wallet and chat wallet yet.</div>') + '</div>';
}

function paymentNotices() {
  if (!S.wallet) return [];
  const all = S.historyCache?.payments || [];
  if (!all.length) return [];
  const pending = new Set((S.pendingGroups || []).map(p => p.addr));
  const visible = all.filter(p => {
    if (isOwnWalletTransfer(p)) return false;
    if (S.groups[p.peerAddr] || pending.has(p.peerAddr) || PUBLISHING_ACCOUNTS.includes(p.peerAddr)) return false;
    const deleted = S.deletedChats?.[p.peerAddr];
    return !deleted || beforePos([p.ledger || 0, p.index || 0], deleted) > 0;
  }).map(p => {
    const peer = paymentConversation(p.peerAddr);
    return peer === p.peerAddr ? p : { ...p, peerAddr: peer, originalPeerAddr: p.peerAddr };
  });
  if (!visible.some(p => p.out)) return visible;
  // Outgoing payments never create or restore a conversation by themselves.
  const base = new Map();
  const add = (peer, ledger, index) => {
    const prev = base.get(peer);
    if (!prev || beforePos([ledger || 0, index || 0], [prev.ledger, prev.index]) > 0)
      base.set(peer, { ledger: ledger || 0, index: index || 0 });
  };
  for (const m of S.messages) add(m.peerAddr, m.ledger, m.index);
  for (const e of S.historyCache?.entries || [])
    add(e.from === S.wallet.address ? e.to : e.from, e.ledger, e.index);
  for (const p of visible) if (!p.out) add(p.peerAddr, p.ledger, p.index);
  return visible.filter(p => !p.out || conversationExists(p.peerAddr, base));
}
function paymentText(p) {
  return p.out ? '💸 You sent ' + xah(p.drops) + ' XAH to ' + peerName(p.to) :
    '💸 You received ' + xah(p.drops) + ' XAH from ' + peerName(p.from);
}
function paymentNoticeHtml(p) {
  const original = p.tip && S.messages.find(m => m.txHash?.toUpperCase() === p.tip &&
    tipMatchesMessage(p, m, p.to) && (!p.tipChat || m.peerAddr === p.tipChat));
  let tip = p.tip ? '<div class="small muted">Tip</div>' : '';
  if (original && !original.unavailable && !parseGroupControl(original.text) &&
      !S.hiddenUsers[original.from] &&
      !(original.isGroup && isGroupBanned(S.groups[original.peerAddr], original.from))) {
    const group = original.isGroup ? S.groups[original.peerAddr] : null;
    const where = original.isGroup ? ' in ' + (group?.name || 'a group') : '';
    tip = '<div class="small muted">Tip for message' + esc(where) + ': “' + esc(replySnippet(original.text)) + '”</div>';
  }
  const date = p.date ? new Date((p.date + RIPPLE_EPOCH) * 1000) : new Date();
  return '<div class="payment-notice" data-payment-notice="' + esc(p.txHash) + '"><div>' + esc(paymentText(p)) +
    '</div>' + tip + '<div class="payment-notice-meta"><time datetime="' + date.toISOString() + '" title="' +
    esc(date.toLocaleString()) + '">' + fmtTime(p.date) + '</time><a href="' + esc(explorerUrl('tx', p.txHash)) + 
    '" target="_blank" rel="noopener noreferrer">View transaction</a></div></div>';
}

let keyRequestBusy = false;
const keyRequestPattern = /\[orbit-key-request:(r[1-9A-HJ-NP-Za-km-z]{24,34}):(\d+)\]$/;
function keyRequestTextMatches(text) {
  return typeof text === 'string' ? text.match(keyRequestPattern) : null;
}
let keyRequestActive = null;
const keyRequestErrors = new Map();
function keyRequestTitle(text) {
  const req = keyRequestTextMatches(text);
  if (!req) return null;
  const grp = S.groups?.[req[1]];
  return '🔑 Group key request: ' + (grp?.name || 'Private group') + ' (epoch #' + req[2] + ')';
}
function keyRequestAnswered(m, grp, req) {
  return S.messages.some(x => {
    if (x.isGroup || x.unavailable) return false;
    const peers = m.out ? (!x.out && x.to === S.wallet.address && x.from === m.to) :
      (x.out && x.to === m.from);
    if (!peers || beforePos([x.ledger || 0, x.index || 0], [m.ledger || 0, m.index || 0]) <= 0) return false;
    const c = parseGroupControl(x.text);
    if (m.out && (!groupRole(grp, x.from) || isGroupBanned(grp, x.from))) return false;
    return !!c && c._oc === 'gkey' && c.g === req[1] && c.e >= Math.max(Number(req[2]), grp?.epoch || 1);
  });
}
function keyRequestCard(m) {
  if (m.isGroup || m.unavailable) return '';
  const req = keyRequestTextMatches(m.text);
  if (!req) return '';
  const grp = S.groups[req[1]], user = m.from, me = S.wallet.address;
  let body = '';
  const note = text => '<div class="small muted" style="margin-top:8px">' + text + '</div>';
  if (!grp || !isGroupMember(grp, user)) {
    body = note(grp?.closed ? 'This group was deleted.' : 'not a member – ignored');
  } else if (keyRequestActive === m.txHash) {
    body = '<button type="button" class="btn secondary" style="margin-top:8px" disabled aria-busy="true"><span class="action-spinner" aria-hidden="true" style="margin-right:6px;vertical-align:middle"></span>Sending key…</button>';
  } else if (m.out) {
    body = keyRequestAnswered(m, grp, req) ? '<div class="small" style="color:var(--fg-70e8b2);margin-top:8px">Key sent ✓</div>' : note('Request sent');
  } else if (grp && (grp.closed || grp.isPublic)) {
    body = note(grp.closed ? 'This group was deleted.' : 'This group is public.');
  } else if (!grp || !groupRole(grp, me) || isGroupBanned(grp, me)) {
    body = note('Only an admin can answer');
  } else if (!grp.keys?.[grp.epoch] || grp.removedEpoch || grp.epoch < Number(req[2])) {
    body = '<button type="button" class="btn secondary" style="margin-top:8px" disabled>Send key</button>' + note('You do not have the newest key for this group.');
  } else if (keyRequestAnswered(m, grp, req)) {
    body = '<div class="small" style="color:var(--fg-70e8b2);margin-top:8px">Key sent ✓</div>';
  } else {
    body = '<button type="button" class="btn secondary" style="margin-top:8px" data-answer-group-key="' + esc(m.txHash) + '"' +
      (keyRequestBusy ? ' disabled' : '') + '>Send key</button>';
  }
  if (keyRequestErrors.has(m.txHash)) body += '<div class="small" role="alert" style="margin-top:8px;color:var(--fg-ffb4b4)">' + esc(keyRequestErrors.get(m.txHash)) + '</div>';
  return '<div class="inv-card" data-key-request="' + esc(m.txHash) + '"><div class="small muted" style="margin-bottom:6px">🔑 Group key request</div>' +
    '<div class="line" style="gap:8px;align-items:center">' + groupAvatarHtml(req[1], grp?.av || null) +
    '<div style="min-width:0"><div style="font-weight:600;overflow-wrap:anywhere">' + esc(grp?.name || 'Private group') + '</div>' +
    '<div class="mono small muted">' + esc(shortAddr(req[1])) + '</div></div></div>' +
    '<div class="small muted" style="margin-top:4px">' + esc(m.out ? 'You requested' : peerName(m.from) + ' requested') +
    ' the group key · Epoch #' + esc(req[2]) + '</div>' + body + '</div>';
}
document.addEventListener('click', async e => {
  if (!(e.target instanceof Element)) return;
  const request = e.target.closest('[data-request-group-key]');
  const answer = e.target.closest('[data-answer-group-key]');
  if (!request && !answer) return;
  if (keyRequestBusy || !S.wallet) return;
  const w = S.wallet;
  keyRequestBusy = true;
  render();
  try {
    if (request) {
      const grp = S.groups[request.getAttribute('data-request-group-key')];
      if (!grp) return;
      await refreshGroupState(grp);
      await saveGroups();
      if (!isGroupMember(grp, w.address) || groupUnavailable(grp)) throw new Error('Only current members who are not banned can request a group key.');
      if (!grp.removedEpoch) { setStatus('Group key is already available ✓'); return; }
      const recipients = [...new Set([...(grp.admins || []), ...(grp.mods || [])])]
        .filter(u => u !== w.address && !isGroupBanned(grp, u));
      if (!recipients.length) throw new Error('No other admin or moderator can send this key. Open the group on a device where you already have the current key, or use a new invitation.');
      const text = '🔑 Please send me the current key for group ' + grp.name +
        '. [orbit-key-request:' + grp.addr + ':' + grp.removedEpoch + ']';
      let sent = 0;
      for (const u of recipients) {
        try {
          await sendMessage(u, text, { internal: true, onSubmit: async () => {
            await refreshGroupState(grp);
            if (S.wallet !== w || !isGroupMember(grp, w.address) || groupUnavailable(grp))
              throw new Error('Only current members who are not banned can request a group key.');
          } });
          sent++;
        } catch (err) { console.warn(err); }
      }
      if (!sent) throw new Error('Could not send the key request.');
      setStatus('Key request sent ✓');
    } else {
      const m = S.messages.find(x => x.txHash === answer.getAttribute('data-answer-group-key'));
      if (m) { keyRequestActive = m.txHash; keyRequestErrors.delete(m.txHash); render(); }
      const req = m && keyRequestTextMatches(m.text);
      const grp = req && S.groups[req[1]];
      if (!grp) throw new Error('Group not found.');
      await refreshGroupState(grp);
      await saveGroups();
      const verify = () => {
        if (S.wallet !== w) throw new Error('Wallet changed.');
        if (!isGroupMember(grp, m.from)) throw new Error('not a member – ignored');
        if (!groupRole(grp, w.address) || isGroupBanned(grp, w.address)) throw new Error('Only a current admin or moderator can answer.');
        if (m.out || m.isGroup || m.unavailable || !keyRequestButtonAfterRefresh(m, grp)) throw new Error('You cannot send this group key to this user.');
        if (grp.epoch < Number(req[2])) throw new Error('You do not have the newest key for this group.');
      };
      verify();
      if (keyRequestAnswered(m, grp, req)) return;
      const payload = {_oc:'gkey', g:grp.addr, n:grp.name, d:grp.desc || '', e:grp.epoch,
        k:grp.keys[grp.epoch], p:0, a:w.address, r:1};
      await sendMessage(m.from, JSON.stringify(payload), { internal:true, onSubmit:async () => {
        await refreshGroupState(grp);
        verify();
        if (grp.epoch !== payload.e || grp.keys[grp.epoch] !== payload.k)
          throw new Error('The group key changed. Send the current key again.');
      } });
      await saveGroups();
      setStatus('Group key sent ✓');
    }
  } catch (err) {
    if (answer) keyRequestErrors.set(answer.getAttribute('data-answer-group-key'), String(err.message || err));
    setStatus(String(err.message || err), true);
  }
  finally { keyRequestBusy = false; keyRequestActive = null; render(); }
});
function keyRequestButtonAfterRefresh(m, grp) {
  return !grp.closed && !grp.isPublic && !!groupRole(grp, S.wallet.address) &&
    !isGroupBanned(grp, m.from) && !isGroupBanned(grp, S.wallet.address) &&
    [...(grp.admins || []), ...(grp.mods || []), ...(grp.members || [])].includes(m.from) &&
    !!grp.keys?.[grp.epoch] && !grp.removedEpoch;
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
        memos.reduce((n, m) => n + (m.Memo?.MemoData?.length || 0) / 2, 0) > 1400 ||
        !parseMemo(tx)) return null;
  }
  if (tx.Account !== S.wallet.address && toAddr !== S.wallet.address && toAddr !== S.xamanMain) return null;
  const h = tx.hash || entry.hash;
  const [ledger, index] = position(entry);
  return {
    h, from: tx.Account, to: toAddr, ledger, index, date: tx.date || 0,
    Memos: tx.Memos || [], ...(tx.Blob ? { Blob: tx.Blob } : {}),
  };
}

async function processMessage(e, senderLookups, replay = false, historical = false) {
  const w = S.wallet;
  if (e.from !== w.address) {
    if (S.seenTx.has(e.h) && !replay) return;
    const verdict = await verifySender(e.from, { Memos: e.Memos || [] }, [e.ledger || 0, e.index || 0]);
    noteIdentity(e.from, verdict);
    if (!verdict.ok) { S.seenTx.add(e.h); return; }
  } else if (S.xamanMain) {
    identityCache.set(e.from, { chat: e.from, main: S.xamanMain, verified: true });
  }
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

  if (env?.v === 2) {
    // Default Saved history mode: static pair key (X25519 + one-time ML-KEM-768).
    let pairKey = sessRow.pairKey ? fromB64(sessRow.pairKey) : null;
    if (env.hs === 1 && e.Blob) {
      if (!senderLookups.has(peerAddr)) senderLookups.set(peerAddr, await fetchPeerKeys(peerAddr));
      let peerKeys = senderLookups.get(peerAddr);
      const at = [e.ledger, e.index];
      if (peerKeys && beforePos([peerKeys.ledger, peerKeys.index], at) > 0)
        peerKeys = await latestRegistration(peerAddr, at);
      if (S.wallet !== w) return;
      try {
        if (!peerKeys) throw new Error('Peer registration not found');
        let kemSs = null;
        if (outgoing) {
          const ock = (e.Memos || []).find(m => m.Memo?.MemoType === '4F434B')?.Memo?.MemoData;
          if (ock) kemSs = openPairKem(w, peerAddr, fromHex(ock));
        } else {
          kemSs = recoverPairKem(S.id, fromHex(e.Blob));
        }
        if (kemSs) {
          pairKey = derivePairKey(S.id, peerKeys.xPub, kemSs, w.address, peerAddr);
          sessRow = {
            ...sessRow,
            pairKey: toB64(pairKey),
            pairPeerKeyId: fingerprint(peerKeys),
            pairMyKeyId: fingerprint(S.id),
            lastTime: Math.max(sessRow.lastTime || 0, e.date),
          };
          S.sessions[peerAddr] = sessRow;
          await S.store.put('sessions', sessRow);
        }
      } catch (err) { console.warn('Pair KEM recovery failed for', e.h, err); }
    }
    if (pairKey) {
      try {
        const { text, mkFp, reply } = pairDecrypt(pairKey, e.from, e.to, env);
        msg.text = text;
        if (reply) msg.reply = reply;
        msg.mkFp = mkFp;
        msg.mode = 'saved';
        delete msg.unavailable;
      } catch (err) { console.warn('Pair decrypt failed for', e.h, err); }
    }
  } else if (outgoing) {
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
      const { text, mkFp, reply } = ratchetDecrypt(st, env);
      const nextRow = {
        ...sessRow,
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
      if (reply) msg.reply = reply;
      msg.mkFp = mkFp;
      delete msg.unavailable;
    } catch (err) {
      console.warn('Decrypt failed for', e.h, err);
    }
  }
  if (S.wallet !== w) return;
  if (env?.v !== 2) {
    const current = S.sessions[peerAddr];
    if (current?.state && !current.recovered && (outgoing ? !S.sending : !!msg.unavailable)) {
      S.sessions[peerAddr] = { ...current, recovered: true };
      await S.store.put('sessions', S.sessions[peerAddr]);
    }
  }
  await saveMessage(msg);
  // Verify rotation keys against the signed group history during group sync.
  if (!msg.unavailable && !outgoing) {
    const ctrl = parseGroupControl(msg.text);
    if (ctrl && ctrl._oc === 'gkey' && S.groups[ctrl.g]) {
      if (receiveGroupKey(S.groups[ctrl.g], e.from, ctrl, [e.ledger || 0, e.index || 0])) await saveGroups();
    }
  }
}

async function readUserHistory() {
  const w = S.wallet, cache = S.historyCache;
  // Direct messages appear in both the sender's and the recipient's histories.
  const own = await history(w.address, { forward: true, min: cache.tipsVersion === 1 && cache.paymentsVersion === 1 ? cache.own : -1 });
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
      if (data) {
        const marker = openDeletionMarker(w, fromHex(data));
        deletes.set(h, { h, ...marker, pos: position(entry) });
      }
    } catch (err) { console.warn('Could not read deletion marker', h); }
  }
  if (!publishingLoaded && (own.some(e => (e.tx || e.tx_json)?.TransactionType === 'Payment') || cache.payments?.length))
    await loadPublishingAccounts();
  if (S.wallet !== w) throw new Error('Wallet changed.');
  const paymentMap = new Map((cache.payments || []).map(p => [p.txHash, p]));
  let mainEntries = [];
  if (S.xamanMain) {
    try { mainEntries = await history(S.xamanMain, { forward: true }); } catch (err) { console.warn('Could not read main wallet history', err); }
  }
  for (const entry of own) {
    const p = ledgerPayment(entry);
    if (p && !paymentMap.has(p.txHash)) paymentMap.set(p.txHash, p);
  }
  for (const entry of mainEntries) {
    const p = ledgerPayment(entry);
    if (p && p.out && p.from === S.xamanMain && !paymentMap.has(p.txHash)) {
      paymentMap.set(p.txHash, p);
    } else if (p && !p.out && p.from !== (S.wallet?.address) && !paymentMap.has(p.txHash)) {
      const knownIdentity = identityCache.get(p.from);
      if (knownIdentity?.verified) p.peerAddr = knownIdentity.chat;
      paymentMap.set(p.txHash, p);
    }
    const e = ownMessage(entry);
    if (e && !known.has(e.h)) { merged.set(e.h, e); known.add(e.h); }
  }
  const payments = [...paymentMap.values()];
  const paymentsChanged = cache.paymentsVersion !== 1 || payments.length !== (cache.payments || []).length;
  mergeTips([...(cache.tips || []), ...own.map(ledgerTip), ...mainEntries.map(ledgerTip)]);
  const tipsChanged = cache.tipsVersion !== 1 || (cache.tips || []).length !== S.tips.length;
  cache.tips = [...S.tips];
  cache.tipsVersion = 1;
  const recoveredGroups = recoverCreatedGroupsFromOwn(w, own, S.groups);
  const last = (list, old) => list.reduce((n, e) => e.validated === false ? n : Math.max(n, position(e)[0]), old);
  return {
    cache,
    deletes: [...deletes.values()],
    recoveredGroups,
    tipsChanged,
    payments,
    paymentsChanged,
    own: last(own, cache.own),
    app: cache.app,
    entries: [...merged.values()].sort((a, b) => beforePos([a.ledger, a.index], [b.ledger, b.index])),
  };
}

function latestSentHistory() {
  let latest = S.lastSent || null;
  for (const e of S.historyCache?.entries || []) {
    if (e.from === S.wallet?.address && (!latest || beforePos([e.ledger, e.index], latest.pos) > 0)) {
      const env = parseMemo(e);
      const saved = env?.v === 2 || (e.Memos || []).some(m => m.Memo?.MemoType === '4F4341');
      latest = { pos: [e.ledger, e.index], enhanced: !saved };
    }
  }
  return latest;
}

function restoreHistorySetting() {
  const latest = latestSentHistory();
  const local = S.historySetting;
  const pos = latest?.pos || [0, 0];
  if (local?.pending) {
    S.historySetting = { key: 'settings', enhancedSecurity: local.enhancedSecurity === true, after: pos };
    S.store.put('meta', S.historySetting).catch(console.warn);
  } else if (latest) {
    S.enhancedSecurity = local?.after && beforePos(pos, local.after) <= 0
      ? local.enhancedSecurity === true : latest.enhanced;
  } else if (!local) {
    S.enhancedSecurity = false;
  }
  S.historyDiscovered = true;
  const el = document.getElementById('enhanced-security');
  if (el) el.checked = S.enhancedSecurity;
}

async function saveHistory(cache, data) {
  const changed = data.paymentsChanged || data.tipsChanged || cache.entries.length !== data.entries.length || cache.own !== data.own || cache.app !== data.app ||
      (cache.deletes || []).length !== data.deletes.length;
  cache.payments = data.payments;
  for (const record of S.wallet?.confirmedWithdrawals || []) {
    if (record.from === S.wallet.address && !cache.payments.some(p => p.txHash === record.txHash)) {
      cache.payments = [...cache.payments, record];
    }
  }
  cache.paymentsVersion = 1;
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
function saveGroups() {
  return S.store.put('meta', { key: 'groups-v1:' + APP_ACCOUNT, items: S.groups });
}
function saveHiddenUsers() {
  return S.store.put('meta', { key: 'hidden-users', peers: { ...S.hiddenUsers } });
}
function saveReadMarkers() {
  return S.store.put('meta', { key: 'read-markers', markers: { ...S.readMarkers } });
}
function timelineMessages() {
  return [...S.messages.filter(m => m.out || !rejectedSenders.has(m.from)), ...paymentNotices()];
}
function latestMsgPos(addr) {
  let pos = [0, 0];
  for (const m of timelineMessages()) {
    if (m.peerAddr === addr) {
      const at = [m.ledger || 0, m.index || 0];
      if (beforePos(at, pos) > 0) pos = at;
    }
  }
  return pos;
}
function markRead(addr) {
  if (!addr || !S.wallet) return;
  const pos = latestMsgPos(addr);
  const cur = S.readMarkers[addr];
  if (!cur || beforePos(pos, cur) > 0) {
    S.readMarkers[addr] = pos;
    saveReadMarkers().catch(console.warn);
  }
}
function unreadCount(addr) {
  if (!S.readInitialized) return 0;
  const grp = S.groups[addr];
  if (grp?.muted) return 0;
  const mark = S.readMarkers[addr] || [0, 0];
  let n = 0;
  for (const m of timelineMessages()) {
    if (m.peerAddr !== addr || m.out) continue;
    if (m.isGroup && (S.hiddenUsers[m.from] || isGroupBanned(grp, m.from) || isPollControl(m) || parsePinMessage(m))) continue;
    const read = m.originalPeerAddr ? laterPos(mark, S.readMarkers[m.originalPeerAddr]) : mark;
    if (beforePos([m.ledger || 0, m.index || 0], read) > 0) n++;
  }
  return n;
}
function totalUnread() {
  if (!S.readInitialized) return 0;
  let total = 0;
  const activity = chatActivity();
  const peers = new Set([...Object.keys(S.sessions), ...paymentNotices().filter(p => !p.out).map(p => p.peerAddr)]);
  for (const addr of peers) {
    if (!S.groups[addr] && !chatDeleted(addr, activity)) total += unreadCount(addr);
  }
  for (const grp of Object.values(S.groups)) {
    if (!groupUnavailable(grp) && !grp.muted) total += unreadCount(grp.addr);
  }
  return total;
}
function applyJoinedGroup(info) {
  const existing = S.groups[info.addr];
  if (existing) {
    existing.left = false;
    existing.hidden = false;
    existing.joinedAt = Math.floor(Date.now() / 1000) - RIPPLE_EPOCH;
    delete S.hiddenChats[info.addr];
    saveHidden().catch(console.warn);
    if (info.name && (!existing.name || existing.name === 'Group')) existing.name = info.name;
    if (info.desc && !existing.desc) existing.desc = info.desc;
    existing.keys[info.epoch || 1] = info.secretB64;
    if ((info.epoch || 1) > (existing.epoch || 0)) existing.epoch = info.epoch || 1;
    delete existing.removedEpoch;
    existing.lastLedger = -1;
  } else {
    S.groups[info.addr] = {
      addr: info.addr,
      name: info.name || 'Group',
      desc: info.desc || '',
      isPublic: !!info.isPublic,
      epoch: info.epoch || 1,
      keys: { [info.epoch || 1]: info.secretB64 },
      admins: info.admin ? [info.admin] : [],
      members: [],
      muted: false,
      hidden: false,
      left: false,
      lastLedger: -1,
      requests: [],
      dismissedReq: [],
    };
  }
}
let groupMarkers = {};
function deletionMap(deletes) {
  const map = {};
  groupMarkers = {};
  for (const e of deletes) {
    if (!groupMarkers[e.peer] || beforePos(e.pos, groupMarkers[e.peer].pos) > 0) groupMarkers[e.peer] = e;
    if (!map[e.peer] || beforePos(e.pos, map[e.peer]) > 0) map[e.peer] = e.pos;
  }
  for (const [addr, e] of Object.entries(groupMarkers)) if (e.restore) delete map[addr];
  return map;
}
function groupPersonalMarker(addr) {
  const d = groupMarkers[addr];
  return d && !d.restore ? d : null;
}
function groupPersonallyDeleted(addr) {
  const d = groupPersonalMarker(addr);
  if (!d) return false;
  const grp = S.groups[addr];
  for (const m of S.messages) {
    if (m.isGroup || m.unavailable || m.out) continue;
    if (beforePos([m.ledger || 0, m.index || 0], d.pos) <= 0) continue;
    const c = parseGroupControl(m.text);
    if (c._oc === 'ginv' && c.g === addr && inviteAuthorized(grp, m.from, [m.ledger || 0, m.index || 0], c.e)) return false;
  }
  return true;
}
function groupUnavailable(grp) {
  return !grp || !!grp.closed || !!grp.left || groupPersonallyDeleted(grp.addr);
}
function restoreGroupInvites() {
  let changed = false;
  // Recover key deliveries that arrived before the group was discovered on this device.
  for (const m of S.messages) {
    if (m.isGroup || m.unavailable || m.out) continue;
    const c = parseGroupControl(m.text);
    const grp = c && c._oc === 'gkey' ? S.groups[c.g] : null;
    if (!grp || grp.closed || isGroupBanned(grp, m.from)) continue;
    if (!grp.keys?.[c.e] && (grp.removedEpoch || !grp.keys?.[grp.epoch]))
      if (receiveGroupKey(grp, m.from, c, [m.ledger || 0, m.index || 0])) changed = true;
  }
  for (const m of S.messages) {
    if (m.isGroup || m.unavailable || m.out) continue;
    const c = parseGroupControl(m.text);
    if (!c || c._oc !== 'ginv') continue;
    const d = groupPersonalMarker(c.g), grp = S.groups[c.g];
    if (!d || !grp || grp.closed || !inviteAuthorized(grp, m.from, [m.ledger || 0, m.index || 0], c.e)) continue;
    if (beforePos([m.ledger || 0, m.index || 0], d.pos) <= 0) continue;
    if (grp.restoredInvite === m.txHash) continue;
    if (!grp.keys[c.e]) grp.keys[c.e] = c.k;
    if (c.e >= (grp.epoch || 1)) {
      grp.epoch = c.e;
      grp.keys[c.e] = c.k;
      delete grp.removedEpoch;
    }
    if (grp.keys[grp.epoch]) delete grp.removedEpoch;
    grp.left = false;
    grp.lastLedger = -1;
    grp.restoredInvite = m.txHash;
    changed = true;
  }
  return changed;
}
async function joinGroup(info) {
  const existing = S.groups[info.addr];
  if (existing?.closed) { setStatus('This group was deleted by an admin.', true); return false; }
  if (isGroupBanned(existing, S.wallet.address)) { setStatus('You are banned in this group.', true); return false; }
  if (groupPersonallyDeleted(info.addr)) {
    const w = S.wallet;
    let locked = false;
    if (S.groupBusy) return false;
    S.groupBusy = true;
    try {
      await lockHistory(); locked = true;
      setStatus('Restoring group on your devices…');
      const res = await submitInvoke(w, {
        destination: APP_ACCOUNT,
        hookParameters: [{ name: utf8('OP'), value: utf8('DEL') }],
        memos: [{ type: utf8('OCD'), data: sealGroupRestore(w, info.addr) }],
      });
      if (S.wallet !== w) return false;
      S.balanceDrops -= Number(res.fee || 0);
      addGroupMarker(res, info.addr, true);
      await S.store.put('meta', S.historyCache).catch(console.warn);
    } catch (err) {
      setStatus('Could not restore group: ' + (err.message || err), true);
      return false;
    } finally {
      if (locked) unlockHistory();
      S.groupBusy = false;
    }
  }
  applyJoinedGroup(info);
  return true;
}
function addGroupMarker(res, peer, restore = false) {
  const cache = S.historyCache;
  const entry = { h: res.hash, peer, pos: [res.ledger, res.index || 0], ...(restore ? { restore: true } : {}) };
  cache.deletes = [...(cache.deletes || []).filter(e => e.h !== res.hash), entry];
  S.deletedChats = deletionMap(cache.deletes);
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
  for (const p of paymentNotices()) add(p.peerAddr, p.txHash, p.date, p.ledger, p.index);
  return activity;
}
function conversationExists(peer, activity) {
  return (activity.has(peer) || !!S.sessions[peer]) && !chatDeleted(peer, activity);
}
function isGroupHidden(grp) {
  if (grp.hidden) return true;
  let last = null;
  for (const m of S.messages) {
    if (m.isGroup && m.peerAddr === grp.addr &&
        (!last || beforePos([m.ledger || 0, m.index || 0], [last.ledger || 0, last.index || 0]) >= 0)) last = m;
  }
  const manual = S.hiddenChats[grp.addr];
  if (manual) {
    const at = lastIncoming(grp.addr);
    if (beforePos(at, manual) <= 0) {
      const deleted = S.deletedChats[grp.addr];
      if (!deleted || (S.hideMarks[grp.addr] && beforePos(S.hideMarks[grp.addr], deleted) >= 0)) return true;
    }
  }
  // The official general chat remains visible unless the user hides it.
  if (grp.addr === DEFAULT_GROUP.addr) return false;
  const date = last?.date || grp.createdAt || 0;
  return !!(date && Date.now() / 1000 - RIPPLE_EPOCH - Math.max(date, S.unhiddenChats[grp.addr] || 0, grp.joinedAt || 0) > 432000);
}
function isChatHidden(peer, activity = chatActivity()) {
  if (S.groups[peer]) return isGroupHidden(S.groups[peer]);
  const recent = activity.get(peer);
  const deleted = S.deletedChats[peer];
  const manual = !!S.hiddenChats[peer] && (!deleted ||
      (S.hideMarks[peer] && beforePos(S.hideMarks[peer], deleted) >= 0));
  return manual || !!(recent?.date &&
    Date.now() / 1000 - RIPPLE_EPOCH - Math.max(recent.date, S.unhiddenChats[peer] || 0) > 432000);
}
function lastIncoming(peer) {
  let pos = [0, 0];
  for (const m of timelineMessages()) {
    const at = [m.ledger || 0, m.index || 0];
    if (((m.isGroup && m.peerAddr === peer && S.groups[peer]) ||
         (m.from === peer && m.to === S.wallet.address && m.from !== m.to)) && beforePos(at, pos) > 0) pos = at;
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
  const fullResync = liveFull;
  liveFull = false;
  if (fullResync) {
    if (S.historyCache) S.historyCache.own = -1;
    for (const g of Object.values(S.groups || {})) g.lastLedger = -1;
  }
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
    if (S.xamanMain && !w.xamanPointerDone) await ensurePointer(w);
    if (S.wallet !== w) return;
    const data = await readUserHistory();
    await refreshIdentities(data.entries);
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
    if (data.recoveredGroups) await saveGroups();
    await saveHistory(data.cache, data);
    if (restoreGroupInvites()) await saveGroups();

    // Sync active groups via each group account's own account_tx (scalable).
    const unavail = new Set(S.messages.filter(m => m.isGroup && m.unavailable).map(m => m.txHash));
    let groupsChanged = false;
    for (const grp of Object.values(S.groups)) {
      if (S.wallet !== w) return;
      if (groupUnavailable(grp)) continue;
      try {
        const res = await syncGroup(w, S.id, grp, S.seenTx, saveMessage, unavail);
        if (res.stateChanged) groupsChanged = true;
      } catch (err) { console.warn('Group sync error', grp.addr, err); }
    }
    if (S.wallet !== w) return;
    if (groupsChanged) await saveGroups();
    await refreshHidden();

    if (S.messages.length !== count || data.entries.length || groupsChanged) sortMessages();

    // First login on a device with no stored read markers: mark all existing messages as read (no 999 badge).
    if (!S.readInitialized) {
      const addrs = new Set([...Object.keys(S.sessions), ...Object.keys(S.groups), ...timelineMessages().map(m => m.peerAddr)]);
      for (const a of addrs) S.readMarkers[a] = latestMsgPos(a);
      S.readInitialized = true;
      await saveReadMarkers().catch(console.warn);
    } else {
      if (S.screen === 'chat' && S.activePeer) markRead(S.activePeer);
      if (S.screen === 'group' && S.activeGroup) markRead(S.activeGroup);
    }

    if (liveAvatarRefresh) {
      const addresses = liveAvatarRefresh === 'all' ? null : [...liveAvatarAccounts];
      liveAvatarRefresh = false;
      liveAvatarAccounts = new Set();
      refreshAvatars(addresses);
    }
    render(true);
    loadContactNames();
refreshGroupTips();
    if (S.deferredGroupJoin) {
      const info = S.deferredGroupJoin;
      S.deferredGroupJoin = null;
      setTimeout(async () => {
        if (S.wallet !== w) return;
        if (await joinGroup(info)) {
          await saveGroups();
          S.activeGroup = info.addr;
          S.screen = 'group';
          render();
          syncAll();
        }
      }, 0);
    }
  } catch (e) {
    console.warn('Sync error:', e);
    if (fullResync && liveActive) liveFull = true;
  } finally {
    S.polling = false;
    if (liveActive && S.wallet) {
      updateLiveSubscriptions();
      if (liveQueued && !liveSyncTimer) liveSyncTimer = setTimeout(flushLiveSync, 400);
    }
  }
}

async function sendMessage(peerAddr, text, { internal = false, onSubmit = null } = {}) {
  const clean = text.trim();
  const selectedReply = !internal && currentReply()?.chat === peerAddr ? currentReply() : null;
  const reply = selectedReply ? { h: selectedReply.h, s: selectedReply.s, a: selectedReply.a } : null;
  if (!clean || (!internal && (S.sending || S.importing))) return;
  if (!internal) {
    S.sending = true;
    setStatus('Encrypting & sealing on ledger…');
  }
  try {
    if (!S.keyRegistered) throw new Error('Register your keys first.');
    if (!S.historyDiscovered) throw new Error('Your history has not loaded yet. Try sending again shortly.');
    const settingAtSend = S.historySetting;
    const enhanced = S.enhancedSecurity;
    let sessRow = S.sessions[peerAddr];
    let kemCt = null;
    let isHs = false;
    let envelope, mkFp, nextRow;
    const memos = [];

    const peerKeys = await fetchPeerKeys(peerAddr);
    if (!peerKeys) throw new Error('Recipient has not registered keys in Orbit Chat yet.');
    const peerKeyId = fingerprint(peerKeys);
    const myKeyId = fingerprint(S.id);

    if (!enhanced) {
      // Default "Saved history" mode: static pair key (X25519 + one-time ML-KEM-768), encrypted once.
      const needKem = !sessRow?.pairKey ||
        (sessRow.pairPeerKeyId && sessRow.pairPeerKeyId !== peerKeyId) ||
        (sessRow.pairMyKeyId && sessRow.pairMyKeyId !== myKeyId);
      let pairKey;
      if (needKem) {
        const { cipherText, sharedSecret } = establishPairKem(peerKeys.kemPub);
        kemCt = cipherText;
        isHs = true;
        pairKey = derivePairKey(S.id, peerKeys.xPub, sharedSecret, S.wallet.address, peerAddr);
        memos.push({ type: utf8('OCK'), data: sealPairKem(S.wallet, peerAddr, sharedSecret) });
      } else {
        pairKey = fromB64(sessRow.pairKey);
      }
      const enc = pairEncrypt(pairKey, S.wallet.address, peerAddr, clean, isHs, reply);
      envelope = enc.envelope;
      mkFp = enc.mkFp;
      memos.unshift({ type: utf8('OC1'), data: utf8(JSON.stringify(envelope)) });
      nextRow = {
        ...(sessRow || { peerAddr, nickname: '', state: null, dhSteps: 0 }),
        peerAddr,
        pairKey: toB64(pairKey),
        pairPeerKeyId: peerKeyId,
        pairMyKeyId: myKeyId,
      };
    } else {
      // Opt-in "Enhanced security": Double Ratchet with forward secrecy, no archive copies.
      let st;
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
      const enc = ratchetEncrypt(st, clean, isHs, reply);
      envelope = enc.envelope;
      mkFp = enc.mkFp;
      memos.push({ type: utf8('OC1'), data: utf8(JSON.stringify(envelope)) });
      nextRow = {
        ...(sessRow || { peerAddr, nickname: '' }),
        peerAddr,
        peerKeyId,
        myKeyId,
        state: serializeState(st),
        dhSteps: st.dhSteps || 0,
        recovered: false,
      };
    }

    if (S.xamanMain) memos.push(claimMemo(S.xamanMain));
    const memoSize = memos.reduce((n, m) => n + m.data.length, 0);
    if (memoSize > 1400) throw new Error('Message too long (' + memoSize + ' of 1400 B).');

    const res = await submitInvoke(S.wallet, {
      destination: peerAddr,
      hookParameters: [{ name: utf8('OP'), value: utf8('MSG') }],
      memos,
      blob: kemCt || undefined,
      ...(onSubmit ? { onSubmit } : {}),
    });

    try {
    nextRow.lastTime = res.date || Math.floor(Date.now() / 1000) - RIPPLE_EPOCH;
    S.sessions[peerAddr] = nextRow;
    await S.store.put('sessions', nextRow);

    await saveMessage({
      txHash: res.hash,
      peerAddr,
      from: S.wallet.address,
      to: peerAddr,
      text: clean,
      ...(reply ? { reply } : {}),
      date: nextRow.lastTime,
      out: true,
      ledger: res.ledger,
      index: res.index || 0,
      hs: isHs ? 1 : 0,
      n: envelope.n || 0,
      dhShort: envelope.dh ? envelope.dh.slice(0, 8) : 'pair',
      mkFp,
      fee: res.fee,
      mode: enhanced ? 'enhanced' : 'saved',
    });
    if (selectedReply && S.reply === selectedReply) S.reply = null;
    const pos = [res.ledger, res.index || 0];
    const latest = latestSentHistory();
    if (!latest || beforePos(pos, latest.pos) > 0) S.lastSent = { pos, enhanced };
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
    } catch (localError) {
      if (!onSubmit) throw localError;
      console.warn('Invitation delivered; local update failed', localError);
    }
  } catch (e) {
    if (internal) throw e;
    S.failedSend = peerAddr;
    setStatus('Send failed: ' + (e.message || e), true);
  } finally {
    if (!internal) {
      S.sending = false;
      render(true);
    }
  }
}

const nameLookups = new Set();
async function loadContactNames() {
  const w = S.wallet;
  let changed = false;
  const peers = new Set([...Object.keys(S.sessions), ...S.messages.filter(m => m.isGroup).map(m => m.from), ...paymentNotices().map(p => p.peerAddr)]);
  for (const peer of peers) {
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
  if (IS_MAINNET || !S.wallet) return;
  const txt = [
    'Orbit Chat — ' + NETWORK_NAME + ' Encrypted Messenger',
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
  if (row?.nickname) return row.nickname;
  const shown = displayAddress(addr);
  return publicName(shown, publicName(addr, shortAddr(shown)));
}

const identityCache = new Map(); // chat or main -> {chat, main, verified}
const rejectedSenders = new Set();
const senderMains = new Map();
function noteIdentity(sender, verdict) {
  if (!verdict.main) return;
  senderMains.set(sender, verdict.main);
  if (verdict.ok) {
    rejectedSenders.delete(sender);
    identityCache.set(sender, { chat: sender, main: verdict.main, verified: true });
  } else {
    rejectedSenders.add(sender);
    identityCache.delete(sender);
  }
}
async function refreshIdentities(entries) {
  for (const e of entries || []) {
    const m = e.Memos && parseClaim(e);
    if (m && e.from !== S.wallet?.address) senderMains.set(e.from, m);
  }
  for (const m of S.messages || []) {
    if (m.linkedMain && m.from !== S.wallet?.address) senderMains.set(m.from, m.linkedMain);
  }
  if (S.xamanMain && S.wallet) senderMains.set(S.wallet.address, S.xamanMain);
  for (const [sender, main] of senderMains) {
    const list = await bindingsFor(main);
    const latest = latestOf(list);
    const ok = !!latest && latest.op === 'bind' && latest.chat === sender;
    noteIdentity(sender, { ok, main });
  }
}
function identityOf(addr) {
  return identityCache.get(addr) || null;
}
function displayAddress(addr) {
  const id = identityOf(addr);
  return id?.verified && id.main ? id.main : addr;
}
setAvatarMainLookup(async addr => {
  if (S.xamanMain && S.wallet && (addr === S.wallet.address || addr === S.xamanMain)) {
    return { main: S.xamanMain, chat: S.wallet.address };
  }
  const known = identityCache.get(addr);
  if (known?.verified && known.main && known.chat) return { main: known.main, chat: known.chat };
  const resolved = await resolveChatForAddress(addr);
  if (resolved?.verified && resolved.main && resolved.chat) {
    identityCache.set(addr, resolved);
    identityCache.set(resolved.chat, resolved);
    identityCache.set(resolved.main, resolved);
    return { main: resolved.main, chat: resolved.chat };
  }
  return null;
});
function verifiedBadge(addr) {
  const id = identityOf(addr);
  if (id?.verified) return ' <span class="pill" title="verified via Xaman">verified via Xaman</span>';
  if (S.xamanMain && addr === S.wallet?.address) return ' <span class="pill" title="verified via Xaman">verified via Xaman</span>';
  return '';
}
async function rememberIdentity(addr) {
  if (!addr || !isValidAddress(addr)) return identityOf(addr);
  try {
    const resolved = await resolveChatForAddress(addr);
    identityCache.set(addr, resolved);
    if (resolved.chat) identityCache.set(resolved.chat, resolved);
    if (resolved.main) identityCache.set(resolved.main, resolved);
    return resolved;
  } catch {
    return null;
  }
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
    '<div class="chat" data-person="' + esc(r.addr) + '" data-open-peer="' + esc(r.addr) + '">' + avatarHtml(r.addr) +
    '<div class="chatbody"><div class="line"><span class="name">' + esc(publicName(r.addr, shortAddr(r.addr))) + '</span>' + ic('lock', 'lock') + '</div>' +
    '<div class="preview">' + esc(shortAddr(r.addr)) + (S.sessions[r.addr]?.nickname ? ' · saved as ' + esc(S.sessions[r.addr].nickname) : '') + '</div></div></div>'
  ).join('');
  if (!people.length && !S.directoryLoading && !S.directoryError) html += '<div class="card center muted small">No public nickname matches your search.</div>';
  return html;
}


function previewText(m) {
  if (!m) return 'No messages yet';
  if (m.payment) return paymentText(m);
  const ctrl = !m.isGroup && parseGroupControl(m.text);
  if (ctrl) return ctrl._oc === 'ginv' ? '📩 Group invite: ' + (ctrl.n || 'Group') : '🔑 Group key updated (epoch ' + ctrl.e + ')';
  if (m.isGroup) return (m.out ? 'You: ' : peerName(m.from) + ': ') + pollText(m);
  return (m.out ? 'You: ' : '') + ((!m.unavailable && keyRequestTitle(m.text)) || m.text);
}

function getConversationList() {
  const activity = chatActivity();
  const peers = new Set([...Object.keys(S.sessions), ...activity.keys()].filter(a => !S.groups[a]));
  const notices = paymentNotices();
  const list = [...peers].map(addr => {
    let last = null;
    for (const m of [...S.messages, ...notices]) {
      if (!m.isGroup && m.peerAddr === addr && (!last || beforePos([m.ledger || 0, m.index || 0], [last.ledger || 0, last.index || 0]) >= 0)) last = m;
    }
    const recent = activity.get(addr);
    const time = recent?.date || last?.date || 0;
    return {
      addr,
      isGroup: false,
      name: peerName(addr),
      preview: previewText(last),
      time: time ? chatListTime(time) : '',
      sortKey: time || (S.sessions[addr]?.lastTime || 0),
      ledger: recent?.ledger || 0,
      index: recent?.index || 0,
      hidden: isChatHidden(addr, activity),
      unread: unreadCount(addr),
    };
  });
  for (const grp of Object.values(S.groups)) {
    if (groupUnavailable(grp)) continue;
    let last = null;
    for (const m of S.messages) {
      if (m.isGroup && m.peerAddr === grp.addr && !S.hiddenUsers[m.from] && !isGroupBanned(grp, m.from) && !parsePinMessage(m) &&
          (!last || beforePos([m.ledger || 0, m.index || 0], [last.ledger || 0, last.index || 0]) >= 0)) last = m;
    }
    const time = last?.date || 0;
    list.push({
      addr: grp.addr,
      isGroup: true,
      isPublic: !!grp.isPublic,
      muted: !!grp.muted,
      name: grp.name || shortAddr(grp.addr),
      preview: last ? previewText(last) : (grp.desc || (grp.isPublic ? 'Public group' : 'Private group')),
      time: time ? chatListTime(time) : '',
      sortKey: time || (grp.isDefault ? 1 : 0),
      ledger: last?.ledger || 0,
      index: last?.index || 0,
      hidden: isGroupHidden(grp),
      unread: unreadCount(grp.addr),
    });
  }
  const q = S.search.trim().toLowerCase();
  return list
    .filter(c => c.isGroup || !chatDeleted(c.addr, activity))
    .filter(c => !q || c.name.toLowerCase().includes(q) || c.addr.toLowerCase().includes(q) || (!c.isGroup && publicName(c.addr, '').toLowerCase().includes(q)))
    .sort((a, b) => {
      const pins = S.pinnedChats || [];
      const rank = c => c.addr === DEFAULT_GROUP.addr ? -1 : pins.includes(c.addr) ? pins.indexOf(c.addr) : Infinity;
      const ar = rank(a), br = rank(b);
      if (ar !== br) return ar < br ? -1 : 1;
      return (b.sortKey - a.sortKey) || (b.ledger - a.ledger) || (b.index - a.index);
    });
}

let pinSaveQueue = Promise.resolve();
function isChatPinned(addr) { return (S.pinnedChats || []).includes(addr); }
function closeChatPinMenu() { document.getElementById('chat-pin-menu')?.remove(); }
async function toggleChatPin(addr) {
  if (!S.wallet || !S.store || addr === DEFAULT_GROUP.addr) return;
  closeChatPinMenu();
  const store = S.store, wallet = S.wallet;
  const before = [...(S.pinnedChats || [])];
  S.pinnedChats = before.includes(addr) ? before.filter(a => a !== addr) : [...before, addr];
  const saved = [...S.pinnedChats];
  updateSearchResults();
  const write = pinSaveQueue.catch(() => {}).then(() => store.put('meta', { key: 'pinned-chats-v1:' + APP_ACCOUNT, items: saved }));
  pinSaveQueue = write;
  try { await write; }
  catch {
    if (S.wallet === wallet) {
      const previous = await store.get('meta', 'pinned-chats-v1:' + APP_ACCOUNT).catch(() => null);
      if (S.wallet !== wallet) return;
      S.pinnedChats = [...(previous?.items || before)];
      updateSearchResults();
      setStatus('Could not save pinned chats on this device.', true);
    }
  }
}


function conversationRows(convos) {
  const visible = convos.filter(c => !c.hidden);
  const hidden = convos.filter(c => c.hidden);
  const row = (c, idx) =>
    '<div class="chat" ' + (c.isGroup ? 'data-open-group="' : 'data-open-peer="') + esc(c.addr) + '">' + (c.isGroup ? groupAvatarHtml(c.addr, S.groups[c.addr]?.av) : avatarHtml(c.addr)) +
    '<div class="chatbody"><div class="line"><span class="name">' + esc(c.name) + '</span>' +
    (c.isGroup ? '<span class="g-tag">' + (c.isPublic ? 'Public' : 'Group') + '</span>' : ic('lock')) +
    (c.muted ? '<span class="small muted">🔇</span>' : '') +
    (isChatPinned(c.addr) ? '<span class="small pin-marker" role="img" aria-label="Pinned" title="Pinned">📌</span>' : '') +
    '<span class="time">' + esc(c.time) + '</span></div>' +
    '<div class="preview"><span>' + esc(c.preview) + '</span></div></div>' +
    (c.isGroup && hasUnreadMention(c.addr) ? '<span class="badge mention-badge" aria-label="Unread mention" title="You were mentioned">@</span>' : '') +
    (c.unread > 0 ? '<span class="badge">' + c.unread + '</span>' : '') +
    (c.addr !== DEFAULT_GROUP.addr && !c.hidden ? '<button type="button" class="hide-chat pin-chat" data-toggle-pin="' + esc(c.addr) +
      '" aria-pressed="' + isChatPinned(c.addr) + '" aria-label="' + (isChatPinned(c.addr) ? 'Unpin ' : 'Pin ') + esc(c.name) +
      '" title="' + (isChatPinned(c.addr) ? 'Unpin' : 'Pin') + '">📌</button>' : '') +
    '<button type="button" class="hide-chat" data-hide="' + esc(c.addr) + '" aria-label="' + (c.hidden ? 'Unhide ' : 'Hide ') + (c.isGroup ? 'group ' : 'chat ') + esc(c.name) + '">' + (c.hidden ? 'Unhide' : 'Hide') + '</button>' +
    '</div>';
  const expanded = S.showHidden || (S.search.trim() && hidden.length);
  return (visible.length ? visible.map(row).join('') : hidden.length ? '' :
      '<div class="card center muted small">No conversations yet. Tap + New chat or search for a person.</div>') +
    (hidden.length ? '<button type="button" class="btn secondary hidden-toggle" id="hidden-chats" aria-expanded="' + !!expanded + '">' +
      (expanded ? '▾' : '▸') + ' Hidden chats (' + hidden.length + ')</button>' + (expanded ? hidden.map(row).join('') : '') : '');
}

(() => {
  let timer = null, x = 0, y = 0, suppressUntil = 0;
  const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  const target = e => {
    if (!(e.target instanceof Element) || S.screen !== 'chats' || !S.wallet) return null;
    if (e.target.closest('button,a')) return null;
    const row = e.target.closest('#conversation-results .chat');
    if (!row) return null;
    const addr = row.getAttribute('data-open-group') || row.getAttribute('data-open-peer');
    return addr && addr !== DEFAULT_GROUP.addr ? addr : null;
  };
  const open = (addr, px, py) => {
    if (!S.wallet || S.screen !== 'chats') return;
    closeChatPinMenu();
    const menu = document.createElement('div');
    menu.id = 'chat-pin-menu';
    menu.setAttribute('role', 'menu');
    const pinned = isChatPinned(addr);
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.setAttribute('data-pin-menu-action', addr);
    button.textContent = pinned ? 'Unpin' : '📌 Pin';
    button.onclick = e => { e.stopPropagation(); toggleChatPin(addr); };
    menu.appendChild(button);
    document.body.appendChild(menu);
    const width = menu.offsetWidth || 140, height = menu.offsetHeight || 50;
    menu.style.left = Math.max(8, Math.min(px, window.innerWidth - width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(py, window.innerHeight - height - 8)) + 'px';
    button.focus({ preventScroll: true });
  };
  document.addEventListener('pointerdown', e => {
    cancel();
    suppressUntil = 0;
    if (!(e.target instanceof Element && e.target.closest('#chat-pin-menu'))) closeChatPinMenu();
    if (e.pointerType === 'mouse') return;
    const addr = target(e);
    if (!addr) return;
    x = e.clientX; y = e.clientY;
    timer = setTimeout(() => {
      timer = null;
      suppressUntil = Date.now() + 1000;
      open(addr, x, y);
    }, 550);
  });
  document.addEventListener('pointermove', e => { if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 12) cancel(); });
  document.addEventListener('pointerup', () => {
    cancel();
    if (suppressUntil) suppressUntil = Date.now() + 700;
  });
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('contextmenu', e => {
    const addr = target(e);
    if (!addr) return;
    e.preventDefault();
    cancel();
    if (Date.now() < suppressUntil && document.getElementById('chat-pin-menu')) return;
    if (Date.now() < suppressUntil || (e.pointerType && e.pointerType !== 'mouse')) suppressUntil = Date.now() + 1000;
    open(addr, e.clientX, e.clientY);
  });
  document.addEventListener('click', e => {
    if (!(e.target instanceof Element)) return;
    const pin = e.target.closest('[data-toggle-pin]');
    if (pin) {
      e.preventDefault(); e.stopImmediatePropagation();
      toggleChatPin(pin.getAttribute('data-toggle-pin'));
      return;
    }
    if (e.target.closest('#chat-pin-menu')) return;
    if (suppressUntil && Date.now() < suppressUntil && e.target.closest('#conversation-results')) {
      e.preventDefault(); e.stopImmediatePropagation();
      suppressUntil = 0;
      return;
    }
    closeChatPinMenu();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeChatPinMenu(); });
  window.addEventListener('resize', closeChatPinMenu);
})();

function renderNav(active) {
  const tot = totalUnread();
  return '<div class="nav">' +
    [['chats', 'chat', 'Chats'], ['wallet', 'wallet', 'Wallet']]
      .map(([id, icon, label]) => '<button class="navbtn ' + (active === id ? 'active' : '') + '" data-nav="' + id + '">' + ic(icon) + (id === 'chats' ? '<span data-live="nav-unread">' + (tot > 0 ? '<span class="badge" id="nav-unread">' + tot + '</span>' : '') + '</span>' : '') + '<span>' + label + '</span></button>')
      .join('') + notificationLink() + '</div>';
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

async function reloadPendingGroups() {
  const store = S.store;
  if (!store) return;
  const items = await loadPendingGroups(store);
  if (S.store === store) S.pendingGroups = items;
}
function pendingGroupsHtml() {
  const items = S.pendingGroups || [];
  if (!items.length) return '';
  return '<section id="pending-groups">' + items.map(p => {
    const busy = S.creatingGroup && S.creatingGroupAddr === p.addr;
    return '<div class="card" style="margin-bottom:8px"><div class="line">' + groupAvatarHtml(p.addr) +
      '<div style="flex:1;min-width:0"><b>' + esc(p.name) + '</b><div class="small muted">Setup not finished, Retry</div></div>' +
      '<button type="button" class="btn secondary" style="width:auto" data-retry-group="' + esc(p.addr) + '" ' +
      (S.creatingGroup ? 'disabled' : '') + '>' + (busy ? '<span class="action-spinner"></span> Finishing…' : 'Retry') + '</button></div>' +
      (p.error ? '<div class="small" role="alert" style="margin-top:6px">' + esc(p.error) + '</div>' : '') +
      '<div class="small muted" style="margin-top:6px">Retry continues with the same group account and does not fund it again.</div></div>';
  }).join('') + '</section>';
}
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const b = e.target.closest('[data-retry-group]');
  if (!b || b.disabled || S.creatingGroup) return;
  const p = (S.pendingGroups || []).find(x => x.addr === b.getAttribute('data-retry-group'));
  if (p) doCreateGroup(p.name, '', p.isPublic, p);
});

async function doCreateGroup(name, desc, isPublic, pending = null) {
  if (S.creatingGroup) return;
  S.creatingGroup = true;
  S.creatingGroupAddr = pending?.addr || null;
  const w = S.wallet, store = S.store;
  setStatus(pending ? 'Finishing group setup on Xahau…' : 'Creating & blackholing group account on Xahau…');
  let locked = false;
  try {
    await lockHistory();
    locked = true;
    const run = async () => {
      if (pending) {
        const latest = (await loadPendingGroups(store)).find(p => p.addr === pending.addr);
        if (!latest) throw new Error('This group setup is already finished.');
        pending = latest;
        S.creatingGroupAddr = pending.addr;
      }
      // Persist through the creation flow before any transaction is submitted.
      return createGroup(w, { name, desc, isPublic, enhancedSecurity: S.enhancedSecurity, store, pending });
    };
    const { group, fees, reserveDrops, pending: completed } = navigator.locks
      ? await navigator.locks.request('orbit-create-group-' + w.address, run) : await run();
    if (S.wallet !== w) throw new Error('Wallet changed.');
    if (!S.groups[group.addr]) S.groups[group.addr] = group;
    S.balanceDrops -= (fees + reserveDrops);
    await saveGroups();
    await removePendingGroup(store, completed);
    S.modal = null;
    S.activeGroup = group.addr;
    S.screen = 'group';
    setStatus('Group created & blackholed ✓');
  } catch (err) {
    S.modal = null;
    if (S.wallet === w) S.screen = 'chats';
    setStatus('Create group failed: ' + (err.message || err), true);
  } finally {
    try { if (S.wallet === w) await reloadPendingGroups(); } catch {}
    if (locked) unlockHistory();
    S.creatingGroup = false;
    S.creatingGroupAddr = null;
    render();
  }
}

const ROLE_HELP = 'Admins manage the group, its settings and roles, and can delete it. Moderators can ban and unban regular members, approve or reject join requests, and invite members to private groups. Regular members can send messages.';
function roleHtml(grp, user) {
  const role = groupRole(grp, user);
  if (!role) return '';
  const ru = (document.documentElement.lang || 'en').toLowerCase().startsWith('ru');
  const text = role === 'admin' ? (ru ? 'Админ' : 'Admin') : (ru ? 'Модератор' : 'Moderator');
  return '<span class="role-label role-' + role + '">' + text + '</span>';
}
async function refreshGroupState(grp) {
  const unavail = new Set(S.messages.filter(m => m.isGroup && m.unavailable).map(m => m.txHash));
  return syncGroup(S.wallet, S.id, grp, S.seenTx, saveMessage, unavail);
}
function applyLocalGroupState(grp, next) {
  grp.av = next.av || null;
  for (const k of ['name', 'desc', 'admins', 'mods', 'members', 'epoch', 'keys']) {
    if (next[k] !== undefined) grp[k] = next[k];
  }
}
async function distributeGroupKey(grp) {
  const payload = JSON.stringify({
    _oc: 'gkey', g: grp.addr, n: grp.name, d: grp.desc || '',
    e: grp.epoch, k: grp.keys[grp.epoch], p: grp.isPublic ? 1 : 0, a: S.wallet.address
  });
  let failed = 0;
  const recipients = new Set([...(grp.members || []), ...(grp.admins || []), ...(grp.mods || [])]);
  for (const m of recipients) {
    if (m !== S.wallet.address && !isGroupBanned(grp, m)) {
      try { await sendMessage(m, payload, { internal: true }); }
      catch (err) { failed++; console.warn('Could not redistribute key to', m, err); }
    }
  }
  return failed;
}
function mayApprove(grp, actor) {
  return !!groupRole(grp, actor);
}
function setInviteOutbox(grp, user, value) {
  const out = { ...(grp.inviteOutbox || {}) };
  if (value) out[user] = value; else delete out[user];
  grp.inviteOutbox = out;
}
async function checkInviteSubmission(record) {
  if (!record?.hash) return 'none';
  const tx = await rpc('tx', { transaction: record.hash });
  if (tx.validated) return tx.meta?.TransactionResult === 'tesSUCCESS' ? 'sent' : 'none';
  if (tx.error && tx.error !== 'txnNotFound') throw new Error('Could not check the previous invitation: ' + tx.error);
  const ledger = await rpc('ledger_current');
  if (!ledger.ledger_current_index) throw new Error('Could not check the previous invitation on the ledger.');
  if (ledger.ledger_current_index <= record.lastLedger + 5) {
    throw new Error('The previous invitation is still awaiting confirmation. Retry shortly.');
  }
  return 'none';
}
function outgoingInviteExists(grp, user) {
  return S.messages.some(m => {
    if (m.isGroup || !m.out || m.unavailable || m.peerAddr !== user) return false;
    const c = parseGroupControl(m.text);
    return c?._oc === 'ginv' && c.g === grp.addr;
  });
}
async function doInviteMemberInner(grp, targetAddr, approval = false, retry = false) {
  if (S.groupBusy) {
    setStatus('Another group action is in progress. Try the invitation again shortly.', true);
    return;
  }
  if (groupUnavailable(grp)) { setStatus('This group is deleted or unavailable.', true); return; }
  const allowed = () => approval
    ? mayApprove(grp, S.wallet.address) && (grp.requests || []).some(r => r.addr === targetAddr)
    : mayInvite(grp, S.wallet.address) ||
      (retry && mayApprove(grp, S.wallet.address) && (grp.members || []).includes(targetAddr));
  if (!allowed()) { setStatus('You do not have permission to invite this user.', true); return; }
  if (isGroupBanned(grp, targetAddr)) { setStatus('This user is banned. Unban them before inviting them.', true); return; }
  if (!isValidAddress(targetAddr) || targetAddr === S.wallet.address) {
    setStatus('Enter a valid member Xahau address.', true);
    return;
  }
  S.groupBusy = true;
  setStatus('Sending encrypted group invite…');
  let locked = false;
  try {
    await lockHistory();
    locked = true;
    await refreshGroupState(grp);
    if (grp.closed || !allowed()) throw new Error('Your current role cannot send this invitation.');
    if (isGroupBanned(grp, targetAddr)) throw new Error('This user is banned.');

    const previous = grp.inviteOutbox?.[targetAddr];
    if (previous?.hash && await checkInviteSubmission(previous) === 'sent') {
      setInviteOutbox(grp, targetAddr, null);
      grp.requests = (grp.requests || []).filter(r => r.addr !== targetAddr);
      await saveGroups();
      setStatus('Invite sent to ' + shortAddr(targetAddr) + ' ✓');
      return;
    }
    if (!S.keyRegistered) throw new Error('Register your keys first.');
    if (!S.historyDiscovered) throw new Error('Your history has not loaded yet. Try sending again shortly.');
    const key = grp.keys?.[grp.epoch];
    if (!key) throw new Error('You do not have the current encryption key for this group.');

    setInviteOutbox(grp, targetAddr, { error: '', approval });
    await saveGroups();

    // Check the recipient before changing group membership.
    let peer;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        peer = await fetchPeerKeys(targetAddr);
        if (!peer) throw new Error('Recipient has not registered keys in Orbit Chat yet.');
        break;
      } catch (err) {
        if (attempt === 1) throw err;
        await new Promise(r => setTimeout(r, 1000));
      }
    }

    if (!(grp.members || []).includes(targetAddr)) {
      const next = { ...grp, members: [...(grp.members || []), targetAddr] };
      await postGroupState(S.wallet, next, fromB64(key), S.enhancedSecurity);
      grp.members = next.members;
      await saveGroups().catch(console.warn);
    }
    const payload = JSON.stringify({
      _oc: 'ginv', g: grp.addr, n: grp.name, d: grp.desc || '',
      ...(grp.av ? { av: grp.av } : {}),
      e: grp.epoch, k: key, p: grp.isPublic ? 1 : 0, a: S.wallet.address
    });

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await sendMessage(targetAddr, payload, {
          internal: true,
          onSubmit: async tx => {
            setInviteOutbox(grp, targetAddr, { ...tx, error: '', approval });
            await saveGroups();
          }
        });
        break;
      } catch (err) {
        const record = grp.inviteOutbox?.[targetAddr];
        if (record?.hash) {
          const state = await checkInviteSubmission(record);
          if (state === 'sent') break;
          setInviteOutbox(grp, targetAddr, { error: '', approval });
          await saveGroups().catch(console.warn);
        }
        const message = String(err.message || err);
        if (attempt === 2 || message.includes('Message too long')) throw err;
        setStatus('Invitation message was not sent. Retrying…');
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        await refreshGroupState(grp);
        if (grp.closed || isGroupBanned(grp, targetAddr) || !(grp.members || []).includes(targetAddr) ||
            !(mayInvite(grp, S.wallet.address) || mayApprove(grp, S.wallet.address)))
          throw new Error('This invitation is no longer authorized.');
        if (grp.epoch !== JSON.parse(payload).e)
          throw new Error('The group key changed. Retry to send an invitation with the current key.');
      }
    }
    setInviteOutbox(grp, targetAddr, null);
    grp.requests = (grp.requests || []).filter(r => r.addr !== targetAddr);
    await saveGroups().catch(console.warn);
    S.failedInvite = null;
    setStatus('Invite sent to ' + shortAddr(targetAddr) + ' ✓');
  } catch (err) {
    const message = String(err.message || err);
    if (locked) {
      const previous = grp.inviteOutbox?.[targetAddr];
      setInviteOutbox(grp, targetAddr, { ...(previous || {}), error: message, approval: (grp.members || []).includes(targetAddr) ? false : approval });
      await saveGroups().catch(console.warn);
      S.activeGroup = grp.addr;
      if (S.screen === 'group') S.modal = 'group-info';
    }
    setStatus('Invite failed: ' + message, true);
  } finally {
    if (locked) unlockHistory();
    S.groupBusy = false;
    render();
  }
}
function inviteOutboxHtml(grp) {
  if (groupUnavailable(grp)) return '';
  const out = Object.entries(grp.inviteOutbox || {}).filter(([u]) => !isGroupBanned(grp, u));
  // Recover invitations from older versions that added a private member without sending a DM.
  if (groupRole(grp, S.wallet.address) === 'admin' && !grp.isPublic) {
    for (const u of grp.members || []) {
      if (u === S.wallet.address || isGroupBanned(grp, u) || out.some(([a]) => a === u)) continue;
      if (!outgoingInviteExists(grp, u) && !S.messages.some(m => m.isGroup && m.peerAddr === grp.addr && m.from === u))
        out.push([u, { legacy: true }]);
    }
  }
  return out.map(([u, v]) => {
    const busy = S.groupBusy;
    const permitted = mayInvite(grp, S.wallet.address) || (mayApprove(grp, S.wallet.address) && ((grp.members || []).includes(u) || v.approval));
    if (!permitted) return '';
    return '<div class="banner ' + (v.legacy ? '' : 'err') + ' invite-retry" data-invite-outbox="' + esc(u) + '">' +
      '<div>' + (busy && !v.error && !v.legacy ? 'Sending invitation to ' : v.legacy ? 'No sent invitation is recorded on this device for ' : 'Invitation not confirmed for ') +
      esc(peerName(u)) + '.' + (v.error ? ' ' + esc(v.error) : '') + '</div>' +
      '<button type="button" class="btn secondary" style="margin-top:6px" data-retry-invite="' + esc(u) + '" ' + (busy ? 'disabled' : '') + '>' +
      (v.legacy ? 'Send invitation' : 'Retry') + '</button></div>';
  }).join('');
}
function pendingInvitations() {
  const latest = new Map();
  const sorted = [...S.messages].sort((a, b) => beforePos([a.ledger || 0, a.index || 0], [b.ledger || 0, b.index || 0]));
  for (const m of sorted) {
    if (m.isGroup || m.unavailable || m.out) continue;
    const c = parseGroupControl(m.text);
    if (c?._oc === 'ginv') latest.set(c.g, { m, c });
  }
  return [...latest.values()].filter(({ m, c }) => {
    const grp = S.groups[c.g];
    if (S.declinedInvites[m.txHash] || S.hiddenUsers[m.from]) return false;
    if (grp) {
      if (grp.closed || isGroupBanned(grp, S.wallet.address)) return false;
      if (!inviteAuthorized(grp, m.from, [m.ledger || 0, m.index || 0], c.e)) return false;
      if (!groupUnavailable(grp) && grp.keys?.[c.e] === c.k) return false;
      if (c.e < (grp.stateEpoch || 0)) return false;
    }
    return true;
  }).reverse();
}
function invitationAvatar(c) {
  const known = S.groups[c.g];
  return groupAvatarHtml(c.g, known && known.rolesVersion ? known.av : (c.av || null));
}
const GROUP_AVATAR_HELP = 'Only admins can change the group avatar, with one signed group update. Use an NFT you own, a Gravatar, or the default identicon generated from the group address.';
function openGroupAvatar() {
  const grp = S.groups[S.activeGroup];
  if (!grp || grp.closed || groupRole(grp, S.wallet.address) !== 'admin' || groupFeedback) return;
  S.groupAvatarPicker = {
    addr: grp.addr, mode: grp.av?.t || 'identicon',
    token: grp.av?.t === 'nft' && grp.av.o === S.wallet.address ? grp.av.id : '',
    tokens: null, images: {}, loading: false, error: '',
  };
  S.modal = 'group-avatar';
  render();
}
function renderGroupAvatarPicker() {
  const p = S.groupAvatarPicker;
  const grp = p && S.groups[p.addr];
  if (!grp) return '';
  const labels = { nft: 'NFT', gravatar: 'Gravatar', identicon: 'Identicon' };
  let body = '';
  if (p.mode === 'nft') {
    body = p.loading ? '<p class="small muted">Loading your NFTs…</p>' :
      (p.tokens?.length ? '<div class="avatar-nfts">' + p.tokens.map(t => {
        const m = p.images[t.index] || {};
        const label = m.name || decodeTokenUri(t) || t.index;
        return '<button type="button" class="avatar-nft ' + (p.token === t.index ? 'selected' : '') +
          '" data-group-avatar-token="' + esc(t.index) + '">' +
          (m.image ? '<img src="' + esc(m.image) + '" alt="" referrerpolicy="no-referrer">' :
            '<span class="avatar-nft-empty">' + (m.loaded ? 'Image unavailable' : 'Loading…') + '</span>') +
          '<span class="avatar-nft-name">' + esc(label) + '</span></button>';
      }).join('') + '</div>' : '<p class="small muted">Your wallet owns no Xahau URIToken NFTs.</p>');
  } else if (p.mode === 'gravatar') {
    body = '<input class="input" type="email" id="ga-email" placeholder="Email for Gravatar" autocomplete="off">' +
      '<p class="small muted" style="margin:8px 0">Only a hash of the email is saved in the group update, not the email address. Loading a Gravatar contacts Gravatar.</p>';
  } else {
    body = '<p class="small muted">A colored icon generated from the group address. This is the default.</p>';
  }
  return '<div class="modal-bg" data-close-modal="1"><div class="modal" id="group-avatar-dialog">' +
    '<div class="line" style="gap:10px;margin-bottom:12px">' + groupAvatarHtml(grp.addr, grp.av) + '<h3>Group avatar</h3></div>' +
    '<p class="small muted" style="margin:0 0 10px">' + GROUP_AVATAR_HELP + '</p>' +
    '<div class="avatar-modes" style="grid-template-columns:repeat(3,1fr);margin-bottom:10px">' +
    Object.entries(labels).map(([id,label]) => '<button type="button" class="btn secondary ' + (p.mode === id ? 'selected' : '') +
      '" data-group-avatar-mode="' + id + '">' + label + '</button>').join('') + '</div>' + body +
    (p.error ? '<div class="banner err" role="alert" style="margin-top:8px">' + esc(p.error) + '</div>' : '') +
    '<div style="display:flex;gap:8px;margin-top:12px"><div style="flex:1"><button type="button" class="btn secondary" id="btn-group-avatar-cancel" style="width:100%">Cancel</button></div>' +
    '<div style="flex:1"><button type="button" class="btn key" id="btn-group-avatar-save" style="width:100%">Save avatar</button></div></div></div></div>';
}
function wireGroupAvatar() {
  const p = S.groupAvatarPicker;
  document.getElementById('btn-group-avatar')?.addEventListener('click', openGroupAvatar);
  document.getElementById('btn-group-avatar-cancel')?.addEventListener('click', () => {
    if (groupFeedback) return;
    clearDraft('ga-email');
    S.groupAvatarPicker = null;
    S.modal = 'group-info';
    render();
  });
  if (!p || S.modal !== 'group-avatar') return;
  for (const el of document.querySelectorAll('[data-group-avatar-mode]')) {
    el.onclick = async () => {
      if (groupFeedback) return;
      p.mode = el.getAttribute('data-group-avatar-mode');
      p.error = '';
      if (p.mode === 'nft' && !p.tokens) {
        p.loading = true;
        render();
        const w = S.wallet;
        try {
          const tokens = await listOwnedTokens(w.address);
          p.tokens = tokens;
          for (const t of tokens) {
            nftImage(t).then(m => {
              p.images[t.index] = { ...m, loaded: true };
              if (S.groupAvatarPicker === p && S.modal === 'group-avatar' && !groupFeedback) render();
            });
          }
        } catch (err) { p.error = String(err.message || err); }
        p.loading = false;
      }
      if (S.groupAvatarPicker === p && S.modal === 'group-avatar') render();
    };
  }
  for (const el of document.querySelectorAll('[data-group-avatar-token]')) {
    el.onclick = () => {
      if (groupFeedback) return;
      p.token = el.getAttribute('data-group-avatar-token');
      p.error = '';
      render();
    };
  }
  document.getElementById('btn-group-avatar-save')?.addEventListener('click', () => {
    if (groupFeedback || S.groupBusy) return;
    const grp = S.groups[p.addr];
    if (!grp || groupRole(grp, S.wallet.address) !== 'admin') return;
    try {
      let avatar = null;
      if (p.mode === 'nft') {
        if (!p.token) throw new Error('Choose an NFT owned by your wallet.');
        avatar = { t: 'nft', id: p.token.toUpperCase(), o: S.wallet.address };
      } else if (p.mode === 'gravatar') {
        avatar = { t: 'gravatar', h: gravatarHash(document.getElementById('ga-email')?.value || '') };
      }
      if (JSON.stringify(avatar) === JSON.stringify(grp.av || null)) throw new Error('This is already the group avatar.');
      p.error = '';
      clearDraft('ga-email');
      feedbackClick = { selector: '#btn-group-avatar-save' };
      withGroupFeedback('prepare', 'Checking avatar…', () => askGroupActionInner('avatar', '', avatar));
    } catch (err) {
      p.error = String(err.message || err);
      render();
    }
  });
}
function pendingInvitationsHtml() {
  const list = pendingInvitations();
  if (!list.length) return '';
  return '<section class="card pending-invites" id="pending-invitations"><div class="small">Pending invitations (' + list.length + ')</div>' +
    list.map(({ m, c }) => '<div class="pending-invite"><div class="line">' + invitationAvatar(c) + '<b>' + esc(c.n || 'Group') + '</b></div>' +
      '<div class="small muted">From ' + esc(peerName(m.from)) + ' · ' + (c.p ? 'Public group' : 'Private encrypted group') + '</div>' +
      '<div class="btns" style="display:flex;gap:8px;margin-top:8px"><button type="button" class="btn" data-accept-inv="' + esc(m.txHash) + '">Accept</button>' +
      '<button type="button" class="btn secondary" data-decline-inv="' + esc(m.txHash) + '">Decline</button></div></div>').join('') + '</section>';
}

function rotatedGroup(grp, next) {
  const epoch = (grp.epoch || 1) + 1;
  const secret = new Uint8Array(32);
  crypto.getRandomValues(secret);
  return { ...next, epoch, keys: { ...grp.keys, [epoch]: toB64(secret) } };
}
async function doRemoveMemberInner(grp, targetAddr, ban = false) {
  if (S.groupBusy) return;
  S.groupBusy = true;
  setStatus('Rotating group key & removing member…');
  let locked = false;
  try {
    await lockHistory();
    locked = true;
    await refreshGroupState(grp);
    if (grp.closed) throw new Error('This group was deleted by an admin.');
    if (ban ? !canModerate(grp, targetAddr) :
        (groupRole(grp, S.wallet.address) !== 'admin' || groupRole(grp, targetAddr) === 'admin'))
      throw new Error('You do not have permission to remove this user.');
    const next = rotatedGroup(grp, stateWithoutUser(grp, targetAddr));
    const res = await postGroupState(S.wallet, next, fromB64(next.keys[next.epoch]), S.enhancedSecurity, { banUser: ban ? targetAddr : null, rotate: true });
    applyLocalGroupState(grp, next);
    if (ban) {
      recordGroupBan(grp, targetAddr, true, [res.ledger, res.index || 0]);
      S.balanceDrops -= Number(res.fee || 0);
    }
    await saveGroups();
    const failed = await distributeGroupKey(grp);
    await saveGroups();
    setStatus((ban ? 'User banned & ' : 'Member removed & ') + 'key rotated to epoch ' + next.epoch +
      (failed ? '. Could not send the new key to ' + failed + ' member(s).' : ' ✓'), !!failed);
    return true;
  } catch (err) {
    setStatus('Remove failed: ' + (err.message || err), true);
  } finally {
    if (locked) unlockHistory();
    S.groupBusy = false;
    render();
  }
}

let catalogRequest = 0;
async function doOpenCatalog(force = false) {
  const request = ++catalogRequest;
  S.catalogLoading = true;
  S.catalogError = '';
  render();
  try {
    const catalog = await loadCatalog(S.store, force);
    if (request === catalogRequest) S.catalog = catalog;
  } catch (err) {
    if (request === catalogRequest) S.catalogError = err.message || String(err);
  } finally {
    if (request === catalogRequest) {
      S.catalogLoading = false;
      render();
    }
  }
}

const exactXah = drops => (Number(drops || 0) / 1e6).toFixed(6) + ' XAH';
function canModerate(grp, user) {
  return !!grp && !grp.closed && !grp.left && !!S.wallet && mayBan(grp, S.wallet.address, user);
}
function canManageRole(grp, user) {
  return !!grp && !grp.closed && !grp.left && !!S.wallet && groupRole(grp, S.wallet.address) === 'admin' &&
    user !== S.wallet.address && !isGroupBanned(grp, user);
}
function roleButtons(grp, user) {
  if (!canManageRole(grp, user)) return '';
  const role = groupRole(grp, user);
  return [['role-admin', 'admin', 'Make admin'], ['role-moderator', 'moderator', 'Make moderator'],
    ['role-member', '', 'Remove role']].filter(([, r]) => r !== role)
    .map(([type, , label]) => '<button type="button" class="btn secondary" data-group-action="' + type +
      '" data-user="' + esc(user) + '" ' + (S.groupBusy ? 'disabled' : '') + '>' + label + '</button>').join('');
}
function leaveCandidates(grp) {
  const users = new Set([...(grp.members || []), ...(grp.admins || []), ...(grp.mods || [])]);
  if (grp.isPublic) {
    for (const m of S.messages) {
      if (m.isGroup && m.peerAddr === grp.addr && !(grp.departed || []).includes(m.from)) users.add(m.from);
    }
  }
  return [...users].filter(u => u !== S.wallet.address && !isGroupBanned(grp, u));
}
function nextGroupAction(grp, a) {
  const me = S.wallet.address;
  let next = { ...grp, admins: [...(grp.admins || [])], mods: [...(grp.mods || [])], members: [...(grp.members || [])] };
  if (a.type === 'avatar') {
    if (groupRole(grp, me) !== 'admin') throw new Error('Only a group admin can change the group avatar.');
    next.av = a.avatar || null;
  } else if (a.type.startsWith('role-')) {
    if (!canManageRole(grp, a.user)) throw new Error('Only a group admin can change roles.');
    next.admins = next.admins.filter(u => u !== a.user);
    next.mods = next.mods.filter(u => u !== a.user);
    if (a.type === 'role-admin') next.admins.push(a.user);
    if (a.type === 'role-moderator') next.mods.push(a.user);
    if (!next.admins.length) throw new Error('The group must have an admin.');
  } else if (a.type === 'reject') {
    if (!mayApprove(grp, me)) throw new Error('Only an admin or moderator can reject join requests.');
  } else if (a.type === 'leave') {
    if (grp.isDefault) throw new Error('You cannot leave the general group.');
    const role = groupRole(grp, me);
    next = stateWithoutUser(grp, me);
    next.admins = [...next.admins];
    next.mods = [...next.mods];
    if (role === 'admin' && !next.admins.length) {
      if (!a.user || !leaveCandidates(grp).includes(a.user)) throw new Error('Choose another member to become admin.');
      next.admins = [a.user];
      next.mods = next.mods.filter(u => u !== a.user);
    }
    if (!grp.isPublic && role === 'admin') next = rotatedGroup(grp, next);
  }
  return next;
}
function signedLeaveNeeded(grp) {
  const me = S.wallet.address;
  if (grp.closed || isGroupBanned(grp, me)) return false;
  if (!grp.isPublic && !grp.keys?.[grp.epoch]) return false;
  return !!groupRole(grp, me) || (!grp.isPublic && (grp.members || []).includes(me));
}
async function startLeaveGroupInner() {
  const grp = S.groups[S.activeGroup];
  if (!grp || grp.isDefault || S.groupBusy) return;
  try {
    if (!grp.closed) await refreshGroupState(grp);
    if (!signedLeaveNeeded(grp)) {
      grp.left = true;
      await saveGroups();
      S.modal = null;
      S.screen = 'chats';
      setStatus('Left group ' + grp.name + ' ✓');
      return;
    }
    const role = groupRole(grp, S.wallet.address);
    if (role === 'admin' && grp.admins.length === 1 && !leaveCandidates(grp).length) {
      await askGroupActionInner('close');
      return;
    }
    await askGroupActionInner('leave');
  } catch (err) { setStatus('Leave group failed: ' + (err.message || err), true); }
}
function moderationButton(grp, user) {
  if (!canModerate(grp, user)) return '';
  const banned = isGroupBanned(grp, user);
  return '<button type="button" class="hide-chat" data-group-action="' + (banned ? 'unban' : 'ban') + '" data-user="' + esc(user) + '" ' +
    (S.groupBusy ? 'disabled' : '') + '>' + (banned ? 'Unban' : 'Ban') + '</button>';
}
function groupDeleteTx(grp, w = S.wallet) {
  return {
    destination: APP_ACCOUNT,
    hookParameters: [{ name: utf8('OP'), value: utf8('DEL') }],
    memos: [{ type: utf8('OCD'), data: sealDeletion(w, grp.addr) }],
  };
}
async function askGroupActionInner(type, user = '', avatar = null) {
  const grp = S.groups[S.activeGroup];
  if (!grp || S.groupBusy) return;
  if (type === 'ban' || type === 'unban') { if (!canModerate(grp, user)) return; }
  else if (type === 'close' && groupRole(grp, S.wallet.address) !== 'admin') return;
  else if (type === 'hide' && !grp.isDefault && signedLeaveNeeded(grp) &&
           groupRole(grp, S.wallet.address) === 'admin' && grp.admins.length === 1) {
    setStatus('You are the only admin. Use Leave group to transfer admin rights or delete the group.', true);
    return;
  }
  const action = { type, user, addr: grp.addr, fee: null, error: '', ...(type === 'avatar' ? { avatar } : {}) };
  const previousModal = S.modal;
  const previousAction = S.groupAction;
  try {
    let res;
    if (type === 'avatar' || type.startsWith('role-') || type === 'leave' || type === 'reject') {
      const transfer = type === 'leave' && groupRole(grp, S.wallet.address) === 'admin' && grp.admins.length === 1;
      if (transfer && !action.user) {
        const candidates = leaveCandidates(grp);
        action.user = candidates.find(u => groupRole(grp, u) === 'moderator') || candidates[0] || '';
      }
      const next = nextGroupAction(grp, action);
      action.prepared = next;
      const key = next.keys?.[next.epoch];
      if (!key) throw new Error('You do not have the current encryption key for this group.');
      res = await postGroupState(S.wallet, next, fromB64(key), S.enhancedSecurity, {
        leave: type === 'leave', rejectUser: type === 'reject' ? user : null, estimateOnly: true,
        rotate: next.epoch !== grp.epoch
      });
    } else if (type === 'ban' && !grp.isPublic) {
      const next = { ...stateWithoutUser(grp, user), epoch: (grp.epoch || 1) + 1 };
      res = await postGroupState(S.wallet, next, new Uint8Array(32), S.enhancedSecurity, { banUser: user, estimateOnly: true, rotate: true });
    } else if (type === 'ban' || type === 'unban') res = await postGroupBan(S.wallet, grp, user, type === 'ban', true);
    else if (type === 'close') res = await closeGroup(S.wallet, grp, true);
    else res = await submitInvoke(S.wallet, { ...groupDeleteTx(grp), estimateOnly: true });
    action.fee = res.fee;
  } catch (err) { action.error = err.message || String(err); }
  if (S.modal === previousModal && S.groupAction === previousAction && S.activeGroup === grp.addr) {
    S.groupAction = action;
    S.modal = 'group-action';
    render();
  }
}
function renderGroupAction() {
  const a = S.groupAction;
  const grp = a && S.groups[a.addr];
  if (!grp) return '';
  const user = esc(peerName(a.user));
  let title = '', text = '', extra = '', label = '';
  const ledger = 'Their transactions and messages remain on the Xahau ledger forever. A modified client can still read or post messages.';
  if (a.type === 'menu') {
    return '<div class="modal-bg" data-close-modal="1"><div class="modal"><h3>' + user + roleHtml(grp, a.user) + '</h3>' +
      '<div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">' +
      (a.message ? messageMenuItems(a.message) : '') +
      roleButtons(grp, a.user) +
      (canModerate(grp, a.user) ? '<button type="button" class="btn key" data-group-action="' + (isGroupBanned(grp, a.user) ? 'unban' : 'ban') + '" data-user="' + esc(a.user) + '">' +
        (isGroupBanned(grp, a.user) ? 'Unban user' : 'Ban user') + '</button>' : '') +
      '<button type="button" class="btn secondary" id="btn-menu-hide-user">Hide user on this device</button>' +
      '<button type="button" class="btn secondary" data-close-modal="1">Cancel</button></div></div></div>';
  }
  if (a.type === 'ban') {
    title = 'Ban ' + user + '?';
    label = 'Ban';
    text = grp.isPublic
      ? 'Orbit Chat will hide this user\'s past and future messages for everyone in ' + esc(grp.name) + ', and block this user from sending in the app. You can unban them later.'
      : 'This removes ' + user + ' from ' + esc(grp.name) + ' and rotates the group key. The user will not receive the new key. Orbit Chat will hide their past and future messages.';
    text += ' The banned address is public in the signed moderation record. ' + ledger;
    if (!grp.isPublic) {
      const n = (grp.members || []).filter(m => m !== a.user && m !== S.wallet.address && !isGroupBanned(grp, m)).length;
      if (n) extra = ' Plus about ' + (S.enhancedSecurity ? '0.00024–0.0015' : '0.00015–0.0015') + ' XAH for each of ' + n + ' encrypted message(s) delivering the new key (first message to a person costs more).';
    }
  } else if (a.type === 'unban') {
    title = 'Unban ' + user + '?'; label = 'Unban';
    text = 'This user\'s messages will be visible again and they can send messages in Orbit Chat.' +
      (grp.isPublic ? '' : ' They still need a new invitation to receive the current private group key.');
  } else if (a.type === 'close') {
    title = 'Delete group for everyone?'; label = 'Delete for everyone';
    text = 'This permanently closes ' + esc(grp.name) + ' in Orbit Chat. The group disappears from every member\'s list and from the public catalog, and the app blocks new messages. This cannot be undone. Messages stay on the ledger forever. The ~1 XAH account reserve stays frozen because the group account is blackholed.' +
      (grp.isDefault ? ' This is the general Orbit Chat used by everyone.' : '');
  } else if (a.type === 'avatar') {
    title = 'Change group avatar?'; label = 'Change avatar';
    text = 'This changes the avatar of ' + esc(grp.name) + ' for everyone with one signed group update.';
  } else if (a.type.startsWith('role-')) {
    const role = a.type === 'role-admin' ? 'admin' : a.type === 'role-moderator' ? 'moderator' : 'regular member';
    title = 'Change role for ' + user + '?'; label = 'Change role';
    text = user + ' will become ' + role + ' in ' + esc(grp.name) + '. ' + esc(ROLE_HELP);
  } else if (a.type === 'reject') {
    title = 'Reject join request?'; label = 'Reject request';
    text = 'This rejects the join request from ' + user + ' for all admins and moderators of ' + esc(grp.name) + '.';
  } else if (a.type === 'leave') {
    title = 'Leave ' + esc(grp.name) + '?'; label = 'Leave group';
    text = 'A signed group update will remove you from the group and remove your role. Your previous messages remain on the ledger forever.';
    if (groupRole(grp, S.wallet.address) === 'admin' && grp.admins.length === 1) {
      title = 'Transfer admin rights and leave';
      label = 'Transfer and leave';
      text = 'You are the only admin. Choose another member to become admin. One signed update will transfer admin rights and remove you from the group.';
    }
    if (!grp.isPublic && groupRole(grp, S.wallet.address) === 'admin') {
      const n = new Set([...(grp.members || []), ...(grp.admins || []), ...(grp.mods || [])]);
      n.delete(S.wallet.address);
      for (const u of [...n]) if (isGroupBanned(grp, u)) n.delete(u);
      text += ' The private group key will rotate. You will not receive the new key.';
      if (n.size) extra = ' Plus about 0.00015–0.0015 XAH for each of ' + n.size + ' encrypted message(s) delivering the new key.';
    } else if (!grp.isPublic) {
      text += ' The private group key will not rotate; you retain the key you already have.';
    }
  } else if (a.type === 'hide') {
    title = 'Delete group for me?'; label = 'Delete for me';
    text = 'This publishes an encrypted marker that hides ' + esc(grp.name) + ' on all your devices.' +
      (grp.isPublic ? '' : ' You will also leave this private group; this does not rotate its key.') +
      ' Other members are not affected. Messages stay on the ledger forever. A new invitation or rejoining restores the group. Rejoining by link or catalog publishes another encrypted marker, which costs about the same fee.';
  }
  const cost = a.fee !== null ? 'Estimated cost: ' + exactXah(a.fee) + '. ' + esc(extra) + ' Network conditions can change the final fee.' :
    a.error ? 'Could not estimate the cost: ' + esc(a.error) : 'Estimating cost…';
  return '<div class="modal-bg" data-close-modal="1"><div class="modal" id="group-action-dialog"><h3>' + title + '</h3>' +
    '<p class="small muted" style="margin:10px 0">' + text + '</p>' +
    (a.type === 'leave' && groupRole(grp, S.wallet.address) === 'admin' && grp.admins.length === 1
      ? '<div class="card" id="leave-successors"><div class="small" style="margin-bottom:6px">New admin</div>' +
        leaveCandidates(grp).map(u => '<button type="button" class="btn ' + (u === a.user ? 'key' : 'secondary') +
          '" style="margin-bottom:6px;width:100%" aria-pressed="' + (u === a.user) + '" data-leave-successor="' + esc(u) + '"' +
          (S.groupBusy ? ' disabled' : '') + '>' + esc(peerName(u)) + roleHtml(grp, u) + '</button>').join('') + '</div>' : '') +
    (a.fee !== null && a.error ? '<div class="banner err" role="alert" style="margin:10px 0">Action failed: ' + esc(a.error) + '</div>' : '') +
    '<p class="small" id="group-action-cost" style="margin:10px 0">' + cost + '</p>' +
    '<div style="display:flex;gap:8px"><button type="button" class="btn secondary" id="btn-group-action-cancel" ' + (S.groupBusy ? 'disabled' : '') + '>Cancel</button>' +
    '<button type="button" class="btn key" id="btn-group-action-confirm" ' + (S.groupBusy || a.fee === null ? 'disabled' : '') + '>' + label + '</button></div></div></div>';
}
async function confirmGroupActionInner() {
  const a = S.groupAction;
  const grp = a && S.groups[a.addr];
  if (!grp || S.groupBusy || a.fee === null) return;
  const w = S.wallet;
  a.error = '';
  if (a.type === 'ban' && !grp.isPublic) {
    if (!canModerate(grp, a.user)) {
      setStatus('You do not have permission to ban this user.', true);
      return;
    }
    const removed = await doRemoveMemberInner(grp, a.user, true);
    S.modal = S.groups[a.addr]?.closed ? null : 'group-info';
    render();
    return removed;
  }
  S.groupBusy = true;
  let locked = false;
  render();
  try {
    await lockHistory(); locked = true;
    if (a.type !== 'hide') await refreshGroupState(grp);
    if (grp.closed) throw new Error('This group was deleted by an admin.');
    let res;
    if (a.type === 'avatar' || a.type.startsWith('role-') || a.type === 'leave' || a.type === 'reject') {
      if (a.type === 'avatar' && a.avatar?.t === 'nft') {
        if (a.avatar.o !== w.address || !await ownedToken(w.address, a.avatar.id))
          throw new Error('Your wallet no longer owns this NFT.');
      }
      if (a.type === 'leave' && !signedLeaveNeeded(grp) &&
          (grp.members || []).includes(w.address)) throw new Error('You cannot publish a leave update because you are banned or do not have the current key.');
      const next = nextGroupAction(grp, a);
      // Reuse the estimated rotation key when the underlying state has not changed.
      if (a.prepared && a.prepared.epoch !== grp.epoch && next.epoch === a.prepared.epoch) {
        next.keys = { ...grp.keys, [next.epoch]: a.prepared.keys[next.epoch] };
      }
      const key = next.keys?.[next.epoch];
      if (!key) throw new Error('You do not have the current encryption key for this group.');
      res = await postGroupState(w, next, fromB64(key), S.enhancedSecurity, {
        leave: a.type === 'leave', rejectUser: a.type === 'reject' ? a.user : null,
        rotate: next.epoch !== grp.epoch
      });
      const rotated = next.epoch !== grp.epoch;
      applyLocalGroupState(grp, next);
      if (a.type.startsWith('role-')) {
        try { await refreshGroupState(grp); }
        catch (err) { console.warn('Could not refresh roles from the ledger', err); }
      }
      if (a.type === 'reject') grp.requests = (grp.requests || []).filter(r => r.addr !== a.user);
      if (a.type === 'leave') grp.left = true;
      await saveGroups();
      if (rotated) a.deliveryFailed = await distributeGroupKey(grp);
    } else if (a.type === 'ban' || a.type === 'unban') {
      if (!canModerate(grp, a.user)) throw new Error('You do not have permission to ban or unban this user.');
      res = await postGroupBan(w, grp, a.user, a.type === 'ban');
      recordGroupBan(grp, a.user, a.type === 'ban', [res.ledger, res.index || 0]);
    } else if (a.type === 'close') {
      res = await closeGroup(w, grp);
      grp.closed = true;
      if (S.catalog) S.catalog = S.catalog.filter(g => g.addr !== grp.addr);
    } else if (a.type === 'hide') {
      res = await submitInvoke(w, groupDeleteTx(grp, w));
      addGroupMarker(res, grp.addr);
      await S.store.put('meta', S.historyCache).catch(console.warn);
    }
    S.balanceDrops -= Number(res?.fee || 0);
    await saveGroups();
    S.modal = null;
    if (a.type === 'close' || a.type === 'hide' || a.type === 'leave') S.screen = 'chats';
    else S.modal = 'group-info';
    if (a.type === 'avatar') {
      if (S.catalog) S.catalog = S.catalog.map(g => g.addr === grp.addr ? { ...g, av: grp.av } : g);
      S.groupAvatarPicker = null;
    }
    const done = a.type === 'avatar' ? 'Group avatar changed' : a.type.startsWith('role-') ? 'Role changed' :
      ({ ban: 'User banned', unban: 'User unbanned', close: 'Group deleted for everyone',
         hide: 'Group deleted for you', leave: 'Left group ' + grp.name, reject: 'Join request rejected' })[a.type];
    setStatus(done + ' ✓ (' + exactXah(res.fee) + ')' +
      (a.deliveryFailed ? '. Could not send the new key to ' + a.deliveryFailed + ' member(s).' : ''), !!a.deliveryFailed);
  } catch (err) {
    S.modal = 'group-action';
    a.error = String(err.message || err);
    setStatus('Group action failed: ' + (err.message || err), true);
  } finally {
    if (locked) unlockHistory();
    S.groupBusy = false;
    render();
  }
}
function displayedGroupMembers(grp) {
  return [...new Set([...(grp.members || []), ...(grp.admins || []), ...(grp.mods || [])])];
}
function memberRow(grp, m) {
  const isAdmin = groupRole(grp, S.wallet.address) === 'admin';
  return '<div class="row group-member"' + (m !== S.wallet.address ? ' data-group-user="' + esc(m) + '"' : '') + '>' +
    '<span class="mono person-label">' + avatarHtml(m, 'avatar-sm') + '<span>' + esc(peerName(m)) + '</span>' + roleHtml(grp, m) + '</span>' +
    (m !== S.wallet.address ? '<button type="button" class="hide-chat" data-user-profile="' + esc(m) + '">Profile</button>' : '') +
    (m !== S.wallet.address ? '<span class="member-actions">' +
      (canManageRole(grp, m) ? '<button type="button" class="hide-chat" data-group-menu="' + esc(m) + '" ' + (S.groupBusy ? 'disabled' : '') + '>Roles</button>' : '') +
      (isAdmin && groupRole(grp, m) !== 'admin' && (grp.members || []).includes(m) ? '<button type="button" class="hide-chat" data-remove-member="' + esc(m) + '" ' + (S.groupBusy ? 'disabled' : '') + '>Remove</button>' : '') +
      moderationButton(grp, m) + '</span>' : '') + '</div>';
}
function groupModerationInfo(grp, isAdmin) {
  const users = new Set(displayedGroupMembers(grp));
  for (const m of S.messages) if (m.isGroup && m.peerAddr === grp.addr) users.add(m.from);
  const others = [...users].filter(u => !displayedGroupMembers(grp).includes(u) && u !== S.wallet.address &&
    (canModerate(grp, u) || canManageRole(grp, u)) && !isGroupBanned(grp, u));
  const banned = grp.banned || [];
  return (mayApprove(grp, S.wallet.address) && others.length ? '<div class="card" style="margin-top:8px"><div class="small" style="font-weight:600;margin-bottom:4px">Other users who posted</div>' +
      others.map(u => memberRow(grp, u)).join('') + '</div>' : '') +
    (banned.length ? '<div class="card" style="margin-top:8px"><div class="small" style="font-weight:600;margin-bottom:4px">Banned users (' + banned.length + ')</div>' +
      banned.map(u => '<div class="row"><span class="mono person-label">' + avatarHtml(u, 'avatar-sm') + esc(peerName(u)) + roleHtml(grp, u) + '</span>' + moderationButton(grp, u) + '</div>').join('') + '</div>' : '') +
    '<p class="small muted" style="margin:8px 0">A ban is signed by a group admin or moderator. Orbit Chat hides the banned user\'s past and future messages for everyone. Their transactions and messages remain on the ledger forever.</p>' +
    '<div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">' +
    '<button type="button" class="btn secondary" data-group-action="hide" ' + (S.groupBusy ? 'disabled' : '') + '>Delete group (for me)</button>' +
    (isAdmin ? '<button type="button" class="btn key" data-group-action="close" ' + (S.groupBusy ? 'disabled' : '') + '>Delete group (for everyone)</button>' : '') + '</div>';
}

const PAYMENT_HELP = 'Sending XAH and tipping each cost one Payment transaction fee, in addition to the amount sent. Payments, destination tags and payment memos are public on Xahau. Tap + next to another user\'s message to tip its author. Incoming XAH, including transfers from other wallets, appears as an unread system message in your direct chat with the sender, or starts a new conversation if there is none. It shows the time and a link to the transaction. Your sent payments appear in existing direct chats. These notices are read from your own ledger history on every device and cost nothing extra to display. Tap a shortened address or the copy icon next to it to copy the full address.';

function xah(drops) {
  const n = Number(drops || 0);
  const sign = n < 0 ? '-' : '';
  const v = Math.abs(n);
  return sign + (v / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}
function paymentDrops(value) {
  const s = String(value || '').trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/.test(s)) throw new Error('Enter a valid XAH amount with up to 6 decimal places.');
  const [whole, frac = ''] = s.split('.');
  const drops = Number(whole || 0) * 1000000 + Number(frac.padEnd(6, '0'));
  if (!Number.isSafeInteger(drops) || drops <= 0) throw new Error('Enter an amount greater than zero.');
  return drops;
}
function knownPaymentGroups() {
  return new Set([
    DEFAULT_GROUP.addr, APP_ACCOUNT, BLACKHOLE_ADDR,
    ...Object.keys(S.groups || {}),
    ...(S.pendingGroups || []).map(p => p.addr),
    ...(S.catalog || []).map(g => g.addr),
  ]);
}
function isBlackholeAccount(addr, account) {
  return knownPaymentGroups().has(addr) ||
    !!(account && (Number(account.Flags || 0) & 0x00100000) && account.RegularKey === BLACKHOLE_ADDR);
}
function canTip(m) {
  return !!m && !m.out && !!m.txHash && !!m.ledger && m.from !== S.wallet?.address &&
    isValidAddress(m.from || '') && !knownPaymentGroups().has(m.from) &&
    !(parseGroupControl(m.text));
}

function ledgerTip(entry) {
  const tx = entry.tx || entry.tx_json || entry;
  const meta = entry.meta;
  if (!tx || tx.TransactionType !== 'Payment' || meta?.TransactionResult !== 'tesSUCCESS' ||
      entry.validated === false || !tx.Destination || knownPaymentGroups().has(tx.Destination)) return null;
  const raw = (tx.Memos || []).find(m => m.Memo?.MemoType === '4F5450')?.Memo?.MemoData;
  if (!raw) return null;
  try {
    const o = JSON.parse(fromUtf8(fromHex(raw)));
    const delivered = meta.delivered_amount ?? meta.DeliveredAmount ?? tx.Amount;
    if (o.v !== 1 || typeof o.m !== 'string' || !/^[A-Fa-f0-9]{64}$/.test(o.m) ||
        typeof delivered !== 'string' || !/^\d+$/.test(delivered) || Number(delivered) <= 0) return null;
    const h = tx.hash || entry.hash;
    if (!h) return null;
    return { hash: h, from: tx.Account, to: tx.Destination, message: o.m.toUpperCase(), chat: o.c, drops: Number(delivered) };
  } catch { return null; }
}
function mergeTips(list) {
  if (!S.wallet) return false;
  const map = new Map((S.tips || []).map(t => [t.hash, t]));
  let changed = false;
  for (const t of list) if (t && !map.has(t.hash)) { map.set(t.hash, t); changed = true; }
  if (changed) S.tips = [...map.values()];
  return changed;
}
function tipRecipientMain(addr) {
  if (!addr || !S.wallet) return null;
  if (addr === S.wallet.address && S.xamanMain) return S.xamanMain;
  const id = identityCache.get(addr);
  if (id?.verified && id.chat === addr && id.main) return id.main;
  const linked = S.messages.find(m => m.from === addr && m.linkedMain)?.linkedMain;
  return linked ? (delegatedMains(addr).includes(linked) ? linked : null) : null;
}
function tipMatchesMessage(t, m, destination) {
  return !!m && (m.from === destination || tipRecipientMain(m.from) === destination);
}
function tipMarker(m) {
  if (!m?.txHash) return '';
  const tips = (S.tips || []).filter(t => {
    if (t.message !== m.txHash.toUpperCase() || !tipMatchesMessage(t, m, t.to) || knownPaymentGroups().has(t.to)) return false;
    if (m.isGroup) return t.chat === m.peerAddr;
    const norm = a => {
      if (a === S.wallet.address || (S.xamanMain && a === S.xamanMain)) return S.wallet.address;
      if (a === m.peerAddr || a === tipRecipientMain(m.peerAddr)) return m.peerAddr;
      return a;
    };
    return t.from !== t.to && [t.from, t.to].map(norm).every(a => a === S.wallet.address || a === m.peerAddr);
  });
  return tips.map(t => '<div class="tip-marker" title="Transaction ' + esc(t.hash) + '">💸 ' +
    (t.from === S.wallet.address ? 'tipped ' : esc(peerName(t.from)) + ' tipped ') +
    xah(t.drops) + ' XAH</div>').join('');
}
function tippableBubble(m, bubble) {
  if (!m?.txHash || parseGroupControl(m.text)) return bubble;
  return '<div class="tip-message-row' + (m.out ? ' own' : '') + '">' + bubble +
    '<div class="message-actions"><button type="button" class="reply-button" data-reply-message="' + esc(m.txHash) +
    '" aria-label="Reply" title="Reply">↩</button>' +
    (canTip(m) ? '<button type="button" class="tip-plus" data-tip-plus="' + esc(m.txHash) + '" aria-label="Tip ' +
      esc(peerName(m.from)) + '" aria-haspopup="menu" title="Tip">+</button>' : '') + '</div></div>';
}
function closeTipMenu() {
  document.getElementById('tip-mini-menu')?.remove();
}
function openTipMenu(button) {
  const h = button.getAttribute('data-tip-plus');
  const current = document.getElementById('tip-mini-menu');
  closeTipMenu();
  if (current?.dataset.message === h) return;
  const m = S.messages.find(x => x.txHash === h);
  if (!canTip(m)) return;
  const menu = document.createElement('div');
  menu.id = 'tip-mini-menu';
  menu.dataset.message = h;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Tip ' + peerName(m.from));
  menu.innerHTML = ['0.1', '0.5', '1', 'custom'].map(a =>
    '<button type="button" role="menuitem" data-tip-amount="' + a + '">' +
    (a === 'custom' ? 'Custom' : a + ' XAH') + '</button>').join('');
  if (m.isGroup && S.screen === 'group' && S.activeGroup === m.peerAddr && canCreatePoll(S.groups[m.peerAddr])) {
    menu.innerHTML += '<button type="button" role="menuitem" data-create-poll="' + esc(m.peerAddr) + '">📊 Poll</button>';
  }
  document.body.appendChild(menu);
  const r = button.getBoundingClientRect();
  const w = menu.offsetWidth, height = menu.offsetHeight;
  let left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2));
  let top = r.bottom + 6;
  if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const plus = e.target.closest('[data-tip-plus]');
  if (plus) { e.stopPropagation(); openTipMenu(plus); return; }
  const amount = e.target.closest('[data-tip-amount]');
  if (amount) {
    const h = document.getElementById('tip-mini-menu')?.dataset.message;
    closeTipMenu();
    const m = S.messages.find(x => x.txHash === h);
    if (!canTip(m)) return;
    openPayment(m.from, { message: m.txHash, chat: m.isGroup ? m.peerAddr : m.peerAddr });
    const a = amount.getAttribute('data-tip-amount');
    if (a === 'custom') { document.getElementById('pay-amount')?.focus(); return; }
    S.payment.amount = a;
    render();
    reviewPayment();
    return;
  }
  if (!e.target.closest('#tip-mini-menu')) closeTipMenu();
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeTipMenu(); });
document.addEventListener('scroll', e => {
  if (!(e.target instanceof Element) || !e.target.closest('#tip-mini-menu')) closeTipMenu();
}, true);

// Group members can also verify tips sent by other members from the recipient's ledger history.
let groupTipsLoading = false;
const groupTipScans = new Map();
async function refreshGroupTips() {
  if (groupTipsLoading || !S.wallet || S.screen !== 'group') return;
  const w = S.wallet, g = S.activeGroup;
  groupTipsLoading = true;
  try {
    const authors = [...new Set(S.messages.filter(m => m.isGroup && m.peerAddr === g).map(m => m.from))];
    let changed = false;
    const accounts = [...new Set(authors.slice(-20).filter(author => author !== w.address).flatMap(author =>
      [author, tipRecipientMain(author)].filter(Boolean)))];
    for (const author of accounts) {
      if (S.wallet !== w || S.screen !== 'group' || S.activeGroup !== g) break;
      const key = w.address + ':' + author;
      const prev = groupTipScans.get(key);
      if (prev && Date.now() - prev.time < 30000) continue;
      const r = await rpc('account_tx', {
        account: author, ledger_index_min: prev?.ledger >= 0 ? prev.ledger : -1,
        ledger_index_max: -1, limit: 100, forward: false,
      });
      if (S.wallet !== w) break;
      if (!r.transactions) continue;
      if (mergeTips(r.transactions.map(ledgerTip))) changed = true;
      let ledger = prev?.ledger ?? -1;
      for (const e of r.transactions) ledger = Math.max(ledger, position(e)[0]);
      groupTipScans.set(key, { time: Date.now(), ledger });
    }
    if (changed && S.wallet === w) render(true);
  } catch (err) { console.warn('Could not load group tips', err); }
  finally { groupTipsLoading = false; }
}

function openPayment(recipient = '', tip = null) {
  if (!S.wallet || groupFeedback || S.payment?.stage === 'sending') return;
  if (S.pendingPayment) {
    openPendingPayment();
    return;
  }
  S.payment = { recipient, amount: '', tag: '', memo: '', tip, stage: 'form', error: '' };
  S.modal = 'payment';
  render();
  if (!tip) {
    refreshDirectory(S.store).then(() => updatePaymentSearch()).catch(() => {});
  }
}
function paymentMatches(query) {
  const q = normalizeSearch(String(query || '')).toLowerCase();
  if (!q) return [];
  const all = new Map();
  for (const r of directory.values()) all.set(r.addr, r.addr);
  for (const a of Object.keys(S.sessions || {})) all.set(a, a);
  for (const m of S.messages) if (m.from) all.set(m.from, m.from);
  return [...all.keys()].filter(a => a !== S.wallet.address &&
    (a.toLowerCase().includes(q) || String(peerName(a) || '').toLowerCase().includes(q)))
    .slice(0, 6);
}
function paymentSearchHtml() {
  const p = S.payment;
  if (!p || p.tip || p.stage !== 'form') return '';
  const matches = paymentMatches(p.recipient);
  if (!matches.length || (isValidAddress(p.recipient.trim()))) return '';
  return matches.map(a => '<button type="button" class="pay-match" data-pay-recipient="' + esc(a) + '">' +
    avatarHtml(a, 'avatar-sm') + '<span><b>' + esc(peerName(a)) + '</b><span class="mono muted">' + esc(a) + '</span></span></button>').join('');
}
function updatePaymentSearch() {
  const el = document.getElementById('pay-search');
  if (el) { el.innerHTML = paymentSearchHtml(); enhanceAddresses(el); }
}
async function paymentQuote(p) {
  const w = S.wallet;
  const destination = p.address;
  const payer = S.xamanMain && !p.tip ? S.xamanMain : w.address;
  const [sender, recipient, server] = await Promise.all([
    rpc('account_info', { account: payer, ledger_index: 'validated' }),
    rpc('account_info', { account: destination, ledger_index: 'validated' }),
    rpc('server_info', {}),
  ]);
  if (!sender.account_data) throw new Error('Your wallet is not activated.');
  if (!recipient.account_data && recipient.error !== 'actNotFound')
    throw new Error('Could not check the recipient account: ' + (recipient.error || 'unknown ledger error'));
  if (!server.info?.validated_ledger) throw new Error('Could not read the Xahau reserve. Try again.');
  const l = server.info.validated_ledger;
  const baseReserve = Math.round(Number(l.reserved_base_xrp ?? 1) * 1e6);
  const incReserve = Math.round(Number(l.reserved_inc_xrp ?? 0.2) * 1e6);
  const account = recipient.account_data || null;
  const blackhole = isBlackholeAccount(destination, account);
  if (p.tip && blackhole) throw new Error('Tips can only be sent to users. This account is a black hole.');
  const prepared = await prepareXahPayment(w, destination, p.drops, {
    destinationTag: p.destinationTag, memo: p.memo, tip: p.tip,
  });
  const balance = Number(sender.account_data.Balance);
  const reserve = baseReserve + incReserve * Number(sender.account_data.OwnerCount || 0);
  const remaining = balance - p.drops - prepared.fee;
  let problem = '';
  if (remaining < reserve) problem = 'Not enough spendable XAH. Your account must keep its reserve of ' + xah(reserve) + ' XAH.';
  if (!account && p.drops < baseReserve)
    problem = 'This recipient account is not activated. Send at least ' + xah(baseReserve) + ' XAH to activate it.';
  if (account && (Number(account.Flags || 0) & 0x00020000) && p.destinationTag == null)
    problem = 'This recipient requires a destination tag.';
  if (S.wallet !== w) throw new Error('Wallet changed.');
  return { prepared, account, blackhole, balance, reserve, remaining, baseReserve,
    available: remaining - reserve, problem };
}
async function reviewPayment() {
  const p = S.payment;
  if (!p || p.busy) return;
  try {
    let destination = p.recipient.trim();
    if (!isValidAddress(destination)) {
      const q = normalizeSearch(destination).toLowerCase();
      const exact = paymentMatches(destination).filter(a =>
        String(directory.get(a)?.nick || '').toLowerCase() === q ||
        String(peerName(a) || '').toLowerCase() === q);
      if (exact.length === 1) destination = exact[0];
      else if (exact.length > 1) throw new Error('Several users have this nickname. Select the recipient from the list.');
      else throw new Error('Enter a valid Xahau address or select a user by nickname.');
    }
    if (destination === S.wallet.address) throw new Error('Choose a recipient other than yourself.');
    p.drops = paymentDrops(p.amount);
    const tag = String(p.tag || '').trim();
    if (tag && (!/^\d+$/.test(tag) || Number(tag) > 4294967295))
      throw new Error('Destination tag must be a whole number from 0 to 4294967295.');
    p.destinationTag = tag ? Number(tag) : null;
    if (utf8(p.memo).length > 256) throw new Error('Memo is too long. Use at most 256 UTF-8 bytes.');
    if (p.tip) {
      const m = S.messages.find(x => x.txHash === p.tip.message);
      if (!canTip(m) || m.from !== destination) throw new Error('Only the author of a message can receive a tip for it.');
      await rememberIdentity(destination);
      destination = await mainAddressFor(destination);
    } else if (isValidAddress(destination)) {
      await rememberIdentity(destination);
      const resolved = identityOf(destination);
      if (resolved?.verified && resolved.main && destination === resolved.chat) destination = resolved.main;
    }
    p.address = destination;
    p.busy = true; p.error = '';
    render();
    p.quote = await paymentQuote(p);
    p.acceptedLoss = false;
    p.stage = 'confirm';
  } catch (err) { p.error = String(err.message || err); }
  finally {
    p.busy = false;
    if (S.payment === p && S.modal === 'payment') render();
  }
}
async function savePendingPayment(store, record) {
  await store.put('meta', { key: 'pending-payment-v1:' + APP_ACCOUNT, record });
  if (S.store === store) S.pendingPayment = record;
}
function openPendingPayment() {
  const r = S.pendingPayment;
  S.payment = { ...r.payment, stage: 'unknown', error: 'This payment has not been confirmed yet. Check its status before sending another payment.' };
  S.modal = 'payment';
  render();
}
async function finishPayment(p, result, w, store) {
  if (result.status === 'success') {
    p.stage = 'success'; p.error = '';
    if (S.wallet === w) {
      const t = ledgerTip(result.tx || {});
      if (t) mergeTips([t]);
      S.balanceDrops -= p.drops + p.quote.prepared.fee;
    }
  } else if (result.status === 'failed') {
    p.stage = 'confirm'; p.error = 'Payment failed on Xahau: ' + (result.result || 'unknown error');
  } else if (result.status === 'expired') {
    p.stage = 'confirm'; p.error = 'The payment expired without being confirmed on Xahau. You can try again.';
  } else {
    p.stage = 'unknown';
    return;
  }
  await savePendingPayment(store, null);
}
async function sendReviewedPayment() {
  const p = S.payment;
  if (!p || p.stage !== 'confirm' || p.busy) return;
  if (S.xamanMain && !p.tip) {
    if (p.quote?.problem) return;
    if (p.quote?.blackhole && !p.acceptedLoss) {
      p.error = 'Confirm that you understand the XAH will be lost.'; render(); return;
    }
    try {
      requireXamanAuth(S.xamanMain);
      const txjson = {
        TransactionType: 'Payment',
        Destination: p.address,
        Amount: String(p.drops),
        NetworkID: NETWORK_ID,
      };
      if (p.destinationTag != null) txjson.DestinationTag = p.destinationTag;
      txjson.Memos = [{ Memo: p.memo
        ? { MemoType: toHex(utf8('OMP')), MemoData: toHex(utf8(p.memo)) }
        : { MemoType: toHex(utf8('OCX')) } }];
      p.busy = true;
      const payload = await createXamanPayload(txjson, 'Send XAH from your main wallet', S.xamanMain);
      p.xamanUrl = payload.next?.always || ('https://xaman.app/sign/' + payload.uuid);
      p.stage = 'xaman';
      p.error = '';
    } catch (err) { p.error = String(err.message || err); }
    finally { p.busy = false; }
    render();
    return;
  }
  if (p.quote.problem) return;
  if (p.quote.blackhole && !p.acceptedLoss) {
    p.error = 'Confirm that you understand the XAH will be lost.'; render(); return;
  }
  const w = S.wallet, store = S.store;
  let locked = false, submitted = false;
  p.busy = true; p.stage = 'sending'; p.error = '';
  render();
  try {
    await lockHistory(); locked = true;
    const fresh = await paymentQuote(p);
    const acknowledged = p.acceptedLoss;
    if ((fresh.blackhole && (!p.quote.blackhole || !acknowledged)) ||
        fresh.prepared.fee > p.quote.prepared.fee || fresh.problem) {
      p.quote = fresh;
      p.acceptedLoss = false;
      p.stage = 'confirm';
      p.error = fresh.problem || 'The payment details changed. Review them and confirm again.';
      return;
    }
    p.quote = fresh;
    p.hash = fresh.prepared.hash;
    const record = {
      hash: fresh.prepared.hash, lastLedger: fresh.prepared.lastLedger,
      payment: {
        recipient: p.recipient, address: p.address, amount: p.amount, drops: p.drops,
        tag: p.tag, memo: p.memo, tip: p.tip, hash: p.hash, acceptedLoss: p.acceptedLoss,
        destinationTag: p.destinationTag,
        quote: { ...fresh, prepared: { hash: fresh.prepared.hash, fee: fresh.prepared.fee, lastLedger: fresh.prepared.lastLedger } },
      },
    };
    await savePendingPayment(store, record);
    submitted = true;
    const result = await submitXahPayment(fresh.prepared);
    await finishPayment(p, result, w, store);
    if (result.status === 'success') setStatus((p.tip ? 'Tip sent' : 'Payment sent') + ' ✓');
  } catch (err) {
    p.error = String(err.message || err);
    if (submitted && !err.rejected) p.stage = 'unknown';
    else {
      p.stage = 'confirm';
      try { await savePendingPayment(store, null); } catch {}
    }
  } finally {
    if (locked) unlockHistory();
    p.busy = false;
    render();
  }
}
async function checkPendingPayment() {
  const p = S.payment;
  if (!p || p.busy || !S.pendingPayment) return;
  p.busy = true; render();
  try {
    const result = await checkXahPayment(S.pendingPayment);
    await finishPayment(p, result, S.wallet, S.store);
  } catch (err) { p.error = String(err.message || err); }
  finally { p.busy = false; render(); }
}
function paymentExplorer(h) {
  return '<div class="pay-hash"><div class="muted">Transaction hash</div><a href="' + esc(explorerUrl('tx', h)) + 
    '" target="_blank" rel="noopener noreferrer" class="mono">' + esc(h) + '</a></div>';
}
function renderPayment() {
  const p = S.payment;
  if (!p) return '';
  const sending = p.stage === 'sending';
  let body = '';
  const error = p.error ? '<div class="banner err" role="alert" style="margin-top:10px">' + esc(p.error) + '</div>' : '';
  if (p.stage === 'form') {
    body = '<h3>' + (p.tip ? 'Tip ' + esc(peerName(p.recipient)) : 'Send XAH') + '</h3>' +
      '<label class="label-field" for="pay-recipient">Recipient</label>' +
      (p.tip ? '<div class="mono small" style="word-break:break-all">' + esc(p.recipient) + '</div>' :
        '<input class="input" id="pay-recipient" data-pay-field="recipient" placeholder="Xahau address or nickname" autocomplete="off" value="' + esc(p.recipient) + '">' +
        '<div id="pay-search">' + paymentSearchHtml() + '</div>') +
      '<label class="label-field" for="pay-amount">Amount (XAH)</label>' +
      '<input class="input" id="pay-amount" data-pay-field="amount" inputmode="decimal" placeholder="0.1" autocomplete="off" value="' + esc(p.amount) + '">' +
      (!p.tip ? '<label class="label-field" for="pay-tag">Destination tag (optional)</label>' +
        '<input class="input" id="pay-tag" data-pay-field="tag" inputmode="numeric" autocomplete="off" value="' + esc(p.tag) + '">' +
        '<label class="label-field" for="pay-memo">Memo (optional, public)</label>' +
        '<input class="input" id="pay-memo" data-pay-field="memo" maxlength="256" autocomplete="off" value="' + esc(p.memo) + '">' : '') +
      error + '<div class="pay-buttons"><button type="button" class="btn secondary" data-pay="cancel">Cancel</button>' +
      '<button type="button" class="btn" data-pay="review" ' + (p.busy ? 'disabled aria-busy="true"' : '') + '>' +
      (p.busy ? '<span class="action-spinner"></span>Checking…' : 'Review') + '</button></div>';
  } else if (p.stage === 'confirm' || sending) {
    const q = p.quote;
    body = '<h3>' + (p.tip ? 'Confirm tip' : 'Confirm payment') + '</h3>' +
      '<div class="pay-amount">' + xah(p.drops) + ' XAH</div>' +
      '<div class="pay-details"><div><span>To</span><b>' + esc(peerName(p.address)) + '<span class="mono">' + esc(p.address) + '</span></b></div>' +
      '<div><span>Network fee</span><b>' + xah(q.prepared.fee) + ' XAH</b></div>' +
      (p.destinationTag != null ? '<div><span>Destination tag</span><b>' + p.destinationTag + '</b></div>' : '') +
      (p.memo ? '<div><span>Public memo</span><b>' + esc(p.memo) + '</b></div>' : '') +
      '<div><span>Balance above reserve after payment</span><b>' + xah(q.available) + ' XAH</b></div></div>' +
      (!q.account ? '<div class="banner err" id="pay-unactivated">This recipient account is not activated. It needs at least ' +
        xah(q.baseReserve) + ' XAH (the account reserve) to activate.</div>' : '') +
      (q.blackhole ? '<div class="pay-blackhole" role="alert"><b>Warning: this account is a black hole.</b> Nobody can ever withdraw from it, and the XAH will be lost forever.' +
        '<label><input type="checkbox" id="pay-accept-loss" ' + (p.acceptedLoss ? 'checked ' : '') + (sending ? 'disabled ' : '') + '>I understand the XAH will be lost</label></div>' : '') +
      (q.problem && q.problem !== p.error ? '<div class="banner err">' + esc(q.problem) + '</div>' : '') + error +
      '<div class="pay-buttons"><button type="button" class="btn secondary" data-pay="' + (p.tip ? 'cancel' : 'back') + '" ' + (sending ? 'disabled' : '') + '>' +
      (p.tip ? 'Cancel' : 'Back') + '</button><button type="button" class="btn ' + (q.blackhole ? 'key' : '') +
      '" data-pay="send" ' + (sending || q.problem || (q.blackhole && !p.acceptedLoss) ? 'disabled' : '') +
      (sending ? ' aria-busy="true"' : '') + '>' +
      (sending ? '<span class="action-spinner"></span>Sending…' : 'Send ' + xah(p.drops) + ' XAH') + '</button></div>';
  } else if (p.stage === 'xaman') {
    body = '<h3>Confirm in Xaman</h3><p class="small muted">This payment is signed by your main wallet in Xaman.</p>' +
      (p.xamanUrl ? '<a class="btn xaman" target="_blank" rel="noopener" href="' + esc(p.xamanUrl) + '">Open Xaman</a>' : '') +
      '<div class="pay-buttons"><button type="button" class="btn secondary" data-pay="cancel">Close</button></div>';
  } else if (p.stage === 'success') {
    body = '<h3>' + (p.tip ? 'Tip sent ✓' : 'Payment sent ✓') + '</h3><p>Sent ' + xah(p.drops) + ' XAH to ' +
      esc(peerName(p.address)) + '.</p>' + paymentExplorer(p.hash) +
      '<div class="pay-buttons"><button type="button" class="btn" data-pay="cancel">Done</button></div>';
  } else {
    body = '<h3>Payment not confirmed</h3>' + error + paymentExplorer(p.hash) +
      '<div class="pay-buttons"><button type="button" class="btn secondary" data-pay="cancel">Close</button>' +
      '<button type="button" class="btn" data-pay="check" ' + (p.busy ? 'disabled aria-busy="true"' : '') + '>' +
      (p.busy ? '<span class="action-spinner"></span>Checking…' : 'Check status') + '</button></div>';
  }
  return '<div class="modal-bg" ' + (sending ? '' : 'data-close-modal="1"') + '><div class="modal" id="payment-dialog">' + body + '</div></div>';
}
function openUserProfile(addr) {
  if (!addr || !S.wallet || groupFeedback) return;
  S.userProfile = addr;
  S.modal = 'user-profile';
  render();
}
function renderUserProfile() {
  const a = S.userProfile;
  const grp = S.screen === 'group' ? S.groups[S.activeGroup] : null;
  return '<div class="modal-bg" data-close-modal="1"><div class="modal"><div class="line" style="gap:10px">' +
    avatarHtml(a) + '<h3>' + esc(peerName(a)) + '</h3>' + (grp ? roleHtml(grp, a) : '') + '</div>' +
    '<p class="mono small muted" style="word-break:break-all;margin:12px 0">' + copyAddressHtml(displayAddress(a), true) + verifiedBadge(a) + '</p>' +
    '<div style="display:flex;flex-direction:column;gap:8px">' +
    (a !== S.wallet.address ? '<button type="button" class="btn" data-pay-open="' + esc(a) + '">Send XAH</button>' : '') +
    '<button type="button" class="btn secondary" data-close-modal="1">Close</button></div></div></div>';
}

document.addEventListener('input', e => {
  const el = e.target;
  if (!(el instanceof Element) || !S.payment) return;
  const field = el.getAttribute('data-pay-field');
  if (field) {
    S.payment[field] = el.value;
    if (field === 'recipient') updatePaymentSearch();
  }
});
document.addEventListener('change', e => {
  if (e.target instanceof Element && e.target.id === 'pay-accept-loss' && S.payment) {
    S.payment.acceptedLoss = e.target.checked;
    render();
  }
});
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const open = e.target.closest('[data-pay-open]');
  if (open) { openPayment(open.getAttribute('data-pay-open')); return; }
  const profile = e.target.closest('[data-user-profile]');
  if (profile) { openUserProfile(profile.getAttribute('data-user-profile')); return; }
  const match = e.target.closest('[data-pay-recipient]');
  if (match && S.payment) { S.payment.recipient = match.getAttribute('data-pay-recipient'); render(); return; }
  const b = e.target.closest('[data-pay]');
  if (!b || b.disabled || !S.payment) return;
  const action = b.getAttribute('data-pay');
  if (action === 'review') reviewPayment();
  else if (action === 'send') sendReviewedPayment();
  else if (action === 'check') checkPendingPayment();
  else if (action === 'back') { S.payment.stage = 'form'; S.payment.error = ''; render(); }
  else if (action === 'cancel' && S.payment.stage !== 'sending') { S.modal = null; S.payment = null; render(); }
});

async function copyText(text, closeModal = false) {
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); copied = true; }
  } catch {}
  if (!copied) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    document.body.appendChild(area);
    area.focus(); area.select();
    try { copied = document.execCommand('copy'); } catch {}
    area.remove();
  }
  document.getElementById('copy-toast')?.remove();
  const toast = document.createElement('div');
  toast.id = 'copy-toast';
  toast.setAttribute('role', 'status');
  toast.textContent = copied ? 'Copied' : 'Could not copy text';
  document.body.appendChild(toast);
  if (copied && closeModal) { S.modal = null; render(); }
  setTimeout(() => toast.remove(), 2000);
}
async function copyMessageText(h) {
  const m = S.messages.find(x => x.txHash === h);
  if (!m) return;
  await copyText(String(parsePollMessage(m) ? pollText(m) : m.text || ''), true);
}
function copyAddressHtml(address, full = false) {
  if (!address) return '';
  return '<span class="copy-address" role="button" tabindex="0" title="Copy address" aria-label="Copy address ' +
    esc(address) + '" data-copy-address="' + esc(address) + '">' +
    (full ? '<span>' : '') + esc(full ? address : shortAddr(address)) + (full ? '</span>' : '') +
    ic('copy') + '</span>';
}
function enhanceAddresses(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    if (!text.includes('…')) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest('[data-copy-address],a,script,style,textarea,input,select,option,svg')) continue;
    const re = /r[1-9A-HJ-NP-Za-km-z]{5}…[1-9A-HJ-NP-Za-km-z]{5}/g;
    let match, last = 0, html = '';
    while ((match = re.exec(text))) {
      const address = shownAddresses.get(match[0]);
      if (!address) continue;
      html += esc(text.slice(last, match.index)) + copyAddressHtml(address);
      last = match.index + match[0].length;
    }
    if (!html) continue;
    const t = document.createElement('template');
    t.innerHTML = html + esc(text.slice(last));
    node.replaceWith(t.content);
  }
}
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const el = e.target.closest('[data-copy-address]');
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  copyText(el.getAttribute('data-copy-address'));
}, true);
document.addEventListener('keydown', e => {
  if (!(e.target instanceof Element) || (e.key !== 'Enter' && e.key !== ' ')) return;
  const el = e.target.closest('[data-copy-address]');
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  copyText(el.getAttribute('data-copy-address'));
}, true);

function safeMessageUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return null;
  try {
    const u = new URL(value);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname ? u : null;
  } catch { return null; }
}

function messageTextHtml(text) {
  // Escape the whole message before turning recognized URLs into links.
  const escaped = esc(text);
  const decode = s => s.replace(/&(?:amp|lt|gt|quot|#39);/g, x =>
    ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }[x]));
  const re = /https?:\/\/(?:&amp;|[^\s<>&"'\x60])+/gi;
  let out = '', last = 0, m;
  while ((m = re.exec(escaped))) {
    const before = escaped[m.index - 1] || '';
    if (/[\w:/@.-]/.test(before)) continue;
    const prefix = escaped.slice(0, m.index);
    let tokenStart = prefix.length;
    while (tokenStart > 0 && !/\s/.test(prefix[tokenStart - 1])) tokenStart--;
    if (/^.*?(?:javascript|data|vbscript|file):/i.test(decode(prefix.slice(tokenStart)))) continue;
    let raw = decode(m[0]);
    while (raw) {
      const end = raw[raw.length - 1];
      const pairs = { ')': '(', ']': '[', '}': '{' };
      if (/[.,!?;:]/.test(end)) { raw = raw.slice(0, -1); continue; }
      if (pairs[end] && raw.split(end).length > raw.split(pairs[end]).length) { raw = raw.slice(0, -1); continue; }
      break;
    }
    const url = safeMessageUrl(raw);
    if (!url) continue;
    const shown = esc(raw);
    out += escaped.slice(last, m.index) + '<a class="message-link" href="' + esc(url.href) +
      '" target="_blank" rel="noopener noreferrer">' + shown + '</a>';
    last = m.index + shown.length;
  }
  return out + escaped.slice(last);
}

(() => {
  let press = null, suppressed = false;
  const close = () => document.getElementById('link-confirm')?.remove();
  document.addEventListener('pointerdown', e => {
    suppressed = false;
    const a = e.target instanceof Element && e.target.closest('a.message-link');
    press = a && e.pointerType !== 'mouse' ? { start: Date.now() } : null;
  }, true);
  document.addEventListener('pointerup', e => {
    if (press && Date.now() - press.start >= 550) suppressed = true;
    press = null;
  }, true);
  document.addEventListener('contextmenu', e => {
    if (e.target instanceof Element && e.target.closest('a.message-link')) suppressed = true;
  }, true);
  const intercept = e => {
    if (!(e.target instanceof Element)) return;
    const a = e.target.closest('a.message-link');
    const confirm = e.target.closest('#link-confirm [data-link-action]');
    if (!a && !confirm) {
      if (e.target.id === 'link-confirm') { e.preventDefault(); close(); }
      return;
    }
    e.stopPropagation();
    if (confirm?.getAttribute('data-link-action') === 'copy') {
      e.preventDefault();
      const url = safeMessageUrl(confirm.getAttribute('data-link-url'));
      if (url) copyText(url.href);
      return;
    }
    if (confirm?.getAttribute('data-link-action') === 'open') {
      const url = safeMessageUrl(confirm.getAttribute('href'));
      if (!url) e.preventDefault();
      setTimeout(close, 0);
      return;
    }
    e.preventDefault();
    if (confirm) { close(); return; }
    if (e.type === 'auxclick' && e.button !== 1) return;
    const blocked = e.type === 'click' && suppressed && e.detail !== 0;
    suppressed = false;
    if (blocked) return;
    const url = safeMessageUrl(a.getAttribute('href'));
    if (!url) return;
    close();
    const dialog = document.createElement('div');
    dialog.id = 'link-confirm';
    dialog.className = 'modal-bg';
    dialog.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="link-confirm-title">' +
      '<h3 id="link-confirm-title">External link</h3>' +
      '<p style="margin-top:12px;font-size:14px;line-height:1.5">You are leaving Orbit Chat for an external site. Check the address before you continue.</p>' +
      '<p class="link-domain"><strong>' + esc(url.host) + '</strong></p>' +
      '<p class="link-full-url">' + esc(url.href) + '</p>' +
      '<button type="button" class="btn secondary" style="margin-top:12px" data-link-action="copy" data-link-url="' + esc(url.href) + '">Copy link</button>' +
      '<div class="pay-buttons"><button type="button" class="btn secondary" data-link-action="cancel">Cancel</button>' +
      '<a class="btn" data-link-action="open" href="' + esc(url.href) + '" target="_blank" rel="noopener noreferrer">Open</a></div></div>';
    document.body.appendChild(dialog);
    dialog.querySelector('[data-link-action="cancel"]').focus({ preventScroll: true });
  };
  document.addEventListener('click', intercept, true);
  document.addEventListener('auxclick', intercept, true);
  document.addEventListener('touchend', e => {
    if (suppressed || (press && Date.now() - press.start >= 550)) {
      if (e.cancelable) e.preventDefault();
    }
  }, { capture: true, passive: false });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
})();

function renderMessageMenu() {
  const m = S.messages.find(x => x.txHash === S.messageMenu);
  if (!m) return '';
  return '<div class="modal-bg" data-close-modal="1"><div class="modal"><h3>Message</h3><div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">' +
    messageMenuItems(m.txHash) +
    (!m.out ? '<button type="button" class="btn secondary" data-user-profile="' + esc(m.from) + '">View profile</button>' : '') +
    '<button type="button" class="btn secondary" data-close-modal="1">Cancel</button></div></div></div>';
}
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const b = e.target.closest('[data-copy-message]');
  if (b) copyMessageText(b.getAttribute('data-copy-message'));
  const linkCopy = e.target.closest('[data-copy-link]');
  if (linkCopy) {
    const url = safeMessageUrl(linkCopy.getAttribute('data-copy-link'));
    if (url) copyText(url.href, true);
  }
});


function replySnippet(text) {
  const poll = parsePollMessage({ isGroup: true, text });
  if (poll) text = pollText({ isGroup: true, text });
  const title = keyRequestTitle(text);
  if (title) return Array.from(title).slice(0, 80).join('');
  return Array.from(String(text || '').split(/\r?\n/)[0]).slice(0, 80).join('');
}
function currentReply() {
  const r = S.reply;
  if (!r) return null;
  if ((S.screen === 'group' && r.isGroup && S.activeGroup === r.chat) ||
      (S.screen === 'chat' && !r.isGroup && S.activePeer === r.chat)) return r;
  return null;
}
function messageMenuItems(h) {
  const m = S.messages.find(x => x.txHash === h);
  let links = [];
  if (m && !m.unavailable && !(m.isGroup && parsePollMessage(m)) && !parseGroupControl(m.text)) {
    const t = document.createElement('template');
    t.innerHTML = messageTextHtml(m.text);
    links = [...t.content.querySelectorAll('a.message-link')].map(a => a.getAttribute('href'));
  }
  const selected = messageMenuLink?.message === h ? messageMenuLink.url : links[0];
  return '<button type="button" class="btn secondary" data-copy-message="' + esc(h) + '">Copy text</button>' +
    (links.length && selected ? '<button type="button" class="btn secondary" data-copy-link="' + esc(selected) + '">Copy link</button>' : '') +
    '<button type="button" class="btn secondary" data-reply-message="' + esc(h) + '">Reply</button>' + pinMenuItem(m);
}

function canPinMessages(grp) {
  return canCreatePoll(grp);
}
function pinnable(grp, m) {
  return !!grp && !!m && m.isGroup && m.peerAddr === grp.addr && !m.unavailable && !m.payment &&
    !parsePinMessage(m) && !isPollControl(m) && !parseGroupControl(m.text);
}
function pinMenuItem(m) {
  if (S.screen !== 'group' || !m) return '';
  const grp = S.groups[S.activeGroup];
  if (!canPinMessages(grp) || !pinnable(grp, m)) return '';
  const pinned = computePins(grp, S.messages).some(x => x.txHash === m.txHash);
  return '<button type="button" class="btn secondary" data-pin-message="' + esc(m.txHash) + '" data-pin-action="' + (pinned ? 'unpin' : 'pin') + '"' +
    (S.sending ? ' disabled' : '') + '>' + (pinned ? 'Unpin' : 'Pin') + '</button>';
}
function visiblePins(grp) {
  return computePins(grp, S.messages).filter(m => !S.hiddenUsers[m.from] && !isGroupBanned(grp, m.from));
}
function pinnedBanner(grp) {
  if (!grp) return '';
  const pins = visiblePins(grp);
  if (!pins.length) return '<div data-live="pinned-messages" class="pinned-banner"></div>';
  const saved = S.pinCycle?.[grp.addr] || 0;
  const index = saved % pins.length;
  const m = pins[index];
  return '<div data-live="pinned-messages" class="pinned-banner"><button type="button" class="pinned-open" data-jump-message="' + esc(m.txHash) + '">' +
    '<span aria-hidden="true">📌</span><span class="pinned-text"><b>Pinned message' + (pins.length > 1 ? ' ' + (index + 1) + ' of ' + pins.length : '') + '</b>' +
    '<span>' + esc(m.out ? 'You' : peerName(m.from)) + ': ' + esc(replySnippet(m.text)) + '</span></span></button>' +
    (pins.length > 1 ? '<button type="button" class="pinned-next" data-next-pin="' + esc(grp.addr) + '" aria-label="Next pinned message">Next ›</button>' : '') +
    '</div>';
}
document.addEventListener('click', async e => {
  if (!(e.target instanceof Element)) return;
  const next = e.target.closest('[data-next-pin]');
  if (next) {
    const grp = S.groups[next.getAttribute('data-next-pin')];
    if (!grp) return;
    const count = visiblePins(grp).length;
    if (!count) return;
    S.pinCycle = { ...(S.pinCycle || {}), [grp.addr]: ((S.pinCycle?.[grp.addr] || 0) + 1) % count };
    render(true);
    return;
  }
  const b = e.target.closest('[data-pin-message]');
  if (!b || b.disabled) return;
  const grp = S.screen === 'group' ? S.groups[S.activeGroup] : null;
  const h = b.getAttribute('data-pin-message');
  const action = b.getAttribute('data-pin-action');
  if (!grp || !S.wallet) return;
  S.modal = null;
  if (!canPinMessages(grp)) {
    setStatus('Only current group admins and moderators can pin or unpin messages.', true);
    render();
    return;
  }
  if (S.sending) { setStatus('Wait for the current message to finish sending.', true); render(); return; }
  const w = S.wallet;
  S.sending = true;
  render();
  try {
    await refreshGroupState(grp);
    if (S.wallet !== w) return;
    if (!canPinMessages(grp)) throw new Error('Only current group admins and moderators can pin or unpin messages.');
    const m = S.messages.find(x => x.txHash === h && x.isGroup && x.peerAddr === grp.addr);
    if (!pinnable(grp, m)) throw new Error('This message cannot be pinned.');
    const pinned = computePins(grp, S.messages).some(x => x.txHash === h);
    if (action === 'pin' && pinned) return;
    if (action === 'unpin' && !pinned) return;
    await postPollMessage(grp, { _oc: action === 'unpin' ? 'unpin' : 'pin', h });
    if (S.wallet !== w) return;
    S.pinCycle = { ...(S.pinCycle || {}), [grp.addr]: 0 };
    setStatus(action === 'unpin' ? 'Message unpinned ✓' : 'Message pinned ✓');
  } catch (err) {
    if (S.wallet === w) setStatus(String(err.message || err), true);
  } finally {
    S.sending = false;
    if (S.wallet === w) render(true);
  }
});
function replyBar() {
  const r = currentReply();
  if (!r) return '';
  return '<div class="reply-bar" data-live="reply-bar"><div class="reply-quote"><b>Replying to ' + esc(r.a) +
    '</b><span>' + esc(r.s) + '</span></div><button type="button" id="btn-cancel-reply" aria-label="Cancel reply">✕</button></div>';
}
function quoteHtml(m) {
  if (!m.reply || !m.reply.h) return '';
  const original = S.messages.find(x => x.txHash === m.reply.h && x.peerAddr === m.peerAddr && !!x.isGroup === !!m.isGroup);
  if (original && (S.hiddenUsers[original.from] || (m.isGroup && isGroupBanned(S.groups[m.peerAddr], original.from) && !S.replyShowHidden))) {
    return '<div class="reply-quote"><span>Original message is hidden</span></div>';
  }
  return '<button type="button" class="reply-quote" data-jump-message="' + esc(m.reply.h) + '"><b>' +
    esc(original ? (original.out ? 'You' : peerName(original.from)) : (m.reply.a || 'Message')) +
    '</b><span>' + esc(original ? replySnippet(original.text) : (keyRequestTitle(m.reply.s) || m.reply.s)) + '</span></button>';
}
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const reply = e.target.closest('[data-reply-message]');
  if (reply) {
    const m = S.messages.find(x => x.txHash === reply.getAttribute('data-reply-message'));
    if (!m) return;
    S.reply = {
      h: m.txHash, s: replySnippet(m.unavailable ? 'Encrypted message' : m.text),
      a: m.out ? 'You' : peerName(m.from),
      chat: m.peerAddr, isGroup: !!m.isGroup,
    };
    S.modal = null;
    render();
    document.getElementById('inp-msg')?.focus();
    return;
  }
  if (e.target.closest('#btn-cancel-reply')) {
    S.reply = null; render(); return;
  }
  const jump = e.target.closest('[data-jump-message]');
  if (jump) {
    const h = jump.getAttribute('data-jump-message');
    const el = document.querySelector('#msg-list [data-message="' + CSS.escape(h) + '"]');
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('reply-highlight');
    void el.offsetWidth;
    el.classList.add('reply-highlight');
    setTimeout(() => el.classList.remove('reply-highlight'), 1800);
  }
});

function renderModal() {
  if (S.modal === 'payment') return renderPayment();
  if (S.modal === 'user-profile') return renderUserProfile();
  if (S.modal === 'message-menu') return renderMessageMenu();
  if (!S.modal) return '';
  if (S.modal === 'group-action') return renderGroupAction();
  if (S.modal === 'group-avatar') return renderGroupAvatarPicker();
  if (S.modal === 'create-group') {
    return '<div class="modal-bg" data-close-modal="1"><div class="modal"><h3>Create Group</h3>' +
      '<p class="small muted" style="margin:8px 0">Each group is its own Xahau account, permanently blackholed right after creation so nobody controls it.</p>' +
      '<input class="input" id="cg-name" maxlength="32" placeholder="Group name (max 32 chars)" autocomplete="off">' +
      '<input class="input" id="cg-desc" maxlength="80" placeholder="Short description (optional)" style="margin-top:8px" autocomplete="off">' +
      '<label class="toggle" style="margin:12px 0 4px"><span>Public group (in catalog)</span><input type="checkbox" id="cg-public"></label>' +
      '<p class="small warn-text" style="margin-bottom:8px">Public groups publish their encryption key in the catalog: anyone can read and join. Private groups are encrypted and invite/link only.</p>' +
      '<p class="small muted" style="margin-bottom:10px">Cost: ~1.0002 XAH permanently locked as the group account reserve + small transaction fees (~0.001–0.004 XAH).</p>' +
      '<div style="display:flex;gap:8px"><button type="button" class="btn secondary" data-close-modal="1">Cancel</button>' +
      '<button type="button" class="btn" id="btn-do-create-group" ' + (S.creatingGroup ? 'disabled' : '') + '>' + (S.creatingGroup ? 'Creating…' : 'Create group') + '</button></div></div></div>';
  }
  if (S.modal === 'join-group') {
    const tab = S.joinTab || 'catalog';
    let inner = '';
    if (tab === 'catalog') {
      inner = '<p class="small warn-text" style="margin-bottom:8px">Public groups are readable by anyone. Their encryption key is public.</p>' +
        (S.catalogLoading ? '<div class="center small muted" style="padding:14px"><span class="loading"><i class="spinner"></i>Loading public groups…</span></div>' :
         S.catalogError ? '<div class="banner err">' + esc(S.catalogError) + '</div>' :
         (S.catalog.filter(g => !S.groups[g.addr]?.closed).map(g => {
           const joined = !groupUnavailable(S.groups[g.addr]);
           return '<div class="card" style="margin-bottom:8px"><div class="line">' + groupAvatarHtml(g.addr, g.av) + '<span class="name">' + esc(g.name) + '</span><span class="g-tag">Public</span></div>' +
             '<div class="small muted" style="margin:4px 0">' + esc(g.desc || shortAddr(g.addr)) + '</div>' +
             '<button type="button" class="btn ' + (joined ? 'secondary' : '') + '" style="min-height:34px;padding:6px;font-size:12px" data-join-cat="' + esc(g.addr) + '">' + (joined ? 'Open group' : 'Join public group') + '</button></div>';
         }).join('') || '<p class="small muted center">No public groups found.</p>')) +
        '<button type="button" class="btn secondary" id="btn-refresh-cat" style="min-height:36px;font-size:12px;margin-top:4px">Refresh catalog</button>';
    } else if (tab === 'link') {
      inner = '<p class="small muted" style="margin-bottom:8px">Paste an Orbit Chat group invite link (contains the group address and key in its # fragment).</p>' +
        '<input class="input" id="jg-link" placeholder="https://…#g=r…&k=…" autocomplete="off">' +
        '<button type="button" class="btn" id="btn-do-join-link" style="margin-top:10px">Join group</button>';
    } else {
      inner = '<p class="small muted" style="margin-bottom:8px">Send a join request (OP=JOIN) to a private group account. The admin can approve you with an encrypted invite.</p>' +
        '<input class="input" id="jr-addr" placeholder="Group Xahau address (r…)" autocomplete="off">' +
        '<input class="input" id="jr-admin" placeholder="Admin address (optional, to encrypt your note)" style="margin-top:8px" autocomplete="off">' +
        '<input class="input" id="jr-note" maxlength="120" placeholder="Optional note to admin" style="margin-top:8px" autocomplete="off">' +
        '<button type="button" class="btn" id="btn-do-join-req" style="margin-top:10px">Send join request (~0.00024 XAH)</button>';
    }
    return '<div class="modal-bg" data-close-modal="1"><div class="modal"><h3>Groups &amp; Join</h3>' +
      '<div class="tabs">' +
      [['catalog', 'Public catalog'], ['link', 'Invite link'], ['request', 'Join request']]
        .map(([id, lbl]) => '<button type="button" data-jtab="' + id + '" class="' + (tab === id ? 'active' : '') + '">' + lbl + '</button>').join('') +
      '</div>' + inner +
      '<button type="button" class="btn secondary" data-close-modal="1" style="margin-top:10px">Close</button></div></div>';
  }
  if (S.modal === 'group-info') {
    const grp = S.groups[S.activeGroup];
    if (!grp) return '';
    const isAdmin = groupRole(grp, S.wallet.address) === 'admin';
    const link = makeInviteLink(grp);
    const hiddenList = Object.keys(S.hiddenUsers);
    return '<div class="modal-bg" data-close-modal="1"><div class="modal"><div class="line" style="gap:10px">' + groupAvatarHtml(grp.addr, grp.av) + '<h3>' + esc(grp.name) + '</h3></div>' +
      '<div style="margin-top:8px">' + (isAdmin && !grp.closed ? '<button type="button" class="btn secondary" id="btn-group-avatar" ' + (S.groupBusy ? 'disabled' : '') + '>Change group avatar</button>' : '') +
      '<p class="small muted" id="group-avatar-help" style="margin:5px 0">' + GROUP_AVATAR_HELP + '</p></div>' +
      '<div data-live="invite-outbox">' + inviteOutboxHtml(grp) + '</div>' +
      '<div data-live="group-info-error">' + (S.errorMsg ? '<div class="banner err" style="margin-top:8px">' + esc(S.errorMsg) + '</div>' : '') + '</div>' +
      (grp.desc ? '<p class="small muted" style="margin:4px 0 8px">' + esc(grp.desc) + '</p>' : '') +
      '<div class="card"><div class="row"><span class="k">Type</span><span class="mono">' + (grp.isPublic ? 'Public (open)' : 'Private (encrypted)') + '</span></div>' +
      '<div class="row"><span class="k">Key epoch</span><span class="mono">#' + (grp.epoch || 1) + '</span></div>' +
      '<div class="row"><span class="k">Group account</span><span class="mono">' + esc(shortAddr(grp.addr)) + '</span></div></div>' +
      '<label class="toggle"><span>Mute unread badge</span><input type="checkbox" id="grp-mute" ' + (grp.muted ? 'checked' : '') + '></label>' +
      (link ? '<div class="card" style="margin-top:8px"><div class="small" style="font-weight:600">Invite link &amp; QR</div>' +
        qrSvg(link, 160) +
        '<p class="small warn-text" style="margin:6px 0">Warning: anyone with this link or QR code can join and read this group.</p>' +
        '<button type="button" class="btn secondary" id="btn-copy-glink" style="min-height:36px;font-size:12px">Copy invite link</button></div>' : '') +
      (mayInvite(grp, S.wallet.address) ? '<div class="card" style="margin-top:8px"><div class="small" style="font-weight:600;margin-bottom:6px">Invite member (1:1 encrypted)</div>' +
        '<input class="input" id="gi-addr" placeholder="Member Xahau address (r…)" autocomplete="off">' +
        '<button type="button" class="btn" id="btn-gi-send" style="margin-top:8px;min-height:38px;font-size:13px" ' + (S.groupBusy ? 'disabled' : '') + '>Send invite</button></div>' : '') +
      (mayApprove(grp, S.wallet.address) && (grp.requests || []).length ? '<div class="card" style="margin-top:8px"><div class="small" style="font-weight:600;margin-bottom:6px">Pending join requests (' + grp.requests.length + ')</div>' +
        grp.requests.map(r => '<div class="row"><div><div class="mono">' + esc(peerName(r.addr)) + '</div>' + (r.note ? '<div class="small muted">' + esc(r.note) + '</div>' : '') + '</div>' +
          '<div style="display:flex;gap:4px"><button type="button" class="hide-chat" data-approve-req="' + esc(r.addr) + '">Approve</button><button type="button" class="hide-chat" data-reject-req="' + esc(r.addr) + '">Reject</button></div></div>').join('') +
        '</div>' : '') +
      '<div class="card" id="group-members" style="margin-top:8px"><div class="small" style="font-weight:600;margin-bottom:4px">Members (' + displayedGroupMembers(grp).length + ')</div>' +
      (displayedGroupMembers(grp).map(m => memberRow(grp, m)).join('') || '<p class="small muted">Open public group</p>') +
      '<p class="small muted" id="roles-help" style="margin-top:8px">' + esc(ROLE_HELP) + '</p></div>' +
      (hiddenList.length ? '<div class="card" style="margin-top:8px"><div class="small" style="font-weight:600;margin-bottom:4px">Hidden users (this device)</div>' +
        hiddenList.map(u => '<div class="row"><span class="mono">' + esc(peerName(u)) + '</span><button type="button" class="hide-chat" data-unhide-user="' + esc(u) + '">Unhide</button></div>').join('') + '</div>' : '') +
      '<p class="small muted" style="margin:8px 0">Messages cannot be deleted from the ledger; hiding a user only hides their messages on this device.</p>' +
      groupModerationInfo(grp, isAdmin) +
      '<div style="display:flex;gap:8px;margin-top:10px"><button type="button" class="btn secondary" data-close-modal="1">Close</button>' +
      (!grp.isDefault ? '<button type="button" class="btn key" id="btn-leave-group">Leave group</button>' : '') + '</div></div></div>';
  }
  if (S.modal === 'delete-chat') {
    return '<div class="modal-bg"><div class="modal"><h3>Delete chat</h3>' +
      '<p class="small muted" style="margin:10px 0">Delete your chat with ' + esc(peerName(S.deletePeer)) + ' from Orbit Chat on all your devices after they sync. Messages stay on the ledger forever; this only hides the chat in Orbit Chat.</p>' +
      '<p class="small muted" style="margin:10px 0">A new message in either direction restores the chat with its full history.</p>' +
      '<p class="small" style="margin:10px 0">Cost: one transaction, currently about 0.0031 XAH, or 0.005 XAH if the fee estimate is unavailable. Network conditions can change the fee.</p>' +
      '<div style="display:flex;gap:8px"><button type="button" class="btn secondary" data-close-modal="1">Cancel</button>' +
      '<button type="button" class="btn key" id="btn-confirm-delete" ' + (S.deleting ? 'disabled' : '') + '>Delete chat</button></div></div></div>';
  }
  if (S.modal === 'logout-confirm') {
    const xaman = !!S.xamanMain;
    return '<div class="modal-bg"><div class="modal"><h3>Log out</h3>' +
      (IS_MAINNET
        ? (xaman
          ? '<p class="small" style="margin:10px 0">You can sign in again with Xaman and your chat password to restore your chat wallet from its encrypted copy on the ledger.</p>'
          : '<p class="small warn-text" style="margin:10px 0">This older wallet exists only on this device and has no encrypted copy on the ledger. If you log out, you lose access to it and its messages. Move any remaining funds first.</p>')
        : xaman
        ? '<p class="small" style="margin:10px 0">You can sign in again with Xaman + your chat password.</p>'
        : '<p class="small warn-text" style="margin:10px 0">Save your key first, or you lose access.</p>' +
          (S.logoutShowKey && S.wallet?.seed ? '<div class="card"><div class="muted small">Secret Key (sEd…)</div><div class="mono" style="margin-top:4px;word-break:break-all;color:var(--fg-ffd166)">' + esc(S.wallet.seed) + '</div></div>' : '<button type="button" class="btn secondary" id="btn-logout-show-key" style="margin-top:4px">Show key</button>')) +
      '<div style="display:flex;gap:8px;margin-top:12px"><button type="button" class="btn secondary" data-close-modal="1">Cancel</button>' +
      '<button type="button" class="btn key" id="btn-confirm-logout">Log out</button></div></div></div>';
  }
  if (!IS_MAINNET && S.modal === 'key') {
    return '<div class="modal-bg" data-close-modal="1"><div class="modal">' +
      '<h3>Your Wallet Key</h3>' +
      '<p class="small muted" style="margin:8px 0 12px">Your key never leaves this device. Save it now — if you lose it, your wallet and messages cannot be recovered.</p>' +
      '<div class="card"><div class="muted small">Address</div><div class="mono" style="margin:4px 0 10px;word-break:break-all">' + esc(S.wallet?.address || 'Not created yet') + '</div>' +
      '<div class="muted small">Secret Key (sEd…)</div><div class="mono" id="seed-val" style="margin-top:4px;word-break:break-all;color:var(--fg-ffd166)">' + esc(S.wallet?.seed || 'Create a wallet first') + '</div></div>' +
      (S.wallet ? '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn secondary" id="btn-copy-seed">' + ic('copy') + 'Copy key</button><button class="btn key" id="btn-dl-seed">' + ic('key') + 'Download .txt</button></div>' : '') +
      '<div style="display:flex;gap:8px;margin-top:10px"><button class="btn secondary" data-close-modal="1">Close</button>' +
      (S.wallet ? '<button class="btn secondary" id="btn-logout" style="color:var(--fg-ff8a8a);border-color:var(--border-5b2323)">Switch wallet</button>' : '') + '</div>' +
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
      '<p class="small muted" style="margin:8px 0 12px">Enter the recipient’s ' + NETWORK_NAME + ' wallet address.</p>' +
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
  const target = S.screen === 'chat' ? S.activePeer : S.screen === 'group' ? S.activeGroup : '';
  const activeGrp = S.screen === 'group' ? S.groups[S.activeGroup] : null;
  const moderation = activeGrp ? ':' + Number(isGroupBanned(activeGrp, S.wallet?.address)) + Number(groupUnavailable(activeGrp)) +
    ':' + JSON.stringify([activeGrp.av || null, activeGrp.name, activeGrp.epoch, activeGrp.removedEpoch || null, activeGrp.members?.length || 0]) +
    ':' + Number(canCreatePoll(activeGrp)) + (S.modal ? ':' + Number(activeGrp ? canPinMessages(activeGrp) : false) + Number(S.sending && (S.modal === 'message-menu' || S.modal === 'group-action')) : '') +
    (S.modal ? ':' + JSON.stringify([activeGrp.admins, activeGrp.mods, activeGrp.members, activeGrp.requests, activeGrp.banned, activeGrp.removedEpoch || null]) : '') : '';
  return (S.wallet?.address || '') + ':' + S.screen + ':' + target + ':' + (S.modal || '') + ':' + (S.modal === 'join-group' ? S.joinTab : '') + moderation;
}
function messageDraftKey(peer) {
  return (S.wallet?.address || '') + ':message:' + peer;
}
function draftKey(id) {
  if (id === 'inp-msg') return messageDraftKey(S.screen === 'group' ? S.activeGroup : S.activePeer);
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
  if (id === 'inp-msg') {
    mentionDrafts.delete(el?.dataset.draftKey || draftKey(id));
    closeMentionMenu();
  }
  drafts.delete(el?.dataset.draftKey || draftKey(id));
  if (el) el.value = '';
}

let groupFeedback = null;
let feedbackClick = null;
let groupToast = null;
let groupToastTimer = null;
const feedbackSelector = '#btn-group-avatar-save,[data-group-action],[data-remove-member],[data-approve-req],[data-reject-req],[data-retry-invite],[data-leave-successor],#btn-gi-send,#btn-leave-group,#btn-group-action-confirm';

document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const el = e.target.closest('button');
  if (!el || !el.matches(feedbackSelector)) return;
  if (groupFeedback || S.groupBusy) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  const attrs = [...el.attributes].filter(a => a.name.startsWith('data-'));
  const selector = el.id ? '#' + CSS.escape(el.id) :
    attrs.map(a => '[' + a.name + '="' + CSS.escape(a.value) + '"]').join('');
  feedbackClick = { selector };
  setTimeout(() => { feedbackClick = null; }, 0);
}, true);

function applyGroupFeedback() {
  let toast = document.getElementById('group-action-toast');
  if (groupToast) {
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'group-action-toast';
      document.body.appendChild(toast);
    }
    toast.className = 'banner ' + (groupToast.error ? 'err' : 'ok');
    toast.setAttribute('role', groupToast.error ? 'alert' : 'status');
    toast.textContent = groupToast.text;
  } else if (toast) toast.remove();

  if (!groupFeedback) return;
  const el = groupFeedback.selector && document.querySelector(groupFeedback.selector);
  if (!el) return;
  const row = el.closest('.row') || el.closest('#leave-successors') ||
    (el.id === 'btn-gi-send' || el.hasAttribute('data-retry-invite') ? el.closest('.card,.invite-retry') : null) ||
    el.parentElement;
  const buttons = new Set([el, ...(row ? row.querySelectorAll('button') : [])]);
  if (el.closest('#group-action-dialog')) {
    for (const b of el.closest('#group-action-dialog').querySelectorAll('button')) buttons.add(b);
  }
  for (const b of buttons) b.disabled = true;
  el.setAttribute('aria-busy', 'true');
  el.classList.add('action-progress');
  const text = groupFeedback.label;
  if (el.dataset.progress !== text || !el.querySelector('.action-spinner')) {
    const width = el.getBoundingClientRect().width;
    if (width) el.style.minWidth = width + 'px';
    el.innerHTML = '<span class="action-spinner" aria-hidden="true"></span><span>' + esc(text) + '</span>';
    el.dataset.progress = text;
  }
}

const MAX_TOPUP_XAH = 10000;

function parseTopupAmount(value) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!/^(?:[0-9]+(?:[.][0-9]{0,6})?|[.][0-9]{1,6})$/.test(text)) {
    if (/^(?:[0-9]*)[.][0-9]{7,}$/.test(text)) throw new Error('Use no more than 6 decimal places.');
    throw new Error('Enter a positive amount in XAH, with no more than 6 decimal places.');
  }
  const [whole, fraction = ''] = text.split('.');
  const drops = BigInt(whole || '0') * 1000000n + BigInt(fraction.padEnd(6, '0'));
  if (drops <= 0n) throw new Error('Enter an amount greater than 0 XAH.');
  if (drops > BigInt(MAX_TOPUP_XAH) * 1000000n) throw new Error('The maximum top-up is 10,000 XAH per payment.');
  return Number(drops);
}

const XAMAN_TOPUP_KEY = storageKey('orbit_chat_xaman_topup_v1');
let topupChecking = null, topupCreating = false;
let topupToastTimer = null;

function saveTopup() {
  if (S.xamanTopup) {
    const { known, ...rest } = S.xamanTopup;
    lsSet(XAMAN_TOPUP_KEY, JSON.stringify({ ...rest, known: [...known] }));
  } else lsDel(XAMAN_TOPUP_KEY);
}
function clearTopup() { S.xamanTopup = null; saveTopup(); }
function forgetTopup() { clearTopup(); S.xamanTopupChoice = null; }
function restoreTopup() {
  let t;
  try { t = JSON.parse(lsGet(XAMAN_TOPUP_KEY) || 'null'); } catch { t = null; }
  forgetTopup();
  if (t && S.xamanMain && S.wallet && t.chat === S.wallet.address && t.main === S.xamanMain) {
    S.xamanTopup = { ...t, known: new Set(t.known || []) };
    saveTopup();
  }
}
const topupActive = t => S.xamanTopup === t && S.wallet?.address === t.chat && S.xamanMain === t.main;

async function checkTopup() {
  const t = S.xamanTopup;
  if (!t || !topupActive(t) || topupChecking === t) return;
  topupChecking = t;
  try {
    let result = null, missing = false, status = '', payment = null;
    if (!t.txid) {
      try { result = await readXamanPayload(t.uuid); }
      catch (err) { missing = err.status === 404; }
    }
    if (!topupActive(t)) return;
    const meta = result?.meta || {};
    const txid = t.txid || result?.response?.txid;
    if (txid) {
      if (t.txid !== txid) { t.txid = txid; saveTopup(); }
      const tx = await rpc('tx', { transaction: txid });
      if (tx.validated) {
        payment = ledgerPayment({ tx: tx.tx || tx.tx_json || tx, hash: tx.hash || txid, meta: tx.meta, validated: true });
        status = payment && payment.from === t.main && payment.to === t.chat && payment.drops === t.drops ? 'success' : 'failed';
      } else if (tx.error === 'txnNotFound' && Date.now() - t.createdAt > 30 * 60 * 1000) status = 'expired';
    } else {
      const r = await rpc('account_tx', {
        account: t.chat, ledger_index_min: -1, ledger_index_max: -1, limit: 20, forward: false,
      }).catch(() => ({}));
      for (const entry of r.transactions || []) {
        const p = entry.validated === true && ledgerPayment(entry);
        if (p && p.from === t.main && p.to === t.chat && p.drops === t.drops && !t.known.has(p.txHash) &&
            (p.date + RIPPLE_EPOCH) * 1000 >= t.createdAt - 120000) {
          payment = p;
          break;
        }
      }
      if (meta.cancelled || (meta.resolved && !meta.signed)) status = 'rejected';
      else if (payment) status = 'success';
      else if ((meta.expired && !meta.signed) || missing) status = 'expired';
    }
    if (!status || !topupActive(t)) return;
    const ai = await rpc('account_info', { account: t.chat, ledger_index: 'validated' }).catch(() => null);
    if (!topupActive(t)) return;
    if (ai?.account_data) {
      S.activated = true;
      S.balanceDrops = Number(ai.account_data.Balance || 0);
    }
    forgetTopup();
    const cache = S.historyCache;
    if (status === 'success' && cache && !(cache.payments || []).some(p => p.txHash === payment.txHash))
      cache.payments = [...(cache.payments || []), payment];
    document.getElementById('copy-toast')?.remove();
    clearTimeout(topupToastTimer);
    const toast = document.createElement('div');
    toast.id = 'copy-toast';
    toast.setAttribute('role', 'status');
    toast.style.width = 'max-content';
    toast.style.maxWidth = '90%';
    toast.textContent = status === 'success' ? 'Top-up of ' + xah(payment.drops) + ' XAH received ✓' :
      status === 'rejected' ? 'Top-up rejected in Xaman.' :
      status === 'expired' ? 'Top-up request expired.' : 'Top-up failed on Xahau. You can try again.';
    document.body.appendChild(toast);
    topupToastTimer = setTimeout(() => toast.remove(), 5000);
    render(true);
    if (status === 'success' || !ai) requestLiveSync(false);
  } catch (err) {
    console.warn('Could not check top-up status', err);
  } finally {
    if (topupChecking === t) topupChecking = null;
  }
}
setInterval(checkTopup, 3000);
for (const event of ['focus', 'pageshow', 'online', 'visibilitychange']) window.addEventListener(event, checkTopup);

function xamanTopupHtml(label) {
  return '<div data-live="xaman-topup">' + xamanTopupContent(label) + '</div>';
}
function xamanTopupContent(label) {
  const ready = S.xamanTopup && S.xamanTopup.chat === S.wallet?.address ? S.xamanTopup : null;
  if (ready) return '<a class="btn xaman" id="xaman-topup-link" style="margin-top:14px;text-decoration:none" target="_blank" rel="noopener" href="' + esc(ready.url) + '">Confirm ' + esc(xah(ready.drops || 1500000)) + ' XAH top-up in Xaman</a>' +
    '<div class="hint">Payment from your main wallet on ' + NETWORK_NAME + '.</div>' +
    (S.activated && S.screen !== 'activate' ? '<button type="button" class="btn secondary" id="btn-xaman-topup-change" style="margin-top:8px">Change top-up amount</button>' : '');
  if (S.activated && S.screen !== 'activate' && S.xamanTopupChoice?.chat === S.wallet?.address) {
    const choice = S.xamanTopupChoice;
    return '<div id="xaman-topup-choice" style="margin-top:14px">' +
      '<label class="label-field" for="pay-xaman-topup">Top-up amount (XAH)</label>' +
      '<div style="display:flex;gap:8px;margin:8px 0">' +
      [1, 5, 10].map(n => '<button type="button" class="btn secondary" data-xaman-topup-amount="' + n + '" style="flex:1">' + n + ' XAH</button>').join('') +
      '</div>' +
      '<input class="input" id="pay-xaman-topup" type="text" inputmode="decimal" autocomplete="off" placeholder="Custom amount in XAH" value="' + esc(choice.amount) + '">' +
      '<div class="hint">Up to 10,000 XAH, with no more than 6 decimal places.</div>' +
      '<div id="xaman-topup-error" class="small warn-text" role="alert">' + esc(choice.error || '') + '</div>' +
      '<button type="button" class="btn xaman" data-xaman-topup="1" style="margin-top:8px">' + ic('wallet') + 'Continue to Xaman</button>' +
      '<button type="button" class="btn secondary" id="btn-xaman-topup-cancel" style="margin-top:8px">Cancel</button></div>';
  }
  return '<button type="button" class="btn xaman" data-xaman-topup="1" style="margin-top:14px">' + ic('wallet') + esc(label) + '</button>';
}

function xamanLink(payload) {
  return payload.next?.always || ('https://xaman.app/sign/' + payload.uuid);
}

function requireXamanAuth(main) {
  const jwt = savedJwt();
  if (!jwt || (main && jwt.account !== main)) {
    throw new Error('Sign in with Xaman again using the linked main wallet.');
  }
  return jwt;
}

let pointerPublishing = null;
async function ensurePointer(w) {
  const main = S.xamanMain;
  if (!main || !w || S.sending || S.registering || pointerPublishing === w || w.xamanPointerDone) return;
  pointerPublishing = w;
  try {
    if (!(await hasPointer(w.address, main))) {
      if (S.wallet !== w || S.sending || S.registering) return;
      await publishPointer(w, main);
    }
    w.xamanPointerDone = true;
  } catch (err) {
    console.warn('Could not publish chat wallet link', err);
  } finally {
    if (pointerPublishing === w) pointerPublishing = null;
  }
}

document.addEventListener('click', async e => {
  if (!(e.target instanceof Element)) return;
  if (S.wallet && S.xamanMain) {
    const quick = e.target.closest('[data-xaman-topup-amount]');
    if (quick && S.xamanTopupChoice?.chat === S.wallet.address) {
      S.xamanTopupChoice.amount = quick.getAttribute('data-xaman-topup-amount');
      S.xamanTopupChoice.error = '';
      const input = document.getElementById('pay-xaman-topup');
      const error = document.getElementById('xaman-topup-error');
      if (input) input.value = S.xamanTopupChoice.amount;
      if (error) error.textContent = '';
      return;
    }
    if (e.target.closest('#btn-xaman-topup-change')) {
      S.xamanTopupChoice = { chat: S.wallet.address, amount: xah(S.xamanTopup?.drops || 1000000), error: '' };
      clearTopup();
      render();
      return;
    }
    if (e.target.closest('#btn-xaman-topup-cancel')) {
      S.xamanTopupChoice = null;
      render();
      return;
    }
  }
  const b = e.target.closest('[data-xaman-topup]');
  if (b && S.wallet && S.xamanMain && !b.disabled) {
    const w = S.wallet;
    const activated = !!S.activated && S.screen !== 'activate';
    let drops = 1500000;
    if (activated) {
      if (S.xamanTopupChoice?.chat !== w.address) {
        S.xamanTopupChoice = { chat: w.address, amount: '1', error: '' };
        S.errorMsg = '';
        render();
        return;
      }
      const amount = document.getElementById('pay-xaman-topup')?.value ?? S.xamanTopupChoice.amount;
      S.xamanTopupChoice.amount = amount;
      try {
        drops = parseTopupAmount(amount);
        S.xamanTopupChoice.error = '';
        const error = document.getElementById('xaman-topup-error');
        if (error) error.textContent = '';
      } catch (err) {
        S.xamanTopupChoice.error = err.message;
        const error = document.getElementById('xaman-topup-error');
        if (error) error.textContent = err.message;
        return;
      }
    }
    if (topupCreating) return;
    topupCreating = true;
    b.disabled = true;
    const main = S.xamanMain;
    const known = new Set((S.historyCache?.payments || []).filter(isOwnTopup).map(p => p.txHash));
    try {
      requireXamanAuth(main);
      const createdAt = Date.now();
      const payload = await createXamanPayload({
        TransactionType: 'Payment', Destination: w.address, Amount: String(drops), NetworkID: NETWORK_ID,
      }, 'Top up your Orbit Chat wallet with ' + xah(drops) + ' XAH on ' + NETWORK_NAME, main);
      if (S.wallet !== w || S.xamanMain !== main) return;
      S.xamanTopup = { chat: w.address, main, uuid: payload.uuid, url: xamanLink(payload), drops, known, createdAt };
      S.xamanTopupChoice = null;
      saveTopup();
      render();
    } catch (err) { setStatus(err.message || String(err), true); }
    finally { topupCreating = false; b.disabled = false; }
  }
  if (e.target.closest('#btn-xaman-reconnect')) {
    try { await startXamanSignIn(); } catch (err) { setStatus(err.message || String(err), true); }
  }
});

async function requestPendingBinding() {
  const wallet = S.xamanPendingWallet;
  const main = S.xamanPendingMain;
  const blob = S.xamanPendingBlob;
  if (!wallet) throw new Error('Create the chat wallet first.');
  requireXamanAuth(main);
  const payload = await createXamanPayload(bindingTxJson(wallet.address, blob), 'Bind this Orbit Chat wallet to your main address', main);
  if (S.xamanPendingWallet !== wallet || S.xamanPendingMain !== main || S.screen !== 'xaman-create') return;
  S.xamanSignUrl = xamanLink(payload);
  savePendingBinding({ main, chat: wallet.address, blob, url: S.xamanSignUrl });
  S.errorMsg = '';
  S.statusMsg = 'Open Xaman and sign the binding transaction.';
  render();
}

const withdrawalsInFlight = new Set();

function withdrawalFeedbackHtml() {
  const f = S.withdrawalFeedback;
  if (!f || f.chat !== S.wallet?.address) return '';
  if (f.error) return '<div id="withdraw-feedback" class="banner err" role="alert" style="margin-top:8px">' + esc(f.error) + '</div>';
  return '<div id="withdraw-feedback" class="banner ok" role="status" style="margin-top:8px">' +
    '<div>✅ Sent ' + esc(xah(f.drops)) + ' XAH to your main wallet</div>' +
    '<div class="small">Chat wallet balance: ' + esc(fmtXah(f.balanceDrops)) + ' XAH · ' +
    '<a href="' + esc(explorerUrl('tx', f.hash)) + '" target="_blank" rel="noopener noreferrer">View transaction</a></div></div>';
}

function xamanWalletHtml() {
  const main = S.xamanMain;
  const closeNote = S.deletableAccounts === false
    ? '<p class="small warn-text" style="margin-top:8px">Close chat wallet: not available on this network yet.</p>'
    : '<button type="button" class="btn secondary" id="btn-close-chat" style="margin-top:8px">Close chat wallet</button>';
  return '<div class="card" style="margin-top:12px">' +
    '<div class="row"><span class="k">Main address</span><span class="mono" style="font-size:10.5px">' + esc(shortAddr(main)) + '</span></div>' +
    '<div class="row"><span class="k">Chat wallet</span><span class="mono" style="font-size:10.5px">' + esc(shortAddr(S.wallet.address)) + '</span></div>' +
    '<div class="row"><span class="k">Identity</span><span>verified via Xaman</span></div>' +
    xamanTopupHtml('Top up') +
    (withdrawalsInFlight.has(S.wallet.address)
      ? '<button type="button" class="btn secondary" id="btn-withdraw-main" style="margin-top:8px" disabled aria-busy="true"><span class="action-spinner" aria-hidden="true"></span> Sending…</button>'
      : '<button type="button" class="btn secondary" id="btn-withdraw-main" style="margin-top:8px">Withdraw to main wallet</button>') +
    withdrawalFeedbackHtml() +
    closeNote +
    '<button type="button" class="btn secondary" id="btn-revoke-binding" style="margin-top:8px">Revoke chat wallet binding</button>' +
    (S.xamanRevoke?.main === main ? '<a class="btn xaman" style="margin-top:8px;text-decoration:none" href="' + esc(S.xamanRevoke.url) + '" target="_blank" rel="noopener">Sign revocation in Xaman</a>' : '') +
    (!savedJwt() || savedJwt().account !== main ? '<button type="button" class="btn xaman" id="btn-xaman-reconnect" style="margin-top:8px">Sign in with Xaman again</button>' : '') +
    '</div>';
}

const XAMAN_PENDING_KEY = storageKey('orbit_chat_xaman_pending_v1');
let bindingWatch = null;
let bindingCheckImmediate = null;

function readPendingBinding() {
  try {
    const p = JSON.parse(lsGet(XAMAN_PENDING_KEY) || 'null');
    return p && p.main && p.chat && p.blob ? p : null;
  } catch { return null; }
}
function savePendingBinding(record) {
  localStorage.setItem(XAMAN_PENDING_KEY, JSON.stringify(record));
}
function stopBindingWatch() {
  if (bindingWatch) clearInterval(bindingWatch);
  bindingWatch = null;
  bindingCheckImmediate = null;
}
function clearPendingBinding() {
  stopBindingWatch();
  lsDel(XAMAN_PENDING_KEY);
  S.xamanPendingWallet = null;
  S.xamanPendingBlob = null;
  S.xamanSignUrl = null;
}
function pendingMatches(latest, main, wallet) {
  return !!wallet && latest?.op === 'bind' && latest.main === main &&
    latest.chat === wallet.address && latest.blob === S.xamanPendingBlob;
}
function watchPendingBinding(main, wallet) {
  stopBindingWatch();
  let busy = false;
  bindingCheckImmediate = async () => {
    if (S.screen !== 'xaman-create' || S.xamanPendingWallet !== wallet || S.xamanPendingMain !== main) return;
    if (busy) return;
    busy = true;
    try {
      const latest = await latestBinding(main);
      if (pendingMatches(latest, main, wallet) && S.screen === 'xaman-create' &&
          S.xamanPendingWallet === wallet && S.xamanPendingMain === main) {
        stopBindingWatch();
        await finishBinding(wallet, main);
      }
    } catch (err) { console.warn('Could not check binding', err); }
    finally { busy = false; }
  };
  bindingWatch = setInterval(() => { if (bindingCheckImmediate) bindingCheckImmediate(); }, 4000);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && bindingCheckImmediate) bindingCheckImmediate();
});
async function finishBinding(wallet, main) {
  if (S.xamanFinishing) return;
  S.xamanFinishing = true;
  try {
    const latest = await latestBinding(main);
    if (!pendingMatches(latest, main, wallet)) throw new Error('The latest validated binding does not match this chat wallet.');
    clearPendingBinding();
    clearDraft('xaman-pass');
    clearDraft('xaman-pass2');
    forgetBindings(main);
    S.errorMsg = '';
    S.statusMsg = '';
    S.xamanPendingMain = null;
    await initWallet(wallet, main);
  } finally { S.xamanFinishing = false; }
}

async function resumePendingBinding() {
  const p = readPendingBinding();
  if (!p) return false;
  const jwt = savedJwt();
  if (!jwt || jwt.account !== p.main) return false;
  S.xamanPendingMain = p.main;
  S.xamanPendingBlob = p.blob;
  S.xamanPendingWallet = null;
  S.xamanSignUrl = p.url || null;
  S.screen = 'xaman-create';
  try {
    const latest = await latestBinding(p.main);
    if (latest?.op === 'bind' && latest.chat === p.chat && latest.blob === p.blob) {
      S.screen = 'xaman-restore';
    } else {
      S.statusMsg = p.url ? 'Open Xaman and sign the binding transaction.' : '';
      // Watch the ledger even though the decrypted wallet is held only in memory.
      stopBindingWatch();
      bindingCheckImmediate = async () => {
        if (S.screen !== 'xaman-create' || S.xamanPendingMain !== p.main || S.xamanPendingWallet) return;
        const current = await latestBinding(p.main);
        if (current?.op === 'bind' && current.chat === p.chat && current.blob === p.blob &&
            S.screen === 'xaman-create' && !S.xamanPendingWallet) {
          stopBindingWatch();
          S.statusMsg = 'Binding confirmed. Enter your password to open Orbit Chat.';
          S.screen = 'xaman-restore';
          render();
        }
      };
      bindingWatch = setInterval(() => { if (bindingCheckImmediate) bindingCheckImmediate().catch(console.warn); }, 4000);
    }
  } catch (err) { console.warn('Could not resume binding', err); }
  render();
  return true;
}

function xamanSetupHtml(banner) {
  const main = S.xamanPendingMain || '';
  if (S.screen === 'xaman-restore') {
    return '<div class="content"><div class="brand">Orbit Chat</div><div class="sub">' + NETWORK_NAME + ' · Sign in with Xaman</div>' + banner +
      '<div class="card"><div class="row"><span class="k">Main address</span><span class="mono">' + esc(shortAddr(main)) + '</span></div></div>' +
      '<label class="label-field" for="xaman-pass">Chat wallet password</label>' +
      '<input class="input" id="xaman-pass" type="password" autocomplete="off">' +
      '<button class="btn" id="btn-xaman-unlock" style="margin-top:10px">Unlock chat wallet</button>' +
      '<button class="btn secondary" id="btn-xaman-forgot" style="margin-top:8px">Forgot password: create a new chat wallet</button>' +
      '<button class="btn secondary" id="btn-xaman-cancel" style="margin-top:8px">Back</button></div>';
  }
  const saved = readPendingBinding();
  const pending = !!S.xamanSignUrl || (saved && saved.main === main) || !!S.xamanPendingWallet;
  if (pending) {
    return '<div class="content"><div class="brand">Orbit Chat</div><div class="sub">' + NETWORK_NAME + ' · Link a chat wallet</div>' + banner +
      '<div class="card"><div class="row"><span class="k">Main address</span><span class="mono">' + esc(shortAddr(main)) + '</span></div></div>' +
      (S.xamanSignUrl
        ? '<a class="btn xaman" id="xaman-bind-link" style="margin-top:10px;text-align:center;text-decoration:none" target="_blank" rel="noopener" href="' + esc(S.xamanSignUrl) + '">' + ((document.documentElement.lang || 'en').toLowerCase().startsWith('ru') ? 'Подтвердить привязку в Xaman' : 'Confirm link in Xaman') + '</a>' +
          '<div id="xaman-bind-qr">' + qrSvg(S.xamanSignUrl, 168) + '</div>' +
          '<p class="small muted center">After you sign, return here. Orbit Chat continues automatically when the binding is validated.</p>'
        : '<p class="small muted" style="margin:10px 0">' + (S.xamanCreating ? 'Preparing the binding in Xaman…' : 'The signing request is not available.') + '</p>' +
          (!S.xamanCreating && S.xamanPendingWallet ? '<button class="btn xaman" id="btn-xaman-retry-bind">Retry binding request</button>' : '')) +
      '<button class="btn secondary" id="btn-xaman-check" style="margin-top:8px">Check binding</button>' +
      '<button class="btn secondary" id="btn-xaman-cancel" style="margin-top:8px">Back</button></div>';
  }
  return '<div class="content"><div class="brand">Orbit Chat</div><div class="sub">' + NETWORK_NAME + ' · Link a chat wallet</div>' + banner +
    '<div class="card"><div class="row"><span class="k">Main address</span><span class="mono">' + esc(shortAddr(main)) + '</span></div></div>' +
    '<p class="small muted" style="margin:10px 0">Choose a password. It encrypts the chat wallet on this device. The encrypted copy is stored in the binding on the ledger.</p>' +
    '<label class="label-field" for="xaman-pass">Password</label>' +
    '<input class="input" id="xaman-pass" type="password" autocomplete="new-password">' +
    '<label class="label-field" for="xaman-pass2">Repeat password</label>' +
    '<input class="input" id="xaman-pass2" type="password" autocomplete="new-password">' +
    '<button class="btn" id="btn-xaman-create" style="margin-top:10px">Create chat wallet</button>' +
    '<button class="btn secondary" id="btn-xaman-cancel" style="margin-top:8px">Back</button></div>';
}

function render(background = false) {
  renderInner(background);
  if (mentionMenu && (S.screen !== 'group' || mentionMenu.key !== messageDraftKey(S.activeGroup))) closeMentionMenu();
  applyGroupFeedback();
}
async function withGroupFeedback(kind, label, fn) {
  if (groupFeedback) return;
  const clicked = feedbackClick;
  feedbackClick = null;
  const fallback = {
    remove: '', confirm: '#btn-group-action-confirm', leave: '#btn-leave-group', invite: '#btn-gi-send'
  };
  groupFeedback = { selector: clicked?.selector || fallback[kind] || '', label };
  groupToast = null;
  clearTimeout(groupToastTimer);
  S.errorMsg = '';
  S.statusMsg = '';
  render();
  try {
    return await fn();
  } catch (err) {
    S.errorMsg = String(err.message || err);
    S.statusMsg = '';
  } finally {
    groupFeedback = null;
    if (S.errorMsg) groupToast = { text: S.errorMsg, error: true };
    else if (kind !== 'prepare' && S.statusMsg) groupToast = { text: S.statusMsg, error: false };
    else if (kind === 'prepare' && S.modal === 'group-action' && S.groupAction?.error)
      groupToast = { text: 'Could not prepare the action: ' + S.groupAction.error, error: true };
    if (groupToast) {
      groupToastTimer = setTimeout(() => { groupToast = null; applyGroupFeedback(); }, groupToast.error ? 10000 : 6000);
    }
    render();
  }
}
function askGroupAction(type, user = '') {
  const labels = { ban: 'Ban', unban: 'Unban', reject: 'Reject request', close: 'Delete group', hide: 'Delete group', leave: 'Leave group' };
  return withGroupFeedback('prepare', S.modal === 'group-action' && type === 'leave' ? 'Selecting admin…' : 'Opening ' + (labels[type] ? labels[type].toLowerCase() + '…' : 'role…'),
    () => askGroupActionInner(type, user));
}
function confirmGroupAction() {
  const a = S.groupAction;
  if (!a) return;
  const labels = {
    ban: 'Banning…', unban: 'Unbanning…', remove: 'Removing…', close: 'Deleting…', hide: 'Deleting…',
    reject: 'Rejecting…', leave: a.user ? 'Transferring admin & leaving…' : 'Leaving…',
    avatar: 'Changing avatar…',
    'role-admin': 'Changing role…', 'role-moderator': 'Changing role…', 'role-member': 'Changing role…'
  };
  return withGroupFeedback('confirm', labels[a.type] || 'Saving…', () => confirmGroupActionInner());
}
function doRemoveMember(grp, targetAddr, ban = false) {
  return withGroupFeedback('remove', ban ? 'Banning…' : 'Removing…', () => doRemoveMemberInner(grp, targetAddr, ban));
}
function doInviteMember(grp, targetAddr, approval = false, retry = false) {
  return withGroupFeedback('invite', retry ? 'Retrying invite…' : approval ? 'Approving…' : 'Inviting…',
    () => doInviteMemberInner(grp, targetAddr, approval, retry));
}
function startLeaveGroup() {
  const p = withGroupFeedback('leave', 'Preparing to leave…', () => startLeaveGroupInner());
  return p;
}

// Group polls: every poll, vote and closure is a group message on the ledger.
const pollDrafts = new Map();
const pollOpenVoters = new Set();
const pollErrors = new Map();
let pollBusy = null;

function pollNow() { return Math.floor(Date.now() / 1000); }
function canCreatePoll(grp) {
  return !!grp && !!S.wallet && !groupUnavailable(grp) && !grp.removedEpoch &&
    !isGroupBanned(grp, S.wallet.address) && ['admin', 'moderator'].includes(groupRole(grp, S.wallet.address)) &&
    !!grp.keys?.[grp.epoch || 1];
}
function pollText(m) {
  const p = parsePollMessage(m);
  if (!p) return m?.text || '';
  if (p.invalid) return 'Invalid poll message';
  if (p._oc === 'poll') return '📊 Poll: ' + p.q;
  if (p._oc === 'vote') return '📊 Poll vote';
  return '📊 Poll closed';
}
function pollTimeText(poll) {
  if (poll.closed || pollNow() >= poll.d) return 'Closed · Final results';
  const left = poll.d - pollNow();
  const d = Math.floor(left / 86400), h = Math.floor(left % 86400 / 3600);
  const m = Math.floor(left % 3600 / 60), s = left % 60;
  return (d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : m ? m + 'm ' + s + 's' : s + 's') + ' left';
}
function pollCard(grp, m, polls) {
  const p = parsePollMessage(m);
  if (p.invalid) return '<div class="small muted">Invalid poll</div>';
  const poll = polls.get(m.txHash);
  if (!poll) return '<div class="small muted">Ignored poll: only a current group admin or moderator can create a poll.</div>';
  const me = S.wallet.address;
  const mine = poll.votes.get(me) || [];
  const eligible = !groupUnavailable(grp) && !grp.removedEpoch && !!grp.keys?.[grp.epoch || 1] &&
    pollEligible(grp, currentPollState(grp), me);
  const busy = pollBusy?.hash === poll.hash;
  const disabled = poll.closed || !eligible || !!pollBusy;
  const selected = poll.m && pollDrafts.has(poll.hash) ? pollDrafts.get(poll.hash) : mine;
  const h = esc(poll.hash);
  const options = poll.results.map((r, i) => {
    const chosen = selected.includes(i);
    return '<button type="button" class="poll-option' + (chosen ? ' selected' : '') + '" data-poll="' + h +
      '" data-poll-option="' + i + '" aria-pressed="' + chosen + '"' + (disabled ? ' disabled' : '') + '>' +
      '<span class="poll-option-line"><span>' + (chosen ? '✓ ' : '') + esc(r.label) + '</span><span>' +
      r.count + ' · ' + r.percent + '%</span></span><span class="poll-bar"><span style="width:' + r.percent + '%"></span></span></button>';
  }).join('');
  let extra = '';
  if (poll.m && !poll.closed && eligible) {
    const changed = selected.length > 0 && JSON.stringify([...selected].sort((a, b) => a - b)) !== JSON.stringify(mine);
    extra = '<button type="button" class="btn poll-submit" data-poll-submit="' + h + '"' +
      (disabled || !changed ? ' disabled' : '') + '>' + (mine.length ? 'Change vote' : 'Vote') + '</button>';
  }
  const admin = !poll.closed && !groupUnavailable(grp) && !isGroupBanned(grp, me) && groupRole(grp, me) === 'admin';
  return '<div class="poll-card" data-poll-card="' + h + '" aria-busy="' + busy + '">' +
    '<div class="poll-question">📊 ' + esc(poll.q) + '</div>' +
    '<div class="small muted poll-kind">' + (poll.m ? 'Multiple choice' : 'Single choice') + '</div>' +
    options + extra +
    (busy ? '<div class="loading poll-progress" role="status"><span class="action-spinner"></span>' +
      (pollBusy.kind === 'close' ? 'Closing poll…' : 'Sending vote…') + '</div>' : '') +
    (pollErrors.has(poll.hash) ? '<div class="small poll-error" role="alert">' + esc(pollErrors.get(poll.hash)) + '</div>' : '') +
    '<div class="poll-footer"><span>' + (mine.length ? 'You voted · ' : '') + poll.total + (poll.total === 1 ? ' voter' : ' voters') +
    '</span><span class="poll-time" data-poll-time="' + h + '" title="' + esc(new Date(poll.d * 1000).toLocaleString()) + '">' +
    esc(pollTimeText(poll)) + '</span></div>' +
    (poll.m ? '<div class="small muted">Percentages are based on the number of voters.</div>' : '') +
    (poll.total ? '<details class="poll-voters" data-poll-voters="' + h + '"' + (pollOpenVoters.has(poll.hash) ? ' open' : '') +
      '><summary>Who voted</summary>' + poll.voters.map(v => '<div>' + esc(v.user === me ? 'You' : peerName(v.user)) + ' — ' +
      esc(v.choices.map(i => poll.o[i]).join(', ')) + '</div>').join('') + '</details>' : '') +
    (admin ? '<button type="button" class="btn secondary poll-submit" data-poll-close="' + h + '"' +
      (pollBusy ? ' disabled' : '') + '>Close poll</button>' : '') +
    '</div>';
}

async function postPollMessage(grp, payload) {
  const w = S.wallet;
  const { res, msg } = await sendGroupMessage(w, grp, JSON.stringify(payload), S.messages, null, [], S.xamanMain ? [claimMemo(S.xamanMain)] : []);
  if (S.wallet !== w) return msg;
  await saveMessage(msg);
  sortMessages();
  if (S.screen === 'group' && S.activeGroup === grp.addr) markRead(grp.addr);
  S.balanceDrops -= Number(res.fee || 0);
  return msg;
}

async function submitPollAction(hash, kind, choices = null) {
  const grp = S.groups[S.activeGroup];
  if (!grp || !S.wallet) return;
  if (S.sending || pollBusy) { pollErrors.set(hash, 'Wait for the current message to finish sending.'); render(true); return; }
  const w = S.wallet;
  S.sending = true;
  pollBusy = { hash, kind };
  pollErrors.delete(hash);
  render(true);
  try {
    await refreshGroupState(grp);
    if (S.wallet !== w) return;
    const poll = computePolls(grp, S.messages).get(hash);
    if (!poll) throw new Error('Poll not found.');
    if (poll.closed || groupUnavailable(grp)) throw new Error('This poll is closed.');
    if (isGroupBanned(grp, w.address)) throw new Error('You are banned in this group.');
    if (kind === 'close') {
      if (groupRole(grp, w.address) !== 'admin') throw new Error('Only a group admin can close a poll.');
      await postPollMessage(grp, { _oc: 'pclose', p: poll.id });
    } else {
      if (!pollEligible(grp, currentPollState(grp), w.address)) throw new Error('Only group members can vote.');
      if (!validChoices(poll, choices)) throw new Error('Choose a valid option.');
      const msg = await postPollMessage(grp, { _oc: 'vote', p: poll.id, c: choices });
      pollDrafts.delete(hash);
      if (msg.date + RIPPLE_EPOCH >= poll.d) pollErrors.set(hash, 'This vote reached the ledger at or after the deadline and was not counted.');
    }
  } catch (err) {
    pollErrors.set(hash, String(err.message || err));
  } finally {
    S.sending = false;
    pollBusy = null;
    render(true);
  }
}

function closePollMenu() { document.getElementById('group-plus-menu')?.remove(); }

function openPollCreator(addr = S.activeGroup) {
  closePollMenu();
  closeTipMenu();
  const grp = S.groups[addr];
  if (!canCreatePoll(grp)) { setStatus('Only a group admin or moderator can create a poll.', true); return; }
  document.getElementById('poll-dialog')?.remove();
  const dialog = document.createElement('div');
  dialog.id = 'poll-dialog';
  dialog.className = 'modal-bg';
  dialog.dataset.group = addr;
  const owner = S.wallet;
  dialog.innerHTML = '<form class="modal" role="dialog" aria-modal="true" aria-label="Create poll">' +
    '<h3>Create poll</h3>' +
    '<label class="label-field" for="poll-question">Question</label><input class="input" id="poll-question" maxlength="200" required>' +
    '<div class="label-field">Options (2–10)</div><div id="poll-options"></div>' +
    '<button type="button" class="help-link" id="poll-add">+ Add option</button>' +
    '<label class="label-field" for="poll-type">Voting</label><select class="input" id="poll-type"><option value="0">Single choice</option><option value="1">Multiple choice</option></select>' +
    '<label class="label-field" for="poll-duration">Deadline</label><select class="input" id="poll-duration">' +
    '<option value="3600">In 1 hour</option><option value="86400" selected>In 24 hours</option><option value="259200">In 3 days</option>' +
    '<option value="604800">In 7 days</option><option value="custom">Custom date and time</option></select>' +
    '<input class="input" id="poll-deadline" type="datetime-local" step="1" aria-label="Custom deadline" style="margin-top:8px;display:none">' +
    '<p class="note" style="margin-top:10px">Votes and voter names are visible to anyone who can read this group. ' +
    (grp.isPublic ? 'This is a public group.' : 'The poll and votes are encrypted with the group key.') + ' Creating a poll costs a normal group message fee.</p>' +
    '<div id="poll-dialog-error" class="small poll-error" role="alert"></div>' +
    '<div class="pay-buttons"><button type="button" class="btn secondary" id="poll-cancel">Cancel</button>' +
    '<button type="submit" class="btn" id="poll-create">Create poll</button></div></form>';
  document.body.appendChild(dialog);
  const q = s => dialog.querySelector(s);
  const list = q('#poll-options');
  let busy = false;
  const updateOptions = () => {
    const rows = [...list.children];
    rows.forEach((row, i) => {
      const input = row.querySelector('input');
      input.placeholder = 'Option ' + (i + 1);
      input.setAttribute('aria-label', 'Option ' + (i + 1));
      row.querySelector('button').disabled = rows.length <= 2 || busy;
    });
    q('#poll-add').disabled = rows.length >= 10 || busy;
  };
  const addOption = () => {
    if (list.children.length >= 10) return;
    const row = document.createElement('div');
    row.className = 'poll-edit-option';
    row.innerHTML = '<input class="input poll-input" maxlength="100" required><button type="button" class="emoji-btn" aria-label="Remove option">×</button>';
    row.querySelector('button').onclick = () => { if (!busy && list.children.length > 2) { row.remove(); updateOptions(); } };
    list.appendChild(row);
    updateOptions();
  };
  addOption(); addOption();
  q('#poll-add').onclick = addOption;
  q('#poll-cancel').onclick = () => { if (!busy) dialog.remove(); };
  q('#poll-duration').onchange = () => {
    const custom = q('#poll-duration').value === 'custom';
    q('#poll-deadline').style.display = custom ? '' : 'none';
    q('#poll-deadline').required = custom;
  };
  q('form').onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    const error = q('#poll-dialog-error');
    error.textContent = '';
    const question = q('#poll-question').value.trim();
    const options = [...list.querySelectorAll('input')].map(i => i.value.trim());
    const duration = q('#poll-duration').value;
    const d = duration === 'custom' ? Math.floor(new Date(q('#poll-deadline').value).getTime() / 1000) : pollNow() + Number(duration);
    const payload = { _oc: 'poll', q: question, o: options, d, m: Number(q('#poll-type').value) };
    if (!pollDefinitionValid(payload)) { error.textContent = 'Enter a question, 2–10 different options and a valid deadline.'; return; }
    if (d <= pollNow()) { error.textContent = 'Choose a deadline in the future.'; return; }
    if (S.sending || pollBusy) { error.textContent = 'Wait for the current message to finish sending.'; return; }
    busy = true;
    S.sending = true;
    for (const el of dialog.querySelectorAll('input,select,button')) el.disabled = true;
    q('#poll-create').innerHTML = '<span class="action-spinner"></span> Creating…';
    try {
      if (S.wallet !== owner) throw new Error('The wallet has changed.');
      await refreshGroupState(grp);
      if (S.wallet !== owner || !canCreatePoll(grp)) throw new Error('Only a current group admin or moderator can create a poll.');
      if (d <= pollNow()) throw new Error('Choose a deadline in the future.');
      try {
        await postPollMessage(grp, payload);
      } catch (err) {
        if (String(err.message || err).includes('too long')) throw new Error('This poll is too long for one message. Shorten the question or options.');
        throw err;
      }
      dialog.remove();
    } catch (err) {
      error.textContent = String(err.message || err);
    } finally {
      busy = false;
      S.sending = false;
      if (dialog.isConnected) {
        for (const el of dialog.querySelectorAll('input,select,button')) el.disabled = false;
        q('#poll-create').textContent = 'Create poll';
        updateOptions();
      }
      render();
    }
  };
  q('#poll-question').focus();
}

function pollDefinitionValid(payload) {
  const p = parsePollMessage({ isGroup: true, text: JSON.stringify(payload) });
  return !!p && !p.invalid;
}

document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const plus = e.target.closest('#group-plus');
  if (plus) {
    e.stopPropagation();
    const existing = document.getElementById('group-plus-menu');
    closePollMenu(); closeTipMenu();
    if (existing) return;
    const grp = S.groups[S.activeGroup];
    if (!canCreatePoll(grp)) return;
    const menu = document.createElement('div');
    menu.id = 'group-plus-menu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = '<button type="button" role="menuitem" data-create-poll="' + esc(grp.addr) + '">📊 Poll</button>';
    document.body.appendChild(menu);
    const r = plus.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, r.left)) + 'px';
    menu.style.top = Math.max(8, r.top - menu.offsetHeight - 6) + 'px';
    return;
  }
  const create = e.target.closest('[data-create-poll]');
  if (create) { e.stopPropagation(); openPollCreator(create.getAttribute('data-create-poll')); return; }
  if (!e.target.closest('#group-plus-menu')) closePollMenu();

  const option = e.target.closest('[data-poll-option]');
  const submit = e.target.closest('[data-poll-submit]');
  const close = e.target.closest('[data-poll-close]');
  if (!option && !submit && !close) return;
  const grp = S.groups[S.activeGroup];
  if (S.screen !== 'group' || !grp || !S.wallet) return;
  const hash = option ? option.getAttribute('data-poll') : submit ? submit.getAttribute('data-poll-submit') : close.getAttribute('data-poll-close');
  const poll = computePolls(grp, S.messages).get(hash);
  if (!poll || poll.closed || pollBusy) return;
  if (close) { submitPollAction(hash, 'close'); return; }
  const mine = poll.votes.get(S.wallet.address) || [];
  if (submit) {
    const draft = pollDrafts.get(hash);
    if (draft?.length) submitPollAction(hash, 'vote', [...draft].sort((a, b) => a - b));
    return;
  }
  const i = Number(option.getAttribute('data-poll-option'));
  if (poll.m) {
    const draft = new Set(pollDrafts.has(hash) ? pollDrafts.get(hash) : mine);
    if (draft.has(i)) draft.delete(i); else draft.add(i);
    pollDrafts.set(hash, [...draft].sort((a, b) => a - b));
    render(true);
  } else if (!(mine.length === 1 && mine[0] === i)) {
    submitPollAction(hash, 'vote', [i]);
  }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  closePollMenu();
  const cancel = document.getElementById('poll-cancel');
  if (cancel && !cancel.disabled) cancel.click();
});
document.addEventListener('toggle', e => {
  const el = e.target;
  if (!(el instanceof Element) || !el.hasAttribute('data-poll-voters') || !el.isConnected) return;
  const h = el.getAttribute('data-poll-voters');
  if (el.open) pollOpenVoters.add(h); else pollOpenVoters.delete(h);
}, true);

setInterval(() => {
  const dialog = document.getElementById('poll-dialog');
  if (dialog && (!S.wallet || S.screen !== 'group' || S.activeGroup !== dialog.dataset.group) &&
      !document.getElementById('poll-cancel')?.disabled) dialog.remove();
  if (!S.wallet || S.screen !== 'group') { closePollMenu(); return; }
  const cards = document.querySelectorAll('[data-poll-card]');
  if (!cards.length) return;
  const grp = S.groups[S.activeGroup];
  const polls = computePolls(grp, S.messages);
  let changed = false;
  for (const card of cards) {
    const poll = polls.get(card.getAttribute('data-poll-card'));
    const time = card.querySelector('[data-poll-time]');
    if (!poll || !time) continue;
    const text = pollTimeText(poll);
    if (text !== time.textContent) {
      time.textContent = text;
      if (poll.closed) changed = true;
    }
  }
  if (changed) {
    render(true);
    if (typeof requestLiveSync === 'function') requestLiveSync();
  }
}, 1000);

// Group mentions. Addresses are carried in encrypted group-message metadata.
const mentionDrafts = new Map();
let mentionMenu = null;

function mentionableMembers(grp) {
  if (!grp || grp.closed) return [];
  const users = new Set([...(grp.admins || []), ...(grp.mods || []), ...(grp.members || [])]);
  if (grp.isPublic) {
    for (const m of S.messages) if (m.isGroup && m.peerAddr === grp.addr && m.from) users.add(m.from);
    for (const u of grp.joinHistory || []) users.add(u);
  }
  return [...users].filter(u => u && !isGroupBanned(grp, u));
}
function mentionNick(addr) {
  const nick = directory.get(addr)?.nick || S.sessions[addr]?.nickname || shortAddr(addr);
  return String(nick).trim().replace(/\s+/g, ' ');
}
function closeMentionMenu() {
  document.getElementById('mention-menu')?.remove();
  mentionMenu = null;
}
function syncMentionDraft(key, text) {
  const d = mentionDrafts.get(key);
  if (!d || d.text === text) return d;
  const old = d.text;
  let p = 0;
  while (p < old.length && p < text.length && old[p] === text[p]) p++;
  let suffix = 0;
  while (suffix < old.length - p && suffix < text.length - p &&
    old[old.length - 1 - suffix] === text[text.length - 1 - suffix]) suffix++;
  const oldEnd = old.length - suffix, delta = text.length - old.length;
  d.items = d.items.flatMap(it => {
    if (it.end <= p) return [it];
    if (it.start >= oldEnd) return [{ ...it, start: it.start + delta, end: it.end + delta }];
    return [];
  });
  d.text = text;
  return d;
}
function validMentions(grp, m) {
  if (!grp || !m?.isGroup || m.unavailable || !Array.isArray(m.mentions) || isGroupBanned(grp, m.from)) return [];
  const users = new Set(mentionableMembers(grp));
  const senderMember = grp.isPublic || users.has(m.from);
  if (!senderMember) return [];
  const text = String(m.text || '');
  let end = 0;
  return m.mentions.filter(it => {
    if (!it || !Number.isInteger(it[1]) || !Number.isInteger(it[2])) return false;
    const start = it[1], stop = start + it[2];
    if (start < end || start < 0 || it[2] < 2 || stop > text.length || text[start] !== '@') return false;
    end = stop;
    if (users.has(it[0])) return true;
    // Preserve mentions of people who were members when the message was sent.
    const at = [m.ledger || 0, m.index || 0];
    const past = (grp.pollHistory || []).filter(s => beforePos(s.at, at) <= 0).at(-1);
    return !!past && !past.banned.includes(it[0]) &&
      [...past.admins, ...past.mods, ...past.members].includes(it[0]);
  });
}
function mentionsMe(grp, m) {
  return !!S.wallet && validMentions(grp, m).some(it => it[0] === S.wallet.address || (!!S.xamanMain && it[0] === S.xamanMain));
}
function hasUnreadMention(addr) {
  if (!S.readInitialized || !S.wallet) return false;
  const grp = S.groups[addr];
  if (!grp) return false;
  const mark = S.readMarkers[addr] || [0, 0];
  return S.messages.some(m => m.isGroup && m.peerAddr === addr && !m.out &&
    !S.hiddenUsers[m.from] && !isGroupBanned(grp, m.from) &&
    beforePos([m.ledger || 0, m.index || 0], mark) > 0 && mentionsMe(grp, m));
}
function mentionMessageHtml(grp, m) {
  if (m.unavailable) return esc(m.text);
  const list = validMentions(grp, m);
  if (!list.length) return messageTextHtml(m.text);
  const text = String(m.text || '');
  let out = '', last = 0;
  for (const [addr, start, len] of list) {
    out += messageTextHtml(text.slice(last, start));
    out += '<span class="mention' + (addr === S.wallet.address ? ' mention-me' : '') +
      '" role="button" tabindex="0" data-mention="' + esc(addr) + '">' + esc(text.slice(start, start + len)) + '</span>';
    last = start + len;
  }
  return out + messageTextHtml(text.slice(last));
}
function collectMentions(grp, raw) {
  const key = messageDraftKey(grp.addr);
  const d = syncMentionDraft(key, raw);
  const offset = raw.length - raw.trimStart().length;
  const users = new Set(mentionableMembers(grp));
  const result = [];
  for (const it of d?.items || []) {
    const start = it.start - offset;
    if (!users.has(it.a)) throw new Error('A mentioned user is no longer a member of this group. Remove that mention and try again.');
    if (raw.slice(it.start, it.end) !== it.label) continue;
    result.push([it.a, start, it.label.length]);
  }
  return result.sort((a, b) => a[1] - b[1]);
}

function showMentionMenu(fetchNames = true) {
  const inp = document.getElementById('inp-msg');
  if (!inp || !S.wallet || S.screen !== 'group' || inp.disabled || document.activeElement !== inp) { closeMentionMenu(); return; }
  const grp = S.groups[S.activeGroup];
  const cursor = inp.selectionStart ?? inp.value.length;
  const before = inp.value.slice(0, cursor);
  const match = before.match(/(^|\s)@([^@\n]{0,40})$/);
  if (!match || cursor !== inp.selectionEnd) { closeMentionMenu(); return; }
  const start = match.index + match[1].length;
  const key = messageDraftKey(S.activeGroup);
  const d = syncMentionDraft(key, inp.value);
  if (d?.items.some(it => it.start === start && cursor >= it.end)) { closeMentionMenu(); return; }
  const q = match[2].toLowerCase();
  const users = mentionableMembers(grp).filter(u => u !== S.wallet.address);
  const candidates = users.filter(u => {
    const names = [mentionNick(u), S.sessions[u]?.nickname || '', u];
    return names.some(n => n.toLowerCase().includes(q));
  }).sort((a, b) => {
    const an = mentionNick(a).toLowerCase(), bn = mentionNick(b).toLowerCase();
    return Number(bn.startsWith(q)) - Number(an.startsWith(q)) || an.localeCompare(bn);
  }).slice(0, 8);

  if (fetchNames && (!mentionMenu || mentionMenu.start !== start)) {
    const missing = users.filter(u => !directory.has(u)).slice(0, 20);
    Promise.allSettled([
      refreshDirectory(S.store),
      ...missing.map(fetchPeerKeys),
    ]).then(() => {
      if (mentionMenu && mentionMenu.key === key) showMentionMenu(false);
    });
  }
  const previous = mentionMenu && mentionMenu.key === key && mentionMenu.start === start ? mentionMenu.active : 0;
  document.getElementById('mention-menu')?.remove();
  if (!candidates.length) { closeMentionMenu(); return; }
  mentionMenu = { key, start, end: cursor, candidates, active: Math.min(previous, candidates.length - 1) };
  const menu = document.createElement('div');
  menu.id = 'mention-menu';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', 'Mention a group member');
  menu.innerHTML = candidates.map((u, i) =>
    '<button type="button" role="option" data-mention-choice="' + i + '" aria-selected="' + (i === mentionMenu.active) + '">' +
    avatarHtml(u, 'avatar-sm') + '<span class="mention-name">' + esc(mentionNick(u)) + '</span><span class="mono muted">' +
    esc(shortAddr(u)) + '</span></button>').join('');
  document.body.appendChild(menu);
  const r = inp.getBoundingClientRect();
  const width = Math.min(360, window.innerWidth - 16);
  menu.style.width = width + 'px';
  menu.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, (window.innerWidth - width) / 2)) + 'px';
  menu.style.top = Math.max(8, r.top - menu.offsetHeight - 8) + 'px';
}
function chooseMention(i) {
  const inp = document.getElementById('inp-msg');
  const menu = mentionMenu;
  if (!inp || !menu || S.screen !== 'group' || menu.key !== messageDraftKey(S.activeGroup)) { closeMentionMenu(); return; }
  const addr = menu.candidates[i];
  if (!mentionableMembers(S.groups[S.activeGroup]).includes(addr)) { closeMentionMenu(); return; }
  const d = syncMentionDraft(menu.key, inp.value) || { text: inp.value, items: [] };
  mentionDrafts.set(menu.key, d);
  const label = '@' + mentionNick(addr);
  const after = inp.value.slice(menu.end);
  const insert = label + (after.startsWith(' ') ? '' : ' ');
  inp.value = inp.value.slice(0, menu.start) + insert + after;
  syncMentionDraft(menu.key, inp.value);
  d.items = d.items.filter(it => it.end <= menu.start || it.start >= menu.start + label.length);
  d.items.push({ a: addr, start: menu.start, end: menu.start + label.length, label });
  d.items.sort((a, b) => a.start - b.start);
  if (inp.dataset.draftKey !== undefined) drafts.set(inp.dataset.draftKey, inp.value);
  else drafts.set(menu.key, inp.value);
  const pos = menu.start + label.length + 1;
  inp.focus({ preventScroll: true });
  inp.setSelectionRange(Math.min(pos, inp.value.length), Math.min(pos, inp.value.length));
  closeMentionMenu();
}
document.addEventListener('input', e => {
  if (!(e.target instanceof HTMLInputElement) || e.target.id !== 'inp-msg' || S.screen !== 'group') return;
  syncMentionDraft(messageDraftKey(S.activeGroup), e.target.value);
  showMentionMenu();
});
document.addEventListener('keydown', e => {
  if (mentionMenu && e.target instanceof Element && e.target.id === 'inp-msg' && !e.isComposing) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = mentionMenu.candidates.length;
      mentionMenu.active = (mentionMenu.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      document.querySelectorAll('#mention-menu [data-mention-choice]').forEach((el, i) => el.setAttribute('aria-selected', String(i === mentionMenu.active)));
      document.querySelector('#mention-menu [aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault(); e.stopPropagation();
      chooseMention(mentionMenu.active);
      return;
    }
    if (e.key === 'Escape') { e.stopPropagation(); closeMentionMenu(); return; }
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && e.target.matches('[data-mention]')) {
    e.preventDefault();
    openUserProfile(e.target.getAttribute('data-mention'));
  }
}, true);
document.addEventListener('pointerdown', e => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest('#mention-menu')) { e.preventDefault(); return; }
  if (e.target.id !== 'inp-msg') closeMentionMenu();
}, true);
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const choice = e.target.closest('[data-mention-choice]');
  if (choice) { e.preventDefault(); chooseMention(Number(choice.getAttribute('data-mention-choice'))); return; }
  const mention = e.target.closest('[data-mention]');
  if (mention) { e.preventDefault(); openUserProfile(mention.getAttribute('data-mention')); return; }
  if (e.target.id === 'inp-msg' && S.screen === 'group') showMentionMenu();
});

function renderInner(background = false) {
  const root = document.getElementById('app');
  let body = '';
  if (S.wallet && S.screen === 'group') {
    const grp = S.groups[S.activeGroup];
    if (grp && (grp.closed || groupPersonallyDeleted(grp.addr))) {
      S.screen = 'chats';
      S.modal = null;
    }
  }

  const banner = '<div class="banner-slot" data-live="banner">' + (S.errorMsg ? '<div class="banner err">' + esc(S.errorMsg) + '</div>' : '') +
                 (S.statusMsg ? '<div class="banner ok">' + esc(S.statusMsg) + '</div>' : '') + '</div>';

  if (S.screen === 'xaman-restore' || S.screen === 'xaman-create') {
    body = xamanSetupHtml(banner);
  } else if (S.screen === 'login') {
    body = '<div class="content">' +
      '<div class="brand">Orbit Chat</div>' +
      '<div class="sub">' + (IS_MAINNET ? 'One messenger on ' + NETWORK_NAME + '.' : 'One messenger on ' + NETWORK_NAME + '. Your own key.') + '</div>' +
      '<div class="hero"><i class="dot"></i>' + ic('lock') + '</div>' +
      '<h1 class="center">Private messages.<br>One shared app.</h1>' +
      '<p class="center muted small" style="margin:10px 8px 18px">A shared on-ledger app.<br>' + (IS_MAINNET ? 'End-to-end encrypted messages.' : 'Use your own wallet key.') + '</p>' +
      banner +
      (xamanConfigured()
        ? '<button class="btn xaman" id="btn-xaman-signin">' + ic('wallet') + 'Sign in with Xaman</button>'
        : '<button class="btn xaman" id="btn-xaman-soon" disabled>' + ic('wallet') + 'Sign in with Xaman — coming soon</button>') +
      (IS_MAINNET
        ? '<div class="hint">Your main wallet key never leaves Xaman</div><div class="spacer"></div>'
        : '<div class="hint">Your main Xahau address becomes your identity. The app never sees the main key.</div>' +
      '<div class="or">or</div>' +
      '<button class="btn" id="btn-create">' + ic('plus') + 'Create wallet</button>' +
      '<div class="hint">Generates a new sEd… key in your browser</div>' +
      '<div class="or">or</div>' +
      '<input class="input" id="inp-seed" placeholder="Paste your sEd… wallet key" autocomplete="off">' +
      '<button class="btn secondary" id="btn-import" style="margin-top:8px;min-height:42px;padding:9px">Enter my key</button>' +
      '<div class="spacer"></div>' +
      '<div class="save"><div class="txt">After creating your wallet,<br>save a backup of your key.</div><button class="btn key" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button></div>') +
      '<footer class="docs-footer"><button class="help-link" id="btn-help">How it works</button>' + docsLink + '</footer>' +
      '</div>';
  } else if (S.screen === 'activate') {
    const addr = S.wallet.address;
    const xamanUrl = 'https://xaman.app/detect/request:' + addr + '?amount=1.5';
    body = '<div class="content">' +
      '<div class="brand">Orbit Chat</div>' +
      '<div class="sub">' + NETWORK_NAME + ' · Activate your wallet</div>' +
      '<div class="hero" style="width:84px;height:84px;margin:14px auto 16px">' + ic('wallet') + '</div>' +
      '<div class="center"><span class="pill warn">● Wallet not activated</span></div>' +
      '<h1 class="center" style="margin-top:14px;font-size:21px">Activate your wallet:<br>send 1.5 XAH to ' + esc(shortAddr(addr)) + '</h1>' +
      '<p class="center muted small" style="margin:8px 8px 14px">You fund your own wallet on ' + NETWORK_NAME + '.</p>' +
      banner +
      '<div class="card">' +
        '<div class="muted small">Your new wallet address</div>' +
        '<div class="address mono" style="font-size:11.5px;word-break:break-all">' + copyAddressHtml(addr, true) + '</div>' +
        '<div class="row"><span class="k">Current balance</span><span class="mono">0.0000 XAH</span></div>' +
        '<div class="row"><span class="k">Recommended top-up</span><span class="mono">1.5000 XAH</span></div>' +
        '<div class="row"><span class="k">Account reserve (locked)</span><span class="mono">1.0000 XAH</span></div>' +
        '<div class="row"><span class="k">Available for fees</span><span class="mono">0.5000 XAH</span></div>' +
      '</div>' +
      (S.xamanMain ? xamanTopupHtml('Top up chat wallet') : '<a class="btn xaman" style="margin-top:14px;text-decoration:none" target="_blank" rel="noopener" href="' + xamanUrl + '">' + ic('wallet') + 'Top up from Xaman</a>') +
      (S.xamanMain ? '<button type="button" class="btn secondary" id="btn-activate-logout" style="margin-top:14px">Switch wallet</button>' : '') +
      '<div class="hint">or send 1.5 XAH manually to the address above</div>' +
      '<div class="spacer"></div>' +
      (S.xamanMain ? '<div class="save"><div class="txt">🔐 Protected by password + Xaman</div></div>' : IS_MAINNET ? '' : ('<div class="save"><div class="txt">Save your key before adding funds.</div><button class="btn key" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button></div>')) +
      '<p class="note" style="margin-top:10px">Chats open automatically when your payment is confirmed on Xahau.</p>' +
      '</div>';
  } else if (S.screen === 'register') {
    body = '<div class="content">' +
      '<div class="brand">Orbit Chat</div><div class="sub">' + NETWORK_NAME + ' · Register</div>' +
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
      (S.xamanMain ? '<div class="save" style="margin-top:14px"><div class="txt">🔐 Protected by password + Xaman</div></div>' : IS_MAINNET ? '' : ('<div class="save" style="margin-top:14px"><div class="txt">Save a backup of your key.</div><button class="btn key" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button></div>')) +
      '</div>';
  } else if (S.screen === 'chats') {
    const convos = getConversationList();
    body = '<div class="content" style="padding-bottom:4px">' +
      '<div class="top"><div class="top-title"><div class="brand" style="text-align:left;margin:0">Orbit Chat</div><div class="sub" style="text-align:left">' + NETWORK_NAME + ' · ' + (S.keyRegistered ? 'Encrypted ✓' : 'Registering keys…') + '</div></div>' +
      '<div class="top-btns"><button class="btn newchat-btn" id="btn-new-chat">+ Chat</button><button class="btn secondary newchat-btn" id="btn-new-group">+ Group</button></div></div>' +
      '<div class="me"><div data-live="me"><div class="mono">' + esc(publicName(S.wallet.address, shortAddr(S.wallet.address))) + '</div><div class="muted" style="font-size:10.5px;margin-top:3px">Balance ' + fmtXah(S.balanceDrops) + ' XAH</div></div>' +
      (S.xamanMain ? '<span class="small" style="color:var(--fg-86efac)">🔐 Protected by password + Xaman</span>' : IS_MAINNET ? '' : ('<button class="keybtn" id="btn-key-modal">' + ic('key') + 'Key (save it!)</button>')) + '</div>' +
      banner +
      '<div class="searchbox">' + ic('search') + '<input id="inp-search" placeholder="Search nickname or wallet address" autocomplete="off" value="' + esc(S.search) + '"></div>' +
      '<div id="search-results" data-live="search-results">' + peopleResults() + '</div>' +
      '<div class="section" style="flex-wrap:wrap;gap:4px 12px"><span>Your chats &amp; groups</span><button type="button" class="help-link" id="btn-open-catalog" style="padding:0;font-size:11.5px">Public groups / Join</button><span id="chat-count" data-live="chat-count">' + convos.filter(c => !c.hidden).length + '</span></div>' +
      '<div class="scroll">' +
      '<div data-live="pending-groups">' + pendingGroupsHtml() + '</div>' +
      '<div data-live="pending-invitations">' + pendingInvitationsHtml() + '</div>' +
      '<div id="conversation-results" data-live="conversations">' + conversationRows(convos) + '</div>' +
      '</div></div>' + renderNav('chats');
  } else if (S.screen === 'wallet') {
    body = '<div class="content wallet-content" style="padding-bottom:4px">' +
      '<div class="top"><div class="brand" style="text-align:left;margin:0">Wallet & Settings</div><button class="help-link" id="btn-help">How it works</button></div>' +
      '<div class="sub" style="text-align:left">' + NETWORK_NAME + ' · NetworkID ' + NETWORK_ID + '</div>' +
      '<div class="card" data-live="wallet" style="margin-top:14px">' +
        '<div class="row"><span class="k">Address</span><span class="mono" style="font-size:10.5px">' + '<a href="' + esc(explorerUrl('account', S.xamanMain || S.wallet.address)) + '" target="_blank" rel="noopener noreferrer" style="color:inherit">' + esc(shortAddr(S.xamanMain || S.wallet.address)) + '</a>' + (S.xamanMain ? verifiedBadge(S.wallet.address) : '') + '</span></div>' +
        '<div class="row"><span class="k">Balance</span><span class="mono">' + fmtXah(S.balanceDrops) + ' XAH</span></div>' +
        '<div class="row"><span class="k">Account reserve</span><span class="mono">1.0000 XAH</span></div>' +
        '<div class="row"><span class="k">Key status</span><span class="mono">' + (S.keyRegistered ? 'Registered ✓' : 'Pending') + '</span></div>' +
        '<div class="row"><span class="k">Handshake</span><span class="mono">X25519 + ML-KEM-768</span></div>' +
        '<div class="row"><span class="k">Ratchet</span><span class="mono">Signal Double Ratchet</span></div>' +
        '<div class="row"><span class="k">AEAD</span><span class="mono">XChaCha20-Poly1305</span></div>' +
      '</div>' +
      '<button type="button" class="btn" id="btn-wallet-send" data-pay-open="" style="margin-top:12px">' + (S.pendingPayment ? 'Check pending payment' : 'Send XAH') + '</button>' +
      (S.xamanMain ? xamanWalletHtml() + walletHistoryHtml() : '') +
      '<form id="nick-form" class="card" style="margin-top:12px">' +
      '<label class="label-field" for="wallet-nick" style="margin-top:0">Public nickname (optional)</label>' +
      '<input class="input" id="wallet-nick" maxlength="24" autocomplete="off" value="' + esc(directory.get(S.wallet.address)?.nick || '') + '">' +
      '<p class="small muted" style="margin:8px 0 10px">Leave empty to remove your public nickname. Saving publishes a new registration.</p>' +
      '<button class="btn secondary" type="submit" ' + (S.registering ? 'disabled' : '') + '>' + (S.registering ? 'Publishing…' : S.registrationFailed ? 'Retry' : 'Save public nickname') + '</button>' +
      '</form>' + banner + themeSettings() + translationLanguageSettings() + renderAvatarSettings() +
      '<div class="card history-card" style="margin-top:12px">' +
      '<h3>Security &amp; History Mode</h3>' +
      '<label class="toggle"><span>Enhanced security (forward secrecy)</span><input type="checkbox" id="enhanced-security" role="switch" ' + (S.enhancedSecurity ? 'checked' : '') + '></label>' +
      '<p class="small muted">Default (OFF): Saved history. 1:1 messages use a static pair key (X25519 + one-time ML-KEM-768), encrypted once, ' + (IS_MAINNET ? 'so both sides can read full history and group invites on any device after signing in with Xaman and entering their chat password.' : '' + (IS_MAINNET ? 'so both sides can read full history and group invites on any device after signing in with Xaman and entering their chat password.' : 'so both sides can read full history and group invites on any device with just their wallet key.') + '') + '</p>' +
      '<p class="small muted">When ON: Enhanced security uses Signal Double Ratchet with no ledger archive. Old messages and private group invites cannot be read on a new device, even by you.</p>' +
      '<p class="small muted">Restored at login from your latest sent message. Changing this switch is free; your next sent message records it on the ledger.</p>' +
      '<p class="small warn-text">Warning: in default Saved history mode, ' + (IS_MAINNET ? 'anyone who gains access to your decrypted chat wallet can read' : '' + (IS_MAINNET ? 'anyone who gains access to your decrypted chat wallet can read' : 'anyone who steals your wallet key can read') + '') + ' your saved 1:1 and group history permanently.</p>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn secondary" id="btn-export-history">Export history</button><button class="btn secondary" id="btn-import-history">Import history</button></div>' +
      '<input type="file" id="history-file" accept=".json,application/json" hidden>' +
      '<p class="small muted" style="margin-top:8px">Moves all sent and received messages on this device, plus encryption state and hidden chats, ' + (IS_MAINNET ? 'in an encrypted file that only your chat wallet can open.' : '' + (IS_MAINNET ? 'in an encrypted file that only your chat wallet can open.' : 'in a file only your wallet key can open.') + '') + '</p>' +
      '<p class="small muted">After exporting, stop chatting on this device and import the latest file on the new one. Using the same chats on two devices can break decryption.</p>' +
      '</div>' +
      (S.xamanMain ? '<div>🔐 Protected by password + Xaman</div>' : IS_MAINNET ? '' : ('<button class="btn key" id="btn-key-modal" style="margin-top:14px">' + ic('key') + 'Key (save it!)</button>')) +
      '<button type="button" class="btn secondary" id="btn-account-logout" style="margin-top:14px;color:var(--fg-ff8a8a);border-color:var(--border-5b2323)">Log out</button>' +
      '<div class="spacer"></div>' +
      '<p class="note">App Hook: ' + esc(APP_ACCOUNT) + '<br>Double Ratchet state is kept in IndexedDB on this device for forward secrecy.</p>' +
      '<footer class="docs-footer">' + docsLink + '</footer>' +
      '</div>' + renderNav('wallet');
  } else if (S.screen === 'help') {
    const sections = [
      ['Your wallet and key', '' + (IS_MAINNET ? 'Sign in with Xaman. Your main wallet key never leaves Xaman. A separate chat wallet is created in your browser and protected by your chat password. An encrypted copy is stored on the ledger, so you can restore it on another device with Xaman and your chat password. Keep your chat password safe.' : '' + (IS_MAINNET ? 'Sign in with Xaman. Your main wallet key never leaves Xaman. A separate chat wallet is created in your browser and protected by your chat password. An encrypted copy is stored on the ledger, so you can restore it on another device with Xaman and your chat password. Keep your chat password safe.' : 'Your wallet key is created here. Save a backup with Key (save it!). A lost key cannot be restored; anyone with your key can use your wallet.') + '') + ''],
      ['Activation', 'Send XAH on ' + NETWORK_NAME + ' to activate a new wallet (recommended: 1.5 XAH; 1 XAH stays locked as reserve). Then publish your public encryption keys, which costs a transaction fee, so others can write to you.'],
      ['What is public', 'Xahau shows the sender, recipient, time, fee and size of every transaction. Message text is encrypted. Only you and the recipient can read it, ' + (IS_MAINNET ? 'unless your chat wallet or a device holding the messages is compromised.' : '' + (IS_MAINNET ? 'unless your chat wallet or a device holding the messages is compromised.' : 'unless your wallet key or a device holding the messages is compromised.') + '') + ''],
      ['Why older messages may be missing', 'The app changes encryption keys during a conversation and deletes old keys. Messages already decrypted are stored on that device. A new device discovers your chats automatically and shows a placeholder for messages it cannot decrypt. Messages received through the app account before direct delivery are available only if saved on that device or imported. Inside the xahauwin preview, browser storage may be unavailable; messages and encryption state may then be lost when the page closes.'],
      ['Saved history vs Enhanced security', 'Saved history is ON by default (Enhanced security switch OFF). In Saved history mode, each 1:1 pair establishes a one-time ML-KEM-768 secret combined with long-term X25519, and every message is encrypted once with a per-message key. ' + (IS_MAINNET ? 'Both sender and recipient can read full history on any device after signing in with Xaman and entering their chat password. Warning: a compromised chat wallet reveals all saved history.' : '' + (IS_MAINNET ? 'Both sender and recipient can read full history on any device after signing in with Xaman and entering their chat password. Warning: a compromised chat wallet reveals all saved history.' : 'Both sender and recipient can read full history on any device with just their wallet key. Warning: a stolen wallet key reveals all saved history.') + '') + ' Turning ON Enhanced security switches to Signal Double Ratchet with forward secrecy and no ledger archive: old messages become unreadable on a new device, even by you. Your mode is inferred at login from your last sent message.'],
      ['Groups', 'Each group is its own Xahau account (~1 XAH permanently locked reserve) that is blackholed right after creation so nobody controls it. Group messages use Signal-style Sender Keys (XChaCha20-Poly1305) ratcheted per sender. When an admin removes a member, the group secret rotates to a new epoch and is redistributed to remaining members via 1:1 messages; removed members cannot read new messages. Public groups publish their key in the catalog and are readable by anyone. Invite links and QR codes contain the group key in the URL fragment; anyone with the link can join and read. Messages cannot be deleted from the ledger; Mute and Hide user are local to your device.'],
      ['Group roles', ROLE_HELP + ' Only admins can change roles. Changing a role does not rotate the key or remove existing keys. Orbit Chat verifies the signer of every group change and ignores unauthorized changes. If a private group key is missing, tap Request key; a current admin or moderator who has the newest key can tap Send key on the request card in your direct chat. Only current members who are not banned can request a key. Each request or reply costs a normal message fee.'],
      ['Group polls', "Admins and moderators can create a poll from the + menu beside the group message field or beside a message. A poll has a question, 2\u201310 options, a deadline, and single or multiple choice. The poll, votes and closure are group messages; in private groups they are encrypted with the group key. Each vote costs a normal group message fee. You can change your vote before the deadline; only your latest vote counts. In private groups only current members can vote. Public groups are open to everyone who is not banned. Votes from non-members, banned users and votes at or after the deadline are ignored. Anyone who can read the group can see the results and who voted for each option. Only an admin can close a poll early. When the deadline passes, the poll shows Closed with final results."],
      ['Bans and deleting groups', 'Admins and moderators can ban and unban users. A ban is signed by an admin or moderator and hides that user\'s past and future messages in Orbit Chat for everyone. Anyone can choose to show hidden messages locally. Banned users cannot send through Orbit Chat. Banning someone in a private group also removes them and rotates the key. An admin can delete a group for everyone; any member can delete it only for themselves on all their devices. None of these actions deletes anything from the ledger: transactions and messages remain there forever, the group account reserve stays frozen, and a modified client could still read or post messages.'],
      ['Links in messages', 'HTTP and HTTPS links in direct and group messages are clickable. Tap a link to see a warning that you are leaving Orbit Chat for an external site, along with its domain and full address, before opening it in a new tab. The warning dialog also has Copy link. Press and hold a message, including its links, or right-click it to open the message menu with Copy text and, if the message contains a link, Copy link.'],
      ['Mentions', 'Type @ in a group to choose a member by nickname. Only group members can be mentioned; in public groups this includes members on the list and people who have joined or posted. The mention stores the selected wallet address in the encrypted message payload. Tap a highlighted mention to open that member’s profile. An @ badge in the chat list shows unread mentions of you, even if the group is muted.'],
      ['Pinned chats', 'The official Orbit Chat general chat stays at the top unless you hide it. Unhiding it returns it to the top. To pin another chat or group, long-press or right-click its row and choose Pin, or tap its pin button. Pinned chats follow Orbit Chat in the order you pinned them. Pins are saved only on this device and cost nothing.'],
      ['Hidden chats', 'Messages cannot be deleted from the Xahau ledger; they stay there permanently. After 5 days without a sent or received message, a chat is hidden automatically, based on ledger time and on every login. Any new message brings it back. Both lists show newest chats first. Hide and Unhide also work manually. Unhiding an old chat keeps it visible for 5 days on this device, or until 5 days after a newer message. Manual choices stay on this device; manual hiding can be transferred by export. They may be lost in the xahauwin preview, but automatic hiding still works. Hiding is free and separate from Keep history in ledger.'],
      ['Delete chat', 'Delete chat records an encrypted marker on the ledger, removing the chat from both lists on every device after syncing. It costs one transaction, currently about 0.0031 XAH. Messages remain on the ledger forever. Sending or receiving a new message restores the chat with its full history. Use search or + New chat to write again.'],
      ['Export and import', 'Wallet & Settings exports this device’s messages, including received ones, and encryption state as encrypted backup data. ' + (IS_MAINNET ? 'Import the file or paste the data on another device signed in to the same chat wallet with Xaman and your chat password;' : '' + (IS_MAINNET ? 'Import the file or paste the data on another device signed in to the same chat wallet with Xaman and your chat password;' : 'Import the file or paste the data on another device with the same wallet key;') + '') + ' the embedded xahauwin page uses copy and paste. Export and import are free.'],
      ['Send XAH and tips', PAYMENT_HELP],
      ['Avatars', 'Avatars show the NFT, Gravatar or identicon you choose; if none is chosen, the app tries an owned NFT, then Gravatar, then an identicon generated from the address. If your chosen NFT is no longer yours or Gravatar is unavailable, an identicon replaces it. Loading NFT images or Gravatar contacts the server hosting the image. Changing your avatar costs one registration fee.'],
      ['Public nickname', 'Optional and non-unique. Everyone can see it with the end of your address, such as MAG·Vr. Change or remove it in Wallet & Settings by publishing a new registration. Private nicknames stay on your device unless exported. Nickname search covers recent app transactions; use a full address to find anyone else.'],
      ['Messages and replies', 'Tap ↩ next to a message, or long-press the message (right-click on desktop) and choose Reply. The original message reference and a short excerpt are encrypted with your reply; older versions of Orbit Chat show only the reply text. Tap the quote to go to the original message. The same menu contains Copy text. Copying is free; sending a reply costs a normal message fee.'],
      ['Payments', 'Use Send XAH in Wallet & Settings, on a user profile, or in a direct chat. You can enter an address or search for a nickname and add an optional destination tag and public memo. A new recipient needs at least the account reserve, currently 1 XAH. Sending XAH to a group or another blackholed account loses it forever, and Orbit Chat requires an extra confirmation before doing so.'],
      ['Unfinished group setup', 'Before funding a new group, Orbit Chat saves the setup on this device, encrypted for you. If setup fails, use Retry under Setup not finished in the chats list. Retry continues with the same group account and does not fund it again. Keep this browser data until setup is finished.'],
      ['Automatic updates', 'Orbit Chat listens for new transactions on your account and groups and updates messages, roles, avatars and keys automatically. It also checks every 20 seconds and when you return to the app or reconnect. If a new version is available, tap New version, tap to update to reload.'],
      ['Cost per message', 'Each message costs a Xahau transaction fee. A short message currently costs about 0.00024 XAH; a new encrypted conversation costs about 0.0015 XAH. Longer messages, archiving and network conditions can increase the fee. Reading messages costs nothing.'],
    ];
    body = '<div class="content"><div class="top"><h1>How it works</h1><button class="help-link" id="btn-help-back">Back</button></div>' +
      '<div class="scroll help">' + sections.map(([title, text]) => '<h3>' + title + '</h3><p>' + text + '</p>').join('') + '</div></div>' +
      (S.wallet && S.keyRegistered ? renderNav('wallet') : '');
  } else if (S.screen === 'chat') {
    const peer = S.activePeer;
    const msgs = timelineMessages().filter(m => m.peerAddr === peer ||
      (m.payment && paymentConversation(m.peerAddr) === paymentConversation(peer)))
      .sort((a, b) => beforePos([a.ledger || 0, a.index || 0], [b.ledger || 0, b.index || 0]) || (a.date - b.date));
    const sess = S.sessions[peer];
    body = '<div class="chathead">' +
      '<button class="back" id="btn-back">' + ic('back') + '</button>' +
      avatarHtml(peer) +
      '<div data-live="chat-peer" style="min-width:0"><div class="line"><span class="name" style="font-size:15px">' + esc(peerName(peer)) + '</span>' + ic('lock', 'lock') + '</div>' +
      '<div class="mono muted" style="font-size:10px;margin-top:2px">' + esc(shortAddr(displayAddress(peer))) + verifiedBadge(peer) + (sess ? ' · DR step ' + (sess.dhSteps || 0) : '') + '</div></div>' +
      '<button type="button" class="hide-chat" data-pay-open="' + esc(peer) + '">Send XAH</button>' +
      '<button type="button" class="hide-chat" data-user-profile="' + esc(peer) + '">Profile</button>' +
      '<button type="button" class="hide-chat" id="btn-delete-chat">Delete chat</button>' +
      '</div>' +
      banner +
      '<div class="messages" id="msg-list" data-live="messages">' +
      '<div class="info">' + ic('lock') + '<div>End-to-end encrypted (X25519 + ML-KEM-768 + Double Ratchet). Senders, recipients and times are public on Xahau.</div></div>' +
      (withDaySeparators(msgs, m => {
        if (m.payment) return paymentNoticeHtml(m);
        const ctrl = !m.unavailable && parseGroupControl(m.text);
        let content = m.unavailable ? esc(m.text) : messageTextHtml(m.text);
        if (ctrl && ctrl._oc === 'ginv') {
          const joined = !groupUnavailable(S.groups[ctrl.g]) && S.groups[ctrl.g].keys?.[ctrl.e] === ctrl.k;
          const declined = !!S.declinedInvites[m.txHash];
          content = '<div class="inv-card"><div class="line" style="font-weight:600">' + invitationAvatar(ctrl) + '<span>📩 Group Invite: ' + esc(ctrl.n || 'Group') + '</span></div>' +
            (ctrl.d ? '<div class="small muted" style="margin-top:2px">' + esc(ctrl.d) + '</div>' : '') +
            '<div class="small muted" style="margin-top:4px">' + (ctrl.p ? 'Public group' : 'Private encrypted group') + ' · Epoch #' + ctrl.e + '</div>' +
            (!m.out ? (joined ? '<div class="small" style="color:var(--fg-70e8b2);margin-top:6px">Joined ✓</div>' :
              declined ? '<div class="small muted" style="margin-top:6px">Declined</div>' :
              '<div class="btns"><button type="button" class="btn" data-accept-inv="' + esc(m.txHash) + '">Accept</button><button type="button" class="btn secondary" data-decline-inv="' + esc(m.txHash) + '">Decline</button></div>') :
              '<div class="small muted" style="margin-top:6px">Invite sent</div>') + '</div>';
        } else if (!ctrl && !m.unavailable && keyRequestTextMatches(m.text)) {
          content = keyRequestCard(m);
        } else if (ctrl && ctrl._oc === 'gkey') {
          const ignored = !m.out && (S.groups[ctrl.g]?.keyCandidates || []).some(c => c.dm && c.rejected && c.from === m.from && c.e === ctrl.e && c.k === ctrl.k);
          content = ignored ? '<div class="small muted">🔑 Ignored group key: the sender is not a current admin or moderator</div>' :
            '<div class="small muted">🔑 Group key rotated for <b>' + esc(ctrl.n || shortAddr(ctrl.g)) + '</b> (epoch #' + ctrl.e + ')</div>';
        }
        return tippableBubble(m, '<div class="bubble ' + (m.out ? 'out' : '') + (m.unavailable ? ' unavailable' : '') + '"' +
          (ctrl ? '' : ' data-message="' + esc(m.txHash) + '"') + '>' + quoteHtml(m) + content + (!ctrl && !keyRequestTextMatches(m.text) ? translationHtml(m, m.text) : '') + tipMarker(m) +
          '<div class="meta"><span>' + fmtTime(m.date) + '</span><span>' + (m.mode === 'saved' ? 'saved' : '#' + m.n + ' · ' + esc(m.dhShort)) + '</span><span class="ok">sealed ✓</span></div></div>');
      }) || '<div class="day">Send the first message to start an encrypted conversation.</div>') +
      '</div>' +
      '<div class="composer">' +
      replyBar() +
      '<div id="emoji-panel">' + emojiPanel() + '</div>' +
      '<form class="compose" id="send-form"><input class="input msg-in" id="inp-msg" placeholder="Write an encrypted message…" autocomplete="off">' +
      '<button class="emoji-btn" type="button" id="btn-emoji" aria-label="Emoji" aria-expanded="' + !!S.emojiOpen + '">😊</button>' +
      '<button class="btn send" type="submit" ' + (S.sending ? 'disabled' : '') + '>' + ic('send') + '</button></form>' +
      '<div class="cost" data-live="cost"><span>' + (S.enhancedSecurity ? 'Enhanced · ≈ 0.00024 XAH / msg (first ≈ 0.0015)' : 'Saved history · ≈ 0.00020 XAH / msg (first ≈ 0.0016)') + '</span><span>' + ic('lock') + ' Signed on device</span></div>' +
      '</div>';
  } else if (S.screen === 'group') {
    const grp = S.groups[S.activeGroup];
    const allMsgs = S.messages.filter(m => m.isGroup && m.peerAddr === S.activeGroup && !S.hiddenUsers[m.from]);
    const bannedMsgs = allMsgs.filter(m => isGroupBanned(grp, m.from));
    const showBanned = !!S.revealBanned?.[S.activeGroup];
    const msgs = (showBanned ? allMsgs : allMsgs.filter(m => !isGroupBanned(grp, m.from))).filter(m => !isPollControl(m) && !parsePinMessage(m));
    const groupPolls = computePolls(grp, S.messages);
    const iAmBanned = isGroupBanned(grp, S.wallet.address);
    body = '<div class="chathead">' +
      '<button class="back" id="btn-back">' + ic('back') + '</button>' +
      groupAvatarHtml(grp.addr, grp.av) +
      '<div style="flex:1;min-width:0"><div class="line"><span class="name" style="font-size:15px">' + esc(grp?.name || 'Group') + '</span><span class="g-tag">' + (grp?.isPublic ? 'Public' : 'Group') + '</span></div>' +
      '<div class="mono muted" style="font-size:10px;margin-top:2px">' + (grp?.isPublic ? 'Public · readable by anyone' : (grp?.members?.length || 1) + ' members · epoch #' + (grp?.epoch || 1)) + '</div></div>' +
      '<button type="button" class="hide-chat" id="btn-group-info">Info</button>' +
      '</div>' +
      pinnedBanner(grp) +
      banner +
      (grp?.removedEpoch ? '<div class="banner err" style="margin:6px 14px">Group key was rotated to epoch #' + grp.removedEpoch + '. You do not have the new key and cannot read new messages.' +
      (!grp.isPublic && isGroupMember(grp, S.wallet.address) && !groupUnavailable(grp) ? '<div style="margin-top:8px"><button type="button" class="btn secondary" data-request-group-key="' + esc(grp.addr) + '"' +
       (keyRequestBusy ? ' disabled' : '') + '>' + (keyRequestBusy ? 'Sending request…' : 'Request key') + '</button></div>' : '') + '</div>' : '') +
      '<div class="messages" id="msg-list" data-live="messages">' +
      '<div class="info">' + ic('lock') + '<div>' + (grp?.isPublic
        ? 'Public group on Xahau. Its key is public and anyone can read messages. Use Info to mute or hide users locally.'
        : 'Encrypted with Signal-style Sender Keys (XChaCha20-Poly1305). Senders and times are public on Xahau.') + '</div></div>' +
      (bannedMsgs.some(m => !isPollControl(m) && !parsePinMessage(m)) ? '<div class="small muted center" id="banned-note" style="margin:8px 0">Messages from banned users are hidden <button type="button" class="hide-u" data-reveal-banned="1">' + (showBanned ? 'Hide again' : 'Show anyway') + '</button></div>' : '') +
      ((withDaySeparators(msgs, m =>
        tippableBubble(m, '<div class="bubble ' + (m.out ? 'out' : '') + (m.unavailable ? ' unavailable' : '') + (parsePollMessage(m) ? ' poll-bubble' : '') + (mentionsMe(grp, m) ? ' mentioned-me' : '') + '"' + ' data-message="' + esc(m.txHash) + '"' + (!m.out ? ' data-group-user="' + esc(m.from) + '"' : '') + '>' + 
        (!m.out ? '<div class="sender"><span class="person-label">' + avatarHtml(m.from, 'avatar-sm') + esc(peerName(m.from)) + roleHtml(grp, m.from) + (isGroupBanned(grp, m.from) ? ' · banned' : '') + '</span><span style="display:flex;gap:6px"><button type="button" class="hide-u" data-hide-user="' + esc(m.from) + '">Hide user</button>' +
          ((canModerate(grp, m.from) || canManageRole(grp, m.from)) ? '<button type="button" class="hide-u" data-group-menu="' + esc(m.from) + '" aria-label="Message menu">Menu</button>' : '') + '</span></div>' : '') +
        (m.out ? '<div class="sender"><span class="person-label">' + avatarHtml(m.from, 'avatar-sm') + esc('You') + roleHtml(grp, m.from) + '</span></div>' : '') +
        quoteHtml(m) + (parsePollMessage(m) ? pollCard(grp, m, groupPolls) : mentionMessageHtml(grp, m) + (!parseGroupControl(m.text) && !keyRequestTextMatches(m.text) ? translationHtml(m, m.text) : '')) + tipMarker(m) +
        '<div class="meta"><span>' + fmtTime(m.date) + '</span><span>e' + (m.epoch || 1) + ' #' + (m.n || 0) + '</span><span class="ok">sealed ✓</span></div></div>')
      ) || '<div class="day">' + (bannedMsgs.length ? 'No visible messages in this group.' : 'No messages in this group yet.') + '</div>')) +
      '</div>' +
      '<div class="composer">' +
      (iAmBanned ? '<div class="banner err" id="banned-self" style="margin:6px 0">You are banned in this group. Orbit Chat blocks you from sending messages here.</div>' : '') +
      replyBar() +
      '<div id="emoji-panel">' + emojiPanel() + '</div>' +
      '<form class="compose" id="group-send-form">' +
      (canCreatePoll(grp) ? '<button class="btn secondary group-plus" type="button" id="group-plus" aria-label="More actions" aria-haspopup="menu">' + ic('plus') + '</button>' : '') + '<input class="input msg-in" id="inp-msg" placeholder="' + (iAmBanned ? 'You are banned in this group' : 'Write to group…') + '" autocomplete="off"' + (iAmBanned ? ' disabled' : '') + '>' +
      '<button class="emoji-btn" type="button" id="btn-emoji" aria-label="Emoji" aria-expanded="' + !!S.emojiOpen + '">😊</button>' +
      '<button class="btn send" type="submit" ' + (S.sending || iAmBanned ? 'disabled' : '') + '>' + ic('send') + '</button></form>' +
      '<div class="cost"><span>≈ 0.00024 XAH / msg · Sender Keys</span><span>' + ic('lock') + ' Signed on device</span></div>' +
      '</div>';
  }

  const view = currentView();
  if (background && lastView === view) {
    const template = document.createElement('template');
    template.innerHTML = '<div class="phone">' + body + renderModal() + '</div>';
    enhanceAddresses(template.content);
    for (const next of template.content.querySelectorAll('[data-live]')) {
      const current = root.querySelector('[data-live="' + next.getAttribute('data-live') + '"]');
      if (!current || current.innerHTML === next.innerHTML) continue;
      const isMessages = next.id === 'msg-list';
      const follow = isMessages && current.scrollHeight - current.scrollTop - current.clientHeight < 80;
      current.innerHTML = next.innerHTML;
      wirePeerLinks(current);
      for (const el of current.querySelectorAll('[data-retry-invite]'))
        el.onclick = () => retryGroupInvite(el.getAttribute('data-retry-invite'));
      if (current.id === 'avatar-settings') wireAvatarSettings();
      if (follow) current.scrollTop = current.scrollHeight;
    }
    for (const selector of ['#reg-form button[type=submit]', '#nick-form button[type=submit]', '.send', '#group-send-form #inp-msg']) {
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
  enhanceAddresses(root);
  for (const el of root.querySelectorAll('input[id]:not([type=file]):not([type=checkbox])')) {
    if (el.id.startsWith('pay-')) continue;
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

function retryGroupInvite(user) {
  const grp = S.groups[S.activeGroup];
  if (!grp) return;
  const record = grp.inviteOutbox?.[user];
  const approval = !!record?.approval && !(grp.members || []).includes(user) &&
    (grp.requests || []).some(r => r.addr === user);
  return doInviteMember(grp, user, approval, true);
}
function wireEvents() {
  wireAvatarSettings();
  wireGroupAvatar();
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  if (!IS_MAINNET) {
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
  }
  on('btn-xaman-signin', 'click', async () => {
    try { await startXamanSignIn(); }
    catch (e) { setStatus(e.message || String(e), true); }
  });
  on('btn-xaman-cancel', 'click', () => {
    stopBindingWatch();
    clearPendingBinding();
    clearDraft('xaman-pass'); clearDraft('xaman-pass2');
    S.screen = 'login'; S.xamanPendingMain = null; S.errorMsg = ''; S.statusMsg = ''; render();
  });
  on('btn-xaman-unlock', 'click', async () => {
    const password = document.getElementById('xaman-pass')?.value || '';
    try {
      const restored = await restoreChatWallet(S.xamanPendingMain, password);
      if (restored.status === 'ok') clearPendingBinding();
      if (restored.status !== 'ok') throw new Error(restored.status === 'revoked' ? 'This binding was revoked. Create a new chat wallet.' : 'No chat wallet binding was found.');
      S.errorMsg = '';
      await initWallet(restored.wallet, S.xamanPendingMain);
    } catch (e) { setStatus(e.message || String(e), true); }
  });
  on('btn-xaman-forgot', 'click', () => {
    clearPendingBinding();
    S.screen = 'xaman-create'; S.xamanReplace = true; S.errorMsg = ''; S.statusMsg = ''; render();
  });
  on('btn-xaman-create', 'click', async () => {
    const password = document.getElementById('xaman-pass')?.value || '';
    const again = document.getElementById('xaman-pass2')?.value || '';
    try {
      if (password !== again) throw new Error('The passwords do not match.');
      if (S.xamanCreating) return;
      const main = S.xamanPendingMain;
      requireXamanAuth(main);
      S.xamanCreating = true;
      let created;
      try {
        created = await createChatWallet(password);
        if (S.screen !== 'xaman-create' || S.xamanPendingMain !== main) return;
        savePendingBinding({ main, chat: created.wallet.address, blob: created.blob, url: null });
        S.xamanPendingWallet = created.wallet;
        S.xamanPendingBlob = created.blob;
        S.xamanSignUrl = null;
        clearDraft('xaman-pass');
        clearDraft('xaman-pass2');
        watchPendingBinding(main, created.wallet);
        render();
        await requestPendingBinding();
      } finally {
        S.xamanCreating = false;
        if (S.screen === 'xaman-create') render();
      }
    } catch (e) { setStatus(e.message || String(e), true); render(); }
  });
  on('btn-xaman-retry-bind', 'click', async () => {
    if (S.xamanCreating) return;
    S.xamanCreating = true;
    try { await requestPendingBinding(); }
    catch (e) { setStatus(e.message || String(e), true); }
    finally { S.xamanCreating = false; if (S.screen === 'xaman-create') render(); }
  });
  on('btn-xaman-check', 'click', async () => {
    try {
      const main = S.xamanPendingMain;
      const latest = await latestBinding(main);
      forgetBindings(main);
      if (!latest || latest.op !== 'bind') throw new Error('No binding is on the ledger yet.');
      const wallet = S.xamanPendingWallet;
      if (!wallet) {
        const saved = readPendingBinding();
        if (saved?.main === main && latest.chat === saved.chat && latest.blob === saved.blob) {
          stopBindingWatch(); S.errorMsg = ''; S.statusMsg = ''; S.screen = 'xaman-restore'; render(); return;
        }
        throw new Error('No binding is on the ledger yet.');
      }
      if (!pendingMatches(latest, main, wallet)) throw new Error('The latest binding is for a different chat wallet.');
      stopBindingWatch();
      await finishBinding(wallet, main);
    } catch (e) { setStatus(e.message || String(e), true); }
  });
  on('btn-withdraw-main', 'click', async () => {
    const w = S.wallet;
    const main = S.xamanMain;
    if (!w || withdrawalsInFlight.has(w.address)) return;
    S.withdrawalFeedback = null;
    S.errorMsg = '';
    S.statusMsg = '';
    withdrawalsInFlight.add(w.address);
    render();
    try {
      if (!main) throw new Error('No linked main address.');
      const result = await withdrawToMain(w, main);
      if (S.wallet !== w) return;
      S.balanceDrops = result.balanceDrops;
      const record = {
        txHash: result.hash, peerAddr: main, from: w.address, to: main,
        date: result.date || Math.floor(Date.now() / 1000) - RIPPLE_EPOCH,
        out: true, ledger: result.ledger || 0, index: result.index || 0,
        payment: true, drops: result.drops,
      };
      w.confirmedWithdrawals = [...(w.confirmedWithdrawals || []), record];
      if (S.historyCache) {
        const payments = S.historyCache.payments || [];
        if (!payments.some(p => p.txHash === record.txHash)) S.historyCache.payments = [...payments, record];
        try { await S.store.put('meta', S.historyCache); }
        catch (err) { console.warn('Could not save withdrawal history', err); }
      }
      if (S.wallet !== w) return;
      S.withdrawalFeedback = { chat: w.address, hash: result.hash, drops: result.drops, balanceDrops: result.balanceDrops };
      syncAll();
    } catch (e) {
      if (S.wallet === w) S.withdrawalFeedback = { chat: w.address, error: 'Withdrawal failed: ' + (e.message || String(e)) };
    } finally {
      withdrawalsInFlight.delete(w.address);
      if (S.wallet === w) render();
    }
  });
  on('btn-close-chat', 'click', async () => {
    if (closingChatWallet) return;
    closingChatWallet = true;
    try {
      const w = S.wallet;
      const main = S.xamanMain;
      if (!w) return;
      if (!main) throw new Error('No linked main address.');
      if (!(await deletableAccountsEnabled())) { S.deletableAccounts = false; setStatus('not available on this network yet', true); return; }
      if (!confirm('Close the chat wallet? The remaining balance goes to your main address. This costs a small network fee. Local chat data and notifications for this wallet will be deleted.')) return;
      await closeChatWallet(w, main);
      const store = S.wallet === w || S.wallet?.address === w.address ? S.store : null;
      try { store?.db?.close(); } catch {}
      if (S.wallet?.address === w.address) {
        if (S.pollTimer) clearInterval(S.pollTimer);
        stopLiveUpdates();
        stopBindingWatch();
        for (const key of [...drafts.keys()]) {
          if (key.startsWith(w.address + ':')) drafts.delete(key);
        }
        for (const el of document.querySelectorAll('#app input[data-draft-key]')) delete el.dataset.draftKey;
        S.wallet = null; S.id = null; S.store = null; S.modal = null; S.screen = 'login';
        S.xamanMain = null; S.xamanPendingWallet = null; S.xamanPendingMain = null;
        S.xamanTopup = null; S.xamanTopupChoice = null; S.historyCache = null;
        S.pinnedChats = []; S.sessions = {}; S.messages = []; S.groups = {};
        S.registrationFailed = false; S.registering = false;
        S.keyRegistered = false; S.registrationChecked = null; S.directoryFor = null;
        S.search = ''; S.activated = false; S.statusMsg = ''; S.errorMsg = '';
      }
      const notifications = removeClosedWalletNotifications(w);
      const wiped = await wipeClosedWallet(w, main);
      render();
      const notified = await notifications;
      const problems = [];
      if (!wiped) problems.push('Some local data could not be deleted from this browser.');
      if (!notified) problems.push('Notifications could not be deleted. Open Notifications and turn them off.');
      if (problems.length) setStatus('Chat wallet closed. ' + problems.join(' '), true);
      else setStatus('Chat wallet closed. Local data and notifications were deleted.');
    } catch (e) { setStatus(e.message || String(e), true); }
    finally { closingChatWallet = false; }
  });
  on('btn-revoke-binding', 'click', async () => {
    try {
      if (!savedJwt()) throw new Error('Revoking the binding needs a Xaman signature from the main wallet.');
      requireXamanAuth(S.xamanMain);
      const payload = await createXamanPayload(revokeTxJson(), 'Revoke the Orbit Chat wallet binding', S.xamanMain);
      S.xamanRevoke = { main: S.xamanMain, url: xamanLink(payload) };
      setStatus('Tap Sign revocation in Xaman to revoke this chat wallet.');
      render();
    } catch (e) { setStatus(e.message || String(e), true); }
  });
  if (!IS_MAINNET) on('btn-copy-seed', 'click', () => { if (S.wallet) navigator.clipboard?.writeText(S.wallet.seed); setStatus('Key copied to clipboard'); });
  if (!IS_MAINNET) on('btn-dl-seed', 'click', downloadKeyBackup);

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
  on('btn-account-logout', 'click', () => { S.logoutShowKey = false; S.modal = 'logout-confirm'; render(); });
  if (!IS_MAINNET) on('btn-logout-show-key', 'click', () => { S.logoutShowKey = true; render(); });
  on('btn-confirm-logout', 'click', async () => {
    const addr = S.wallet?.address;
    const pins = [...(S.pinnedChats || [])];
    if (S.pollTimer) clearInterval(S.pollTimer);
    stopLiveUpdates();
    try { S.store?.db?.close(); } catch {}
    lsDel(SEED_KEY);
    lsDel(XAMAN_SESSION_KEY);
    clearJwt();
    forgetTopup();
    if (addr) {
      await deleteStore(addr);
      if (pins.length) {
        try {
          const store = await openStore(addr);
          await store.put('meta', { key: 'pinned-chats-v1:' + APP_ACCOUNT, items: pins });
          try { store.db?.close(); } catch {}
        } catch {}
      }
    }
    S.xamanMain = null;
    S.xamanPendingWallet = null;
    S.xamanPendingMain = null;
    S.logoutShowKey = false;
    for (const key of [...drafts.keys()]) {
      if (!addr || key.startsWith(addr + ':')) drafts.delete(key);
    }
    S.wallet = null; S.id = null; S.store = null; S.modal = null; S.screen = 'login';
    S.pinnedChats = [];
    S.sessions = {}; S.messages = []; S.groups = {};
    S.registrationFailed = false; S.registering = false;
    S.keyRegistered = false; S.registrationChecked = null; S.directoryFor = null; S.search = ''; S.activated = false; S.statusMsg = ''; S.errorMsg = '';
    render();
  });
  on('btn-logout', 'click', () => {
    if (S.pollTimer) clearInterval(S.pollTimer);
    stopLiveUpdates();
    lsDel(SEED_KEY);
    lsDel(XAMAN_SESSION_KEY);
    clearJwt();
    forgetTopup();
    S.xamanMain = null;
    S.xamanPendingWallet = null;
    S.xamanPendingMain = null;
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
  on('btn-activate-logout', 'click', () => {
    if (S.pollTimer) clearInterval(S.pollTimer);
    stopLiveUpdates();
    lsDel(SEED_KEY); lsDel(XAMAN_SESSION_KEY); clearJwt(); forgetTopup();
    S.wallet = null; S.id = null; S.store = null; S.modal = null; S.xamanMain = null;
    S.screen = 'login'; S.keyRegistered = false; S.activated = false;
    S.statusMsg = ''; S.errorMsg = '';
    render();
  });
  on('btn-help', 'click', () => { S.helpReturn = S.screen; S.screen = 'help'; render(); });
  on('btn-help-back', 'click', () => {
    const back = S.helpReturn || 'login';
    S.screen = S.wallet && (back === 'activate' || back === 'register')
      ? (S.keyRegistered ? 'chats' : S.activated ? 'register' : 'activate') : back;
    render();
  });
  on('enhanced-security', 'change', e => {
    S.enhancedSecurity = e.target.checked;
    const latest = latestSentHistory();
    S.historySetting = { key: 'settings', enhancedSecurity: S.enhancedSecurity, after: latest?.pos || [0, 0], ...(S.historyDiscovered ? {} : { pending: true }) };
    S.store.put('meta', S.historySetting).catch(console.warn);
    setStatus(S.enhancedSecurity
      ? 'Enhanced security ON: next messages use Double Ratchet with no ledger archive.'
      : (IS_MAINNET ? 'Saved history ON (default): next messages use static pair key, readable on any device after signing in with Xaman and entering your chat password.' : 'Saved history ON (default): next messages use static pair key, readable on any device with your seed.'));
  });
  on('btn-new-group', 'click', () => { S.modal = 'create-group'; render(); });
  on('btn-open-catalog', 'click', () => { S.modal = 'join-group'; S.joinTab = 'catalog'; doOpenCatalog(false); });
  on('btn-group-info', 'click', () => { S.modal = 'group-info'; render(); });
  on('btn-do-create-group', 'click', () => {
    const name = document.getElementById('cg-name')?.value || '';
    const desc = document.getElementById('cg-desc')?.value || '';
    const isPublic = !!document.getElementById('cg-public')?.checked;
    doCreateGroup(name, desc, isPublic);
  });
  for (const el of document.querySelectorAll('[data-jtab]')) {
    el.addEventListener('click', () => {
      S.joinTab = el.getAttribute('data-jtab');
      if (S.joinTab === 'catalog' && !S.catalog.length) doOpenCatalog(false);
      else render();
    });
  }
  on('btn-refresh-cat', 'click', () => doOpenCatalog(true));
  for (const el of document.querySelectorAll('[data-join-cat]')) {
    el.addEventListener('click', async () => {
      const addr = el.getAttribute('data-join-cat');
      const item = S.catalog.find(x => x.addr === addr);
      if (!item) return;
      if (!await joinGroup({ addr: item.addr, name: item.name, desc: item.desc, secretB64: item.secretB64, epoch: 1, isPublic: true })) return;
      await saveGroups();
      S.modal = null;
      S.activeGroup = item.addr;
      S.screen = 'group';
      render();
      syncAll();
    });
  }
  on('btn-do-join-link', 'click', async () => {
    const raw = document.getElementById('jg-link')?.value || '';
    const parsed = parseInviteLink(raw);
    if (!parsed) { setStatus('Invalid invite link.', true); return; }
    if (!await joinGroup(parsed)) return;
    await saveGroups();
    S.modal = null;
    S.activeGroup = parsed.addr;
    S.screen = 'group';
    setStatus('Joined group ' + parsed.name + ' ✓');
    syncAll();
  });
  on('btn-do-join-req', 'click', async () => {
    const addr = (document.getElementById('jr-addr')?.value || '').trim();
    const adminAddr = (document.getElementById('jr-admin')?.value || '').trim();
    const note = document.getElementById('jr-note')?.value || '';
    try {
      let adminXPub = null;
      if (adminAddr && isValidAddress(adminAddr)) {
        const ak = await fetchPeerKeys(adminAddr);
        if (ak) adminXPub = ak.xPub;
      }
      await sendJoinRequest(S.wallet, addr, adminXPub, note);
      S.modal = null;
      setStatus('Join request sent to ' + shortAddr(addr) + ' ✓');
    } catch (err) { setStatus('Join request failed: ' + (err.message || err), true); }
  });
  on('grp-mute', 'change', async e => {
    const grp = S.groups[S.activeGroup];
    if (!grp) return;
    grp.muted = e.target.checked;
    await saveGroups();
    render();
  });
  on('btn-copy-glink', 'click', () => {
    const grp = S.groups[S.activeGroup];
    if (grp) navigator.clipboard?.writeText(makeInviteLink(grp));
    setStatus('Invite link copied ✓');
  });
  on('btn-gi-send', 'click', () => {
    const grp = S.groups[S.activeGroup];
    const addr = (document.getElementById('gi-addr')?.value || '').trim();
    if (grp) doInviteMember(grp, addr);
  });
  for (const el of document.querySelectorAll('[data-remove-member]')) {
    el.addEventListener('click', () => {
      const grp = S.groups[S.activeGroup];
      if (grp) doRemoveMember(grp, el.getAttribute('data-remove-member'));
    });
  }
  for (const el of document.querySelectorAll('[data-approve-req]')) {
    el.addEventListener('click', () => {
      const grp = S.groups[S.activeGroup];
      if (grp) doInviteMember(grp, el.getAttribute('data-approve-req'), true);
    });
  }
  for (const el of document.querySelectorAll('[data-reject-req]')) {
    el.addEventListener('click', () => askGroupAction('reject', el.getAttribute('data-reject-req')));
  }
  for (const el of document.querySelectorAll('[data-leave-successor]')) {
    el.addEventListener('click', () => {
      if (!S.groupBusy) askGroupAction('leave', el.getAttribute('data-leave-successor'));
    });
  }
  on('btn-group-action-confirm', 'click', confirmGroupAction);
  on('btn-group-action-cancel', 'click', () => {
    if (!S.groupBusy) {
      S.modal = S.groupAction?.type === 'avatar' && S.groupAvatarPicker ? 'group-avatar' : 'group-info';
      render();
    }
  });
  on('btn-menu-hide-user', 'click', async () => {
    const u = S.groupAction?.user;
    if (!u) return;
    S.hiddenUsers[u] = true;
    await saveHiddenUsers();
    S.modal = null;
    setStatus('Hid messages from ' + peerName(u) + ' on this device.');
    render();
  });
  on('btn-leave-group', 'click', startLeaveGroup);
  for (const el of document.querySelectorAll('[data-retry-invite]')) {
    el.onclick = () => retryGroupInvite(el.getAttribute('data-retry-invite'));
  }
  for (const el of document.querySelectorAll('[data-hide-user]')) {
    el.addEventListener('click', async () => {
      const u = el.getAttribute('data-hide-user');
      S.hiddenUsers[u] = true;
      await saveHiddenUsers();
      setStatus('Hid messages from ' + peerName(u) + ' on this device.');
    });
  }
  for (const el of document.querySelectorAll('[data-unhide-user]')) {
    el.addEventListener('click', async () => {
      const u = el.getAttribute('data-unhide-user');
      delete S.hiddenUsers[u];
      await saveHiddenUsers();
      render();
    });
  }
  on('group-send-form', 'submit', async e => {
    e.preventDefault();
    const inp = document.getElementById('inp-msg');
    const txt = inp?.value || '';
    const grp = S.groups[S.activeGroup];
    if (!txt.trim() || !grp || S.sending) return;
    if (parsePollMessage({ isGroup: true, text: txt.trim() })) { setStatus('Use the + menu to create a poll and the poll card to vote.', true); return; }
    if (parsePinMessage({ isGroup: true, text: txt.trim() })) { setStatus('Use the message menu to pin or unpin a message.', true); return; }
    if (groupUnavailable(grp)) { setStatus('This group is deleted or unavailable.', true); return; }
    if (isGroupBanned(grp, S.wallet.address)) { setStatus('You are banned in this group. Orbit Chat blocks you from sending messages here.', true); return; }
    let mentions;
    try {
      mentions = collectMentions(grp, txt);
      if (mentions.length > 10) throw new Error('A message can contain up to 10 mentions.');
    } catch (err) { setStatus(String(err.message || err), true); return; }
    clearDraft('inp-msg');
    S.sending = true;
    const selectedReply = currentReply();
    setStatus('Encrypting & sealing group message…');
    try {
      const { res, msg } = await sendGroupMessage(S.wallet, grp, txt, S.messages, selectedReply, mentions, S.xamanMain ? [claimMemo(S.xamanMain)] : []);
      await saveMessage(msg);
      if (S.reply === selectedReply) S.reply = null;
      sortMessages();
      markRead(grp.addr);
      S.balanceDrops -= Number(res.fee || 0);
      setStatus('Sealed on ledger ✓ (' + (res.fee / 1e6).toFixed(6) + ' XAH)');
    } catch (err) {
      setStatus('Group send failed: ' + (err.message || err), true);
    } finally {
      S.sending = false;
      render(true);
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
      if (e.target === el && !groupFeedback) { S.modal = null; render(); }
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
    enhancedSecurity: S.enhancedSecurity,
    sessions: S.sessions,
    groups: S.groups,
    messages: S.messages,
    unreadTotal: totalUnread(),
    unreadByAddr: Object.fromEntries([...Object.keys(S.sessions), ...Object.keys(S.groups)].map(a => [a, unreadCount(a)])),
    errorMsg: S.errorMsg,
    statusMsg: S.statusMsg,
  }),
  syncNow: () => syncAll(),
  makeInviteLink: addr => S.groups[addr] ? makeInviteLink(S.groups[addr]) : '',
};
const bootInv = parseInviteLink(window.location.hash || '');
if (bootInv) S.pendingInviteLink = bootInv;

// Boot: restore wallet from localStorage if present
async function beginXamanMain(main) {
  stopBindingWatch();
  const saved = readPendingBinding();
  if (saved?.main === main && await resumePendingBinding()) return;
  if (saved) lsDel(XAMAN_PENDING_KEY);
  S.xamanPendingMain = main;
  forgetBindings(main);
  const latest = await latestBinding(main);
  S.errorMsg = '';
  S.statusMsg = '';
  S.screen = latest && latest.op === 'bind' ? 'xaman-restore' : 'xaman-create';
  render();
}

const savedXaman = lsGet(XAMAN_SESSION_KEY);
const savedSeed = lsGet(SEED_KEY);
const oauthReturn = ['code', 'authorization_code', 'error'].some(k => new URLSearchParams(location.search).has(k)) ||
  ['code', 'authorization_code'].some(k => new URLSearchParams(location.hash.slice(1)).has(k));
const pendingOnBoot = !savedXaman && !savedSeed && !oauthReturn && readPendingBinding() && savedJwt()?.account === readPendingBinding()?.main;
let bootRestored;
if (savedXaman) {
  bootRestored = (async () => {
    try {
      const rec = JSON.parse(savedXaman);
      const w = await walletFromSeed(rec.seed);
      await initWallet(w, rec.main);
    } catch (e) {
      render();
      setStatus(e.message || String(e), true);
    }
  })();
} else if (savedSeed) {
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
} else if (pendingOnBoot) {
  resumePendingBinding();
} else {
  render();
}

(async () => {
  try {
    const signed = await finishXamanSignIn();
    if (signed?.account) {
      if (bootRestored) {
        // Wait only until the saved wallet is available; its initial sync can continue.
        for (let i = 0; i < 100 && !S.wallet?.address; i++) await new Promise(r => setTimeout(r, 50));
      }
      if (S.wallet && S.xamanMain === signed.account) {
        forgetBindings(signed.account);
        const latest = await latestBinding(signed.account);
        if (latest?.op === 'bind' && latest.chat === S.wallet.address) {
          S.errorMsg = '';
          S.statusMsg = 'Signed in with Xaman.';
          render();
          return;
        }
      }
      if (bootRestored && savedXaman && S.wallet) {
        // A different Xaman account must not overwrite the wallet while the old one is loading.
        await bootRestored;
      }
      await beginXamanMain(signed.account);
    }
  } catch (e) {
    setStatus(e.message || String(e), true);
  }
})();
