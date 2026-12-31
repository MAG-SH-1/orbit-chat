import { rpc, utf8, fromUtf8, fromHex, isValidAddress } from './xahau.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { md5 } from '@noble/hashes/legacy.js';
import { directory, latestRegistration, remember } from './directory.js';

const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ORBIT_ICON_URL = 'https://orbitchat.cloud/orbit-icon.png';
const ORBIT_ICON_ACCOUNTS = new Set(['roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf', 'rBmiQx9U6iXcWDHu8DRJpUrmzy5itceAus']);
const orbitIconHtml = (size = '') => '<div class="avatar user-avatar' + (size ? ' ' + size : '') + '" data-avatar-kind="orbit"><img src="' + ORBIT_ICON_URL + '" alt="" referrerpolicy="no-referrer"></div>';
const cache = new Map();
const metadata = new Map();
const identicons = new Map();

function identicon(addr) {
  if (identicons.has(addr)) return identicons.get(addr);
  const h = sha256(utf8(String(addr || '')));
  const hue = ((h[0] << 8) | h[1]) % 360;
  let cells = '';
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      const bit = y * 3 + x;
      if (h[2 + (bit >> 3)] & (1 << (bit % 8))) {
        cells += '<rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="1" height="1"/>';
        if (x !== 2) cells += '<rect x="' + (5 - x) + '" y="' + (y + 1) + '" width="1" height="1"/>';
      }
    }
  }
  const svg = '<svg viewBox="0 0 7 7" aria-hidden="true" shape-rendering="crispEdges"><rect width="7" height="7" fill="hsl(' + hue + ',35%,22%)"/><g fill="hsl(' + hue + ',80%,68%)">' + cells + '</g></svg>';
  identicons.set(addr, svg);
  return svg;
}

function candidates(uri, base = '') {
  uri = String(uri || '').trim();
  if (!uri) return [];
  if (new RegExp('^ipfs://', 'i').test(uri)) {
    const path = uri.slice(7).replace(new RegExp('^ipfs/', 'i'), '');
    return path ? GATEWAYS.map(g => g + path) : [];
  }
  if (new RegExp('^data:image/', 'i').test(uri)) return [uri];
  try {
    const u = new URL(uri, base || undefined);
    if (u.protocol === 'https:' || u.protocol === 'http:') return [u.href];
  } catch {}
  return [];
}

function loadImage(url) {
  return new Promise(resolve => {
    const img = new Image();
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      img.onload = img.onerror = null;
      if (!ok) img.src = '';
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 8000);
    img.referrerPolicy = 'no-referrer';
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = url;
  });
}

async function firstImage(urls) {
  for (const url of urls) if (await loadImage(url)) return url;
  return '';
}

export function decodeTokenUri(token) {
  try { return fromUtf8(fromHex(token?.URI || '')); } catch { return ''; }
}

async function resolveNft(uri) {
  uri = String(uri || '').trim();
  if (new RegExp('^data:image/', 'i').test(uri)) {
    const image = await firstImage([uri]);
    return { image, name: '' };
  }
  let urls;
  if (new RegExp('^data:application/json', 'i').test(uri)) urls = [uri];
  else {
    const mapped = uri.startsWith('data:') ? [] : candidates(uri);
    if (!mapped.length) return { image: '', name: '' };
    if (new RegExp('[.](png|jpe?g|gif|webp|avif|svg|bmp)([?#].*)?$', 'i').test(uri)) {
      const image = await firstImage(mapped);
      if (image) return { image, name: '' };
    }
    urls = mapped;
  }
  for (const url of urls) {
    try {
      const r = await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit', signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const type = (r.headers.get('content-type') || '').toLowerCase();
      if (type.startsWith('image/')) {
        try { await r.body?.cancel(); } catch {}
        if (await loadImage(url)) return { image: url, name: '' };
        continue;
      }
      const text = await r.text();
      if (text.length > 1000000) continue;
      let data;
      try { data = JSON.parse(text); } catch {
        if (await loadImage(url)) return { image: url, name: '' };
        continue;
      }
      let image = data?.image ?? data?.image_url ?? data?.imageUrl ?? '';
      if (image && typeof image === 'object') image = image.url || '';
        const base = url.startsWith('data:') ? '' : (r.url || url);
      const urls = [
        ...(typeof data?.thumbnail === 'string' ? candidates(data.thumbnail, base) : []),
        ...(typeof image === 'string' ? candidates(image, base) : []),
      ];
      const resolved = await firstImage([...new Set(urls)]);
      return { image: resolved, name: typeof data?.name === 'string' ? data.name.slice(0, 80) : '' };
    } catch {
      // Some image hosts allow images but do not allow cross-origin metadata requests.
      if (!url.startsWith('data:') && await loadImage(url)) return { image: url, name: '' };
    }
  }
  return { image: '', name: '' };
}

export function nftImage(token) {
  const uri = decodeTokenUri(token);
  if (!metadata.has(uri)) {
    const pending = resolveNft(uri).catch(() => ({ image: '', name: '' })).then(result => {
      // Retry temporary failures on the next refresh.
      if (!result.image && metadata.get(uri) === pending) metadata.delete(uri);
      return result;
    });
    metadata.set(uri, pending);
  }
  return metadata.get(uri);
}

export async function listOwnedTokens(addr) {
  const out = [];
  let marker;
  do {
    const r = await rpc('account_objects', {
      account: addr, type: 'uri_token', ledger_index: 'validated', limit: 200,
      ...(marker ? { marker } : {}),
    });
    if (!r.account_objects) throw new Error('Could not load your NFTs: ' + (r.error || 'unknown error'));
    for (const t of r.account_objects) {
      if (t.LedgerEntryType === 'URIToken' && t.Owner === addr && t.index) out.push(t);
    }
    marker = r.marker;
  } while (marker);
  return out;
}

export async function ownedToken(addr, id) {
  if (!/^[0-9A-F]{64}$/i.test(id || '')) return null;
  const r = await rpc('ledger_entry', { index: id.toUpperCase(), ledger_index: 'validated' });
  if (r.error && r.error !== 'entryNotFound') throw new Error(r.error);
  const t = r.node;
  return t?.LedgerEntryType === 'URIToken' && t.Owner === addr ? t : null;
}

async function resolveAvatar(entry) {
  const linked = await linkedAccounts(entry.addr);
  if (linked) {
    // Xaman-linked users: the linked main address first, then the chat wallet.
    const primary = await resolveOne({ addr: linked.main, fixed: false, reg: null });
    if (primary.kind !== 'identicon') return primary;
    if (linked.chat && linked.chat !== linked.main) return resolveOne({ ...entry, addr: linked.chat });
    return primary;
  }
  return resolveOne(entry);
}

async function resolveOne(entry) {
  const { addr } = entry;
  let reg = directory.get(addr) || null;
  if (!entry.fixed) {
    try {
      const latest = await latestRegistration(addr);
      if (latest) {
        remember(latest);
        reg = directory.get(addr);
      } else reg = null;
    } catch {}
  } else reg = entry.reg;
  const mode = reg?.avatarMode || 'auto';
  if (mode === 'identicon') return { kind: 'identicon', url: '' };
  if ((mode === 'auto' || mode === 'nft') && reg?.uriTokenId) {
    try {
      const token = await ownedToken(addr, reg.uriTokenId);
      if (token) {
        const { image } = await nftImage(token);
        if (image) return { kind: 'nft', url: image };
      }
    } catch {}
  }
  if (mode === 'auto' || mode === 'gravatar') {
    try {
      const r = await rpc('account_info', { account: addr, ledger_index: 'validated' });
      const hash = r.account_data?.EmailHash || '';
      if (/^(?:[0-9a-f]{32}|[0-9a-f]{64})$/i.test(hash)) {
        const url = 'https://www.gravatar.com/avatar/' + hash.toLowerCase() + '?d=404';
        if (await loadImage(url)) return { kind: 'gravatar', url };
      }
    } catch {}
  }
  return { kind: 'identicon', url: '' };
}

function inner(addr, value) {
  return value?.url
    ? '<img src="' + esc(value.url) + '" alt="" referrerpolicy="no-referrer">'
    : identicon(addr);
}

function start(addr, fixed = false, reg = null) {
  const entry = { addr, fixed, reg, value: null };
  cache.set(addr, entry);
  // Defer so the element is inserted before any update.
  setTimeout(async () => {
    let value;
    try { value = await resolveAvatar(entry); }
    catch { value = { kind: 'identicon', url: '' }; }
    if (cache.get(addr) !== entry) return;
    entry.value = value;
    for (const el of document.querySelectorAll('[data-avatar]')) {
      if (el.getAttribute('data-avatar') === addr) {
        el.innerHTML = inner(addr, value);
        el.setAttribute('data-avatar-kind', value.kind);
      }
    }
  }, 0);
  return entry;
}

let linkedMainLookup = async () => null;
export function setAvatarMainLookup(fn) { linkedMainLookup = fn; }
async function linkedAccounts(addr) {
  try {
    const linked = await linkedMainLookup(addr);
    if (linked?.main && linked?.chat && linked.main !== linked.chat) return linked;
  } catch {}
  return null;
}

let avatarAlias = addr => addr;
export function setAvatarAlias(fn) { avatarAlias = fn; }
export function avatarHtml(original, size = '') {
  if (ORBIT_ICON_ACCOUNTS.has(original)) return orbitIconHtml(size);
  const addr = avatarAlias(original) || original;
  if (!isValidAddress(addr)) return '<div class="avatar"></div>';
  const entry = cache.get(addr) || start(addr);
  return '<div class="avatar user-avatar' + (size ? ' ' + size : '') + '" data-avatar="' + esc(addr) +
    '" data-avatar-kind="' + (entry.value?.kind || 'identicon') + '">' + inner(addr, entry.value) + '</div>';
}

export function registrationPublished(reg) {
  const current = cache.get(reg.addr);
  if (current) start(reg.addr, true, reg);
}

export function avatarParameters(reg) {
  const out = [];
  if (reg?.avatarMode && ['nft', 'gravatar', 'identicon'].includes(reg.avatarMode))
    out.push({ name: utf8('AvatarMode'), value: utf8(reg.avatarMode) });
  if (reg?.uriTokenId && (reg.avatarMode === 'nft' || !reg.avatarMode))
    out.push({ name: utf8('URITokenID'), value: fromHex(reg.uriTokenId) });
  return out;
}

export function gravatarHash(email) {
  const clean = String(email || '').trim().toLowerCase();
  const parts = clean.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1].includes('.') || Array.from(clean).some(c => c.trim() === '')) throw new Error('Enter a valid email address.');
  return Array.from(md5(utf8(clean)), b => b.toString(16).padStart(2, '0')).join('');
}

const groupCache = new Map();
export function refreshAvatars(addresses = null) {
  for (const [addr, entry] of cache) {
    if (entry.fixed || (addresses && !addresses.includes(addr))) continue;
    // Keep the displayed image until its replacement has been resolved.
    const next = { addr, fixed: false, reg: null, value: entry.value };
    cache.set(addr, next);
    resolveAvatar(next).then(value => {
      if (cache.get(addr) !== next) return;
      const changed = JSON.stringify(entry.value) !== JSON.stringify(value);
      next.value = value;
      if (changed) for (const el of document.querySelectorAll('[data-avatar]')) {
        if (el.getAttribute('data-avatar') === addr) {
          el.innerHTML = inner(addr, value);
          el.setAttribute('data-avatar-kind', value.kind);
        }
      }
    }).catch(() => {});
  }
  for (const [id, entry] of groupCache) {
    if (!entry.pending && (!addresses || addresses.includes(id.split(':')[0]))) entry.time = 0;
  }
}
export function groupAvatarHtml(addr, avatar = null) {
  // Public Orbit Chat group uses the Orbit icon unless admins set a group avatar.
  if (addr === 'rBmiQx9U6iXcWDHu8DRJpUrmzy5itceAus' && !avatar) return orbitIconHtml();
  if (addr === 'roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf') return orbitIconHtml();
  if (!isValidAddress(addr)) return '<div class="avatar"></div>';
  const id = addr + ':' + JSON.stringify(avatar || null);
  let entry = groupCache.get(id);
  if (avatar && (!entry || (!entry.pending && Date.now() - entry.time > (entry.value?.url ? 60000 : 10000)))) {
    entry = { value: entry?.value || null, time: Date.now(), pending: true };
    groupCache.set(id, entry);
    const current = entry;
    setTimeout(async () => {
      let value = { kind: 'identicon', url: '' };
      let temporary = false;
      try {
        if (avatar.t === 'nft') {
          const token = await ownedToken(avatar.o, avatar.id);
          if (token) {
            const { image } = await nftImage(token);
            if (image) value = { kind: 'nft', url: image };
            else temporary = true;
          }
        } else if (avatar.t === 'gravatar') {
          const url = 'https://www.gravatar.com/avatar/' + avatar.h.toLowerCase() + '?d=404';
          if (await loadImage(url)) value = { kind: 'gravatar', url };
          else temporary = true;
        }
      } catch { temporary = true; }
      if (groupCache.get(id) !== current) return;
      if (temporary && current.value?.url) value = current.value;
      current.value = value;
      current.pending = false;
      current.time = Date.now();
      for (const el of document.querySelectorAll('[data-group-avatar]')) {
        if (el.getAttribute('data-group-avatar') === id) {
          el.innerHTML = inner(addr, value);
          el.setAttribute('data-avatar-kind', value.kind);
        }
      }
    }, 0);
  }
  const value = entry?.value;
  return '<div class="avatar user-avatar group-avatar" data-group-avatar="' + esc(id) +
    '" data-avatar-kind="' + (value?.kind || 'identicon') + '">' + inner(addr, value) + '</div>';
}
