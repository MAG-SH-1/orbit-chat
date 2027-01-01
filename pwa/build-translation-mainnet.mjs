import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';

// Builds the mainnet translator runtime: same code and same pinned model hashes as testnet,
// but engine and model fallback URLs point at the mainnet site paths (/translate/...).
const P = '/workspace/lex125-msg/mvp/pwa/';
const demo = '/workspace/orbit-chat-loader/site/testnet/translate-demo/';
const out = '/workspace/orbit-chat-loader/site/translate/';
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const data = JSON.parse(fs.readFileSync(P + 'src/translation/data.json', 'utf8'));
const swap = u => u.replace('https://orbitchat.cloud/testnet/translate-demo/models/', 'https://orbitchat.cloud/translate/models/')
                   .replace('https://orbitchat.cloud/testnet/translate/', 'https://orbitchat.cloud/translate/');
for (const f of [...data.files, ...data.engine]) {
  f.urls = f.urls.map(swap);
  assert.ok(f.urls.every(u => !u.includes('/testnet/')), 'testnet url left: ' + f.name);
  const local = f.urls[f.urls.length - 1].split('?')[0].replace('https://orbitchat.cloud/', '/workspace/orbit-chat-loader/site/');
  const c = fs.readFileSync(local);
  assert.equal(c.length, f.size, 'size ' + f.name);
  assert.equal(hash(c), f.sha256, 'sha ' + f.name);
}
const packed = Buffer.concat(data.files.map(f => Buffer.from(f.sha256, 'hex'))).toString('base64');
const pins = fs.readFileSync(P + 'src/translation/pins.js', 'utf8');
assert.ok(pins.includes(JSON.stringify(packed)), 'model pins differ from testnet');

const result = await esbuild.build({
  entryPoints: [P + 'src/translation/runtime.js'],
  bundle: true, minify: true, format: 'esm', platform: 'browser', external: ['node:worker_threads'], target: ['es2022'],
  write: false, legalComments: 'inline',
  plugins: [{
    name: 'mainnet-translation',
    setup(build) {
      build.onLoad({ filter: /src\/translation\/data\.json$/ }, () => ({ contents: JSON.stringify(data), loader: 'json' }));
      build.onLoad({ filter: /translate-demo\/engine\/translator\.js$/ }, args => {
        let contents = fs.readFileSync(args.path, 'utf8');
        const a = "new Worker(new URL('./worker/translator-worker.js', import.meta.url))";
        assert.equal(contents.split(a).length, 2);
        contents = contents.replace(a, 'createVerifiedWorker()');
        contents = "import { createTranslationWorker as createVerifiedWorker } from './verified-worker-bridge.js';\n" + contents;
        return { contents, loader: 'js', resolveDir: demo + 'engine' };
      });
      build.onResolve({ filter: /verified-worker-bridge\.js$/ }, () => ({ path: 'bridge', namespace: 'worker-bridge' }));
      build.onLoad({ filter: /.*/, namespace: 'worker-bridge' }, () => ({
        contents: "export { createTranslationWorker } from '" + P + "src/translation/worker-bridge.js';", loader: 'js', resolveDir: P,
      }));
    },
  }],
});
const code = result.outputFiles[0].text;
assert.ok(!code.replaceAll('orbitchat.cloud/testnet/translate-demo/model-cache/', '').includes('orbitchat.cloud/testnet/translate'), 'bundled testnet asset url');
fs.writeFileSync(out + 'runtime.js', code);
const runtimeHash = hash(code);
fs.writeFileSync(P + 'src/translation/pins-mainnet.js',
  '// SHA-256 values pinned in the on-ledger mainnet chat. Same models as testnet; runtime uses mainnet asset paths.\n' +
  'export const RUNTIME_HASH = ' + JSON.stringify(runtimeHash) + ';\n' +
  'export const MODEL_HASHES = ' + JSON.stringify(packed) + ';\n');
console.log(JSON.stringify({ runtimeBytes: Buffer.byteLength(code), runtimeHash, models: data.files.length }));
