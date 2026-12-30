import { fileURLToPath as _orbitFileURL } from 'node:url';
const _orbitPath = p => _orbitFileURL(new URL(p, import.meta.url));
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as T from '../scripts/testnet.mjs';
const req=createRequire(_orbitPath('../package.json'));
export const xrpl=req('xrpl'),codec=req('ripple-binary-codec'),kp=req('ripple-keypairs');
export const WF=_orbitPath('../testnet-wallets.json');
export const wallets=JSON.parse(fs.readFileSync(WF,'utf8'));
export const APP='rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo';
if(wallets.app.address!==APP)throw new Error('wrong app');
export const NS=crypto.createHash('sha256').update('lex125:orbit-chat:v1').digest('hex').toUpperCase();
export const hex=x=>Buffer.from(x).toString('hex').toUpperCase();
export const P=(n,v)=>({HookParameter:{HookParameterName:hex(n),HookParameterValue:v}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const LOG=_orbitPath('./stateless-upgrade.json');
export async function send(role,tx,label){
 await T.assertTestnet();
 const w=xrpl.Wallet.fromSeed(wallets[role].seed),d=await T.definitions();
 const [ai,led]=await Promise.all([T.rpc('account_info',{account:w.address,ledger_index:'validated'}),T.rpc('ledger_current')]);
 const t={...tx,Account:w.address,NetworkID:21338,Sequence:ai.account_data.Sequence,LastLedgerSequence:led.ledger_current_index+30,SigningPubKey:w.publicKey,Fee:'100000'};
 const f=await T.rpc('fee',{tx_blob:codec.encode(t,d)});
 const base=BigInt(f.drops?.base_fee||10000);
 t.Fee=String(base+base/5n+10n);
 t.TxnSignature=kp.sign(codec.encodeForSigning(t,d),w.privateKey);
 const sub=await T.rpc('submit',{tx_blob:codec.encode(t,d)});
 const hash=sub.tx_json?.hash;
 if(!hash)throw new Error(label+' submit failed '+JSON.stringify(sub));
 for(let i=0;i<35;i++){
  await sleep(1000);
  const q=await T.rpc('tx',{transaction:hash});
  if(q?.validated){
   const r={label,hash,result:q.meta?.TransactionResult,fee:q.Fee||q.tx_json?.Fee||t.Fee,hooks:T.hookMsg(q.meta)};
   const log=fs.existsSync(LOG)?JSON.parse(fs.readFileSync(LOG,'utf8')):[];
   log.push(r);fs.writeFileSync(LOG,JSON.stringify(log,null,2));
   console.log(JSON.stringify(r));return r;
  }
 }
 throw new Error(label+' timeout');
}
export async function snapshot(){
 const [a,o,s,h]=await Promise.all([
 T.rpc('account_info',{account:APP,ledger_index:'validated'}),
 T.rpc('account_objects',{account:APP,ledger_index:'validated',limit:200}),
 T.rpc('server_info'),T.rpc('ledger_entry',{hooks:APP,ledger_index:'validated'})]);
 const v=s.info.validated_ledger;
 return {ownerCount:a.account_data.OwnerCount,hookStateCount:a.account_data.HookStateCount??0,balance:a.account_data.Balance,
 reserveXah:v.reserve_base_xrp+a.account_data.OwnerCount*v.reserve_inc_xrp,
 ownerReserve:v.reserve_inc_xrp,
 objects:(o.account_objects||[]).map(x=>({type:x.LedgerEntryType,index:x.index})),
 hooks:(h.node?.Hooks||[]).map(x=>({hash:x.Hook?.HookHash,flags:x.Hook?.Flags,createTx:x.Hook?.HookOnIncoming?'present':undefined,execution:x.Hook?.HookExecution}))};
}
export {T};
