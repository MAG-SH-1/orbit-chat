import json,time,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
D=Path(__file__).resolve().parent
W=json.loads((D/'testnet-wallets.json').read_text())
names={v['address']:k for k,v in W.items() if isinstance(v,dict) and 'address' in v}
url='https://testnet.xahauwin.com/account/rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo#webapp'
out={'rpc':{}}
alice=W['alice']['address'];bob=W['bob']['address']

def rpc(method,params):
 for n in range(4):
  try:
   req=urllib.request.Request('https://xahau-test.net',data=json.dumps({'method':method,'params':[params]}).encode(),headers={'Content-Type':'application/json','User-Agent':'Mozilla/5.0'})
   return json.load(urllib.request.urlopen(req,timeout=20))['result']
  except Exception:
   if n==3:raise
   time.sleep(2)

with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
 def wait(fn,desc,timeout=45):
  end=time.time()+timeout
  while time.time()<end:
   try:
    v=fn()
    if v:return v
   except AssertionError:raise
   except Exception:pass
   time.sleep(.7)
  raise TimeoutError(desc)
 def state(f):return f.evaluate('window.__ORBIT__.getState()')
 def sync(f):
  wait(lambda:True,'') 
  f.evaluate('window.__ORBIT__.syncNow()')
  time.sleep(2)
 def login(name,label=None):
  label=label or name
  ctx=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,device_scale_factor=2)
  p=ctx.new_page()
  logs=[];out['rpc'][label]=logs
  def req(r):
   if r.url.startswith('https://xahau-test.net') and r.post_data:
    try:
     j=json.loads(r.post_data);a=(j.get('params') or [{}])[0]
     if j.get('method') in ('account_tx','submit'):
      logs.append({'method':j['method'],'account':names.get(a.get('account'),a.get('account')),**({'forward':a.get('forward'),'limit':a.get('limit'),'min':a.get('ledger_index_min')} if j['method']=='account_tx' else {})})
    except Exception:pass
  p.on('request',req)
  p.on('pageerror',lambda e:print('PAGEERROR',name,e,flush=True))
  p.goto(url,wait_until='domcontentloaded',timeout=45000)
  if p.locator('#app-tab').count():p.locator('#app-tab').click()
  btn=p.locator('#acc_app_load');btn.wait_for(state='visible',timeout=30000)
  if p.get_by_text('Got it',exact=True).count():p.get_by_text('Got it',exact=True).click()
  btn.click()
  f=wait(lambda:next((f for f in p.frames if f!=p.main_frame and f.locator('#btn-create').count()),None),'load '+name)
  logs.clear()
  f.fill('#inp-seed',W[name]['seed']);f.click('#btn-import')
  wait(lambda:state(f)['screen']=='chats','login '+name)
  wait(lambda:f.locator('#conversation-results .chat, #conversation-results .card, #hidden-chats').count()>0,'chats '+name)
  time.sleep(4)
  sync(f)
  print('login',label,'messages',len(state(f)['messages']),'rpc',[(x['method'],x['account']) for x in logs],flush=True)
  return p,f
 def chats(f):
  if state(f)['screen']=='chat':f.click('#btn-back')
  if state(f)['screen']!='chats':f.click('[data-nav=chats]')
 def rows(f):
  return f.locator('#conversation-results [data-open-peer]').evaluate_all('(els)=>els.map(e=>e.getAttribute("data-open-peer"))')
 def all_lists(f):
  chats(f)
  main=rows(f);hidden=[]
  t=f.locator('#hidden-chats')
  if t.count():
   if t.get_attribute('aria-expanded')!='true':t.tap()
   hs=f.locator('#conversation-results').inner_html()
   allrows=rows(f)
   # Hidden rows follow the hidden-chats toggle.
   hidden=f.evaluate("""() => {
    const t=document.getElementById('hidden-chats');let out=[];
    if(t){let e=t.nextElementSibling;while(e){if(e.hasAttribute('data-open-peer'))out.push(e.getAttribute('data-open-peer'));e=e.nextElementSibling;}}
    return out;
   }""")
   main=[x for x in allrows if x not in hidden]
  return {'main':[names.get(x,x) for x in main],'hidden':[names.get(x,x) for x in hidden]}
 def clock(f,days):
  f.evaluate("""days=>{if(!window.__realNow)window.__realNow=Date.now.bind(Date);Date.now=()=>window.__realNow()+days*86400000;}""",days)
  sync(f)
  f.click('[data-nav=wallet]')
  f.click('[data-nav=chats]')
 def start(f,peer):
  chats(f)
  f.click('#btn-new-chat') if f.locator('#btn-new-chat').count() else None
  if f.locator('#nc-addr').count():
   f.fill('#nc-addr',peer);f.click('#btn-start-chat')
  else:
   f.fill('#inp-search',peer);f.locator('[data-start-peer="'+peer+'"]').click()
 def send(f,peer,t):
  if state(f)['screen']!='chat':start(f,peer)
  f.fill('#inp-msg',t)
  f.click('button.send')
  def done():
   s=state(f)
   if s['errorMsg']:raise AssertionError(s['errorMsg'])
   return any(m['text']==t and m['out'] for m in s['messages']) and f.locator('button.send').is_enabled()
  wait(done,'send '+t,90)
  m=[m for m in state(f)['messages'] if m['text']==t][-1]
  q=rpc('tx',{'transaction':m['txHash']})
  tx=q.get('tx_json') or q
  rec={'text':t,'hash':m['txHash'],'fee':int(tx.get('Fee') or q.get('Fee')),'destination':names.get(tx.get('Destination'),tx.get('Destination')),'result':q['meta']['TransactionResult'],'hooks':len(q['meta'].get('HookExecutions',[]))}
  out.setdefault('sent',[]).append(rec)
  print('sent',rec,flush=True)
  chats(f)
  return m
 try:
  stamp=str(int(time.time()))
  pa,fa=login('alice')
  fa.click('[data-nav=wallet]')
  fa.locator('#keep-history').set_checked(True)
  first='Direct message '+stamp
  send(fa,bob,first)

  pb,fb=login('bob','bob_fresh_incoming')
  wait(lambda:any(m['text']==first for m in state(fb)['messages']),'bob receives',60)
  logs=list(out['rpc']['bob_fresh_incoming'])
  assert not any(x['account']=='app' for x in logs),logs
  out['bob_initial_lists']=all_lists(fb)
  assert 'alice' in out['bob_initial_lists']['main']
  bt=rpc('account_tx',{'account':bob,'limit':20,'forward':False,'ledger_index_min':-1,'ledger_index_max':-1})
  assert any((e.get('hash') or e['tx'].get('hash'))==out['sent'][0]['hash'] for e in bt['transactions'] if 'tx' in e)
  out['incoming_in_bob_account_tx']=True
  fb.locator('[data-open-peer="'+alice+'"]').click()
  assert first in fb.locator('#msg-list').inner_text()
  chats(fb)

  # Alice retains legacy sent messages.
  legacy=[m for m in state(fa)['messages'] if m['out'] and m['text']!=first]
  out['alice_legacy_messages']=len(legacy)
  assert legacy

  # Simulated future clock for 5-day automatic hiding.
  clock(fa,4)
  out['alice_after_4_days']=all_lists(fa)
  assert 'bob' in out['alice_after_4_days']['main']
  clock(fa,6)
  out['alice_after_6_days']=all_lists(fa)
  assert 'bob' in out['alice_after_6_days']['hidden'],out['alice_after_6_days']
  fa.locator('[data-hide="'+bob+'"]').tap()
  time.sleep(1)
  out['alice_manual_unhide']=all_lists(fa)
  assert 'bob' in out['alice_manual_unhide']['main']
  clock(fa,10)
  out['alice_after_10_days']=all_lists(fa)
  assert 'bob' in out['alice_after_10_days']['main']
  clock(fa,12)
  out['alice_after_12_days']=all_lists(fa)
  assert 'bob' in out['alice_after_12_days']['hidden']
  clock(fa,0)
  out['alice_current']=all_lists(fa)
  assert 'bob' in out['alice_current']['main']

  fb.locator('[data-hide="'+alice+'"]').tap()
  time.sleep(1)
  assert 'alice' in all_lists(fb)['hidden']
  fb.locator('[data-hide="'+alice+'"]').tap()
  time.sleep(1)
  assert 'alice' in all_lists(fb)['main']
  out['manual_hide_unhide']=True

  fb.click('[data-nav=wallet]');fb.click('#btn-help')
  helptext=fb.locator('.help').inner_text()
  assert 'After 5 days' in helptext and 'Delete chat' in helptext
  fb.click('#btn-help-back');chats(fb)
  out['help']=True

  fb.fill('#inp-search','Alice')
  time.sleep(4)
  out['search']=fb.locator('#search-results').inner_text()
  assert fb.locator('#search-results [data-open-peer="'+alice+'"]').count()==1,out['search']
  fb.fill('#inp-search','')

  # Delete from Bob's side while the chat is manually hidden: open it and hide first.
  fb.locator('[data-hide="'+alice+'"]').tap()
  start(fb,alice)
  fb.click('#btn-delete-chat')
  out['dialog']=fb.locator('.modal').inner_text()
  pb.locator('#webapp iframe').screenshot(path=str(D/'live-delete-confirm-390.png'))
  before={ (e.get('hash') or e['tx'].get('hash')) for e in rpc('account_tx',{'account':bob,'limit':20,'forward':False})['transactions']}
  fb.click('#btn-confirm-delete')
  def deleted():
   s=state(fb)
   if s['errorMsg']:raise AssertionError(s['errorMsg'])
   return s['screen']=='chats' and 'deleted' in s['statusMsg']
  wait(deleted,'delete',90)
  bt=rpc('account_tx',{'account':bob,'limit':20,'forward':False})['transactions']
  dels=[]
  for e in bt:
   t=e.get('tx') or e.get('tx_json')
   for hp in t.get('HookParameters',[]):
    if hp['HookParameter']=={'HookParameterName':'4F50','HookParameterValue':'44454C'}:
     dels.append({'hash':e.get('hash') or t.get('hash'),'fee':int(t['Fee']),'destination':t['Destination'],'parameters':t['HookParameters'],'memos':t.get('Memos'),'blob':'Blob' in t,'result':e['meta']['TransactionResult'],'hooks':[{k:h['HookExecution'].get(k) for k in ['HookHash','HookResult','HookStateChangeCount']} for h in e['meta'].get('HookExecutions',[])]})
  assert dels
  d=dels[0]
  assert d['destination']==W['app']['address'] and len(d['parameters'])==1 and not d['blob'] and d['result']=='tesSUCCESS'
  out['delete']=d
  print('delete',d,flush=True)
  out['bob_after_delete']=all_lists(fb)
  assert 'alice' not in sum(out['bob_after_delete'].values(),[])

  pb2,fb2=login('bob','bob_fresh_deleted')
  out['bob_fresh_deleted']=all_lists(fb2)
  assert 'alice' not in sum(out['bob_fresh_deleted'].values(),[]),out['bob_fresh_deleted']
  print('fresh deleted ok',flush=True)

  second='Restore chat '+stamp
  send(fa,bob,second)
  def restored():
   sync(fb2)
   return any(m['text']==second for m in state(fb2)['messages'])
  wait(restored,'restore',90)
  out['bob_restored']=all_lists(fb2)
  assert 'alice' in out['bob_restored']['main']
  fb2.locator('[data-open-peer="'+alice+'"]').click()
  history=fb2.locator('#msg-list').inner_text()
  assert first in history and second in history,history
  out['restored_messages']=fb2.locator('#msg-list .bubble').count()
  pb2.locator('#webapp iframe').screenshot(path=str(D/'live-delete-restored-390.png'))

  sync(fb)
  out['original_bob_restored']=all_lists(fb)
  print('original bob restored',out['original_bob_restored'],flush=True)

  sync(fb)
  out['alice_final']=all_lists(fa)
  out['done']=True
 finally:
  (D/'live-delete-direct-results.json').write_text(json.dumps(out,indent=2,ensure_ascii=False))
  b.close()
