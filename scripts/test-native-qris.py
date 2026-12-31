"""Local QRIS test using a fictional issuer and a second decoder independent of the app."""
import binascii
import io
import json
import os
import re
import sys
import uuid

import qrcode
import zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright

v = json.load(sys.stdin)
base = v['base']
endpoint = base + '/api/owner/native-qris'


def tlv(tag, value):
    return tag + str(len(value)).zfill(2) + value


def qr(amount=None, *, currency='360', country='ID', extra='', mode=None):
    # Include strings resembling tags in the merchant name to detect naive replacements.
    data = tlv('00', '01') + tlv('01', mode or ('11' if amount is None else '12'))
    data += tlv('26', tlv('00', 'TEST.INVALID') + tlv('01', '000000000000000000'))
    data += tlv('51', tlv('00', 'ID.CO.QRIS.WWW') + tlv('02', 'ID0000000000000') + tlv('03', 'UMI'))
    data += tlv('52', '5812') + tlv('53', currency)
    if amount is not None:
        data += tlv('54', str(amount))
    data += extra + tlv('58', country) + tlv('59', 'UJI 010211 5802ID') + tlv('60', 'JAKARTA')
    data += tlv('62', tlv('07', 'CONTOH')) + '6304'
    return data + format(binascii.crc_hqx(data.encode(), 65535), '04X')


def png(text):
    buffer = io.BytesIO()
    qrcode.make(text).save(buffer, format="PNG")
    return {'name': 'toko.png', 'mimeType': 'image/png', 'buffer': buffer.getvalue()}


def check_code(page, title, amount):
    svg = page.locator('svg').filter(has=page.locator('title', has_text=title))
    raw = svg.screenshot()
    decoded = zxingcpp.read_barcode(Image.open(io.BytesIO(raw)))
    assert decoded and decoded.text == qr(amount), f'QR salah atau tidak terbaca untuk {amount}'


def btn(page, text):
    return page.get_by_role('button', name=text, exact=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('LUMAPOS_CHROMIUM') or None)
    errors = []

    def session(key, width=1340):
        ctx = browser.new_context(viewport={'width': width, 'height': 860}, reduced_motion='reduce')
        ctx.add_cookies([{'url': base, 'name': x.split('=', 1)[0], 'value': x.split('=', 1)[1]}
                         for x in v[key].split('; ')])
        page = ctx.new_page()
        page.set_default_timeout(13000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        return page

    try:
        owner = session('owner', 390)
        cashier = session('cashier')
        params = dict(outletId=v['outlet'], payload=qr(), accountId=v['account'], nmid='ID0000000000000',
                      action='activate', confirm=True, revision=None)
        headers = {'Origin': base}
        assert cashier.request.post(endpoint, data=params, headers=headers).status == 403
        for bad in [qr(1), qr(10, mode='11'), qr(extra='550201'), qr(country='US'), qr(currency='840'),
                    qr(extra='5303360'), qr()[:-4]+'FFFF', qr()[:-2], 'https://example.invalid']:
            assert owner.request.post(endpoint, data={**params, 'payload':bad}, headers=headers).status == 400
        assert owner.request.post(endpoint, data={**params,'outletId':v['second']}, headers=headers).status == 400
        print('OK QR asing, nominal lama, CRC rusak, tag ganda, hak kasir dan rekening lintas cabang ditolak', flush=True)

        owner.goto(base+'/owner/commerce', wait_until='domcontentloaded')
        branch_filter = owner.get_by_label('Filter Cabang', exact=True)
        branch_filter.select_option(value="")
        owner.get_by_label('Cari menu atau fitur').fill("QRIS")
        owner.get_by_role("button", name=re.compile("^Pengaturan QRIS toko")).click()
        owner.get_by_role("combobox", name="Cabang toko", exact=True).select_option(value=v['outlet'])
        assert branch_filter.input_value() == v['outlet']
        owner.on("dialog", lambda dlg: dlg.accept())
        owner.get_by_label("Unggah gambar statis").set_input_files(png(qr()))
        owner.get_by_alt_text("QRIS statis cabang").wait_for()
        assert owner.request.post(endpoint,data=dict(action="static",outletId=v["outlet"],image=None,previous=None,revision=None,confirm=True),headers=headers).status==400
        assert owner.request.post(endpoint,data=dict(action="static",outletId=v["outlet"],image="other/general/test.png",previous=None,revision=None,confirm=True),headers=headers).status==400
        chooser = owner.get_by_label('Pilih gambar QRIS', exact=True)
        chooser.set_input_files(png('BUKAN QRIS'))
        owner.get_by_text('Format QRIS tidak didukung.').wait_for()
        chooser.set_input_files(png(qr()))
        amount = owner.get_by_placeholder('Contoh 38000')
        amount.fill('38000')
        check_code(owner, 'Pratinjau QRIS nominal', 38000)
        owner.get_by_text(re.compile(r"^Rp\s*37[.]734$")).first.wait_for()
        owner.context.set_offline(True)
        for invalid in ['0','-1','1.5','1e3','10000001']:
            amount.fill(invalid)
            owner.get_by_text('Masukkan angka bulat', exact=False).wait_for()
            assert not owner.locator('svg title').filter(has_text='Pratinjau QRIS nominal').count()
        for n in [1,10000000]:
            amount.fill(str(n))
            check_code(owner, 'Pratinjau QRIS nominal', n)
        owner.context.set_offline(False)
        btn(owner,'Aktifkan di kasir').click()
        owner.get_by_text('QRIS nominal disimpan.', exact=False).wait_for()
        assert owner.request.post(endpoint, data=params,headers=headers).status == 400
        branch = owner.request.get(endpoint+'?outletId='+v['second']).json()['data']
        assert branch['payload'] is None
        print('OK Baca gambar seluler, nominal Rp1–Rp10 juta offline, hasil identik dengan decoder terpisah', flush=True)

        finance = owner.context.new_page()
        finance.set_default_timeout(13000)
        finance.goto(base+'/owner/finance', wait_until='domcontentloaded')
        finance.get_by_role("button", name=re.compile(r"^(Rekening & pencairan QRIS|Multi-Kas & Transfer)$")).click()
        finance.get_by_role("button", name=re.compile(r"^MDR 0[.]7%")).first.click()
        permission = finance.get_by_label("Izinkan kasir mengatur MDR per transaksi")
        assert not permission.is_checked()
        permission.check()
        btn(finance, "Simpan Aturan MDR").click()
        permission.wait_for(state="detached")

        cashier.goto(base+'/pos', wait_until='domcontentloaded')
        item = cashier.get_by_text('CB00 Produk 1', exact=True).first
        item.wait_for()
        cashier.get_by_role('button',name=re.compile('Perangkat dan antrean')).click()
        with cashier.expect_popup() as popup:
            btn(cashier,'Buka layar pelanggan').click()
        screen = popup.value
        btn(cashier,'Tutup perangkat').click()
        item.click()
        cashier.keyboard.press('F8')
        cashier.get_by_role('button', name=re.compile('^QRIS')).first.click()
        rate = cashier.get_by_label("Tarif MDR QRIS (%)")
        assert rate.input_value() == "0.7"
        rate.fill("0,5")
        cashier.get_by_text(re.compile(r"^Rp\s*4[.]975$")).first.wait_for()
        btn(cashier,"Ikuti rekening").click()
        assert rate.input_value() == "0.7"
        btn(cashier,"1%").click()
        cashier.get_by_label("Bebas MDR sampai (Rp)").fill("2500")
        cashier.get_by_text(re.compile(r"^Rp\s*4[.]950$")).first.wait_for()
        check_code(cashier,'QRIS nominal kasir',5000)
        check_code(screen,'QRIS nominal pelanggan',5000)
        btn(cashier,'Nonaktif').click()
        cashier.get_by_text("MDR toko (bebas)", exact=True).wait_for()
        check_code(cashier,'QRIS nominal kasir',2500)
        check_code(screen,'QRIS nominal pelanggan',2500)
        btn(cashier,'Aktif').click()
        cashier.context.set_offline(True)
        btn(cashier,'Perlu koneksi').wait_for()
        assert btn(cashier,'Perlu koneksi').is_disabled()
        check_code(cashier,'QRIS nominal kasir',5000)
        cashier.context.set_offline(False)
        confirm = btn(cashier,'Konfirmasi pembayaran QRIS')
        cashier.once('dialog',lambda d:d.dismiss())
        confirm.click()
        check_code(screen,'QRIS nominal pelanggan',5000)
        cashier.once('dialog',lambda d:d.accept())
        checkout = base + '/api/pos/checkout'
        with cashier.expect_response(lambda r: r.url == checkout and r.request.method == "POST") as sent:
            confirm.click()
        original = sent.value.request.post_data_json
        receipt = sent.value.json()['data']
        btn(cashier,'Transaksi Baru').wait_for()
        screen.get_by_text('Transaksi tercatat',exact=True).wait_for()
        assert not screen.locator('svg').count()
        finance.get_by_text(re.compile(r"QRIS belum cair · Rp\s*4[.]950$")).wait_for()
        finance.get_by_label("Dari Akun", exact=True).select_option(value=v["account"])
        finance.get_by_label("Ke Akun Tujuan", exact=True).select_option(value=v["bank"])
        finance.get_by_role("button", name=re.compile("^Pakai saldo bersih")).click()
        assert finance.get_by_label("Nominal Transfer (Rp)").input_value() == "4950"
        btn(finance, "Catat transfer").click()
        finance.get_by_text(re.compile(r"QRIS belum cair · Rp\s*0$")).wait_for()
        finance.close()
        print("OK Saldo QRIS otomatis diperbarui, penerimaan bersih dicairkan ke bank")
        btn(owner,'Nonaktifkan QRIS nominal').click()
        owner.get_by_text('QRIS nominal dinonaktifkan.',exact=False).wait_for()
        assert owner.request.get(endpoint+'?outletId='+v['outlet']).json()['data']['payload'] is None
        # A retry can recover the committed receipt after the store changes
        # configuration. The old QRIS revision cannot authorize a new sale.
        replay = cashier.request.post(checkout, data=original, headers=headers)
        assert replay.ok and replay.json()['data']['idempotent_replay']
        assert replay.json()['data']['order_id'] == receipt['order_id']
        stale = dict(original, idempotency_key=str(uuid.uuid4()))
        assert cashier.request.post(checkout, data=stale, headers=headers).status == 400
        print('OK Nota QRIS lama pulih sekali, konfigurasi lama ditolak untuk pembayaran baru')
        owner.get_by_text('Statis aktif',exact=False).first.wait_for()
        btn(owner,'Hapus gambar statis').click()
        owner.get_by_text('Belum diatur',exact=False).first.wait_for()
        assert owner.request.get(endpoint+'?outletId='+v['outlet']).json()['data']['image'] is None
        assert not errors, errors
        print('OK Kasir dan layar pelanggan, split, offline, batal, konfirmasi manual dan nonaktifkan')
    finally:
        browser.close()
