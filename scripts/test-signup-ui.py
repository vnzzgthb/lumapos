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
    try:
        p.goto(base + "/login")
        p.get_by_text("Daftar usaha baru").click()
        otp = p.get_by_label("Kode verifikasi")
        send = p.get_by_role("button", name="Kirim kode verifikasi")
        change = p.get_by_role("button", name="Ganti email")
        p.get_by_label("Email pemilik").wait_for()
        p.set_viewport_size({"width":1280,"height":920})
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        p.set_viewport_size({"width":360,"height":800})
        for days, cost in [(7,"14.000"),(15,"28.000"),(30,"50.000"),(60,"95.000"),(90,"135.000"),(365,"480.000")]:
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
        p.get_by_role("button", name="15 hari", exact=True).click()
        p.get_by_label("Voucher").fill("hemat")
        p.get_by_role("button", name="Terapkan").click()
        p.get_by_text("22.400", exact=False).wait_for()
        p.get_by_text("Hemat Rp 5.600", exact=False).wait_for()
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
        p.get_by_text("Masuk sebagai Admin Utama").click()
        p.get_by_text("Login Dashboard Admin Utama").wait_for()
        assert not errors, errors
        print("OK Daftar mandiri 360 px, ganti email, respons hilang, pemulihan OTP, diskon, muat ulang QRIS, aktivasi dan tautan masuk")
    finally:
        browser.close()
