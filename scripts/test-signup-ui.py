"""Local, intercepted registration on a narrow phone. No real email or QRIS."""
import json
import os
from pathlib import Path
import re
import sys
from playwright.sync_api import sync_playwright

v = json.load(sys.stdin)
base = v["base"]
assert base.startswith("http://127.0.0.1:")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ["LUMAPOS_CHROMIUM"])
    p = browser.new_page(viewport={"width": 360, "height": 800}, reduced_motion="reduce")
    # Use a separate simulated browser client from the API test.
    p.set_extra_http_headers({"X-Real-IP": "192.0.2.24"})
    p.set_default_timeout(8000)
    errors = []
    p.on("pageerror", lambda err: errors.append(str(err)))
    p.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    def check_public_contact():
        links = p.locator("a[href]").evaluate_all("links => links.map(a => a.href)")
        assert not any(re.match(r"^(?:whatsapp:|https?://(?:wa\.me|(?:[a-z0-9-]+\.)*whatsapp\.com)/)", url, re.I)
                       for url in links)
        expected = os.getenv("NEXT_PUBLIC_SUPPORT_EMAIL", "").strip()
        mail = [url.split("?", 1)[0] for url in links if url.lower().startswith("mailto:")]
        assert mail == (["mailto:" + expected] if expected else [])

    try:
        writes = []
        p.on("request", lambda r: writes.append(r.url) if r.method == "POST" else None)
        p.goto(base + "/")
        check_public_contact()
        for width in (320, 360, 390, 768, 801, 1024, 1280, 1920):
            p.set_viewport_size({"width": width, "height": 800})
            assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        p.set_viewport_size({"width":360,"height":800})
        assert p.locator('#paket a[href^="/signup?paket="]').count() == 3
        assert "Hemat" not in p.locator('#paket a[href$="=30"]').inner_text()
        ninety = p.locator('#paket a[href$="=90"]').inner_text()
        assert "Hemat 10%" in ninety and "1.500" in ninety and "135.000" in ninety
        assert "Hemat 21%" in p.locator('#paket a[href$="=365"]').inner_text()
        menu = p.get_by_role("button", name="Buka menu")
        menu.click()
        p.keyboard.press("Escape")
        assert menu.evaluate("el => document.activeElement === el")
        menu.click()
        p.get_by_role("navigation", name="Navigasi utama").get_by_text("Fitur", exact=True).click()
        assert p.url.endswith("#fitur") and menu.get_attribute("aria-expanded") == "false"
        p.get_by_role("radio", name="Cara manual").check()
        p.get_by_text("Jumlahkan harga satu per satu", exact=False).wait_for()
        p.get_by_role("radio", name="Dengan LumaPOS").check()
        p.get_by_text("Pindai barang lewat kamera", exact=False).wait_for()
        p.locator('header a[href="#beranda"]').click()
        preview = p.get_by_role("group", name="Pratinjau fitur")
        for view, content in [("QRIS", "Simulasi QRIS"), ("Stok", "Stok menipis"),
                              ("Laporan", "52 nota"), ("Kasir", "Croissant")]:
            button = preview.get_by_role("button", name=view, exact=True)
            button.click()
            p.get_by_text(content, exact=True).first.wait_for(state="visible")
            assert button.get_attribute("aria-pressed") == "true"
        assert p.get_by_role("link", name="Coba pembayaran di demo kasir").get_attribute("href") == "#demo"
        p.get_by_role("link", name="Coba kasir", exact=True).click()
        assert p.url.endswith("#demo")
        assert p.locator("#fitur article").count() == 6
        demo = p.get_by_role("region", name="Latihan kasir")
        demo.get_by_role("button", name="Tambah Kopi susu").click()
        demo.get_by_role("button", name="Tambah Roti mentega").click()
        demo.get_by_role("button", name="Bayar tunai").click()
        assert "20.000" in demo.inner_text()
        demo.get_by_role("button", name="Konfirmasi simulasi").click()
        demo.get_by_text("Lunas · DEMO-001").wait_for()
        assert demo.get_by_role("link", name="Lihat paket LumaPOS").get_attribute("href") == "#paket"
        demo.get_by_role("button", name="Ulangi latihan").click()
        assert demo.get_by_role("button",name="Bayar tunai").is_disabled()
        for business, items, total, change, receipt in [
            ("Ritel", ["Simulasikan pindai susu", "Tambah Sereal"], "40.000", "10.000", "DEMO-002"),
            ("Laundry", ["Tambah Cuci lipat", "Tambah Cuci lipat"], "16.000", "34.000", "DEMO-003"),
            ("Bengkel", ["Tambah Jasa servis", "Tambah Oli mesin"], "80.000", "20.000", "DEMO-004"),
        ]:
            demo.get_by_role("button", name=business, exact=True).click()
            assert demo.get_by_role("button", name="Bayar tunai").is_disabled()
            for item in items:
                demo.get_by_role("button", name=item, exact=True).click()
            assert total in demo.locator('[aria-live="polite"]').inner_text()
            demo.get_by_role("button", name="Bayar tunai").click()
            assert change in demo.inner_text()
            demo.get_by_role("button", name="Konfirmasi simulasi").click()
            assert receipt in demo.inner_text()
        gallery = p.locator("#galeri")
        for name in ["Kasir", "Produk", "Dasbor"]:
            gallery.get_by_role("button", name=name, exact=True).click()
            zoom = gallery.get_by_role("button", name="Perbesar tampilan " + name)
            zoom.click()
            modal = gallery.get_by_role("dialog")
            photo = modal.locator("img")
            photo.wait_for(state="visible")
            p.wait_for_function("img => img.complete && img.naturalWidth > 0", arg=photo.element_handle())
            photo.evaluate("img => img.decode()")
            p.keyboard.press("Escape")
            modal.wait_for(state="hidden")
            assert zoom.evaluate("el => document.activeElement === el")
        assert not writes
        for link in ("Kebijakan privasi","Ketentuan layanan"):
            p.get_by_role("link", name=link, exact=True).click()
            p.get_by_role("heading", name=link, exact=True).wait_for()
            p.goto(base + "/")
        p.locator('a[href="/signup?paket=90"]').click()
        p.locator('button[aria-label="90 hari"][aria-pressed="true"]').wait_for()
        p.goto(base + "/signup?paket=777")
        p.get_by_label("Email pemilik").wait_for()
        check_public_contact()
        assert not p.locator('[aria-label="777 hari"]').count()
        print("OK Beranda 320–1920 px, navigasi, perbandingan fitur, demo dan harga per hari")
        p.goto(base + "/login")
        p.get_by_text("Daftar usaha baru").wait_for()
        check_public_contact()
        print("OK Kontak publik beranda, daftar dan login sesuai konfigurasi tanpa WhatsApp", flush=True)
        p.get_by_text("Daftar usaha baru").click()
        otp = p.get_by_label("Kode verifikasi")
        send = p.get_by_role("button", name="Kirim kode verifikasi")
        change = p.get_by_role("button", name="Ganti email")
        p.get_by_label("Email pemilik").wait_for()
        p.set_viewport_size({"width":1280,"height":920})
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        p.set_viewport_size({"width":360,"height":800})
        for hidden in (7, 15, 60):
            assert not p.get_by_role("button", name=f"{hidden} hari", exact=True).count()
        for days, cost in [(30,"50.000"),(90,"135.000"),(365,"480.000")]:
            p.get_by_role("button", name=f"{days} hari", exact=True).click()
            assert p.get_by_role("spinbutton").count() == 0
            assert p.get_by_role("button", name=f"{days} hari", exact=True).get_attribute("aria-pressed") == "true"
            assert not re.search(r"Midtrans|/hari|per hari|durasi bebas", p.locator("main").text_content(), re.I)
            assert cost in p.locator(f"#cost-{days}").inner_text()
            assert cost in p.locator('p[aria-live="polite"]').inner_text()
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        p.get_by_label("Email pemilik").fill("first@example.invalid")
        send.click()
        otp.wait_for()
        change.click()
        p.get_by_label("Email pemilik").wait_for()
        p.reload()
        p.goto(base + "/signup?ref=hemat")
        p.get_by_label("Email pemilik").fill("mobile@example.invalid")
        send.click()
        otp.wait_for()
        p.get_by_text("Pengiriman belum terkonfirmasi", exact=False).wait_for()
        assert p.get_by_role("button", name="Kirim ulang").is_disabled()
        letter = json.loads(Path(v["mail"]).read_text().splitlines()[-1])
        assert letter["to"] == ["mobile@example.invalid"]
        p.reload()
        otp.wait_for()
        assert "mobile@example.invalid" in p.locator("main").inner_text()
        assert p.get_by_role("button", name="Kirim ulang").is_disabled()
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        otp.fill("000000")
        p.get_by_role("button", name="Verifikasi email").click()
        p.get_by_text("Kode salah", exact=False).wait_for()
        code = re.search(r"\d{6}", letter["text"])[0]
        assert letter["html"].count(code) == 1 and code not in letter["subject"]
        for content in [letter["text"], letter["html"]]:
            assert "10 menit" in content and "Jangan bagikan" in content and "Sandbox" in content
        otp.fill(code)
        p.get_by_role("button", name="Verifikasi email").click()
        for field, value in [("name","Uji Seluler"),("shop","Kedai Seluler"),("phone","081234567890"),
                             ("password","TestOnly232"),("repeat","TestOnly232")]:
            p.locator(f'input[name="{field}"]').fill(value)
        assert p.get_by_role("spinbutton").count() == 0
        p.get_by_role("button", name="30 hari", exact=True).click()
        assert p.get_by_label("Voucher").input_value() == "HEMAT"
        p.get_by_role("button", name="Terapkan").click()
        p.get_by_text("40.000", exact=False).wait_for()
        p.get_by_text("Hemat Rp 10.000", exact=False).wait_for()
        assert not re.search(r"Midtrans|/hari|per hari|durasi bebas|2\.000\s*×", p.locator("main").text_content(), re.I)
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        p.get_by_role("button", name="Bayar dengan QRIS").click()
        p.get_by_text("Buka gambar QRIS").wait_for()
        assert "midtrans" not in p.locator("main").text_content().lower()
        p.reload()
        p.get_by_text("Buka gambar QRIS").wait_for()
        Path(v["status"]).write_text("settlement")
        p.get_by_role("button", name="Periksa pembayaran").click()
        p.get_by_text("Pembayaran berhasil").wait_for()
        with p.expect_download() as receipt:
            p.get_by_text("Unduh bukti simulasi").click()
        assert b"SIMULASI SANDBOX" in receipt.value.path().read_bytes()
        with p.expect_popup() as popup:
            p.get_by_role("button", name="Cetak / PDF").click()
        bill = popup.value
        bill.get_by_text("SIMULASI SANDBOX", exact=False).wait_for()
        assert "LP-" in bill.locator("body").inner_text()
        assert "mobile@example.invalid" not in bill.locator("body").inner_text()
        bill.close()
        p.get_by_text("Masuk sebagai Admin Utama").click()
        p.get_by_text("Login Dashboard Admin Utama").wait_for()
        def signed_in(cookie):
            ctx = browser.new_context(viewport={"width":360,"height":800}, reduced_motion="reduce")
            # Next normalizes 127.0.0.1 to localhost on redirects. Use one cookie origin.
            origin = base.replace("127.0.0.1","localhost")
            ctx.add_cookies([{"url":origin,"name":x.split("=",1)[0],"value":x.split("=",1)[1]} for x in cookie.split("; ")])
            page = ctx.new_page()
            page.set_default_timeout(9000)
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
            page.goto(origin + "/")
            return page

        owner = signed_in(v["login"])
        owner.wait_for_url("**/owner")
        owner.get_by_text("Riwayat langganan LumaPOS",exact=False).click()
        owner.get_by_text("Simulasi · Tanpa dana riil",exact=False).wait_for()
        assert "22.400" in owner.locator("body").inner_text()
        promo = owner.get_by_role("checkbox", name="Terima promo LumaPOS melalui email")
        promo.wait_for()
        assert not promo.is_checked()
        with owner.expect_response(lambda r: r.url.endswith("/api/owner/email") and r.request.method=="POST") as saved:
            promo.click()
        assert saved.value.ok
        owner.locator("input[type=checkbox]:checked").first.wait_for()
        assert promo.is_checked()
        with owner.expect_response(lambda r: r.url.endswith("/api/owner/email") and r.request.method=="POST") as removed:
            promo.click()
        assert removed.value.ok
        owner.wait_for_function("!document.querySelector('input[type=checkbox]:checked')")
        owner.context.close()
        referrer = signed_in(v["owner"])
        referrer.get_by_role("button", name="Pusat bantuan").click()
        referrer.get_by_role("button", name="Tiket & referral").click()
        assert referrer.get_by_label("Tautan HEMAT").input_value().endswith("/signup?ref=HEMAT")
        referrer.context.close()
        admin = signed_in(v["admin"])
        admin.wait_for_url("**/superadmin")
        admin.get_by_text("Database terhubung",exact=True).wait_for()
        admin.get_by_text("Diterima bulan ini",exact=True).wait_for()
        assert "48.000" in admin.locator("body").inner_text()
        admin.get_by_text("Harga harian & voucher", exact=False).click()
        assert admin.locator('select[name="ref-HEMAT"]').input_value() == v["referrer"]
        admin.get_by_role("button", name="Pusat email pelanggan").click()
        admin.get_by_label("Subjek", exact=True).fill("Paket hemat untuk toko")
        admin.get_by_label("Isi promo", exact=True).fill("Uji pratinjau paket hemat")
        admin.get_by_text("Uji pratinjau paket hemat", exact=True).last.wait_for()
        assert admin.get_by_role("button", name="Kirim ke 0 pelanggan").is_disabled()
        admin.get_by_role("button", name="Kirim uji ke pengelola").click()
        admin.get_by_role("dialog", name="Konfirmasi Super Admin").wait_for()
        admin.keyboard.press("Escape")
        admin.context.close()
        p.goto(base + "/unsubscribe#00000000-0000-4000-8000-000000000001")
        p.get_by_role("button", name="Berhenti menerima promo").click()
        p.get_by_text("Permintaan diproses", exact=False).wait_for()
        print("OK Preferensi promo, pratinjau Super Admin, konfirmasi dan berhenti tanpa login")
        print("OK Hak pemilik, riwayat simulasi dan kesehatan Superadmin")
        assert not errors, errors
        print("OK Daftar mandiri 360 px, ganti email, respons hilang, pemulihan OTP, diskon, muat ulang QRIS, aktivasi dan tautan masuk")
    finally:
        browser.close()
