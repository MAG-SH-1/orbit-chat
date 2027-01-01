// Lazy on-device translator. Decrypted message text is never sent over the network.
import { BatchTranslator, TranslatorBacking } from '/workspace/orbit-chat-loader/site/testnet/translate-demo/engine/translator.js';
import { detectLanguage } from './detect.js';
import data from './data.json';
import { setTranslationWorker } from './worker-bridge.js';

const CACHE = 'orbit-translate-models-v1';
const memory = new Map();

async function sha256(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, '0')).join('');
}
async function valid(buf, f) {
  return buf.byteLength === f.size && await sha256(buf) === f.sha256;
}
const cacheKey = f => 'https://orbitchat.cloud/testnet/translate-demo/model-cache/' + f.sha256;

async function cached(f) {
  try {
    const c = await caches.open(CACHE);
    const keys = [cacheKey(f), f.urls[f.urls.length - 1]];
    for (const key of [...new Set(keys)]) {
      const hit = await c.match(key);
      if (!hit) continue;
      const buf = await hit.arrayBuffer();
      if (await valid(buf, f)) return buf;
      await c.delete(key);
    }
  } catch {}
  return null;
}
async function store(f, buf) {
  try {
    const c = await caches.open(CACHE);
    await c.put(cacheKey(f), new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } }));
  } catch {}
}

const failed = new Set();
async function download(f, progress) {
  let last;
  for (let i = 0; i < f.urls.length; i++) {
    const url = f.urls[i];
    const origin = new URL(url).origin;
    if (i < f.urls.length - 1 && failed.has(origin)) continue;
    const ctl = new AbortController();
    let timer;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), 30000); };
    try {
      arm();
      progress(0);
      const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const out = new Uint8Array(f.size);
      let offset = 0;
      const reader = r.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        arm();
        if (offset + value.length > f.size) { ctl.abort(); throw new Error('Invalid file size: ' + f.name); }
        out.set(value, offset);
        offset += value.length;
        progress(offset);
      }
      if (!await valid(out.buffer, f)) {
        const e = new Error('SHA-256 verification failed: ' + f.name);
        e.integrity = true;
        throw e;
      }
      await store(f, out.buffer);
      return out.buffer;
    } catch (e) {
      last = e;
      if (i < f.urls.length - 1) failed.add(origin);
    } finally {
      clearTimeout(timer);
    }
  }
  throw last || new Error('Download failed: ' + f.name);
}

setTranslationWorker(createTranslationWorker);

function route(from, to) {
  if (data.pairs[from + '-' + to]) return [from + '-' + to];
  if (from !== 'en' && to !== 'en' && data.pairs[from + '-en'] && data.pairs['en-' + to])
    return [from + '-en', 'en-' + to];
  throw Object.assign(new Error('Unsupported translation'), { code: 'unsupported' });
}

let workerUrl = '';
let wasmUrl = '';
let activeFiles = memory;
let translator = null;
let loadedRoute = '';

export function createTranslationWorker() {
  if (!workerUrl) throw new Error('Translation engine is not loaded');
  return new Worker(workerUrl);
}

class Backing extends TranslatorBacking {
  async loadModelRegistery() {
    return Object.entries(data.pairs).map(([pair, p]) => ({
      from: pair.split('-')[0], to: pair.split('-')[1],
      files: Object.fromEntries(Object.entries(p).map(([k, index]) => {
        const f = data.files[index];
        return [k, { name: f.urls[0], size: f.size, expectedSha256Hash: f.sha256 }];
      })),
    }));
  }
  async fetch(url) {
    const buf = activeFiles.get(url);
    if (!buf) throw new Error('Verified translation model is unavailable');
    return buf;
  }
}

async function reset() {
  const old = translator;
  translator = null;
  loadedRoute = '';
  activeFiles.clear();
  if (old) { try { await old.delete(); } catch {} }
}

let checkedPins = false;
function checkPins(packed) {
  if (checkedPins) return;
  const bytes = atob(packed);
  if (bytes.length !== data.files.length * 32) throw new Error('SHA-256 verification failed: model list');
  data.files.forEach((f, i) => {
    const expected = Array.from(bytes.slice(i * 32, i * 32 + 32), c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    if (f.sha256 !== expected) throw new Error('SHA-256 verification failed: model list');
  });
  checkedPins = true;
}

async function run(text, target, report, pins) {
  checkPins(pins);
  if (!/[\p{L}]/u.test(text.replace(/https?:\/\/\S+/g, ''))) return { code: 'no-text' };
  const from = detectLanguage(text.replace(/https?:\/\/\S+/g, ' ')).lang;
  if (from === target) return { from, same: true };
  const steps = route(from, target);
  const rid = steps.join('+');
  if (translator && loadedRoute === rid) {
    try {
      const r = await translator.translate({ from, to: target, text, html: false });
      return { from, text: r.target.text };
    } catch { await reset(); }
  }
  await reset();
  failed.clear();

  const files = [];
  if (!workerUrl) files.push(...data.engine);
  for (const step of steps) for (const index of Object.values(data.pairs[step])) {
    const f = data.files[index];
    if (!files.includes(f)) files.push(f);
  }
  const total = files.reduce((n, f) => n + f.size, 0);
  let done = 0;
  const loaded = new Map();
  report({ phase: 'checking', percent: 0 });
  for (const f of files) {
    let buf = await cached(f);
    if (!buf) {
      buf = await download(f, n => report({ phase: 'download', percent: Math.floor((done + n) / total * 100), loaded: done + n, total }));
    }
    done += f.size;
    loaded.set(f.urls[0], buf);
    report({ phase: 'checking', percent: Math.floor(done / total * 100), loaded: done, total });
  }

  if (!workerUrl) {
    const [worker, glue, wasm] = data.engine.map(f => loaded.get(f.urls[0]));
    wasmUrl = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
    const prefix = 'self.__orbitWasm=' + JSON.stringify(wasmUrl) + ';\n';
    // The engine worker defines Module and loads the Emscripten code itself.
    const decoder = new TextDecoder();
    const glueUrl = URL.createObjectURL(new Blob([glue], { type: 'text/javascript' }));
    const source = prefix + 'self.__orbitGlue=' + JSON.stringify(glueUrl) + ';\n' + decoder.decode(worker);
    workerUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    // Keep the verified WASM available when the engine worker is restarted.
  }
  for (const step of steps) for (const index of Object.values(data.pairs[step])) {
    const f = data.files[index];
    activeFiles.set(f.urls[0], loaded.get(f.urls[0]));
  }
  report({ phase: 'translating' });
  try {
    translator = new BatchTranslator({ workers: 1 }, new Backing({}));
    loadedRoute = rid;
    const r = await translator.translate({ from, to: target, text, html: false });
    return { from, text: r.target.text };
  } catch (first) {
    // Free the failed worker and retry once using the verified files.
    const retryFiles = new Map(activeFiles);
    await reset();
    activeFiles = retryFiles;
    try {
      translator = new BatchTranslator({ workers: 1 }, new Backing({}));
      loadedRoute = rid;
      const r = await translator.translate({ from, to: target, text, html: false });
      return { from, text: r.target.text };
    } catch (e) {
      await reset();
      throw e;
    }
  } finally {
    // The worker owns its models; release duplicate buffers here.
    activeFiles.clear();
    loaded.clear();
  }
}

let queue = Promise.resolve();
export function translate(text, target, report = () => {}, pins) {
  let last = 0;
  const update = p => {
    const now = Date.now();
    if (p.phase !== 'download' || now - last > 150 || p.percent === 100) {
      last = now;
      report(p);
    }
  };
  const job = queue.then(() => run(text, target, update, pins));
  queue = job.catch(() => {});
  return job;
}
