"""Real local checkout and reconnect. Only the USB printer is simulated."""
from playwright.sync_api import sync_playwright
import json
import os
import re
import sys

v = json.load(sys.stdin)
with sync_playwright() as w:
    b = w.chromium.launch(executable_path=os.getenv('LUMAPOS_CHROMIUM') or None)
    c = b.new_context(viewport={'width': 1366, 'height': 900}, timezone_id='Asia/Jakarta', reduced_motion='reduce')
    c.add_cookies([{'url': v['base'], 'name': x.split('=', 1)[0], 'value': x.split('=', 1)[1]} for x in v['cookie'].split('; ')])
    p = c.new_page()
    p.set_default_timeout(10000)
    errors = []
    requests = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda r: requests.append(r.post_data_json) if r.method == 'POST' and r.url.endswith('/api/pos/checkout') else None)

    def btn(n):
        return p.get_by_role('button', name=n, exact=True)

    try:
        p.add_init_script("""(() => {
   window.sent=[];
   Object.defineProperty(navigator, 'usb', {configurable:true,value:{requestDevice:async()=>({
    open:async()=>{},selectConfiguration:async()=>{},claimInterface:async()=>{},releaseInterface:async()=>{},close:async()=>{},
    configurations:[{configurationValue:1,interfaces:[{interfaceNumber:1,alternates:[{interfaceClass:7,alternateSetting:0,endpoints:[{endpointNumber:2,direction:'out',type:'bulk'}]}]}]}],
    transferOut:async(n,bytes)=>{window.sent.push([...bytes]);return {status:'ok',bytesWritten:bytes.length}}
   })}})
  })()""")
        p.goto(v['base'] + '/pos', wait_until='domcontentloaded')
        p.wait_for_timeout(1100)

        def body():
            return p.locator('body').inner_text().replace('\xa0', ' ')

        def tools():
            p.get_by_role('button', name=re.compile('Perangkat dan antrean')).click()

        def close():
            btn('Tutup perangkat').click()

        def scan():
            p.keyboard.press('F2')
            p.keyboard.type('89900011')
            p.keyboard.press('Enter')
            p.wait_for_timeout(200)

        def fit():
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
        p.get_by_text('Roti uji', exact=True).first.wait_for()
        p.evaluate('navigator.serviceWorker.ready.then(()=>true)')
        for size in [1366, 768, 360, 320]:
            p.set_viewport_size({'width': size, 'height': 780})
            p.wait_for_timeout(330)
            fit()
            tools()
            fit()
            close()
        print('responsive OK', flush=True)
        tools()
        btn('80 mm').click()
        with p.expect_popup() as new:
            btn('Buka layar pelanggan').click()
        show = new.value
        show.get_by_text('Selamat datang').wait_for(timeout=4000)
        close()
        p.keyboard.press('F2')
        p.keyboard.type('notfound')
        p.keyboard.press('Enter')
        assert 'tidak terdaftar' in body()
        c.set_offline(True)
        p.get_by_text('Offline', exact=True).first.wait_for()
        for i in range(3):
            scan()
            show.get_by_text('Roti uji', exact=False).first.wait_for(timeout=4000)
            assert '20.000' in show.locator('body').inner_text()
            p.keyboard.press('F8')
            if i == 0:
                p.get_by_role('button', name=re.compile('^QRIS')).first.click()
                assert btn('Perlu koneksi').is_disabled()
                btn('Tunai').click()
            btn('Simpan ke antrean').click()
            p.get_by_text('Menunggu konfirmasi', exact=True).first.wait_for()
            assert btn('Buka laci kas').count() == 0
            assert btn('Kirim WA').is_disabled()
            assert 'Menunggu konfirmasi' in show.locator('body').inner_text()
            btn('Transaksi Baru').click()
            p.wait_for_timeout(400)
        tools()
        p.locator('#register-tools-title').wait_for()
        p.locator('dialog[aria-labelledby=register-tools-title] li').nth(2).wait_for()
        assert p.locator('dialog[aria-labelledby=register-tools-title] li').count() == 3
        assert '3 menunggu' in body()
        print('scanner, display, offline x3 OK', flush=True)
        close()
        p.reload(wait_until='domcontentloaded')
        p.get_by_text('Server belum bisa dijangkau').wait_for()
        assert '3 menunggu' in body()
        assert 'Roti uji' not in body()
        assert show.is_closed()
        c.set_offline(False)
        p.get_by_text('Roti uji', exact=True).first.wait_for(timeout=24000)
        tools()
        p.wait_for_function("document.querySelector('dialog[aria-labelledby=register-tools-title]').innerText.split('Tercatat').length===4", timeout=20000)
        print('recovery + sync x3 OK', flush=True)
        assert len(requests) == 3
        for payload in requests:
            for _ in range(2):
                result = c.request.post(v['base'] + '/api/pos/checkout', data=payload, headers={'Origin': v['base']})
                assert result.ok and result.json()['data']['idempotent_replay'] is True
        assert btn('80 mm').get_attribute('aria-pressed') == 'true'
        close()
        p.set_viewport_size({'width': 1280, 'height': 830})
        scan()
        p.keyboard.press('F8')
        btn('Konfirmasi & Selesaikan Transaksi').click()
        btn('Cetak 80 mm').wait_for()
        btn('USB').click()
        p.get_by_text(re.compile('Data struk 80 mm')).first.wait_for()
        p.on('dialog', lambda dlg: dlg.accept())
        btn('Buka laci kas').click()
        p.get_by_text('Perintah buka laci dikirim.').wait_for()
        assert btn('Buka laci kas').is_disabled()
        sent = p.evaluate('window.sent')
        assert len(sent) == 2 and sent[1] == [27, 112, 0, 25, 250] and (b'20.000' in bytes(sent[0]))
        print('USB receipt and separate drawer OK')
        btn('Transaksi Baru').click()
        p.goto(v['base'] + '/owner')
        btn('Pemula').click()
        search = p.get_by_label('Cari menu atau fitur')
        search.fill('akuntansi')
        p.get_by_role('button', name=re.compile('Akuntansi.*Buka di mode Lanjutan')).click()
        p.wait_for_url('**/owner/accounting')
        assert btn('Lanjutan').get_attribute('aria-pressed') == 'true'
        assert not errors, errors
    finally:
        b.close()
