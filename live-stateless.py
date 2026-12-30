import json, time, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
D=Path(__file__).resolve().parent
W=json.loads((D/'testnet-wallets.json').read_text())
url='https://testnet.xahauwin.com/account/rfCHSAhE7pS47e7Gg4wHyAQFuhBvrHbLHo#webapp'
out={}
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
 def wait(fn,desc,timeout=45):
  end=time.time()+timeout
  while time.time()<end:
   try:
    v=fn()
    if v:return v
   except Exception:pass
   time.sleep(.7)
  raise TimeoutError(desc)
 def state(f):return f.evaluate('window.__ORBIT__.getState()')
 def sync(f):
  f.evaluate('window.__ORBIT__.syncNow()')
 def open_user(name):
  ctx=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,device_scale_factor=2)
  p=ctx.new_page()
  p.on('pageerror',lambda e:print('PAGEERROR',name,e))
  p.goto(url,wait_until='domcontentloaded',timeout=45000)
  if p.locator('#app-tab').count():p.locator('#app-tab').click()
  btn=p.locator('#acc_app_load');btn.wait_for(state='visible',timeout=30000)
  if p.get_by_text('Got it',exact=True).count():p.get_by_text('Got it',exact=True).click()
  btn.click()
  f=wait(lambda:next((f for f in p.frames if f!=p.main_frame and f.locator('#btn-create').count()),None),'load '+name)
  f.fill('#inp-seed',W[name]['seed']);f.click('#btn-import')
  wait(lambda:state(f)['screen'] in ('chats','register'),'login '+name)
  return p,f
 def check(f):
  text=f.locator('body').inner_text()
  html=f.locator('#app').inner_html()
  for bad in ['Shared ledger feed','Shared feed','Shared Feed','Other ledger traffic','🔒 encrypted']:
   assert bad.lower() not in text.lower(),bad
  assert 'data-nav="feed"' not in html
 def has(f,t):
  if any(m['text']==t for m in state(f)['messages']):return True
  return False
 def expect(f,t):
  def c():
   if has(f,t):return True
   sync(f);return has(f,t)
  wait(c,'message '+t,60)
 try:
  def snap():
   o=subprocess.check_output(['node','--input-type=module','-e',"import {snapshot} from './hook/upgrade-lib.mjs';console.log(JSON.stringify(await snapshot()))"],cwd=str(D))
   return json.loads(o)
  out['before']=snap()

  pa,fa=open_user('alice')
  assert state(fa)['screen']=='register',state(fa)['screen']
  fa.fill('#reg-nick','Alice')
  time.sleep(4.5)
  assert fa.input_value('#reg-nick')=='Alice','registration input lost during polling'
  alice_address=state(fa)['address']
  wait(lambda:fa.locator('#reg-form button[type=submit]').inner_text()=='Retry','previous rejection shows Retry')
  assert state(fa)['activated'] and not state(fa)['keyRegistered']
  out['previous_rejection_shows_retry']=True
  out['rejected_registration']={'hash':'939FCE97CE1698D5C4CC82FDAE842B75A17BA339B5F9655C00E72285C4E55729','result':'tecHOOK_REJECTED'}
  fa.click('#reg-form button[type=submit]')
  wait(lambda:state(fa)['screen']=='chats' and state(fa)['keyRegistered'],'Alice register',60)
  assert state(fa)['address']==alice_address
  out['retry_same_wallet']=True
  print('Alice registered',state(fa)['publicNick'],flush=True)

  pb,fb=open_user('bob')
  fb.fill('#reg-nick','Bob')
  fb.click('#reg-form button[type=submit]')
  wait(lambda:state(fb)['screen']=='chats' and state(fb)['keyRegistered'],'Bob register',60)
  print('Bob registered',flush=True)
  out['after']=snap()

  # Delay directory scans briefly to verify the spinner and immediate address entry.
  blocked={'on':True}
  held=[]
  def route_rpc(route):
   try:
    body=json.loads(route.request.post_data or '{}')
    params=(body.get('params') or [{}])[0]
    if blocked['on'] and body.get('method')=='account_tx' and params.get('account')==W['app']['address']:
     held.append(route);return
   except Exception:pass
   route.continue_()
  pb.context.route('https://xahau-test.net**',route_rpc)

  fb.click('#btn-new-chat')
  assert fb.locator('#btn-new-chat').inner_text().strip()=='+ New chat'
  assert fb.locator('#nc-addr').is_visible() and fb.locator('#nc-nick').is_visible()
  fb.click('.modal [data-close-modal]')
  out['new_chat_button']=True

  wait(lambda:not state(fb)['directoryLoading'],'initial directory')
  time.sleep(15.5) # let the short-lived nickname cache expire
  fb.fill('#inp-search','Ali')
  fb.locator('#search-results .spinner').wait_for(timeout=5000)
  out['nick_search_spinner']=True

  t0=time.time()
  fb.fill('#inp-search',W['carol']['address'])
  fb.locator('#search-address').wait_for(timeout=2000)
  out['address_search']={'text':fb.locator('#search-address').inner_text(),'seconds':round(time.time()-t0,3),'nick_scan_still_pending':state(fb)['directoryLoading']}
  fb.click('#search-address')
  wait(lambda:state(fb)['screen']=='chat','address starts chat')
  fb.click('#btn-back')
  print('address search',out['address_search'],flush=True)

  blocked['on']=False
  for route in held:
   try:route.continue_()
   except Exception:pass
  pb.context.unroute('https://xahau-test.net**')

  fb.fill('#inp-search','Alice')
  target=fb.locator('[data-person="'+W['alice']['address']+'"]')
  target.wait_for(timeout=30000)
  label='Alice·'+W['alice']['address'][-2:]
  assert label in target.inner_text(),target.inner_text()
  time.sleep(1)
  fb.locator('#webapp').count()
  ph=pb.locator('#webapp iframe')
  ph.screenshot(path=str(D/'live-nick-search-390.png'))
  out['nick_search']=target.inner_text()
  print('nick search ok',flush=True)
  target.click()
  assert label in fb.locator('.chathead').inner_text()

  def send(f,t):
   f.fill('#inp-msg',t)
   f.click('button.send')
   expect(f,t)
   wait(lambda:f.locator('button.send').is_enabled(),'send finished',60)
   assert f.input_value('#inp-msg')=='','sent draft not cleared'
  m1='Hello Alice, I found you by nickname.'
  m2='Second message on the same ratchet.'
  m3='Hello Bob, received both.'
  m4='Great, the ratchet turned again.'
  send(fb,m1);send(fb,m2)
  expect(fa,m1);expect(fa,m2)
  fa.click('[data-open-peer="'+W['bob']['address']+'"]')
  send(fa,m3);expect(fb,m3)
  send(fb,m4);expect(fa,m4)

  def own(f):
   return [m for m in state(f)['messages'] if m['text'] in (m1,m2,m3,m4)]
  am,bm=own(fa),own(fb)
  assert [m['text'] for m in am]==[m1,m2,m3,m4]
  assert [m['text'] for m in bm]==[m1,m2,m3,m4]
  assert [m['mkFp'] for m in am]==[m['mkFp'] for m in bm]
  assert len(set(m['mkFp'] for m in am))==4
  assert am[0]['dhShort']==am[1]['dhShort']
  assert len(set(m['dhShort'] for m in am))==3
  # Type slowly across multiple poll cycles.
  fb.locator('#inp-msg').click()
  fb.locator('#inp-msg').evaluate('(e)=>{window.__draftInput=e}')
  draft='Draft for Alice stays here while typing slowly'
  start=time.time()
  sync_count={'n':0}
  def count_sync(req):
   try:
    body=json.loads(req.post_data or '{}')
    if body.get('method')=='account_info':sync_count['n']+=1
   except Exception:pass
  pb.on('request',count_sync)
  for i,ch in enumerate(draft):
   fb.locator('#inp-msg').press('Space' if ch==' ' else ch)
   time.sleep(.7)
   assert fb.input_value('#inp-msg')==draft[:i+1],(i,fb.input_value('#inp-msg'))
  pb.remove_listener('request',count_sync)
  assert fb.locator('#inp-msg').evaluate('(e)=>e===window.__draftInput && document.activeElement===e && e.selectionStart===e.value.length')
  out['slow_typing']={'seconds':round(time.time()-start,1),'characters':len(draft),'poll_requests':sync_count['n'],'preserved':True}
  print('slow typing',out['slow_typing'],flush=True)

  fb.click('#btn-back')
  fb.click('[data-open-peer="'+W['carol']['address']+'"]')
  assert fb.input_value('#inp-msg')==''
  fb.fill('#inp-msg','Separate draft for Carol')
  fb.click('#btn-back')
  fb.click('[data-open-peer="'+W['alice']['address']+'"]')
  assert fb.input_value('#inp-msg')==draft
  fb.click('#btn-back')

  fb.click('#btn-new-chat')
  fb.locator('#nc-addr').click()
  fb.locator('#nc-addr').press_sequentially(W['carol']['address'],delay=30)
  fb.locator('#nc-nick').click()
  fb.locator('#nc-nick').press_sequentially('Carol draft',delay=450)
  time.sleep(4.5)
  assert fb.input_value('#nc-addr')==W['carol']['address']
  assert fb.input_value('#nc-nick')=='Carol draft'
  assert fb.locator('#nc-nick').evaluate('(e)=>document.activeElement===e')
  fb.locator('#nc-addr').fill(W['alice']['address'])
  fb.locator('#nc-nick').fill('')
  fb.click('#btn-start-chat')
  wait(lambda:state(fb)['screen']=='chat','new chat form')
  assert state(fb)['sessions'][W['alice']['address']]
  assert fb.input_value('#inp-msg')==draft
  fb.click('#btn-back')
  fb.click('[data-open-peer="'+W['carol']['address']+'"]')
  assert fb.input_value('#inp-msg')=='Separate draft for Carol'
  out['separate_chat_drafts']=True
  out['new_chat_form_drafts']=True
  print('drafts and new chat ok',flush=True)
  out['messages']=[{k:m.get(k) for k in ('text','n','dhShort','mkFp','txHash')} for m in am]
  out['message_fees_drops']=[m['fee'] for m in am+bm if 'fee' in m]
  print('messages and ratchet ok',flush=True)

  # Change Alice's public nickname and confirm the newest registration wins.
  fa.click('#btn-back')
  fa.click('[data-nav="wallet"]')
  fa.fill('#wallet-nick','Alice2')
  fa.click('#nick-form button[type=submit]')
  wait(lambda:state(fa)['publicNick']=='Alice2' and 'published' in state(fa)['statusMsg'],'nickname update',60)
  out['nickname_update']=True
 finally:
  (D/'live-stateless-results.json').write_text(json.dumps(out,indent=2))
  b.close()
