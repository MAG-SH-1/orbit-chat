import { APP_ACCOUNT, rpc, utf8, fromUtf8, fromHex, toHex, concat } from './xahau.js';

const OP_REG = toHex(utf8('REG'));

export function param(tx, name) {
  const n = toHex(utf8(name));
  for (const item of tx.HookParameters || []) {
    const p = item.HookParameter;
    if (p && p.HookParameterName === n) return p.HookParameterValue;
  }
  return null;
}

export function validateNick(nick) {
  if (utf8(nick).length > 24) throw new Error('Public nickname can be at most 24 bytes.');
  if (nick && !/^[A-Za-z0-9_ -]+$/.test(nick)) throw new Error('Use letters A-Z, numbers, spaces, _ or - in your public nickname.');
  if (nick !== nick.trim()) throw new Error('Remove spaces at the beginning or end of your public nickname.');
  return nick;
}

export function registrationBlob(id, nick) {
  return concat(id.xPub, id.kemPub, utf8(validateNick(nick)));
}

export function parseRegistration(entry) {
  const tx = entry.tx || entry.tx_json;
  if (!tx || entry.meta?.TransactionResult !== 'tesSUCCESS') return null;
  if (tx.TransactionType !== 'Invoke' || tx.Destination !== APP_ACCOUNT || param(tx, 'OP') !== OP_REG) return null;
  const blobHex = tx.Blob || '';
  const b = fromHex(blobHex);
  let xPub, kemPub, nick = '', legacy = false;
  if (b.length >= 1216 && b.length <= 1240) {
    xPub = b.slice(0, 32);
    kemPub = b.slice(32, 1216);
    nick = fromUtf8(b.slice(1216));
  } else if (b.length >= 1184 && b.length <= 1200) {
    // Registrations made before the stateless hook stored the X25519 key in a parameter.
    const x = param(tx, 'XPK');
    if (!x || x.length !== 64) return null;
    xPub = fromHex(x);
    kemPub = b.slice(0, 1184);
    legacy = true;
  } else return null;
  const modeHex = param(tx, 'AvatarMode');
  const mode = modeHex ? fromUtf8(fromHex(modeHex)) : '';
  const token = (param(tx, 'URITokenID') || '').toUpperCase();
  return {
    addr: tx.Account,
    xPub,
    kemPub,
    nick,
    legacy,
    ...(['nft', 'gravatar', 'identicon'].includes(mode) ? { avatarMode: mode } : {}),
    ...(/^[0-9A-F]{64}$/.test(token) ? { uriTokenId: token } : {}),
    regTxHash: tx.hash || entry.hash,
    ledger: tx.ledger_index ?? tx.inLedger ?? entry.ledger_index ?? 0,
    index: entry.meta?.TransactionIndex ?? 0,
  };
}

export function position(entry) {
  const tx = entry.tx || entry.tx_json || {};
  return [tx.ledger_index ?? tx.inLedger ?? entry.ledger_index ?? 0, entry.meta?.TransactionIndex ?? 0];
}
function compare(a, b) {
  return (a[0] - b[0]) || (a[1] - b[1]);
}
const pos = r => [r.ledger, r.index];

export async function history(account, { forward = true, min = -1 } = {}) {
  const out = [];
  let marker;
  do {
    const r = await rpc('account_tx', {
      account, ledger_index_min: min, ledger_index_max: -1, limit: 200, forward,
      ...(marker ? { marker } : {}),
    });
    if (!r.transactions) throw new Error('Could not read ledger history: ' + (r.error || 'unknown error'));
    out.push(...r.transactions);
    marker = r.marker;
  } while (marker);
  return out;
}

// Always read the peer's own history so a re-registration takes effect immediately.
export async function latestRegistration(addr, before = null) {
  let marker;
  do {
    const r = await rpc('account_tx', {
      account: addr, ledger_index_min: -1, ledger_index_max: -1,
      limit: 200, forward: false, ...(marker ? { marker } : {}),
    });
    if (!r.transactions) throw new Error('Could not read registration history: ' + (r.error || 'unknown error'));
    for (const e of r.transactions) {
      const reg = parseRegistration(e);
      if (reg && reg.addr === addr && (!before || compare(pos(reg), before) < 0)) return reg;
    }
    marker = r.marker;
  } while (marker);
  return null;
}

const serial = r => ({ ...r, xPub: toHex(r.xPub), kemPub: toHex(r.kemPub) });
const deserial = r => ({ ...r, xPub: fromHex(r.xPub), kemPub: fromHex(r.kemPub) });

export const directory = new Map();
let scannedLedger = -1;
let scannedAt = 0;
let loading = null;
export let directoryLimited = false;

export function remember(reg) {
  const old = directory.get(reg.addr);
  if (!old || compare(pos(reg), pos(old)) >= 0) directory.set(reg.addr, reg);
}

export function publicName(addr, fallback) {
  const nick = directory.get(addr)?.nick;
  return nick ? nick + '·' + addr.slice(-2) : fallback;
}

let restoredFor = null;
export async function refreshDirectory(store, force = false) {
  if (loading) return loading;
  if (!force && scannedAt && Date.now() - scannedAt < 15000) return;
  loading = (async () => {
    try {
      if (store && restoredFor !== store) {
        restoredFor = store;
        try {
          const c = await store.get('meta', 'directory-v2:' + APP_ACCOUNT);
          if (c) {
            for (const r of c.users || []) remember(deserial(r));
            scannedLedger = Math.max(scannedLedger, c.ledger);
          }
        } catch {}
      }
      // Nickname search: newest first, at most three pages of 100 transactions.
      let marker, newest = scannedLedger;
      let limited = false;
      for (let page = 0; page < 3; page++) {
        const r = await rpc('account_tx', {
          account: APP_ACCOUNT, ledger_index_min: -1, ledger_index_max: -1,
          limit: 100, forward: false, ...(marker ? { marker } : {}),
        });
        if (!r.transactions) throw new Error('Could not read nickname directory: ' + (r.error || 'unknown error'));
        let reachedCache = false;
        for (const e of r.transactions) {
          if (e.validated === false) continue;
          const [ledger] = position(e);
          newest = Math.max(newest, ledger);
          if (ledger < scannedLedger) { reachedCache = true; break; }
          try {
            const reg = parseRegistration(e);
            if (reg) remember(reg);
          } catch {}
        }
        marker = r.marker;
        if (reachedCache || !marker) break;
        if (page === 2) limited = true;
      }
      directoryLimited = directoryLimited || limited;
      scannedLedger = newest;
      scannedAt = Date.now();
      if (store) {
        try {
          await store.put('meta', {
            key: 'directory-v2:' + APP_ACCOUNT,
            ledger: scannedLedger,
            users: [...directory.values()].map(serial),
          });
        } catch {}
      }
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// A rejected registration leaves no registration state; the ledger still shows that it failed.
export async function hadFailedRegistration(addr) {
  let marker;
  do {
    const r = await rpc('account_tx', {
      account: addr, ledger_index_min: -1, ledger_index_max: -1,
      limit: 200, forward: false, ...(marker ? { marker } : {}),
    });
    if (!r.transactions) throw new Error('Could not read registration history: ' + (r.error || 'unknown error'));
    for (const e of r.transactions) {
      const tx = e.tx || e.tx_json;
      if (tx?.Account === addr && tx.TransactionType === 'Invoke' && tx.Destination === APP_ACCOUNT &&
          param(tx, 'OP') === OP_REG && e.meta?.TransactionResult !== 'tesSUCCESS') return true;
    }
    marker = r.marker;
  } while (marker);
  return false;
}
