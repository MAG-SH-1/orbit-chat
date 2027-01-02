import { NETWORK_ID, NETWORK_NAME, XAMAN_NETWORK, storageKey } from './network.js';
// Xaman OAuth2 PKCE. The API key is public. The API secret is never used in the browser.
export const XAMAN_API_KEY = '77831c34-12e8-4dee-bad3-61cd7cf9b4c2';

const PKCE_KEY = storageKey('orbit_xaman_pkce_v1');
const JWT_KEY = storageKey('orbit_xaman_jwt_v1');

export function xamanConfigured() {
  return typeof XAMAN_API_KEY === 'string' && XAMAN_API_KEY.trim().length > 0;
}

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomString(n = 48) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return b64url(bytes);
}

async function challengeOf(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

export function redirectUri() {
  if (location.origin === 'https://orbitchat.cloud') return 'https://orbitchat.cloud/';
  return location.origin + location.pathname;
}

function storageSet(key, value) {
  try { sessionStorage.setItem(key, value); } catch {}
  try { localStorage.setItem(key, value); } catch {}
}
function storageGet(key) {
  try { const v = sessionStorage.getItem(key); if (v) return v; } catch {}
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageDel(key) {
  try { sessionStorage.removeItem(key); } catch {}
  try { localStorage.removeItem(key); } catch {}
}

const LOGIN_TTL_MS = 10 * 60 * 1000;
let loginStarting = false;
let loginResetTimer = null;

function setLoginButtons(disabled) {
  try {
    for (const btn of document.querySelectorAll('#btn-xaman-signin, #btn-xaman-reconnect')) btn.disabled = disabled;
  } catch {}
}
function resetLogin() {
  loginStarting = false;
  if (loginResetTimer) clearTimeout(loginResetTimer);
  loginResetTimer = null;
  setLoginButtons(false);
}
if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', e => { if (e.persisted) resetLogin(); });
}

export async function startXamanSignIn() {
  if (loginStarting) return;
  if (!xamanConfigured()) throw new Error('Sign in with Xaman is coming soon.');
  loginStarting = true;
  setLoginButtons(true);
  try {
    const verifier = randomString(48);
    const state = randomString(16);
    const challenge = await challengeOf(verifier);
    if (location.hostname !== 'orbitchat.cloud') {
      location.assign('https://orbitchat.cloud/');
    } else {
      const redirect = redirectUri();
      storageSet(PKCE_KEY, JSON.stringify({ verifier, state, redirect, createdAt: Date.now() }));
      const q = new URLSearchParams({
        client_id: XAMAN_API_KEY.trim(),
        redirect_uri: redirect,
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        force_network: XAMAN_NETWORK,
        scope: 'openid',
      });
      location.assign('https://oauth2.xumm.app/auth?' + q.toString());
    }
    // Allow another attempt if the browser cancels the navigation.
    loginResetTimer = setTimeout(resetLogin, 15000);
  } catch (e) {
    resetLogin();
    throw e;
  }
}

export function savedJwt() {
  try {
    const raw = storageGet(JWT_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o?.jwt || !o?.account) return null;
    if (o.exp && Date.now() > o.exp) return null;
    return o;
  } catch { return null; }
}

export function clearJwt() {
  storageDel(JWT_KEY);
}

export async function finishXamanSignIn() {
  const params = new URLSearchParams(location.search);
  const names = ['code', 'authorization_code', 'state', 'error', 'error_description'];
  let fragment = null;
  if (location.hash.length > 1) {
    const f = new URLSearchParams(location.hash.slice(1));
    if (f.has('code') || f.has('authorization_code')) fragment = f;
  }
  const callback = params.has('code') || params.has('authorization_code') || params.has('state') || params.has('error') || !!fragment;
  if (!callback) return null;

  const source = (params.has('code') || params.has('authorization_code') || params.has('error') || !fragment) ? params : fragment;
  const code = source.get('code') || source.get('authorization_code');
  const oauthError = source.get('error');
  const state = source.get('state');

  // Remove authorization data before any network request or error path.
  const clean = new URLSearchParams(location.search);
  for (const n of names) clean.delete(n);
  let hash = location.hash;
  if (fragment) {
    for (const n of names) fragment.delete(n);
    const left = fragment.toString();
    hash = left ? '#' + left : '';
  }
  try { history.replaceState(null, '', location.pathname + (clean.toString() ? '?' + clean.toString() : '') + hash); } catch {}

  if (!code && !oauthError) return null;
  let saved;
  try { saved = JSON.parse(storageGet(PKCE_KEY) || 'null'); } catch { saved = null; }
  if (oauthError) {
    if (saved && (!state || saved.state === state)) {
      storageDel(PKCE_KEY);
      throw new Error('Xaman sign-in was cancelled or rejected.');
    }
    return null;
  }
  if (!saved?.verifier || !state || saved.state !== state) throw new Error('Xaman sign-in could not be verified.');
  storageDel(PKCE_KEY);
  const age = Date.now() - saved.createdAt;
  if (!Number.isFinite(saved.createdAt) || age < -60000 || age > LOGIN_TTL_MS)
    throw new Error('Xaman sign-in expired after 10 minutes. Sign in with Xaman again.');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: XAMAN_API_KEY.trim(),
    code,
    code_verifier: saved.verifier,
    redirect_uri: saved.redirect || redirectUri(),
  });
  const tok = await fetch('https://oauth2.xumm.app/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  const tj = await tok.json().catch(() => ({}));
  if (!tok.ok || !tj.access_token) throw new Error('Xaman sign-in failed.');
  const info = await fetch('https://oauth2.xumm.app/userinfo', { headers: { authorization: 'Bearer ' + tj.access_token } });
  const uj = await info.json().catch(() => ({}));
  let claims = {};
  try {
    const part = tj.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    claims = JSON.parse(atob(part));
  } catch {}
  const isAddr = a => typeof a === 'string' && /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(a);
  const account = [uj.account, uj.sub, uj.me?.account, uj.name, claims.account, claims.sub].find(isAddr) || '';
  if (!info.ok || !account) throw new Error('Xaman did not return a Xahau address.');
  const rec = { jwt: tj.access_token, account, exp: Date.now() + 23 * 3600 * 1000, network: uj.networkType || '' };
  storageSet(JWT_KEY, JSON.stringify(rec));
  return rec;
}

export async function createXamanPayload(txjson, instruction, main) {
  const jwt = savedJwt();
  if (!jwt) throw new Error('Sign in with Xaman first.');
  const signer = main === undefined ? jwt.account : main;
  if (!signer || signer !== jwt.account) throw new Error('Sign in with Xaman again using the linked main wallet.');
  const res = await fetch('https://xumm.app/api/v1/jwt/payload', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + jwt.jwt },
    body: JSON.stringify({
      txjson: { ...txjson, Account: signer, NetworkID: NETWORK_ID },
      // https://xumm.readme.io/reference/post-payload — supported by jwt/payload as well.
      options: { force_network: XAMAN_NETWORK, submit: true, signers: [signer] },
      custom_meta: { instruction: instruction || 'Orbit Chat' },
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.uuid) throw new Error('Could not create the Xaman sign request.');
  return j;
}

export async function readXamanPayload(uuid) {
  const jwt = savedJwt();
  if (!jwt) throw new Error('Sign in with Xaman first.');
  const res = await fetch('https://xumm.app/api/v1/jwt/payload/' + encodeURIComponent(uuid), {
    headers: { authorization: 'Bearer ' + jwt.jwt },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error('Could not read the Xaman sign request.'), { status: res.status });
  return j;
}

export function topUpLink(chatAddress, amount = '1.5') {
  return 'https://xaman.app/detect/request:' + chatAddress + '?amount=' + encodeURIComponent(amount);
}
