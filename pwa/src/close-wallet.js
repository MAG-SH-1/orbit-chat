
import { IS_MAINNET, storageKey } from './network.js';
import { deleteStore } from './store.js';

const network = IS_MAINNET ? 'mainnet' : 'testnet';
const b64u = bytes => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};
const parse = raw => { try { return JSON.parse(raw || 'null'); } catch { return null; } };

export async function removeClosedWalletNotifications(w) {
  const timestamp = Date.now();
  const message = JSON.stringify(['Orbit Chat Notify close wallet v1', timestamp, network, w.address]);
  const body = {
    network, account: w.address, timestamp,
    publicKey: b64u(w.pubKey),
    signature: b64u(w.sign(new TextEncoder().encode(message))),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch('https://orbit-chat-notify.pages.dev/api/close-wallet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (r.ok) return true;
    } catch {}
  }
  return false;
}

function cleanNotificationData(w) {
  return new Promise(resolve => {
    try {
      let created = false;
      const req = indexedDB.open('orbit_notify_v1');
      req.onupgradeneeded = () => { created = true; req.transaction.abort(); };
      req.onerror = () => resolve(created);
      req.onblocked = () => resolve(false);
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains('kv')) { db.close(); resolve(true); return; }
          const tx = db.transaction('kv', 'readwrite');
          const st = tx.objectStore('kv');
          const key = 'signers:' + network;
          const get = st.get(key);
          get.onsuccess = () => {
            if (Array.isArray(get.result)) {
              const rest = get.result.filter(d => d?.account !== w.address);
              if (rest.length) st.put(rest, key); else st.delete(key);
            }
          };
          tx.oncomplete = () => { db.close(); resolve(true); };
          tx.onerror = tx.onabort = () => { db.close(); resolve(false); };
        } catch { db.close(); resolve(false); }
      };
    } catch { resolve(false); }
  });
}

export async function wipeClosedWallet(w, main) {
  let ok = true;
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const storage = window[name];
      const remove = new Set();
      const seedKey = storageKey('orbit_chat_seed_v1');
      const xamanKey = storageKey('orbit_chat_xaman_session_v1');
      if (storage.getItem(seedKey) === w.seed) remove.add(seedKey);
      const x = parse(storage.getItem(xamanKey));
      if (x && (x.seed === w.seed || x.main === main)) remove.add(xamanKey);

      for (const k of ['orbit_xaman_jwt_v1', 'orbit_xaman_pkce_v1']) {
        const key = storageKey(k);
        const v = parse(storage.getItem(key));
        if (storage.getItem(key) !== null && (k === 'orbit_xaman_pkce_v1' || !v?.account || v.account === main))
          remove.add(key);
      }

      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key === null) continue;
        if (IS_MAINNET !== key.startsWith('mainnet_')) continue;
        const value = storage.getItem(key) || '';
        if ([key, value].some(t => t.includes(w.address) || (w.seed && t.includes(w.seed)))) remove.add(key);
      }
      for (const key of remove) storage.removeItem(key);
    } catch { ok = false; }
  }

  if (!(await deleteStore(w.address))) ok = false;
  if (!(await cleanNotificationData(w))) ok = false;
  return ok;
}
