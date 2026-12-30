import json, time
from pathlib import Path
from playwright.sync_api import sync_playwright

D = Path(__file__).resolve().parent
wallets = json.loads((D / 'testnet-wallets.json').read_text())
url = 'https://testnet.xahauwin.com/account/' + wallets['app']['address'] + '#webapp'

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    p = ctx.new_page()
    p.on('pageerror', lambda e: print('MAIN PAGEERROR:', e))
    p.goto(url, wait_until='domcontentloaded', timeout=45000)
    if p.locator('#app-tab').count():
        p.locator('#app-tab').click()
    btn = p.locator('#acc_app_load')
    btn.wait_for(state='visible', timeout=30000)
    if p.get_by_text('Got it', exact=True).count():
        p.get_by_text('Got it', exact=True).click()
    btn.click()
    p.locator('#webapp iframe').wait_for(timeout=30000)

    # Wait for Orbit Chat login button inside the iframe
    target = None
    for _ in range(40):
        for fr in p.frames:
            if fr != p.main_frame and fr.locator('#btn-create').count():
                target = fr
                break
        if target: break
        time.sleep(0.5)
    assert target is not None, 'Orbit Chat iframe did not load'
    print('Loaded Orbit Chat inside xahauwin!')

    # Expand app view if available
    if p.locator('#acc_app_expand').count():
        p.locator('#acc_app_expand').click()
        time.sleep(0.5)
    p.screenshot(path=str(D / 'live-xahauwin-login.png'))

    # Log in as Carol inside xahauwin to verify live RPC + encrypted feed inside xahauwin sandbox
    target.fill('#inp-seed', wallets['carol']['seed'])
    target.click('#btn-import')
    for _ in range(30):
        if target.locator('.feedrow .enc').count() and 'rJyRug' in target.locator('body').inner_text():
            break
        time.sleep(1)
    time.sleep(0.5)
    p.screenshot(path=str(D / 'live-xahauwin-390.png'))
    print('CAROL LIVE TEXT:', target.locator('body').inner_text()[:400])
    b.close()
