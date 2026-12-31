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
// Use existing chunks first; every later chunk account is recorded in the wallet file.
let chunkLimit = 0;
while (wallets['pwac' + (chunkLimit + 1)]) chunkLimit++;
const parts = [];
for (let i = 0; i < Math.min(b64.length, per * chunkLimit); i += per) parts.push(head + b64.slice(i, i + per) + tail);
// Use any spare room in the bootstrap loader for the remaining encoded data.
const overflow = b64.slice(per * chunkLimit);

for (let i=0;i<Math.min(parts.length,previous.chunks.length);i++) assert.equal(wallets['pwac'+(i+1)]?.address, previous.chunks[i], 'Existing chunk account required');
console.log(JSON.stringify({gzBytes:gz.length,chunks:parts.length}));

const chunkAddrs = parts.map((_, i) => wallets['pwac' + (i + 1)].address);
const NP = parts.length;

let loader = `<html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#060a18;color:#ddd;text-align:center}</style><p id="s">Loading…</p><script>(async()=>{let A="${chunkAddrs.map(x=>x.slice(1)).join(' ')}".split(" "),S=document.getElementById("s"),D=new TextDecoder,N=0,P=[],G=h=>D.decode(Uint8Array.from(h.match(/../g),x=>parseInt(x,16))).slice(6,-7),U=()=>S.textContent="Loading "+N+"/${NP}…";U();let K=0;await Promise.all([0,1,2].map(async()=>{while(K<A.length){let i=K++;for(let n=0;;n++){try{let j=await(await fetch("https://xahau-test.net",{method:"POST",body:JSON.stringify({method:"ledger_entry",params:[{app_loader:"r"+A[i],ledger_index:"validated"}]}),signal:AbortSignal.timeout(8000)})).json();P[i]=G(j.result.node.AppLoader);N++;U();break}catch(e){if(n>=3)throw e;await new Promise(r=>setTimeout(r,500*(n+1)))}}}}));let B=String.fromCharCode(9,10,12,13,...Array.from({length:95},(_,i)=>i+32));let E=P.join("")+${JSON.stringify(overflow).replace(/</g, '\u003c')},b=new Uint8Array(${gz.length}),Y=0;for(let i=0;i<E.length;i+=35){let q=E.slice(i,i+35),r=0n,k=Math.min(29,b.length-Y);for(let e of q)r=r*99n+BigInt(B.indexOf(e));for(let j=k-1;j>=0;j--)b[Y++]=Number((r>>BigInt(j*8))&255n)};let d=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256",b))));if(d!="${Buffer.from(sha,'hex').toString('base64')}")throw"hash mismatch";let t=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();document.open();document.write(t);document.close()})().catch(e=>{let s=document.getElementById("s");if(s)s.textContent="Error: "+e})</script></html>`;

const loaderScript = loader.match(/<script>([\s\S]*)<\/script>/)[1];
const { minify: minifyLoader } = await import('/workspace/lex117/node_modules/terser/dist/bundle.min.js');
const minLoader = await minifyLoader(loaderScript, { compress: { passes: 2 }, mangle: true });
loader = loader.replace(loaderScript, () => minLoader.code);
const appVersion = html.match(/<meta name="orbit-version" content="([a-f0-9]{16})">/)?.[1];
if (appVersion) loader = loader.replace('</html>', '<!--orbit-version:' + appVersion + '--></html>');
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
