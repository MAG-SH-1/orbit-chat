
// Adds mainnet chunk accounts in the same way as publish-mainnet.mjs.
// Usage: node expand-mainnet.mjs [additional-count] [--execute]
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const req=createRequire('/workspace/sector-raid-testnet/');
const xrpl=req('xrpl'), codec=req('ripple-binary-codec'), kp=req('ripple-keypairs');
const APP='roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf';
const KEYDIR='/workspace/orbit-mainnet-keys';
const FILE=KEYDIR+'/orbit-mainnet-accounts.json';
const LOG=KEYDIR+'/mainnet-publish-log.json';
const execute=process.argv.includes('--execute');
const count=Number(process.argv.slice(2).find(a=>/^\d+$/.test(a))||12);
assert.ok(Number.isInteger(count)&&count>0&&count<=20,'invalid count');
const FUND=1200000;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function rpc(method,params={}){
 let last;
 for(const url of ['https://xahau.network','https://xahau.org']){
  try{
   const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({method,params:[params]}),signal:AbortSignal.timeout(25000)});
   const j=await r.json();if(j.result)return j.result;last=j;
  }catch(e){last=e}
 }
 throw new Error('RPC failed '+method);
}
const server=await rpc('server_info');
assert.equal(server.info?.network_id,21337,'NOT MAINNET');
const app=JSON.parse(fs.readFileSync(KEYDIR+'/rorbit-wallet.json','utf8'));
assert.equal(app.address,APP);
const wallet=xrpl.Wallet.fromSeed(app.seed);
assert.equal(wallet.classicAddress,APP);
const accounts=JSON.parse(fs.readFileSync(FILE,'utf8'));
let existing=0;
while(accounts['pwac'+(existing+1)])existing++;

async function info(address){
 const r=await rpc('account_info',{account:address,ledger_index:'validated'});
 if(r.account_data)return r.account_data;
 if(r.error==='actNotFound')return null;
 throw new Error('account_info failed '+(r.error||''));
}

// A previously saved expansion can be resumed without creating more keys.
const stateFile=KEYDIR+'/expansion-state.json';
let state=fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,'utf8')):null;
const resume=state&&!state.done;
const pending=[];
if(resume){
 for(const role of state.roles)if(!(await info(accounts[role].address)))pending.push(role);
}
const newCount=resume?0:count;
const fundCount=resume?pending.length:count;
const before=await info(APP);
assert.ok(before,'rorbit missing');
const balance=Number(before.Balance);
const maxFee=5000;
const estimated=fundCount*FUND;
const reserveForFees=(fundCount+1)*maxFee;
console.log(JSON.stringify({execute,existing,newAccounts:newCount,accountsToFund:fundCount,fundEach:FUND/1e6,fundTotal:estimated/1e6,maxCostWithFees:(estimated+reserveForFees)/1e6,balance:balance/1e6,balanceAfterAtLeast:(balance-estimated-reserveForFees)/1e6}));
if(estimated+reserveForFees>15000000)throw new Error('Expansion exceeds 15 XAH; stopped before spending');
if(balance-estimated-reserveForFees<20000000)throw new Error('rorbit would fall below 20 XAH; stopped before spending');
if(!execute)process.exit(0);

function writePrivate(path,data){
 const tmp=path+'.tmp';
 const fd=fs.openSync(tmp,'w',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(data,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.chmodSync(tmp,0o600);
 fs.renameSync(tmp,path);
}
if(!resume){
 const n=existing+1;
 fs.copyFileSync(FILE,KEYDIR+'/orbit-mainnet-accounts.before-'+n+'-'+(existing+count)+'.json',fs.constants.COPYFILE_EXCL);
 const roles=[];
 const used=new Set([APP,...Object.values(accounts).map(a=>a?.address)]);
 for(let i=n;i<=existing+count;i++){
  let w;
  do{w=xrpl.Wallet.generate(xrpl.ECDSA.ed25519);}while(used.has(w.classicAddress));
  used.add(w.classicAddress);
  accounts['pwac'+i]={address:w.classicAddress,seed:w.seed,algorithm:'ed25519'};
  roles.push('pwac'+i);
 }
 state={roles,balanceBefore:before.Balance,done:false};
 // Save keys before sending any funds.
 writePrivate(FILE,accounts);
 writePrivate(stateFile,state);
 pending.push(...roles);
}
const defs=new codec.XrplDefinitions(await rpc('server_definitions'));
for(const role of pending){
 const rec=accounts[role];
 assert.equal(xrpl.Wallet.fromSeed(rec.seed).classicAddress,rec.address);
 if(await info(rec.address))continue;
 const [ai,led,s]=await Promise.all([
  rpc('account_info',{account:APP,ledger_index:'validated'}),
  rpc('ledger_current'),
  rpc('server_info')
 ]);
 assert.equal(s.info?.network_id,21337);
 const current=led.ledger_current_index||s.info.validated_ledger.seq;
 const t={TransactionType:'Payment',Destination:rec.address,Amount:String(FUND),Account:APP,NetworkID:21337,Sequence:ai.account_data.Sequence,LastLedgerSequence:current+40,SigningPubKey:wallet.publicKey,Fee:'100000'};
 const f=await rpc('fee',{tx_blob:codec.encode(t,defs)});
 const base=BigInt(f.drops?.base_fee||12);
 t.Fee=String(base+base/5n+10n);
 assert.ok(Number(t.Fee)<=maxFee,'fee too high');
 const now=Number(ai.account_data.Balance);
 assert.ok(Number(state.balanceBefore)-now+FUND+Number(t.Fee)<=15000000,'15 XAH limit');
 assert.ok(now-FUND-Number(t.Fee)>=20000000,'minimum rorbit balance');
 t.TxnSignature=kp.sign(codec.encodeForSigning(t,defs),wallet.privateKey);
 const blob=codec.encode(t,defs);
 const hash=crypto.createHash('sha512').update(Buffer.concat([Buffer.from('54584E00','hex'),Buffer.from(blob,'hex')])).digest('hex').slice(0,64).toUpperCase();
 const sub=await rpc('submit',{tx_blob:blob});
 if(sub.engine_result!=='tesSUCCESS'&&sub.engine_result!=='terQUEUED')throw new Error('fund '+role+' rejected '+sub.engine_result);
 let done=false;
 for(let i=0;i<40;i++){
  await sleep(1200);
  const q=await rpc('tx',{transaction:hash});
  if(q?.validated){
   const row={label:'fund '+role,hash,result:q.meta?.TransactionResult,fee:q.tx_json?.Fee||t.Fee,account:APP};
   const log=fs.existsSync(LOG)?JSON.parse(fs.readFileSync(LOG,'utf8')):[];
   log.push(row);writePrivate(LOG,log);console.log(JSON.stringify(row));
   if(row.result!=='tesSUCCESS')throw new Error('fund '+role+' failed '+row.result);
   done=true;break;
  }
 }
 if(!done)throw new Error('fund '+role+' timeout '+hash);
 assert.ok(await info(rec.address),'fund not visible '+role);
}
state.done=true;
writePrivate(stateFile,state);
console.log('DONE',JSON.stringify({added:state.roles.length,balance:Number((await info(APP)).Balance)/1e6}));
