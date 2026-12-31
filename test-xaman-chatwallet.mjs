import fs from 'node:fs';
import {
  createChatWallet, restoreChatWallet, publishBinding, publishRevocation, publishPointer,
  latestBinding, forgetBindings, verifySender, mainAddressFor, withdrawToMain,
  deletableAccountsEnabled, closeChatWallet, claimMemo, encryptChatSeed,
} from './pwa/src/chatbind.js';
import { walletFromSeed, submitPayment, submitInvoke, rpc, utf8 } from './pwa/src/xahau.js';

const wallets = JSON.parse(fs.readFileSync(new URL('./testnet-wallets.json', import.meta.url), 'utf8'));
const alice = walletFromSeed(wallets.alice.seed);
const bob = walletFromSeed(wallets.bob.seed);
const funder = walletFromSeed(wallets.pwac9.seed);
const funder2 = walletFromSeed(wallets.pwac10.seed);
const results = [];
function ok(name, cond, extra = '') {
  results.push({ name, pass: !!cond, extra });
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' ' + extra : ''));
}

const pass1 = 'correct horse battery';
const created = await createChatWallet(pass1);
const chat1 = created.wallet;
console.log('main', alice.address, 'chat1', chat1.address);
const bind1 = await publishBinding(alice, chat1.address, created.blob);
ok('binding published', !!bind1.hash, bind1.hash);
forgetBindings(alice.address);
let latest = await latestBinding(alice.address);
ok('latest binding is chat1', latest?.op === 'bind' && latest.chat === chat1.address);

const restored = await restoreChatWallet(alice.address, pass1);
ok('new-device restore', restored.status === 'ok' && restored.wallet.address === chat1.address && restored.wallet.seed === chat1.seed);

let wrong = false;
try { await restoreChatWallet(alice.address, 'wrong password!'); }
catch (e) { wrong = /Wrong password/.test(e.message); }
ok('wrong password rejected', wrong);

const pass2 = 'new password phrase';
const created2 = await createChatWallet(pass2);
const chat2 = created2.wallet;
const bind2 = await publishBinding(alice, chat2.address, created2.blob);
forgetBindings(alice.address);
latest = await latestBinding(alice.address);
ok('forgotten password new binding wins', latest?.op === 'bind' && latest.chat === chat2.address && latest.chat !== chat1.address, bind2.hash);
const restored2 = await restoreChatWallet(alice.address, pass2);
ok('restore uses new chat wallet', restored2.status === 'ok' && restored2.wallet.address === chat2.address);
let oldPass = false;
try { await restoreChatWallet(alice.address, pass1); }
catch (e) { oldPass = /Wrong password/.test(e.message); }
ok('old password cannot restore replaced wallet', oldPass);

// recipient bob binding
const bobPass = 'bob chat password';
const bobCreated = await createChatWallet(bobPass);
await publishBinding(bob, bobCreated.wallet.address, bobCreated.blob);
forgetBindings(bob.address);

// fund chat2 and bob chat
async function fund(from, dest, drops) {
  return submitPayment(from, dest, drops);
}
await fund(funder, chat2.address, 1600000);
await fund(funder2, bobCreated.wallet.address, 1500000);
await publishPointer(chat2, alice.address);
await publishPointer(bobCreated.wallet, bob.address);

const tipDest = await mainAddressFor(bobCreated.wallet.address);
ok('tip destination resolves to recipient main', tipDest === bob.address, tipDest);
const tip = await submitPayment(chat2, tipDest, 1000);
const tipTx = await rpc('tx', { transaction: tip.hash });
ok('tip payment lands on recipient main', tipTx.Destination === bob.address && tipTx.Account === chat2.address, tip.hash);

const before = await rpc('account_info', { account: alice.address, ledger_index: 'validated' });
const wd = await withdrawToMain(chat2, alice.address);
const wdTx = await rpc('tx', { transaction: wd.hash });
const after = await rpc('account_info', { account: alice.address, ledger_index: 'validated' });
ok('withdraw destination is linked main', wdTx.Destination === alice.address && wdTx.Account === chat2.address, wd.hash);
ok('main balance increased', Number(after.account_data.Balance) > Number(before.account_data.Balance));

// unbound chat wallet claims alice but is not bound
const unbound = await createChatWallet('unbound password');
const unboundVerdict = await verifySender(unbound.wallet.address, { Memos: [{ Memo: { MemoType: '4F4349', MemoData: Buffer.from(JSON.stringify({ v: 1, m: alice.address })).toString('hex') } }] });
ok('unbound chat wallet rejected', unboundVerdict.ok === false);

const boundVerdict = await verifySender(chat2.address, { Memos: [{ Memo: { MemoType: '4F4349', MemoData: Buffer.from(JSON.stringify({ v: 1, m: alice.address })).toString('hex') } }] });
ok('bound chat wallet accepted', boundVerdict.ok === true && boundVerdict.main === alice.address);

const replacedVerdict = await verifySender(chat1.address, { Memos: [{ Memo: { MemoType: '4F4349', MemoData: Buffer.from(JSON.stringify({ v: 1, m: alice.address })).toString('hex') } }] });
ok('replaced chat wallet rejected', replacedVerdict.ok === false);

await publishRevocation(alice);
forgetBindings(alice.address);
latest = await latestBinding(alice.address);
ok('revocation is latest', latest?.op === 'revoke');
const revokedRestore = await restoreChatWallet(alice.address, pass2);
ok('revoked binding ignored on restore', revokedRestore.status === 'revoked');
const revokedVerdict = await verifySender(chat2.address, { Memos: [{ Memo: { MemoType: '4F4349', MemoData: Buffer.from(JSON.stringify({ v: 1, m: alice.address })).toString('hex') } }] });
ok('revoked binding ignored for messages', revokedVerdict.ok === false);

const enabled = await deletableAccountsEnabled();
let closeMsg = '';
try { await closeChatWallet(chat2, alice.address); }
catch (e) { closeMsg = e.message; }
ok('close unavailable on testnet', enabled === false && closeMsg === 'not available on this network yet', closeMsg);

const failed = results.filter(r => !r.pass);
console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length }));
if (failed.length) process.exit(1);
