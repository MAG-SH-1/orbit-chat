import json, time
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
  wait(lambda:state(f)['screen']=='chats' and state(f)['keyRegistered'],'login '+name)
  sync(f)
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
  pc,fc=open_user('carol')
  check(fc)
  cs=state(fc)
  assert not cs['messages'],cs['messages']
  assert fc.locator('[data-open-peer]').count()==0
  out['carol']={'nav':fc.locator('.nav').inner_text(),'chats':fc.locator('[data-open-peer]').count(),'messages':len(cs['messages'])}
  pc.context.close()
  print('carol ok',out['carol'],flush=True)

  pa,fa=open_user('alice')
  pb,fb=open_user('bob')
  check(fa);check(fb)
  m1='Private chat update: hello Bob.'
  m2='Private chat update: hello Alice.'
  fa.click('#btn-new-chat')
  fa.fill('#nc-addr',W['bob']['address']);fa.fill('#nc-nick','Bob');fa.click('#btn-start-chat')
  fa.fill('#inp-msg',m1);fa.click('button.send')
  expect(fa,m1);expect(fb,m1)
  fb.click(f'[data-open-peer="{W["alice"]["address"]}"]')
  fb.fill('#inp-msg',m2);fb.click('button.send')
  expect(fb,m2);expect(fa,m2)
  check(fa);check(fb)
  am=[m for m in state(fa)['messages'] if m['text'] in (m1,m2)]
  bm=[m for m in state(fb)['messages'] if m['text'] in (m1,m2)]
  assert len(am)==2 and len(bm)==2
  out['message_fees_drops']=[m['fee'] for m in am+bm if 'fee' in m]
  out['messages']=[{'text':m['text'],'hash':m['txHash']} for m in am]
  fa.click('#btn-back');fa.wait_for_selector('.nav')
  check(fa)
  out['alice_nav']=fa.locator('.nav').inner_text()
  out['alice_chats']=fa.locator('[data-open-peer]').all_inner_texts()
  time.sleep(.5)
  fa.locator('body').evaluate('(e)=>{const x=e.querySelector(".banner");if(x)x.remove()}')
  pa.screenshot(path=str(D/'live-no-feed-390.png'))
  print(json.dumps(out,indent=2),flush=True)
 finally:
  (D/'live-no-feed-results.json').write_text(json.dumps(out,indent=2))
  b.close()
