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
  ctx=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,device_scale_factor=2,accept_downloads=True)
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
  stamp=str(int(time.time()))
  pb,fb=open_user('bob')
  alice=W['alice']['address'];bob=W['bob']['address']
  wait(lambda:fb.locator('#conversation-results [data-open-peer="'+alice+'"]').count()>0,'Bob auto discovery',60)
  time.sleep(3)
  out['bob_discovery']=fb.locator('#conversation-results').inner_text()
  bobchats=state(fb)
  assert any(not m['out'] for m in bobchats['messages'] if m['peerAddr']==alice)
  title=fb.locator('.top .brand').evaluate('(e)=>{const r=document.createRange();r.selectNodeContents(e);return {lines:r.getClientRects().length,width:e.clientWidth,scroll:e.scrollWidth}}')
  out['title']=title
  assert title['lines']==1 and title['scroll']<=title['width'],title
  fb.locator('body').evaluate('(e)=>{window.scrollTo(0,0)}')
  pb.locator('#webapp iframe').screenshot(path=str(D/'live-history-390.png'))
  print('Bob discovery ok',flush=True)

  def open_chat(f,peer):
   if state(f)['screen']=='chat':f.click('#btn-back')
   if state(f)['screen']!='chats':f.click('[data-nav=chats]')
   f.locator('#conversation-results [data-open-peer="'+peer+'"]').click()

  def send(f,t):
   f.fill('#inp-msg',t)
   f.click('button.send')
   def done():
    s=state(f)
    if s['errorMsg']:raise AssertionError(s['errorMsg'])
    return any(m['text']==t and m['out'] for m in s['messages']) and f.locator('button.send').is_enabled()
   wait(done,'send '+t,90)
   m=[m for m in state(f)['messages'] if m['text']==t][-1]
   out.setdefault('sent',[]).append({k:m.get(k) for k in ('text','txHash','fee','hs','archived','dhShort')})
   return m

  pa,fa=open_user('alice')
  wait(lambda:len(state(fa)['messages'])>=12,'Alice history',60)
  fa.click('[data-nav=wallet]')
  assert not fa.locator('#keep-history').is_checked(),'archive default must be off'
  open_chat(fa,bob)
  plain='Plain message '+stamp
  send(fa,plain)
  open_chat(fb,alice)
  expect(fb,plain)

  fa.click('#btn-back');fa.click('[data-nav=wallet]')
  fa.locator('#keep-history').check()
  wait(lambda:'Archive enabled' in state(fa)['statusMsg'],'enable archive')
  fa.click('#btn-help')
  assert 'How it works' in fa.locator('body').inner_text()
  out['help']=fa.locator('.help').inner_text()
  fa.click('#btn-help-back')
  assert fa.locator('#keep-history').is_checked()
  open_chat(fa,bob)
  archived='Archived message '+stamp
  send(fa,archived)
  expect(fb,archived)

  reply='Bob reply '+stamp
  send(fb,reply)
  expect(fa,reply)
  print('messages ok',flush=True)

  pa2,fa2=open_user('alice')
  wait(lambda:any(m['text']==archived for m in state(fa2)['messages']),'fresh Alice archive',60)
  time.sleep(3)
  open_chat(fa2,bob)
  assert archived in fa2.locator('#msg-list').inner_text()
  second={m['txHash']:m for m in state(fa2)['messages']}
  plain_hash=next(m['txHash'] for m in state(fa)['messages'] if m['text']==plain)
  assert second[plain_hash].get('unavailable'),second[plain_hash]
  assert 'Older message — not on this device' in fa2.locator('#msg-list').inner_text()
  out['fresh_alice_archive']=True
  print('fresh Alice archive ok',flush=True)

  fa.click('#btn-back');fa.click('[data-nav=wallet]')
  sandbox=pa.locator('#webapp iframe').get_attribute('sandbox')
  out['iframe_sandbox']=sandbox
  fa.click('#btn-export-history')
  fa.locator('#backup-text').wait_for(timeout=15000)
  fa.click('#btn-copy-backup')
  wait(lambda:fa.locator('#backup-copy-status').inner_text(),'copy backup')
  out['export_copy_status']=fa.locator('#backup-copy-status').inner_text()
  content=fa.input_value('#backup-text')
  assert archived not in content and reply not in content and W['alice']['seed'] not in content

  fa2.click('#btn-back');fa2.click('[data-nav=wallet]')
  fa2.click('#btn-import-history')
  fa2.fill('#backup-text',content)
  time.sleep(4.5)
  assert fa2.input_value('#backup-text')==content,'pasted backup lost during polling'
  fa2.click('#btn-paste-import')
  wait(lambda:'History imported' in state(fa2)['statusMsg'],'import history',60)
  first={m['txHash']:(m['text'],bool(m.get('unavailable'))) for m in state(fa)['messages']}
  restored={m['txHash']:(m['text'],bool(m.get('unavailable'))) for m in state(fa2)['messages']}
  assert first==restored,'restored history differs'
  assert state(fa)['sessions'][bob]['state']==state(fa2)['sessions'][bob]['state'],'ratchet differs'
  out['import_restored']={'messages':len(restored),'readable':sum(1 for v in restored.values() if not v[1])}
  print('export/import ok',out['import_restored'],flush=True)

  # Switch off archiving on the original device; fresh devices already default to off.
  fa.locator('#keep-history').uncheck()
  wait(lambda:'Archive disabled' in state(fa)['statusMsg'],'disable archive')

  open_chat(fb,alice)
  fb.fill('#inp-msg','Draft remains after polling')
  time.sleep(9)
  assert fb.input_value('#inp-msg')=='Draft remains after polling'
  fb.click('#btn-back')
  peers=fb.locator('#conversation-results [data-open-peer]').evaluate_all('(els)=>els.map(e=>e.getAttribute("data-open-peer"))')
  others=[p for p in peers if p!=alice]
  if others:
   open_chat(fb,others[0])
   assert fb.input_value('#inp-msg')==''
  open_chat(fb,alice)
  assert fb.input_value('#inp-msg')=='Draft remains after polling'
  out['drafts_persist']=True

  continued='After import '+stamp
  send(fb,continued)
  expect(fa2,continued)
  out['ratchet_after_import']=True
  out['done']=True
 finally:
  (D/'live-history-results.json').write_text(json.dumps(out,indent=2))
  b.close()
