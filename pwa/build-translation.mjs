import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';

const P = '/workspace/lex125-msg/mvp/pwa/';
const demo = '/workspace/orbit-chat-loader/site/testnet/translate-demo/';
const out = '/workspace/orbit-chat-loader/site/testnet/translate/';
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const original = JSON.parse(fs.readFileSync(demo + 'manifest.json', 'utf8'));
const files = [];
const pairs = {};
const indexByName = new Map();

for (const [pair, p] of Object.entries(original.pairs)) {
  pairs[pair] = {};
  for (const [kind, f] of Object.entries(p.files)) {
    const content = fs.readFileSync(new URL(f.fallbackUrl, 'file://' + demo));
    assert.equal(content.length, f.size);
    assert.equal(hash(content), f.sha256);
    const key = f.name + ':' + f.sha256;
    if (!indexByName.has(key)) {
      indexByName.set(key, files.length);
      files.push({
        name: f.name, size: f.size, sha256: f.sha256,
        urls: [f.urls[0], 'https://orbitchat.cloud/testnet/translate-demo/' + f.fallbackUrl.replace('./', '')],
      });
    }
    pairs[pair][kind] = indexByName.get(key);
  }
}

fs.mkdirSync(out, { recursive: true });
let worker = fs.readFileSync(demo + 'engine/worker/translator-worker.js', 'utf8');
const replace = (s, a, b) => {
  assert.equal(s.split(a).length, 2, 'Expected one occurrence: ' + a);
  return s.replace(a, () => b);
};
worker = replace(worker, "new URL('./bergamot-translator-worker.wasm', self.location)", 'self.__orbitWasm');
worker = replace(worker, "self.importScripts('bergamot-translator-worker.js')", 'self.importScripts(self.__orbitGlue)');

const engine = [
  ['translator-worker.js', Buffer.from(worker)],
  ['bergamot-translator-worker.js', fs.readFileSync(demo + 'engine/worker/bergamot-translator-worker.js')],
  ['bergamot-translator-worker.wasm', fs.readFileSync(demo + 'engine/worker/bergamot-translator-worker.wasm')],
].map(([name, content]) => {
  fs.writeFileSync(out + name, content);
  const sha256 = hash(content);
  return { name, size: content.length, sha256, urls: ['https://orbitchat.cloud/testnet/translate/' + name + '?v=' + sha256.slice(0, 16)] };
});
fs.copyFileSync(demo + 'engine/LICENSE', out + 'LICENSE');
fs.writeFileSync(P + 'src/translation/data.json', JSON.stringify({ files, pairs, engine }));

const packed = Buffer.concat(files.map(f => Buffer.from(f.sha256, 'hex'))).toString('base64');
const result = await esbuild.build({
  entryPoints: [P + 'src/translation/runtime.js'],
  bundle: true, minify: true, format: 'esm', platform: 'browser', external: ['node:worker_threads'], target: ['es2022'],
  write: false, legalComments: 'inline',
  plugins: [{
    name: 'verified-translation-worker',
    setup(build) {
      build.onLoad({ filter: /translate-demo\/engine\/translator\.js$/ }, args => {
        let contents = fs.readFileSync(args.path, 'utf8');
        contents = replace(contents, "new Worker(new URL('./worker/translator-worker.js', import.meta.url))", 'createVerifiedWorker()');
        contents = "import { createTranslationWorker as createVerifiedWorker } from './verified-worker-bridge.js';\n" + contents;
        return { contents, loader: 'js', resolveDir: demo + 'engine' };
      });
      build.onResolve({ filter: /verified-worker-bridge\.js$/ }, () => ({ path: 'bridge', namespace: 'worker-bridge' }));
      build.onLoad({ filter: /.*/, namespace: 'worker-bridge' }, () => ({
        contents: "export { createTranslationWorker } from '" + P + "src/translation/worker-bridge.js';",
        loader: 'js', resolveDir: P,
      }));
    },
  }],
});

// The worker factory is bound by the runtime when the module starts.
let code = result.outputFiles[0].text;
fs.writeFileSync(out + 'runtime.js', code);
const runtimeHash = hash(code);
fs.writeFileSync(P + 'src/translation/pins.js',
  '// SHA-256 values pinned in the on-ledger chat. Model hashes are concatenated 32-byte digests.\n' +
  'export const RUNTIME_HASH = ' + JSON.stringify(runtimeHash) + ';\n' +
  'export const MODEL_HASHES = ' + JSON.stringify(packed) + ';\n');
console.log(JSON.stringify({ runtimeBytes: Buffer.byteLength(code), runtimeHash, models: files.length, pairs: Object.keys(pairs).length }));
