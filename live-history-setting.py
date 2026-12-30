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
  alice=W['alice']['address'];bob=W['bob']['address']
  def chats(f):
   if state(f)['screen']=='chat':f.click('#btn-back')
   if state(f)['screen']!='chats':f.click('[data-nav=chats]')
  def wallet(f):
   chats(f);f.click('[data-nav=wallet]')
   f.locator('#keep-history').wait_for()
  def open_chat(f,peer):
   chats(f)
   loc=f.locator('#conversation-results [data-open-peer="'+peer+'"]')
   if not loc.count() and f.locator('#hidden-chats').count():
    f.locator('#hidden-chats').tap()
   loc.click()
  def login(name):
   p,f=open_user(name)
   wait(lambda:len(state(f)['messages'])>=12,'history '+name,60)
   time.sleep(2)
   return p,f
  def toggle(f,enabled):
   wallet(f)
   f.locator('#keep-history').set_checked(enabled)
   wait(lambda:('Archive enabled' if enabled else 'Archive disabled') in state(f)['statusMsg'],'toggle')
  def fresh_toggle(enabled,label):
   p,f=login('alice')
   wallet(f)
   assert f.locator('#keep-history').is_checked()==enabled,label
   out[label]=enabled
   print(label,enabled,flush=True)
   return p,f
  def send_current(f,t):
   f.click('button.send')
   def done():
    s=state(f)
    if s['errorMsg']:raise AssertionError(s['errorMsg'])
    return any(m['text']==t and m['out'] for m in s['messages']) and f.locator('button.send').is_enabled()
   wait(done,'send '+t,90)
   m=[m for m in state(f)['messages'] if m['text']==t][-1]
   out.setdefault('sent',[]).append({k:m.get(k) for k in ('text','txHash','fee','hs','archived')})
   return m

  pb,fb=login('bob')
  hide=lambda f:f.locator('#conversation-results [data-hide="'+alice+'"]')
  row=lambda f:f.locator('#conversation-results [data-open-peer="'+alice+'"]')
  hide(fb).tap()
  wait(lambda:fb.locator('#hidden-chats').count()==1,'hide')
  assert fb.locator('#hidden-chats').get_attribute('aria-expanded')=='false'
  assert row(fb).count()==0
  fb.locator('#hidden-chats').tap()
  hide(fb).tap()
  wait(lambda:fb.locator('#hidden-chats').count()==0,'manual unhide')
  assert row(fb).count()==1
  hide(fb).tap()
  wait(lambda:fb.locator('#hidden-chats').count()==1,'hide again')
  out['manual_hide_unhide']=True

  wallet(fb)
  fb.click('#btn-export-history')
  fb.locator('#backup-text').wait_for(timeout=15000)
  content=fb.input_value('#backup-text')
  fb.locator('.modal [data-close-modal]').last.click()

  pb2,fb2=login('bob')
  assert fb2.locator('#hidden-chats').count()==0
  wallet(fb2)
  fb2.click('#btn-import-history')
  fb2.fill('#backup-text',content)
  fb2.click('#btn-paste-import')
  wait(lambda:'History imported' in state(fb2)['statusMsg'],'import history',60)
  chats(fb2)
  wait(lambda:fb2.locator('#hidden-chats').count()==1,'imported hidden chat')
  assert fb2.locator('#hidden-chats').get_attribute('aria-expanded')=='false'
  fb2.locator('#hidden-chats').tap()
  assert row(fb2).count()==1
  fb2.locator('#hidden-chats').scroll_into_view_if_needed()
  pb2.locator('#webapp iframe').screenshot(path=str(D/'live-hidden-chats-390.png'))
  out['hidden_export_import']=True
  print('hidden chats and import ok',flush=True)

  pa,fa=login('alice')
  wallet(fa)
  initial=fa.locator("#keep-history").is_checked()
  out["initial_alice_archive"]=initial
  if initial:
   toggle(fa,False)
   sync(fa);time.sleep(5)
   assert not fa.locator("#keep-history").is_checked(),"local initial change overwritten"
  toggle(fa,True)
  fa.click('#btn-help')
  helptext=fa.locator('.help').inner_text()
  assert 'latest sent message' in helptext and 'Hidden chats' in helptext
  fa.click('#btn-help-back')

  open_chat(fa,bob)
  prefix='Hello '
  suffix=' '+stamp
  fa.fill('#inp-msg',prefix+suffix)
  fa.locator('#inp-msg').evaluate('(e)=>{e.focus();e.setSelectionRange(6,6);e.dispatchEvent(new Event("select",{bubbles:true}))}')
  fa.locator('#btn-emoji').tap()
  fa.locator('.emoji-grid [data-emoji="😀"]').tap()
  fa.locator('[data-emoji-cat="5"]').tap()
  fa.locator('.emoji-grid [data-emoji="🚀"]').tap()
  first=prefix+'😀🚀'+suffix
  assert fa.input_value('#inp-msg')==first,fa.input_value('#inp-msg')
  sync(fa);time.sleep(1)
  assert fa.input_value('#inp-msg')==first
  pb.locator('#webapp iframe')
  pa.locator('#webapp iframe').screenshot(path=str(D/'live-emoji-390.png'))
  m=send_current(fa,first)
  assert m.get('archived') is True
  expect(fb2,first)
  open_chat(fb2,alice)
  assert first in fb2.locator('#msg-list').inner_text()
  chats(fb2)
  assert fb2.locator('#hidden-chats').count()==0
  assert row(fb2).count()==1
  out['emoji_decrypted']=True
  out['incoming_unhides']=True
  print('emoji delivery and automatic unhide ok',flush=True)

  pa2,fa2=fresh_toggle(True,'fresh_login_on')
  toggle(fa2,False)
  sync(fa2);time.sleep(5)
  assert not fa2.locator('#keep-history').is_checked(),'local change overwritten'
  out['local_toggle_preserved']=True
  open_chat(fa2,bob)
  second='Archive off '+stamp
  fa2.fill('#inp-msg',second)
  m=send_current(fa2,second)
  assert not m.get('archived')
  pa3,fa3=fresh_toggle(False,'fresh_login_off')
  out['done']=True
 finally:
  (D/'live-history-setting-results.json').write_text(json.dumps(out,indent=2,ensure_ascii=False))
  b.close()
