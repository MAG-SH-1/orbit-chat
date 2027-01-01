import { IS_MAINNET } from './network.js';
import { RUNTIME_HASH, MODEL_HASHES } from './translation/pins.js';

const SITE = IS_MAINNET ? 'https://orbitchat.cloud/' : 'https://orbitchat.cloud/testnet/';
const ASSETS = SITE + 'translate/';
const SUPPORTED = ['en', 'ru', 'uk', 'es', 'de', 'fr', 'ja', 'zh'];

function language() {
  const page = String(document.documentElement.lang || '').toLowerCase().split('-')[0];
  if (page && page !== 'en' && SUPPORTED.includes(page)) return page;
  const browser = String(navigator.language || page || 'en').toLowerCase().split('-')[0];
  return SUPPORTED.includes(browser) ? browser : 'en';
}
const tr = (en, ru) => language() === 'ru' ? ru : en;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function sandboxed() {
  if (window === window.top) return false;
  try {
    window.localStorage.getItem('orbit-chat-storage-check');
    return window.origin === 'null';
  } catch {
    return true;
  }
}
const restricted = sandboxed();
const external = restricted ? ' target="_blank" rel="noopener noreferrer" data-open-orbit="1"' : '';
const support = !restricted && typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && !!globalThis.crypto?.subtle;

// In xahauwin, ask the parent page to open Orbit Chat in a normal browser tab.
document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const link = e.target.closest('[data-open-orbit]');
  if (!link) return;
  e.preventDefault();
  window.parent.postMessage({ xrplwinOpen: SITE }, '*');
}, true);

export function notificationLink() {
  const href = restricted ? SITE : SITE + 'notify/';
  const label = tr('Notifications', 'Уведомления');
  return '<a class="navbtn" id="btn-notifications" href="' + href + '"' + external +
    ' title="' + esc(restricted ? tr('Open Orbit Chat in a new tab to use notifications', 'Откройте Orbit Chat в новой вкладке, чтобы включить уведомления') : label) + '">' +
    '<span aria-hidden="true" style="font-size:20px;line-height:22px">🔔</span><span>' + label + '</span></a>';
}

const states = new Map();
let runtime = null;

function hex(buf) {
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
async function loadRuntime() {
  if (!runtime) {
    runtime = (async () => {
      const r = await fetch(ASSETS + 'runtime.js?v=' + RUNTIME_HASH.slice(0, 16), { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = await r.arrayBuffer();
      if (hex(await crypto.subtle.digest('SHA-256', buf)) !== RUNTIME_HASH)
        throw new Error('SHA-256 verification failed: runtime.js');
      const url = URL.createObjectURL(new Blob([buf], { type: 'text/javascript' }));
      try {
        return await import(/* @vite-ignore */ url);
      } finally {
        // The module has been loaded; delay revocation for browsers that import asynchronously.
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    })().catch(e => { runtime = null; throw e; });
  }
  return runtime;
}

function stateHtml(h, st) {
  const id = esc(h);
  if (!st) return '<button type="button" class="translate-link" data-translate="' + id + '">' + tr('Translate', 'Перевести') + '</button>';
  if (st.phase === 'loading') {
    let text = tr('Loading translator…', 'Загрузка переводчика…');
    if (st.progress?.phase === 'download') {
      const p = st.progress;
      text = tr('Downloading translation files', 'Загрузка файлов перевода') + ' — ' + p.percent + '%';
    } else if (st.progress?.phase === 'checking') text = tr('Verifying translation files…', 'Проверка файлов перевода…');
    else if (st.progress?.phase === 'translating') text = tr('Translating…', 'Перевод…');
    return '<div class="translation-status" role="status">' + text + '</div>' +
      '<progress max="100"' + (st.progress && typeof st.progress.percent === 'number' ? ' value="' + st.progress.percent + '"' : '') + '></progress>';
  }
  if (st.phase === 'queued') return '<div class="translation-status" role="status">' + tr('Waiting to translate…', 'Ожидание перевода…') + '</div>' +
    '<progress max="100"></progress>';
  if (st.phase === 'same') return '<div class="translation-status">' + tr('This message is already in your language.', 'Это сообщение уже на вашем языке.') + '</div>';
  if (st.phase === 'no-text') return '<div class="translation-status">' + tr('There is no text to translate.', 'В этом сообщении нет текста для перевода.') + '</div>';
  if (st.phase === 'error') return '<div class="translation-status" role="status">' + esc(st.error) + '</div>' +
    '<button type="button" class="translate-link" data-translate="' + id + '">' + tr('Try again', 'Повторить') + '</button>';
  if (st.original) return '<button type="button" class="translate-link" data-translation-toggle="' + id + '">' + tr('Show translation', 'Показать перевод') + '</button>';
  return '<div class="translation-label">' + tr('Translation (automatic)', 'Автоматический перевод') + '</div>' +
    '<div class="translation-text">' + esc(st.text) + '</div>' +
    '<button type="button" class="translate-link" data-translation-toggle="' + id + '">' + tr('Show original', 'Показать оригинал') + '</button>';
}

function eligible(m, text) {
  return !!m && !m.out && !m.unavailable && !m.payment && !!m.txHash && typeof text === 'string' && text.trim().length > 0;
}

export function translationHtml(m, text) {
  if (!eligible(m, text)) return '';
  if (restricted) {
    return '<div class="message-translation"><a class="translate-link" href="' + SITE + '"' + external + '>' +
      tr('Translate in new tab', 'Перевести в новой вкладке') + '</a></div>';
  }
  if (!support) return '';
  let st = states.get(m.txHash);
  if (st && st.source !== text) { states.delete(m.txHash); st = null; }
  registered.set(m.txHash, text);
  return '<div class="message-translation" data-translation-box="' + esc(m.txHash) + '">' + stateHtml(m.txHash, st) + '</div>';
}
const registered = new Map();

function update(h) {
  for (const el of document.querySelectorAll('[data-translation-box]')) {
    if (el.getAttribute('data-translation-box') === h) el.innerHTML = stateHtml(h, states.get(h));
  }
}

async function start(h) {
  const text = registered.get(h);
  if (text === undefined) return;
  const st = { source: text, phase: 'queued' };
  states.set(h, st);
  update(h);
  try {
    if (!runtime) { st.phase = 'loading'; update(h); }
    const mod = await loadRuntime();
    const result = await mod.translate(text, language(), p => {
      if (states.get(h) !== st) return;
      st.phase = 'loading';
      st.progress = p;
      update(h);
    }, MODEL_HASHES);
    if (result.same) st.phase = 'same';
    else if (result.code === 'no-text') st.phase = 'no-text';
    else { st.phase = 'done'; st.text = result.text; }
  } catch (e) {
    console.warn('Translation failed:', e);
    st.phase = 'error';
    st.error = String(e?.message || '').includes('SHA-256')
      ? tr('Translation files failed the integrity check. They were not used.', 'Файлы перевода не прошли проверку целостности и не были использованы.')
      : e?.code === 'unsupported'
        ? tr('Translation between these languages is not supported.', 'Перевод между этими языками не поддерживается.')
        : tr('Could not translate this message. Check your connection and try again.', 'Не удалось перевести сообщение. Проверьте подключение и попробуйте ещё раз.');
  }
  if (states.get(h) === st) update(h);
}

document.addEventListener('click', e => {
  if (!(e.target instanceof Element)) return;
  const b = e.target.closest('[data-translate],[data-translation-toggle]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  if (b.hasAttribute('data-translate')) {
    const h = b.getAttribute('data-translate');
    const st = states.get(h);
    if (!st || st.phase === 'error') start(h);
  } else {
    const h = b.getAttribute('data-translation-toggle');
    const st = states.get(h);
    if (st?.phase === 'done') { st.original = !st.original; update(h); }
  }
});
