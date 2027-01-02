"""Real local checkout. Camera, HID keystrokes and USB printer are simulated."""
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
    c.set_default_timeout(10000)
    errors = []
    requests = []
    c.on('pageerror', lambda e: errors.append(str(e)))
    c.on('request', lambda r: requests.append(r.post_data_json) if r.method == 'POST' and r.url.endswith('/api/pos/checkout') else None)

    def btn(n):
        return p.get_by_role('button', name=n, exact=True)

    try:
        c.add_init_script("""(() => {
   window.sent=[];
   Object.defineProperty(navigator, 'usb', {configurable:true,value:{requestDevice:async()=>({
    open:async()=>{},selectConfiguration:async()=>{},claimInterface:async()=>{},releaseInterface:async()=>{},close:async()=>{},
    configurations:[{configurationValue:1,interfaces:[{interfaceNumber:1,alternates:[{interfaceClass:7,alternateSetting:0,endpoints:[{endpointNumber:2,direction:'out',type:'bulk'}]}]}]}],
    transferOut:async(n,bytes)=>{window.sent.push([...bytes]);return {status:'ok',bytesWritten:bytes.length}}
   })}})
  })()""")
        p = c.new_page()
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
            btn('Pasang aplikasi LumaPOS').wait_for()
            fit()
            close()
        print('responsive OK', flush=True)
        star = btn("Favorit produk Roti uji")
        star.click()
        p.keyboard.press("F3")
        assert btn("Favorit").get_attribute("aria-pressed") == "true"
        star.click()
        p.get_by_text("Belum ada produk favorit di cabang ini").wait_for()
        btn("Tampilkan semua produk").click()
        star.click()
        p.keyboard.press("F7")
        calc = p.get_by_role("dialog", name="Kalkulator kasir")
        calc.wait_for()
        fit()
        p.keyboard.type("50000-34500")
        p.keyboard.press("Enter")
        calc.get_by_text("15.500", exact=True).wait_for()
        p.keyboard.type("/0=")
        calc.get_by_text("Tidak bisa dibagi nol", exact=True).wait_for()
        p.keyboard.type("0,1+0,2=")
        calc.get_by_text("0,3", exact=True).wait_for()
        p.keyboard.press("F8")
        assert calc.is_visible() and not requests
        p.keyboard.press("Escape")
        calc.wait_for(state="hidden")
        print("OK Favorit, F3, F7, desimal, pembagian nol dan isolasi F8", flush=True)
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
        p.close()
        # Chromium can still send requests from a service worker after its last tab closes.
        def unavailable(route):
            route.abort('internetdisconnected')
        c.route(v['base'] + '/pos', unavailable)
        p = c.new_page()
        r = p.goto(v['base'] + '/pos', wait_until='domcontentloaded')
        assert r.from_service_worker
        p.get_by_text('Server belum bisa dijangkau').wait_for()
        assert 'Roti uji' not in body()
        c.unroute(v['base'] + '/pos', unavailable)
        c.set_offline(False)
        p.get_by_text('Roti uji', exact=True).first.wait_for(timeout=24000)
        p.locator('button[aria-label="Favorit produk Roti uji"][aria-pressed=true]').wait_for()
        tools()
        p.locator("#register-tools-title").wait_for()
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
        # Force the browser fallback. Stream a valid Code 128 (89900011) into the video element.
        p.evaluate("""() => {
          Object.defineProperty(window,'BarcodeDetector',{value:undefined,configurable:true});
          const bars = '000000000011010011100110110111101101111011011011001100110001001001001100100011000111010110000000000';
          const el = document.createElement('canvas');
          el.width=594; el.height=360;
          const ctx=el.getContext('2d');
          const draw=()=>{
            ctx.fillStyle='white';ctx.fillRect(0,0,594,360);ctx.fillStyle='black';
            [...bars].forEach((b,i)=>{ if(b==='1')ctx.fillRect(i*6,70,6,220); });
          };
          window.cameras=[];
          navigator.mediaDevices.getUserMedia=async()=>{
            const stream=el.captureStream(10);
            window.cameras.push(stream);
            const id=setInterval(()=>stream.active?draw():clearInterval(id),100);
            return stream;
          };
        }""")
        p.set_viewport_size({'width': 390, 'height': 820})
        p.keyboard.press('F4')
        p.get_by_text(re.compile("Roti uji · Jauhkan kode")).wait_for()
        p.wait_for_timeout(1400)
        assert p.evaluate("window.cameras.length") == 1
        btn('Gunakan kamera depan').click()
        p.wait_for_function('window.cameras.length === 2 && !window.cameras[0].active')
        p.wait_for_timeout(650)
        btn('Tutup kamera').click()
        p.wait_for_function('window.cameras.every(s => !s.active)')
        p.set_viewport_size({'width': 1280, 'height': 830})
        plus = btn('Tambah Roti uji')
        plus.wait_for()
        qty_input = p.get_by_label('Jumlah Roti uji', exact=True)
        def quantity():
            return int(qty_input.input_value())
        before_scan = quantity()
        assert before_scan == 1
        p.evaluate("document.activeElement.blur()")
        p.keyboard.type('89900011')
        p.keyboard.press('Tab')
        p.wait_for_timeout(200)
        assert quantity() == before_scan + 1
        qty_input.fill('5')
        qty_input.press('Enter')
        assert quantity() == 5 and '100.000' in body()
        qty_input.fill('99')
        qty_input.press('Enter')
        assert quantity() == 6 and plus.is_disabled()
        qty_input.fill('4')
        qty_input.press('Enter')
        assert quantity() == 4 and not plus.is_disabled()
        for _ in range(6):
            if plus.is_disabled():
                break
            plus.click()
        assert plus.is_disabled() and quantity() == 6
        product = p.get_by_role('button', name=re.compile('Batas stok.*Roti uji')).first
        assert product.is_disabled()
        scan()
        assert 'habis' in body().lower()
        assert '120.000' in body()
        print('OK Kamera Code 128, ganti kamera, scanner HID dan batas stok 6', flush=True)
        p.goto(v['base'] + '/owner')
        def check_mode():
            group = p.get_by_role('group', name='Mode tampilan').bounding_box()
            help_box = btn('Pusat bantuan').bounding_box()
            assert group['height'] < 52
            if p.viewport_size['width'] >= 768:
                assert help_box['y'] >= group['y'] + group['height']
            else:
                assert help_box['x'] >= group['x'] + group['width']
                assert help_box['x'] + help_box['width'] <= p.viewport_size['width']
        btn('Pemula').click()
        daily = p.get_by_role("region", name="Ringkasan harian")
        daily.wait_for()
        branch = p.get_by_label("Filter Cabang", exact=True)
        branch.select_option(value="")
        btn("Atur target").click()
        target = p.get_by_label("Target omzet harian (Rp)", exact=True)
        target.fill("0")
        assert btn("Simpan target").is_disabled()
        target.fill("100000")
        btn("Simpan target").click()
        progress = daily.get_by_role("progressbar")
        progress.wait_for()
        assert progress.get_attribute("value") == "80", daily.inner_text()
        privacy = btn("Mode privasi dasbor")
        privacy.click()
        for mode in ("Pemula", "Lanjutan"):
            btn(mode).click()
            assert privacy.get_attribute("aria-pressed") == "true"
            assert not progress.count() and "80.000" not in body() and "100.000" not in body()
        p.reload()
        daily.wait_for()
        assert privacy.get_attribute("aria-pressed") == "true"
        btn("Pemula").click()
        privacy.click()
        progress.wait_for()
        branch.select_option(index=1)
        btn("Atur target").wait_for()
        branch.select_option(value="")
        btn("Ubah target").click()
        btn("Hapus target").click()
        btn("Atur target").wait_for()
        btn("Pembaruan").click()
        updates = p.get_by_role("dialog", name="Pusat pembaruan")
        updates.wait_for()
        updates_text = updates.inner_text()
        assert "35A" not in updates_text and "35B" not in updates_text
        assert "Pembaruan fitur" in updates_text and "Perbaikan" in updates_text
        btn("Tutup pembaruan").click()
        p.evaluate("""() => {
          window.__pwaPrompted = 0;
          const ev = new Event('beforeinstallprompt', { cancelable: true });
          ev.prompt = async () => { window.__pwaPrompted += 1; };
          ev.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
          window.dispatchEvent(ev);
        }""")
        btn("Pasang aplikasi").click()
        p.get_by_text("Aplikasi terpasang", exact=True).wait_for()
        assert p.evaluate("window.__pwaPrompted") == 1
        print("OK Target harian WIB per cabang, privasi dua mode, pembaruan dan instalasi PWA", flush=True)
        old_viewport = p.viewport_size
        for screen in [320, 390, 768, 1280]:
            p.set_viewport_size({'width': screen, 'height': 820})
            check_mode()
            fit()
        p.set_viewport_size(old_viewport)
        check_mode()
        btn('Pusat bantuan').click()
        btn('Latihan kasir · transaksi pertama').click()
        before = len(requests)
        demo = p.get_by_role('region', name='Latihan kasir')
        demo.get_by_role('button',name='Tambah Kopi susu').click()
        demo.get_by_role('button',name='Bayar tunai').click()
        demo.get_by_role('button',name='Konfirmasi simulasi').click()
        demo.get_by_text('Lunas · DEMO-001').wait_for()
        assert len(requests) == before
        btn('Tutup bantuan').click()
        search = p.get_by_label('Cari menu atau fitur')
        search.fill('akuntansi')
        p.get_by_role('button', name=re.compile('Akuntansi.*Buka di mode Lanjutan')).click()
        p.wait_for_url('**/owner/accounting')
        panel = p.get_by_role('region', name='Rekonsiliasi otomatis')
        panel.get_by_text('Rekonsiliasi otomatis · 4 nota selesai').wait_for()
        assert panel.get_by_text('Tidak ada selisih terdeteksi').count() == 6, panel.inner_text()
        assert btn('Lanjutan').get_attribute('aria-pressed') == 'true'
        check_mode()
        btn("Favorit menu ini").click()
        rail = p.get_by_role("navigation", name="Menu pengelola")
        assert rail.get_by_role("link").first.get_attribute("href") == "/owner/accounting"
        assert not p.get_by_role("group", name="Menu terakhir").count()
        assert "Terakhir dibuka" not in body()
        print("OK Sematkan menu", flush=True)
        result = c.request.post(v['base'] + '/api/pos/shift', headers={'Origin': v['base']},
            data={'action': 'close_blind', 'shiftId': requests[0]['shift_id'], 'actualCash': 181000})
        assert result.ok and result.json()['data']['cash_variance'] == 1000
        p.goto(v['base'] + '/owner/staff', wait_until='domcontentloaded')
        btn('Absensi Shift, Komisi & Estimasi Gaji').click()
        btn('Atasi selisih').click()
        modal = p.get_by_role('dialog', name="Penyelesaian selisih kas")
        modal.get_by_label('Tindakan').select_option('return')
        modal.get_by_label('Alasan dan referensi bukti').fill('Kembalian dikembalikan · nota uji')
        modal.get_by_role('checkbox').check()
        btn('Selesaikan selisih').click()
        modal.wait_for(state='hidden')
        btn('Kembalikan ke pelanggan').click()
        assert not modal.get_by_role('combobox').count()
        btn('Tutup').click()
        print("OK Tutup shift surplus, pengembalian tunai dan keputusan terkunci")
        assert not errors, errors
    finally:
        b.close()
