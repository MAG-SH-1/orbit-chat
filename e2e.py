import json, time, threading, http.server, socketserver
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
wallets = json.loads((ROOT / 'testnet-wallets.json').read_text())

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT / 'pwa'), **kw)
    def log_message(self, *a): pass

srv = socketserver.TCPServer(('127.0.0.1', 0), QuietHandler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{port}/index.html'

def wait_cond(page, js, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        v = page.evaluate(js)
        if v: return v
        time.sleep(1)
    raise TimeoutError(f'Timeout waiting for {js}; state={page.evaluate("window.__ORBIT__.getState()")}')

results = {}
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

    def mk_ctx():
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
        p = ctx.new_page()
        p.on('pageerror', lambda e: print('PAGEERROR:', e))
        p.goto(URL, wait_until='domcontentloaded')
        return ctx, p

    # 0. Screenshot Login & Activation with fresh unfunded wallet
    c0, p0 = mk_ctx()
    p0.wait_for_selector('#btn-create')
    p0.screenshot(path=str(ROOT / 'shot-login.png'))
    p0.click('#btn-create')
    p0.wait_for_selector('.pill.warn', timeout=15000)
    time.sleep(0.5)
    p0.screenshot(path=str(ROOT / 'shot-activate.png'))
    results['activation_text'] = p0.locator('body').inner_text()
    c0.close()

    # 1. Open Alice, Bob, Carol contexts & log in with funded testnet keys
    ca, pa = mk_ctx()
    cb, pb = mk_ctx()
    cc, pc = mk_ctx()

    for name, p in [('alice', pa), ('bob', pb), ('carol', pc)]:
        p.fill('#inp-seed', wallets[name]['seed'])
        p.click('#btn-import')

    # Wait for all 3 to activate & register their real X25519 + ML-KEM-768 keys on hook
    for name, p in [('alice', pa), ('bob', pb), ('carol', pc)]:
        wait_cond(p, 'window.__ORBIT__.getState().keyRegistered === true', timeout=60)
        print(f'{name} registered on hook')

    # 2. Alice opens chat with Bob and sends Message 1 (PQ handshake) & Message 2 (symmetric ratchet)
    pa.click('#btn-new-chat')
    pa.fill('#nc-addr', wallets['bob']['address'])
    pa.fill('#nc-nick', 'Bob')
    pa.click('#btn-start-chat')
    pa.wait_for_selector('#inp-msg')

    pa.fill('#inp-msg', 'Hello Bob! Post-quantum sealed.')
    pa.click('button.send')
    wait_cond(pa, 'window.__ORBIT__.getState().messages.filter(m=>m.out).length >= 1', timeout=45)
    print('Alice sent msg 1')

    pa.fill('#inp-msg', 'Second message on symmetric ratchet.')
    pa.click('button.send')
    wait_cond(pa, 'window.__ORBIT__.getState().messages.filter(m=>m.out).length >= 2', timeout=45)
    print('Alice sent msg 2')

    # 3. Bob syncs and reads both messages
    pb.evaluate('window.__ORBIT__.syncNow()')
    wait_cond(pb, 'window.__ORBIT__.getState().messages.length >= 2', timeout=30)
    bob_msgs_after_alice = pb.evaluate('window.__ORBIT__.getState().messages')
    print('Bob received:', [m['text'] for m in bob_msgs_after_alice])

    # 4. Carol syncs -> sees 0 decrypted messages, sees Alice->Bob in foreignFeed as encrypted
    pc.evaluate('window.__ORBIT__.syncNow()')
    wait_cond(pc, 'window.__ORBIT__.getState().foreignFeed.length >= 2', timeout=30)
    carol_state = pc.evaluate('window.__ORBIT__.getState()')
    print('Carol decrypted msgs:', len(carol_state['messages']), 'foreign encrypted:', len(carol_state['foreignFeed']))
    pc.screenshot(path=str(ROOT / 'shot-carol-chats.png'))

    # 5. Bob opens chat with Alice and replies (triggers DH ratchet step!)
    pb.click(f'[data-open-peer="{wallets["alice"]["address"]}"]')
    pb.wait_for_selector('#inp-msg')
    pb.fill('#inp-msg', 'Hi Alice! Ratchet turned.')
    pb.click('button.send')
    wait_cond(pb, 'window.__ORBIT__.getState().messages.length >= 3', timeout=45)
    print('Bob replied msg 3')

    # 6. Alice syncs, receives Bob's reply, and sends msg 4 (triggers Alice DH ratchet step!)
    pa.evaluate('window.__ORBIT__.syncNow()')
    wait_cond(pa, 'window.__ORBIT__.getState().messages.length >= 3', timeout=30)
    pa.fill('#inp-msg', 'Confirmed, new DH key!')
    pa.click('button.send')
    wait_cond(pa, 'window.__ORBIT__.getState().messages.length >= 4', timeout=45)
    print('Alice sent msg 4')

    # 7. Bob syncs and receives msg 4
    pb.evaluate('window.__ORBIT__.syncNow()')
    wait_cond(pb, 'window.__ORBIT__.getState().messages.length >= 4', timeout=30)
    bob_before_reload = pb.evaluate('window.__ORBIT__.getState().messages')

    # Screenshot Alice's chat view & chats list
    pa.screenshot(path=str(ROOT / 'shot-alice-chat.png'))
    pa.click('#btn-back')
    time.sleep(0.3)
    pa.screenshot(path=str(ROOT / 'shot-alice-chats.png'))

    # 8. Test browser reload persistence on Bob!
    pb.reload(wait_until='domcontentloaded')
    wait_cond(pb, 'window.__ORBIT__.getState().messages.length >= 4 && window.__ORBIT__.getState().activated', timeout=30)
    bob_after_reload = pb.evaluate('window.__ORBIT__.getState().messages')
    bob_sessions_after = pb.evaluate('window.__ORBIT__.getState().sessions')

    results['alice_msgs'] = pa.evaluate('window.__ORBIT__.getState().messages')
    results['bob_before_reload'] = bob_before_reload
    results['bob_after_reload'] = bob_after_reload
    results['bob_dh_steps'] = bob_sessions_after[wallets['alice']['address']]['dhSteps']
    results['carol_decrypted_count'] = len(carol_state['messages'])
    results['carol_foreign_count'] = len(carol_state['foreignFeed'])

    ca.close(); cb.close(); cc.close(); browser.close()

srv.shutdown()
(ROOT / 'e2e-results.json').write_text(json.dumps(results, indent=2))
print('E2E DONE')
