import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('./pwa/src/app.js');
const auth = read('./pwa/src/xamanauth.js');
const bind = read('./pwa/src/chatbind.js');
const MAIN = 'rGCGLNVMAJyvVxJzh8tQiwScbXSpUbWfzN';
const OTHER = 'rMAGjhTxprnejJyePGVpGWoVayfbCrVZKx';
const CHAT = 'roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf';
const plain = x => JSON.parse(JSON.stringify(x));

function section(src, start, end) {
  const a = src.indexOf(start);
  assert(a >= 0, 'missing ' + start);
  const b = src.indexOf(end, a + start.length);
  assert(b >= 0, 'missing ' + end);
  return src.slice(a, b);
}
const fn = (src, name) => {
  const re = new RegExp('^(?:export )?((?:async )?function ' + name + '\\()', 'm');
  const m = src.match(re);
  assert(m, 'missing function ' + name);
  const a = m.index + (m[0].startsWith('export ') ? 7 : 0);
  const end = src.indexOf('\n}\n', a);
  return src.slice(a, end + 3);
};

// Every UI signing request must pass its linked main address to the shared creator.
const calls = [...app.matchAll(/await createXamanPayload\(([\s\S]*?)\);/g)];
assert.equal(calls.length, 4);
for (const c of calls) assert.match(c[1], /,\s*(?:main|S\.xamanMain)$/);
assert.equal((app.match(/createXamanPayload\(/g) || []).length, calls.length);

let checks = 0;
for (const mainnet of [false, true]) {
  const network = mainnet ? 'mainnet' : 'testnet';
  const storage = () => {
    const m = new Map();
    return { getItem: k => m.get(k) ?? null, setItem: (k,v) => m.set(k,String(v)), removeItem: k => m.delete(k) };
  };
  const payloads = [], listeners = [], handlers = [], errors = [];
  class Element {
    constructor(selector) { this.selector = selector; this.disabled = false; this.textContent = ''; }
    closest(s) { return s === this.selector ? this : null; }
  }
  const S = {};
  const ctx = vm.createContext({
    console, URLSearchParams, TextEncoder, btoa, atob, crypto: webcrypto, Date, Set, JSON, Element,
    sessionStorage: storage(), localStorage: storage(),
    location: { origin:'https://orbitchat.cloud', hostname:'orbitchat.cloud', pathname:'/', search:'', hash:'', assign(u) { this.redirect = u; } },
    history: { replaceState() {} },
    NETWORK_ID: mainnet ? 21337 : 21338,
    NETWORK_NAME: mainnet ? 'Xahau Mainnet' : 'Xahau Testnet',
    XAMAN_NETWORK: mainnet ? 'XAHAU' : 'XAHAUTESTNET',
    storageKey: k => mainnet ? 'mainnet_' + k : k,
    S,
    MAX_TOPUP_XAH: 10000,
    document: {
      addEventListener(type, cb) { listeners.push(cb); },
      getElementById(id) { return id === 'pay-xaman-topup' ? { value:'3.25', textContent:'' } : null; },
    },
    on(id, type, cb) { handlers.push({id,cb}); },
    render() {}, saveTopup() {}, savePendingBinding() {},
    setStatus(m, bad) { if (bad) errors.push(String(m)); },
    isOwnTopup() { return true; },
    xah: n => String(n / 1e6),
    utf8: s => new TextEncoder().encode(s),
    toHex: b => Buffer.from(b).toString('hex').toUpperCase(),
    fetch: async (url, init) => {
      assert.equal(url, 'https://xumm.app/api/v1/jwt/payload');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.authorization, 'Bearer fake-jwt');
      payloads.push(JSON.parse(init.body));
      return { ok:true, json:async () => ({ uuid:'mock-' + payloads.length, next:{ always:'https://xaman.app/sign/mock' } }) };
    },
  });
  vm.runInContext(auth.replace(/^import .*;\n/gm, '').replace(/^export /gm, ''), ctx);
  const clickStart = app.split('\n').findIndex((l,i,all) =>
    l === "document.addEventListener('click', async e => {" &&
    all.slice(i, i+5).some(x => x.includes('data-xaman-topup-amount')));
  assert(clickStart >= 0);
  const click = app.split('\n').slice(clickStart).join('\n');
  vm.runInContext([
    fn(bind,'bindMemo'), fn(bind,'revokeMemo'), fn(bind,'bindingTxJson'), fn(bind,'revokeTxJson'),
    fn(app,'xamanLink'), fn(app,'requireXamanAuth'), fn(app,'parseTopupAmount'),
    fn(app,'requestPendingBinding'),
    section(app,'async function sendReviewedPayment()', '  if (p.quote.problem) return;\n  if (p.quote.blackhole') + '\n}',
    click.slice(0, click.indexOf('\n});') + 4),
    section(app, "on('btn-revoke-binding', 'click', async () => {", "  if (!IS_MAINNET) on('btn-copy-seed'"),
    'let topupCreating = false;',
  ].join('\n'), ctx);

  const ok = (label, cb) => { cb(); checks++; console.log('PASS ' + network + ': ' + label); };
  const reset = (main = MAIN) => {
    for (const k of Object.keys(S)) delete S[k];
    Object.assign(S, {
      xamanMain:main, wallet:{address:CHAT}, screen:'xaman-create',
      xamanPendingWallet:{address:CHAT}, xamanPendingMain:main, xamanPendingBlob:'encrypted-test-blob',
    });
  };
  const login = (main = MAIN) => ctx.storageSet(vm.runInContext('JWT_KEY',ctx), JSON.stringify({jwt:'fake-jwt',account:main}));
  const verify = (p, type, main = MAIN) => {
    assert.deepEqual(p.options, {force_network:mainnet?'XAHAU':'XAHAUTESTNET',submit:true,signers:[main]});
    assert.equal(p.txjson.Account, main);
    assert.equal(p.txjson.NetworkID, mainnet ? 21337 : 21338);
    assert.equal(p.txjson.TransactionType, type);
    assert.equal(Object.hasOwn(p,'signers'), false);
  };
  const last = () => payloads[payloads.length-1];

  for (const stale of [false,true]) {
    if (stale) login();
    await ctx.startXamanSignIn();
    const u = new URL(ctx.location.redirect);
    ok('initial sign-in has no signer restriction' + (stale?' with saved session':''), () => {
      assert.equal(u.origin+u.pathname,'https://oauth2.xumm.app/auth');
      assert.equal(u.searchParams.has('signers'),false);
      assert.equal(u.searchParams.has('options'),false);
      assert.equal(payloads.length,0);
    });
  }
  login();
  reset();
  await ctx.requestPendingBinding();
  ok('binding AccountSet',()=>{
    verify(last(),'AccountSet');
    assert.equal(Buffer.from(last().txjson.Memos[0].Memo.MemoType,'hex').toString(),'OCB');
  });

  reset(); S.screen='activate';
  await listeners[0]({target:new Element('[data-xaman-topup]')});
  ok('activation top-up',()=>{verify(last(),'Payment');assert.equal(last().txjson.Amount,'1500000');});

  reset(); S.screen='wallet'; S.activated=true; S.xamanTopupChoice={chat:CHAT,amount:'3.25'};
  await listeners[0]({target:new Element('[data-xaman-topup]')});
  ok('custom top-up',()=>{verify(last(),'Payment');assert.equal(last().txjson.Amount,'3250000');});

  reset();
  S.payment={stage:'confirm',address:OTHER,drops:10000,destinationTag:7,memo:'test',quote:{}};
  await ctx.sendReviewedPayment();
  ok('main-wallet payment',()=>{verify(last(),'Payment');assert.equal(last().txjson.Destination,OTHER);assert.equal(S.payment.stage,'xaman');});

  const revoke=handlers.find(h=>h.id==='btn-revoke-binding').cb;
  reset(); await revoke();
  ok('revoke',()=>{
    verify(last(),'AccountSet');
    assert.equal(JSON.parse(Buffer.from(last().txjson.Memos[0].Memo.MemoData,'hex').toString()).op,'revoke');
  });

  reset(); S.xamanPendingWallet.address=OTHER;
  await ctx.requestPendingBinding();
  ok('rebind to another chat wallet',()=>{
    verify(last(),'AccountSet');
    assert.equal(JSON.parse(Buffer.from(last().txjson.Memos[0].Memo.MemoData,'hex').toString()).c,OTHER);
  });

  await ctx.createXamanPayload({TransactionType:'Payment',Account:OTHER,Amount:'1'},'Another post-login request');
  ok('other post-login payload defaults to authenticated account',()=>verify(last(),'Payment'));

  login(OTHER); reset(OTHER);
  await ctx.requestPendingBinding();
  ok('switching main wallet uses the new linked address',()=>verify(last(),'AccountSet',OTHER));

  login(); reset(); S.xamanPendingMain=OTHER;
  let before=payloads.length;
  await assert.rejects(ctx.requestPendingBinding(),/linked main wallet/);
  await assert.rejects(ctx.createXamanPayload({TransactionType:'Payment'},'',OTHER),/linked main wallet/);
  await assert.rejects(ctx.createXamanPayload({TransactionType:'Payment'},'',null),/linked main wallet/);
  ok('mismatched wallet creates no payload',()=>assert.equal(payloads.length,before));

  S.xamanMain=OTHER;
  S.payment={stage:'confirm',address:CHAT,drops:10000,quote:{}};
  await ctx.sendReviewedPayment();
  await revoke();
  ok('mismatched payment and revoke create no payload',()=>assert.equal(payloads.length,before));

  ctx.clearJwt();
  await assert.rejects(ctx.createXamanPayload({TransactionType:'Payment'}),/Sign in with Xaman first/);
  ok('signed-out state creates no payload',()=>assert.equal(payloads.length,before));
  assert.deepEqual(plain(errors),['Sign in with Xaman again using the linked main wallet.']);
}
console.log(JSON.stringify({passed:checks,failed:0}));
