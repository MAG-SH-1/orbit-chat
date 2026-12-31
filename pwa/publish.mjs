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
const b64 = gz.toString('base64');
const head = '<!doctype html><html><body><!--C:';
const tail = '--></body></html>';
const per = 4096 - Buffer.byteLength(head + tail);
const parts = [];
for (let i = 0; i < b64.length; i += per) parts.push(head + b64.slice(i, i + per) + tail);

const wallets = JSON.parse(fs.readFileSync(WF, 'utf8'));
let changed = false;
for (let i = 0; i < parts.length; i++) {
  const role = 'pwac' + (i + 1);
  if (!wallets[role]) {
    const w = xrpl.Wallet.generate('ed25519');
    wallets[role] = { address: w.classicAddress, seed: w.seed };
    changed = true;
  }
}
if (changed) fs.writeFileSync(WF, JSON.stringify(wallets, null, 2), { mode: 0o600 });

const chunkAddrs = parts.map((_, i) => wallets['pwac' + (i + 1)].address);
const NP = parts.length;

const loader = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><title>Orbit Chat</title><style>body{touch-action:manipulation;margin:0;background:#060a18;color:#dfe8ff;font:14px system-ui;text-align:center;padding-top:40vh}</style></head><body><p id="s">Orbit Chat · loading from Xahau Testnet ledger…</p><script>(async()=>{let A=${JSON.stringify(chunkAddrs)},S=document.getElementById("s"),D=new TextDecoder,N=0,P=[],G=h=>D.decode(Uint8Array.from(h.match(/../g),x=>parseInt(x,16))).match(/<!--C:([^-]*)-->/)[1],U=()=>S.textContent="Orbit Chat · loading from ledger "+N+"/${NP}…";U();try{P=await new Promise((ok,bad)=>{let o=[],g=0,w=new WebSocket("wss://xahau-test.net"),t=setTimeout(()=>{w.close();bad(1)},12e3);w.onopen=()=>A.forEach((a,i)=>w.send(JSON.stringify({id:i,command:"ledger_entry",app_loader:a,ledger_index:"validated"})));w.onerror=()=>{clearTimeout(t);bad(1)};w.onmessage=e=>{try{let j=JSON.parse(e.data),i=j.id;if(o[i]==null){o[i]=G(j.result.node.AppLoader);N=++g;U()}if(g==${NP}){clearTimeout(t);w.onclose=0;w.close();ok(o)}}catch(x){clearTimeout(t);w.close();bad(x)}};w.onclose=()=>{if(g<${NP}){clearTimeout(t);bad(1)}}})}catch(e){P=[];N=0;U();for(let i=0;i<${NP};i++){let j=await(await fetch("https://xahau-test.net",{method:"POST",body:JSON.stringify({method:"ledger_entry",params:[{app_loader:A[i],ledger_index:"validated"}]})})).json();P[i]=G(j.result.node.AppLoader);N=i+1;U()}}let b=Uint8Array.from(atob(P.join("")),c=>c.charCodeAt(0)),d=[...new Uint8Array(await crypto.subtle.digest("SHA-256",b))].map(x=>x.toString(16).padStart(2,"0")).join("");if(d!="${sha}")throw"hash mismatch";let t=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();document.open();document.write(t);document.close()})().catch(e=>{let s=document.getElementById("s");if(s)s.textContent="Error: "+e})</script></body></html>`;

assert.equal(checkAppLoader(loader), 'ok', 'loader checkAppLoader failed');
for (const p of parts) assert.equal(checkAppLoader(p), 'ok', 'chunk checkAppLoader failed');

fs.writeFileSync(D + 'loader.html', loader);

async function info(addr) {
  const r = await T.rpc('account_info', { account: addr, ledger_index: 'validated' });
  return r.account_data || null;
}

async function setAppLoader(role, data) {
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
    T.rpc('ledger_current'),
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

// Fund chunk accounts (3 XAH each: 1 XAH reserve + 0.2 XAH AppLoader reserve + fees)
for (let i = 0; i < NP; i++) {
  const role = 'pwac' + (i + 1);
  if (!(await info(wallets[role].address))) {
    const r = await T.submit('player', { TransactionType: 'Payment', Destination: wallets[role].address, Amount: '3000000' }, 'fund ' + role);
    if (r.result !== 'tesSUCCESS') throw new Error('fund failed ' + role);
    console.log('funded', role, wallets[role].address);
  }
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
