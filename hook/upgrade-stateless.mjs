import { fileURLToPath as _orbitFileURL } from 'node:url';
const _orbitPath = p => _orbitFileURL(new URL(p, import.meta.url));
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {T,APP,NS,hex,P,send,snapshot,wallets,xrpl,codec,kp} from './upgrade-lib.mjs';
await T.assertTestnet();
const tx={TransactionType:'SetHook',Hooks:[{Hook:{
 CreateCode:hex(fs.readFileSync(_orbitPath('./orbit_msg.wasm'))),
 Flags:3, // hsfOVERRIDE | hsfNSDELETE
 HookOnIncoming:'0'.repeat(64),
 HookOnOutgoing:'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFFFFF',
 HookNamespace:NS,HookApiVersion:0
}}]};
const w=xrpl.Wallet.fromSeed(wallets.app.seed);
const ai=await T.rpc('account_info',{account:APP,ledger_index:'validated'});
const before=await snapshot();
console.log('BEFORE',JSON.stringify(before));
if(!process.argv.includes('--execute')){
 const sim=await T.rpc('simulate',{tx_json:{...tx,Account:APP,NetworkID:21338,Sequence:ai.account_data.Sequence,Fee:'2000000'}});
 console.log('SIM',JSON.stringify({engine_result:sim.engine_result,error:sim.error,result:sim.meta?.TransactionResult,message:sim.engine_result_message}));
}else{
 const r=await send('app',tx,'install stateless hook and delete old state');
 assert.equal(r.result,'tesSUCCESS');
 let after=await snapshot();
 for(let i=0;i<3 && after.hookStateCount>0;i++){
   await send('app',{TransactionType:'SetHook',Hooks:[{Hook:{Flags:2,HookNamespace:NS}}]},'delete remaining hook state');
   after=await snapshot();
 }
 console.log('AFTER',JSON.stringify(after));
 fs.writeFileSync(_orbitPath('./stateless-snapshots.json'),JSON.stringify({before,after},null,2));
 assert.equal(after.hookStateCount,0);
}
