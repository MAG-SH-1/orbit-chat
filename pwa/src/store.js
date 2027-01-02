import { storageKey } from './network.js';
// IndexedDB persistence with automatic in-memory fallback for sandboxed iframes (e.g. xahauwin inline preview)
const DB_PREFIX = 'orbit_chat_v1_';

class MemStore {
  constructor() {
    this.persistent = false;
    this.data = { sessions: new Map(), messages: new Map(), peers: new Map(), meta: new Map() };
  }
  async get(s, k) { return this.data[s].get(k); }
  async put(s, v) {
    const k = v[({ sessions: 'peerAddr', messages: 'txHash', peers: 'addr', meta: 'key' })[s]];
    this.data[s].set(k, v);
  }
  async getAll(s) { return [...this.data[s].values()]; }
}

class IDBStore {
  constructor(db) { this.db = db; this.persistent = true; }
  _tx(storeName, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, mode);
      const st = tx.objectStore(storeName);
      const req = fn(st);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  get(s, k) { return this._tx(s, 'readonly', st => st.get(k)); }
  put(s, v) { return this._tx(s, 'readwrite', st => st.put(v)); }
  getAll(s) { return this._tx(s, 'readonly', st => st.getAll()); }
}

export function openStore(walletAddr) {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(storageKey(DB_PREFIX) + walletAddr, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'peerAddr' });
        if (!db.objectStoreNames.contains('messages')) db.createObjectStore('messages', { keyPath: 'txHash' });
        if (!db.objectStoreNames.contains('peers')) db.createObjectStore('peers', { keyPath: 'addr' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(new IDBStore(db));
      };
      req.onerror = () => resolve(new MemStore());
    } catch {
      resolve(new MemStore());
    }
  });
}

export function deleteStore(walletAddr) {
  return new Promise(resolve => {
    try {
      const req = indexedDB.deleteDatabase(storageKey(DB_PREFIX) + walletAddr);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
