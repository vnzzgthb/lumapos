"""Separate owner, phone and cashier sessions against the disposable test store."""
import json
import os
import sys
import re
from playwright.sync_api import sync_playwright

v = json.load(sys.stdin)
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('LUMAPOS_CHROMIUM') or None)
    errors = []

    def page(path, cookie='', width=390):
        ctx = browser.new_context(viewport={'width': width, 'height': 840},
                                  timezone_id='Asia/Jakarta', reduced_motion='reduce')
        if cookie:
            ctx.add_cookies([{'url': v['base'], 'name': x.split('=', 1)[0], 'value': x.split('=', 1)[1]}
                             for x in cookie.split('; ')])
        p = ctx.new_page()
        p.set_default_timeout(10000)
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(v['base'] + path, wait_until='domcontentloaded')
        return p

    def button(p, label):
        return p.get_by_role('button', name=label, exact=True)

    try:
        owner = page('/owner/commerce', v['owner'], 1340)
        owner.get_by_text('Perbandingan cabang', exact=True).wait_for()
        owner.get_by_label('Filter Cabang', exact=True).select_option(value=v['outlet'])
        owner.get_by_label('Nomor meja', exact=True).fill('24')
        button(owner, 'Buat QR').click()
        url = owner.get_by_label('Tautan menu').input_value()
        assert url.startswith(v['base'] + '/pesan#')
        phone = page(url[len(v['base']):])
        button(phone, 'Tambah CB00 Produk 1').click()
        assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth")
        button(phone, 'Kirim pesanan').click()
        phone.get_by_text('Menunggu toko menerima pesanan').wait_for()
        cashier = page('/pos/channels', v['cashier'], 412)
        cashier.get_by_text('Menu QR · Meja 24', exact=False).wait_for()
        button(cashier, 'Terima').click()
        cashier.get_by_label('Rekening penerimaan').wait_for()
        cashier.on('dialog', lambda dlg: dlg.accept())
        button(cashier, 'Catat pembayaran').click()
        cashier.get_by_text('Nota ', exact=False).filter(has_text='tercatat.').first.wait_for()
        phone.reload()
        phone.get_by_text('Transaksi tercatat', exact=True).wait_for()
        cashier.set_viewport_size({'width': 1340, 'height': 840})
        calls = []
        cashier.on("request", lambda req: calls.append(req.url))
        cashier.goto(v['base'] + '/pos', wait_until='domcontentloaded')
        cashier.get_by_text('CB00 Produk 1', exact=True).first.click()
        cashier.keyboard.press('F8')
        cashier.get_by_role('button', name=re.compile('^QRIS')).first.click()
        assert not cashier.get_by_text('Beralih ke gateway').count()
        button(cashier, 'Konfirmasi & Selesaikan Transaksi').click()
        cashier.get_by_text('Transaksi Berhasil', exact=False).first.wait_for()
        assert not any('midtrans.com' in url or '/api/pos/gateway' in url for url in calls)
        assert not errors, errors
        print('OK Kasir QRIS statis tanpa Midtrans')
        print('OK Menu QR dari pemilik, pelanggan seluler, kasir dan status setelah muat ulang')
    finally:
        browser.close()
