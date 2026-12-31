import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as T from '/workspace/sector-raid-testnet/lib.mjs';
import { checkAppLoader } from '/workspace/sector-raid-mainnet/client/validate.mjs';
import { gzipAsync } from '/workspace/demo-fix/node_modules/@gfx/zopfli/dist/index.js';

const req = createRequire('/workspace/sector-raid-testnet/');
const xrpl = req('xrpl');
const codec = req('ripple-binary-codec');
const kp = req('ripple-keypairs');

const WF = '/workspace/lex125-msg/mvp/testnet-wallets.json';
const D = '/workspace/lex125-msg/mvp/pwa/';
const hex = x => Buffer.from(x).toString('hex').toUpperCase();
const sleep = ms => new Promise(r => setTimeout(r, ms));

await T.assertTestnet();

const html = fs.readFileSync(D + 'index.html', 'utf8');
const gzZ = zlib.gzipSync(Buffer.from(html), { level: 9 });
const gzO = Buffer.from(await gzipAsync(Buffer.from(html), { numiterations: 50 }));
const gz = gzO.length < gzZ.length ? gzO : gzZ;
assert.equal(zlib.gunzipSync(gz).toString(), html);

const sha = crypto.createHash('sha256').update(gz).digest('hex');
// Base 99 uses every character allowed by AppLoader.
const alphabet = String.fromCharCode(...Array.from({length:128},(_,i)=>i).filter(i=>[9,10,12,13].includes(i)||(i>=32&&i<127)));
const lengths=[0];
for(let k=1;k<=29;k++){
 let c=0;
 while(99n**BigInt(c)<256n**BigInt(k))c++;
 lengths.push(c);
}
assert.equal(new Set(lengths).size,lengths.length,'Ambiguous encoding lengths');
function encode99(buf) {
 let out='';
 for(let i=0;i<buf.length;i+=29){
   const part=buf.subarray(i,i+29);
   let n=0n;
   for(const byte of part)n=(n<<8n)|BigInt(byte);
   let c='';
   for(let j=0;j<lengths[part.length];j++){c=alphabet[Number(n%99n)]+c;n/=99n;}
   out+=c;
 }
 return out;
}
const b64 = encode99(gz);
const head = '<html>';
const tail = '</html>';
const per = 4096 - Buffer.byteLength(head + tail);
const wallets = JSON.parse(fs.readFileSync(WF, 'utf8'));
assert.equal(wallets.app.address, 'rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo');
const previous = JSON.parse(fs.readFileSync('/workspace/lex125-msg/mvp/before-feed-removal/manifest.json','utf8'));
// Data chunks are pwac1..pwacN. The chunk list lives in the manifest account.
// The app-account bootstrap is only a tiny pointer to that manifest, so adding
// chunks never grows the bootstrap loader.
let chunkLimit = 0;
while (wallets['pwac' + (chunkLimit + 1)]) chunkLimit++;
const parts = [];
for (let i = 0; i < b64.length; i += per) parts.push(head + b64.slice(i, i + per) + tail);
assert.ok(parts.length <= chunkLimit, 'Not enough chunk accounts: need ' + parts.length + ', have ' + chunkLimit);
assert.ok(wallets.manifest?.address, 'Manifest account required');
for (let i = 0; i < Math.min(parts.length, previous.chunks.length); i++) assert.equal(wallets['pwac'+(i+1)]?.address, previous.chunks[i], 'Existing chunk account required');
console.log(JSON.stringify({ gzBytes: gz.length, chunks: parts.length, manifest: wallets.manifest.address }));

const chunkAddrs = parts.map((_, i) => wallets['pwac' + (i + 1)].address);
const NP = parts.length;
const hashB64 = Buffer.from(sha, 'hex').toString('base64');
const manifestDoc = '<html><script type="application/json" id="orbit-manifest">' + JSON.stringify({
  v: 2,
  chunks: chunkAddrs,
  manifest: wallets.manifest.address,
  size: gz.length,
  sha256: hashB64,
  overflow: '',
}) + '<\/script></html>';
assert.equal(checkAppLoader(manifestDoc), 'ok', 'manifest checkAppLoader failed');

let loader = `<html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><style>body{background:#060a18;color:#ddd;text-align:center;touch-action:manipulation}</style><p id="s">Loading…</p><script>(async()=>{const M="${wallets.manifest.address}";const H="${hashB64}";const S=document.getElementById("s");const D=new TextDecoder();const get=async a=>{for(let n=0;;n++){try{const j=await(await fetch("https://xahau-test.net",{method:"POST",body:JSON.stringify({method:"ledger_entry",params:[{app_loader:a,ledger_index:"validated"}]})})).json();return D.decode(Uint8Array.from(j.result.node.AppLoader.match(/../g),x=>parseInt(x,16)))}catch(e){if(n>=3)throw e;await new Promise(r=>setTimeout(r,500*(n+1)))}}};const mt=await get(M);const man=JSON.parse(mt.slice(mt.indexOf("{"),mt.lastIndexOf("}")+1));if(man.sha256!==H)throw"manifest mismatch";const P=[];for(let i=0;i<man.chunks.length;i++){const t=await get(man.chunks[i]);if(!t.startsWith("<html>")||!t.endsWith("</html>"))throw"bad chunk";P.push(t.slice(6,-7));S.textContent="Loading "+(i+1)+"/"+man.chunks.length}const B=String.fromCharCode(9,10,12,13,...Array.from({length:95},(_,i)=>i+32));const E=P.join("")+(man.overflow||"");const b=new Uint8Array(man.size);let Y=0;for(let i=0;i<E.length;i+=35){const q=E.slice(i,i+35);let r=0n;const k=Math.min(29,b.length-Y);for(const e of q)r=r*99n+BigInt(B.indexOf(e));for(let j=k-1;j>=0;j--)b[Y++]=Number((r>>BigInt(j*8))&255n)}const d=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256",b))));if(d!==H)throw"hash mismatch";const t=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();document.open();document.write(t);document.close()})().catch(e=>{const s=document.getElementById("s");if(s)s.textContent="Error: "+e})<\/script></html>`;

const loaderScript = loader.match(/<script>([\s\S]*)<\/script>/)[1];
const { minify: minifyLoader } = await import('/workspace/lex117/node_modules/terser/dist/bundle.min.js');
const minLoader = await minifyLoader(loaderScript, { compress: { passes: 2 }, mangle: true });
loader = loader.replace(loaderScript, () => minLoader.code);
const appVersion = html.match(/<meta name="orbit-version" content="([a-f0-9]{16})">/)?.[1];
if (appVersion) { const end = loader.lastIndexOf('</html>'); loader = loader.slice(0, end) + '<!--orbit-version:' + appVersion + '-->' + loader.slice(end); }
{ const end = loader.lastIndexOf('</html>'); loader = loader.slice(0, end) + '<!--orbit-manifest:' + wallets.manifest.address + '-->' + loader.slice(end); }
assert.ok(Buffer.byteLength(loader) < 4096, 'pointer loader too large');
assert.equal(checkAppLoader(loader), 'ok', 'loader checkAppLoader failed');
for (const p of parts) assert.equal(checkAppLoader(p), 'ok', 'chunk checkAppLoader failed');

fs.writeFileSync(D + 'loader.html', loader);

async function info(addr) {
  const r = await T.rpc('account_info', { account: addr, ledger_index: 'validated' });
  return r.account_data || null;
}

async function setAppLoader(role, data) {
  await T.assertTestnet();
  const w = xrpl.Wallet.fromSeed(wallets[role].seed);
  const wantHex = hex(data);
  const cur = await T.rpc('ledger_entry', { app_loader: w.address, ledger_index: 'validated' });
  if (cur.node?.AppLoader === wantHex) {
    console.log(role, w.address, 'already published');
    return { role, account: w.address, skipped: true };
  }
  const defs = await T.definitions();
  const [ai, led] = await Promise.all([
    T.rpc('account_info', { account: w.address, ledger_index: 'validated' }),
    T.rpc('ledger_current').then(async l => {
      if (Number.isInteger(l.ledger_current_index)) return l;
      const s = await T.rpc('server_info');
      const v = s.info?.validated_ledger?.seq;
      if (!Number.isInteger(v)) throw new Error('No ledger available');
      return { ledger_current_index: v };
    }),
  ]);
  const t = {
    TransactionType: 'AccountSet',
    Account: w.address,
    NetworkID: 21338,
    Sequence: ai.account_data.Sequence,
    LastLedgerSequence: led.ledger_current_index + 30,
    SigningPubKey: w.publicKey,
    AppLoader: wantHex,
    Fee: '100000',
  };
  const f = await T.rpc('fee', { tx_blob: codec.encode(t, defs) });
  const base = BigInt(f.drops?.base_fee || 5000);
  t.Fee = String(base + (base / 5n) + 10n);
  t.TxnSignature = kp.sign(codec.encodeForSigning(t, defs), w.privateKey);
  const sub = await T.rpc('submit', { tx_blob: codec.encode(t, defs) });
  const hash = sub.tx_json?.hash;
  if (!hash) throw new Error(role + ' submit failed: ' + JSON.stringify(sub));
  for (let i = 0; i < 35; i++) {
    await sleep(1200);
    const q = await T.rpc('tx', { transaction: hash });
    if (q?.validated) {
      if (q.meta?.TransactionResult !== 'tesSUCCESS') throw new Error(role + ' failed: ' + q.meta?.TransactionResult);
      console.log(role, w.address, 'published', hash, 'fee:', t.Fee);
      return { role, account: w.address, hash, fee: t.Fee };
    }
  }
  throw new Error(role + ' timeout');
}

if (!process.argv.includes('--execute')) process.exit(0);
for (let i=0;i<NP;i++) {
 const role='pwac'+(i+1);
 assert.ok(await info(wallets[role].address), 'Existing account missing: '+role);
}

const txs = [];
for (let i = 0; i < NP; i++) {
  txs.push(await setAppLoader('pwac' + (i + 1), parts[i]));
}
// Publish bootstrap loader on the App Account itself!
txs.push(await setAppLoader('manifest', manifestDoc));
txs.push(await setAppLoader('app', loader));

const manifest = {
  network: 21338,
  appAccount: wallets.app.address,
  pwaUrl: 'https://testnet.xahauwin.com/account/' + wallets.app.address + '#webapp',
  htmlBytes: Buffer.byteLength(html),
  gzBytes: gz.length,
  chunks: chunkAddrs,
  sha256: sha,
  loaderBytes: Buffer.byteLength(loader),
  transactions: txs,
};
fs.writeFileSync(D + 'manifest.json', JSON.stringify(manifest, null, 2));
console.log('MANIFEST:', JSON.stringify({ pwaUrl: manifest.pwaUrl, gzBytes: manifest.gzBytes, chunks: NP, loaderBytes: manifest.loaderBytes }));
