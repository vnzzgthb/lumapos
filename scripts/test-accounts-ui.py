"""Phone-sized browser, isolated database, intercepted mail. No external requests."""
import base64
import hashlib
import hmac
import json
import os
import sys
import time
from playwright.sync_api import sync_playwright

v = json.load(sys.stdin)
base = v["base"]
assert base.startswith("http://127.0.0.1:")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ["LUMAPOS_CHROMIUM"])
    p = browser.new_page(viewport={"width": 360, "height": 800}, reduced_motion="reduce")
    p.set_default_timeout(9000)
    p.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    errors = []
    p.on("pageerror", lambda error: errors.append(error.name))
    button = lambda name: p.get_by_role("button", name=name)
    try:
        p.context.add_cookies([{"url": base, "name": s.split("=", 1)[0], "value": s.split("=", 1)[1]}
                               for s in v["cookie"].split("; ") if s.startswith("lumapos_")])
        p.goto(base + "/superadmin")
        p.get_by_text("Aktivitas keamanan", exact=False).first.click()
        p.get_by_text("Konfirmasi Super Admin gagal", exact=False).first.wait_for()
        button("Reset sandi").first.click()
        dialog = p.get_by_role("dialog", name="Konfirmasi Super Admin")
        dialog.get_by_label("Kata sandi Super Admin").fill("dummy")
        dialog.get_by_role("button", name="Batal").click()
        button("Reset sandi").first.click()
        assert dialog.get_by_label("Kata sandi Super Admin").input_value() == ""
        p.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        button("Keamanan akun").click()
        p.get_by_label("Kata sandi saat ini").fill(v["password"])
        button("Pasang Authenticator").click()
        p.get_by_text("Pindai di Google Authenticator", exact=False).wait_for()
        key = base64.b32decode(p.locator("form code").inner_text())
        p.locator("form svg").first.wait_for()
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        tick = int(time.time()) // 30
        mac = hmac.digest(key, tick.to_bytes(8, "big"), hashlib.sha1)
        index = mac[-1] & 15
        code = (int.from_bytes(mac[index:index+4], "big") & 0x7fffffff) % 1000000
        p.locator('input[name="code"]').fill(f"{code:06}")
        button("Verifikasi dan aktifkan").click()
        button("Saya sudah menyimpan kode").wait_for()
        codes = p.locator("ul.select-all li").all_inner_texts()
        assert len(codes) == 8
        button("Saya sudah menyimpan kode").click()
        assert p.locator("ul.select-all").count() == 0
        button("Keluar Super Admin").click()
        p.wait_for_url("**/login*")
        p.goto(base + "/login?owner=1")
        p.get_by_text("Login Dashboard Admin Utama").wait_for()
        p.get_by_role("link", name="Lupa kata sandi?").click()
        p.get_by_label("Email pemilik").fill("nobody@example.invalid")
        button("Kirim tautan pemulihan").click()
        p.get_by_text("Jika email memenuhi syarat", exact=False).wait_for()
        p.get_by_role("link", name="Kembali ke halaman masuk").click()
        p.get_by_text("Login Dashboard Admin Utama").wait_for()
        p.locator('input[autocomplete="username"]').fill("superadmin")
        p.locator('input[autocomplete="current-password"]').fill(v["password"])
        button("Masuk ke Dashboard Admin Utama").click()
        p.locator('input[autocomplete="one-time-code"]').fill(codes[0])
        button("Verifikasi dan masuk").click()
        p.wait_for_url("**/superadmin")
        button("Keamanan akun").click()
        p.get_by_text("Tersisa 7 kode", exact=False).wait_for()
        assert not errors, errors
        print("OK Ponsel 360 px, pasang 2FA, kode pemulihan, logout, lupa sandi dan login dua langkah")
    finally:
        browser.close()
