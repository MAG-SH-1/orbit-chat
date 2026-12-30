import crypto from 'node:crypto';
import fs from 'node:fs';
import {T,xrpl,codec,kp,wallets,APP,hex,P} from './hook/upgrade-lib.mjs';
await T.assertTestnet();
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const d=await T.definitions();
const tx=codec.decode(input.blob,d);
const w=xrpl.Wallet.fromSeed(wallets.alice.seed);
if(tx.Account!==w.address || tx.Destination!==APP)throw new Error('Unexpected transaction');
const original=crypto.createHash('sha512').update(Buffer.concat([Buffer.from('54584E00','hex'),Buffer.from(input.blob,'hex')])).digest('hex').slice(0,64).toUpperCase();
delete tx.TxnSignature;
tx.Blob=tx.Blob.slice(64,64+1184*2);
tx.HookParameters=[P('OP',hex('REG')),P('XPK','00'.repeat(32))];
tx.TxnSignature=kp.sign(codec.encodeForSigning(tx,d),w.privateKey);
const sub=await T.rpc('submit',{tx_blob:codec.encode(tx,d)});
const hash=sub.tx_json?.hash;
if(!hash)throw new Error('submit failed '+JSON.stringify(sub));
for(let i=0;i<35;i++){
 await new Promise(r=>setTimeout(r,1000));
 const q=await T.rpc('tx',{transaction:hash});
 if(q?.validated){
  console.log(JSON.stringify({original,hash,result:q.meta.TransactionResult,response:q}));
  process.exit(0);
 }
}
throw new Error('timeout');
