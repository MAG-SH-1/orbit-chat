import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gzipAsync } from '/workspace/demo-fix/node_modules/@gfx/zopfli/dist/index.js';
import { ed25519 } from '/workspace/lex125-msg/mvp/node_modules/@noble/curves/ed25519.js';
import { checkAppLoader } from '/workspace/sector-raid-mainnet/client/validate.mjs';

const req = createRequire('/workspace/sector-raid-testnet/');
const xrpl = req('xrpl');
const codec = req('ripple-binary-codec');
const kp = req('ripple-keypairs');

const RPCS = ['https://xahau.network', 'https://xahau.org'];
const NET = 21337;
const APP = 'roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf';
const KEYDIR = '/workspace/orbit-mainnet-keys';
const OUT = '/workspace/lex125-msg/mvp/pwa/mainnet/';
const LOG = KEYDIR + '/mainnet-publish-log.json';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = x => Buffer.from(x).toString('hex').toUpperCase();
const execute = process.argv.includes('--execute');

async function rpc(method, params = {}) {
  let last;
  for (const url of RPCS) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, params: [params] }), signal: AbortSignal.timeout(25000) });
      const j = await r.json();
      if (j.result) return j.result;
      last = j;
    } catch (e) { last = e; }
  }
  throw new Error('RPC failed ' + method + ' ' + String(last?.message || JSON.stringify(last)));
}

async function assertMainnet() {
  const s = await rpc('server_info');
  if (s.info?.network_id !== NET) throw new Error('NOT MAINNET ' + s.info?.network_id);
}

const appKey = JSON.parse(fs.readFileSync(KEYDIR + '/rorbit-wallet.json', 'utf8'));
const accounts = JSON.parse(fs.readFileSync(KEYDIR + '/orbit-mainnet-accounts.json', 'utf8'));
const cfg = JSON.parse(fs.readFileSync('/workspace/lex125-msg/mvp/pwa/mainnet-config.json', 'utf8'));
assert.equal(appKey.address, APP);
assert.equal(cfg.app, APP);
assert.equal(cfg.group.addr, accounts.group.address);
assert.equal(accounts.group.address, 'rBmiQx9U6iXcWDHu8DRJpUrmzy5itceAus');

function walletOf(rec) {
  const w = xrpl.Wallet.fromSeed(rec.seed);
  assert.equal(w.classicAddress, rec.address);
  return w;
}
const appWallet = walletOf(appKey);

const log = fs.existsSync(LOG) ? JSON.parse(fs.readFileSync(LOG, 'utf8')) : [];
function saveLog() { fs.writeFileSync(LOG, JSON.stringify(log, null, 2), { mode: 0o600 }); fs.chmodSync(LOG, 0o600); }

let defs;
async function definitions() { if (!defs) defs = new codec.XrplDefinitions(await rpc('server_definitions')); return defs; }

async function info(addr) {
  const r = await rpc('account_info', { account: addr, ledger_index: 'validated' });
  if (r.account_data) return r.account_data;
  if (r.error === 'actNotFound') return null;
  throw new Error('account_info ' + addr + ' ' + (r.error || 'unknown'));
}

async function submit(wallet, tx, label) {
  await assertMainnet();
  const d = await definitions();
  const [ai, led] = await Promise.all([
    rpc('account_info', { account: wallet.address, ledger_index: 'validated' }),
    rpc('ledger_current'),
  ]);
  if (!ai.account_data) throw new Error('missing signer ' + wallet.address);
  const current = led.ledger_current_index || (await rpc('server_info')).info.validated_ledger.seq;
  const t = { ...tx, Account: wallet.address, NetworkID: NET, Sequence: ai.account_data.Sequence, LastLedgerSequence: current + 40, SigningPubKey: wallet.publicKey, Fee: '100000' };
  const f = await rpc('fee', { tx_blob: codec.encode(t, d) });
  const base = BigInt(f.drops?.base_fee || 12);
  t.Fee = String(base + base / 5n + 10n);
  t.TxnSignature = kp.sign(codec.encodeForSigning(t, d), wallet.privateKey);
  const blob = codec.encode(t, d);
  const hash = crypto.createHash('sha512').update(Buffer.concat([Buffer.from('54584E00', 'hex'), Buffer.from(blob, 'hex')])).digest('hex').slice(0, 64).toUpperCase();
  const sub = await rpc('submit', { tx_blob: blob });
  if (sub.engine_result !== 'tesSUCCESS' && sub.engine_result !== 'terQUEUED') {
    throw new Error(label + ' rejected ' + sub.engine_result + ' ' + (sub.engine_result_message || ''));
  }
  for (let i = 0; i < 40; i++) {
    await sleep(1200);
    const q = await rpc('tx', { transaction: hash });
    if (q?.validated) {
      const row = { label, hash, result: q.meta?.TransactionResult, fee: q.tx_json?.Fee || t.Fee, account: wallet.address };
      log.push(row); saveLog();
      console.log(JSON.stringify(row));
      if (row.result !== 'tesSUCCESS') throw new Error(label + ' failed ' + row.result);
      return row;
    }
  }
  throw new Error(label + ' timeout ' + hash);
}

const html = fs.readFileSync(OUT + 'index.html', 'utf8');
assert.ok(html.includes(APP), 'mainnet build missing app account');
assert.ok(!html.includes('rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo'), 'mainnet build contains testnet app');
const gzZ = zlib.gzipSync(Buffer.from(html), { level: 9 });
const gzO = Buffer.from(await gzipAsync(Buffer.from(html), { numiterations: 50 }));
const gz = gzO.length < gzZ.length ? gzO : gzZ;
assert.equal(zlib.gunzipSync(gz).toString(), html);
const sha = crypto.createHash('sha256').update(gz).digest('hex');
const alphabet = String.fromCharCode(...Array.from({length:128},(_,i)=>i).filter(i=>[9,10,12,13].includes(i)||(i>=32&&i<127)));
const lengths=[0];
for(let k=1;k<=29;k++){ let c=0; while(99n**BigInt(c)<256n**BigInt(k))c++; lengths.push(c); }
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
const encoded = encode99(gz);
const per = 4096 - Buffer.byteLength('<html></html>');
const parts = [];
for (let i = 0; i < encoded.length; i += per) parts.push('<html>' + encoded.slice(i, i + per) + '</html>');
for (let i = 1; i <= parts.length; i++) assert.ok(accounts['pwac' + i]?.address, 'missing chunk key pwac' + i);
const chunkAddrs = parts.map((_, i) => accounts['pwac' + (i + 1)].address);
const hashB64 = Buffer.from(sha, 'hex').toString('base64');
const manifestDoc = '<html><script type="application/json" id="orbit-manifest">' + JSON.stringify({
  v: 2, chunks: chunkAddrs, manifest: accounts.manifest.address, size: gz.length, sha256: hashB64, overflow: '',
}) + '<\/script></html>';
assert.equal(checkAppLoader(manifestDoc), 'ok');

let loader = '<html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><style>body{background:#060a18;color:#ddd;text-align:center;touch-action:manipulation}</style><p id="s">Loading…</p><script>(async()=>{const M="' + accounts.manifest.address + '";const H="' + hashB64 + '";const S=document.getElementById("s");const D=new TextDecoder();const get=async a=>{for(let n=0;;n++){try{const j=await(await fetch("https://xahau.network",{method:"POST",body:JSON.stringify({method:"ledger_entry",params:[{app_loader:a,ledger_index:"validated"}]})})).json();return D.decode(Uint8Array.from(j.result.node.AppLoader.match(/../g),x=>parseInt(x,16)))}catch(e){if(n>=3)throw e;await new Promise(r=>setTimeout(r,500*(n+1)))}}};const mt=await get(M);const man=JSON.parse(mt.slice(mt.indexOf("{"),mt.lastIndexOf("}")+1));if(man.sha256!==H)throw"manifest mismatch";const P=[];for(let i=0;i<man.chunks.length;i++){const t=await get(man.chunks[i]);if(!t.startsWith("<html>")||!t.endsWith("</html>"))throw"bad chunk";P.push(t.slice(6,-7));S.textContent="Loading "+(i+1)+"/"+man.chunks.length}const B=String.fromCharCode(9,10,12,13,...Array.from({length:95},(_,i)=>i+32));const E=P.join("")+(man.overflow||"");const b=new Uint8Array(man.size);let Y=0;for(let i=0;i<E.length;i+=35){const q=E.slice(i,i+35);let r=0n;const k=Math.min(29,b.length-Y);for(const e of q)r=r*99n+BigInt(B.indexOf(e));for(let j=k-1;j>=0;j--)b[Y++]=Number((r>>BigInt(j*8))&255n)}const d=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256",b))));if(d!==H)throw"hash mismatch";const t=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();document.open();document.write(t);document.close()})().catch(e=>{const s=document.getElementById("s");if(s)s.textContent="Error: "+e})<\/script></html>';
const loaderScript = loader.match(/<script>([\s\S]*)<\/script>/)[1];
const { minify: minifyLoader } = await import('/workspace/lex117/node_modules/terser/dist/bundle.min.js');
const minLoader = await minifyLoader(loaderScript, { compress: { passes: 2 }, mangle: true });
loader = loader.replace(loaderScript, () => minLoader.code);
const appVersion = html.match(/<meta name="orbit-version" content="([a-f0-9]{16})">/)?.[1];
if (appVersion) { const end = loader.lastIndexOf('</html>'); loader = loader.slice(0, end) + '<!--orbit-version:' + appVersion + '-->' + loader.slice(end); }
{ const end = loader.lastIndexOf('</html>'); loader = loader.slice(0, end) + '<!--orbit-manifest:' + accounts.manifest.address + '-->' + loader.slice(end); }
assert.ok(Buffer.byteLength(loader) < 4096, 'pointer loader too large');
assert.equal(checkAppLoader(loader), 'ok');
for (const p of parts) assert.equal(checkAppLoader(p), 'ok');
fs.writeFileSync(OUT + 'loader.html', loader);
fs.writeFileSync(OUT + 'manifest-doc.html', manifestDoc);

await assertMainnet();
const before = await info(APP);
const plan = [];
const need = [];
for (let i = 1; i <= parts.length; i++) {
  const role = 'pwac' + i;
  if (!(await info(accounts[role].address))) need.push(role);
}
if (!(await info(accounts.manifest.address))) need.push('manifest');
if (!(await info(accounts.group.address))) need.push('group');
const fundDrops = 1200000;
const reserve = 1000000;
const spendable = before ? Number(before.Balance) - reserve : 0;
console.log(JSON.stringify({
  execute, chunks: parts.length, manifest: accounts.manifest.address, group: accounts.group.address,
  appBalance: before ? Number(before.Balance) / 1e6 : null, unfunded: need, fundEach: fundDrops / 1e6,
  fundTotal: need.length * fundDrops / 1e6, spendable: spendable / 1e6,
}));
let installed = false;
let hookMarker;
do {
  const objects = await rpc('account_objects', { account: APP, type: 'hook', ledger_index: 'validated', ...(hookMarker ? { marker: hookMarker } : {}) });
  if (!Array.isArray(objects.account_objects)) throw new Error('Could not check existing hooks: ' + (objects.error || 'unknown error'));
  if (objects.account_objects.some(o => o.LedgerEntryType === 'Hook' && (o.Hooks || []).some(h => h.Hook?.HookHash || h.Hook?.Hash))) installed = true;
  hookMarker = objects.marker;
} while (hookMarker);
console.log(installed ? 'hook already installed' : 'no existing hook detected');

if (!execute) process.exit(0);

for (const role of need) {
  const dest = accounts[role].address;
  if (await info(dest)) continue;
  await submit(appWallet, { TransactionType: 'Payment', Destination: dest, Amount: String(fundDrops) }, 'fund ' + role);
  assert.ok(await info(dest), 'fund not visible ' + role);
}

async function setAppLoader(wallet, data, label) {
  const want = hex(data);
  const cur = await rpc('ledger_entry', { app_loader: wallet.address, ledger_index: 'validated' });
  if (cur.node?.AppLoader === want) { console.log(label, 'already published'); return { label, skipped: true }; }
  return submit(wallet, { TransactionType: 'AccountSet', AppLoader: want }, label);
}

for (let i = 0; i < parts.length; i++) {
  await setAppLoader(walletOf(accounts['pwac' + (i + 1)]), parts[i], 'publish pwac' + (i + 1));
}
await setAppLoader(walletOf(accounts.manifest), manifestDoc, 'publish manifest');
await setAppLoader(appWallet, loader, 'publish app loader');

// Identity: Domain = orbitchat.cloud. Do not set EmailHash. Do not blackhole.
{
  const wantDomain = Buffer.from('orbitchat.cloud').toString('hex').toUpperCase();
  const cur = await info(APP);
  if ((cur?.Domain || '').toUpperCase() === wantDomain) console.log('domain already set');
  else await submit(appWallet, { TransactionType: 'AccountSet', Domain: wantDomain }, 'set rorbit domain');
}
{
  const wantDomain = Buffer.from('orbitchat.cloud').toString('hex').toUpperCase();
  const gw = walletOf(accounts.group);
  const cur = await info(gw.address);
  if (!cur) throw new Error('group account is not funded');
  if ((cur.Domain || '').toUpperCase() === wantDomain) console.log('group domain already set');
  else await submit(gw, { TransactionType: 'AccountSet', Domain: wantDomain }, 'set group domain');
}



const wasm = fs.readFileSync('/workspace/lex125-msg/mvp/hook/orbit_msg.wasm');
if (!installed) {
  await submit(appWallet, {
    TransactionType: 'SetHook',
    Hooks: [{ Hook: {
      CreateCode: hex(wasm),
      Flags: 1,
      HookOnIncoming: '0'.repeat(64),
      HookOnOutgoing: 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFFFFF',
      HookNamespace: cfg.namespace,
      HookApiVersion: 0,
    }}],
  }, 'install hook');
}

// Public group. Do not blackhole the group account.
const group = accounts.group;
const admins = ['rGCGLNVMAJyvVxJzh8tQiwScbXSpUbWfzN', 'rMAGjhTxprnejJyePGVpGWoVayfbCrVZKx'];
assert.deepEqual(cfg.group.admins, admins);
const stateObj = { n: cfg.group.name, d: cfg.group.desc, admins, members: [] };
const canon = JSON.stringify({ e: 1, pub: 1, ...stateObj });
const sig = (() => {
  const msg = crypto.createHash('sha256').update('OrbitGroup-sig-v1:' + group.address + ':1:' + canon).digest();
  const priv = Buffer.from(appWallet.privateKey.slice(2), 'hex');
  const sigBytes = ed25519.sign(msg, priv);
  const pub = Buffer.from(appWallet.publicKey.slice(2), 'hex');
  if (!ed25519.verify(sigBytes, msg, pub)) throw new Error('group state signature failed verification');
  return Buffer.from(sigBytes).toString('base64');
})();
const ogs = { v: 1, e: 1, pub: 1, ...stateObj, sig };
const existing = await rpc('account_tx', { account: group.address, ledger_index_min: -1, ledger_index_max: -1, limit: 50, forward: true });
const hasState = (existing.transactions || []).some(e => {
  const tx = e.tx || e.tx_json;
  return tx?.TransactionType === 'Invoke' && tx.Destination === group.address && e.meta?.TransactionResult === 'tesSUCCESS';
});
if (!hasState) {
  await submit(appWallet, {
    TransactionType: 'Invoke',
    Destination: group.address,
    HookParameters: [{ HookParameter: { HookParameterName: hex('OP'), HookParameterValue: hex('GST') } }],
    Memos: [{ Memo: { MemoType: hex('OGS'), MemoData: hex(JSON.stringify(ogs)) } }],
  }, 'create public group state');
} else console.log('group state already present');

const catalog = JSON.stringify({ v: 1, g: group.address, n: cfg.group.name, d: cfg.group.desc, k: group.groupKey });
const appTx = await rpc('account_tx', { account: APP, ledger_index_min: -1, ledger_index_max: -1, limit: 100, forward: false });
const hasCatalog = (appTx.transactions || []).some(e => {
  const tx = e.tx || e.tx_json;
  const raw = (tx?.Memos || []).find(m => m.Memo?.MemoType === hex('OGR'))?.Memo?.MemoData;
  if (!raw || e.meta?.TransactionResult !== 'tesSUCCESS') return false;
  try { return JSON.parse(Buffer.from(raw, 'hex').toString()).g === group.address; } catch { return false; }
});
if (!hasCatalog) {
  await submit(appWallet, {
    TransactionType: 'Invoke',
    Destination: APP,
    HookParameters: [{ HookParameter: { HookParameterName: hex('OP'), HookParameterValue: hex('GRP') } }],
    Memos: [{ Memo: { MemoType: hex('OGR'), MemoData: hex(catalog) } }],
  }, 'announce public group');
} else console.log('catalog already present');

const after = await info(APP);
const summary = {
  network: NET,
  app: APP,
  manifest: accounts.manifest.address,
  group: group.address,
  chunks: chunkAddrs,
  appBalanceDrops: after?.Balance,
  log,
};
fs.writeFileSync(OUT + 'publish-result.json', JSON.stringify(summary, null, 2));
console.log('DONE', JSON.stringify({ manifest: accounts.manifest.address, group: group.address, chunks: chunkAddrs.length, balance: Number(after.Balance) / 1e6 }));
