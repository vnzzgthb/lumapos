"""Exercise billing in a disposable local tenant. No external requests or real payments."""
import json
import os
import sys
from playwright.sync_api import sync_playwright

v = json.load(sys.stdin)
base = v["base"]
assert base.startswith("http://127.0.0.1:")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ["LUMAPOS_CHROMIUM"])
    errors = []

    def page_for(key, path, width):
        ctx = browser.new_context(viewport={"width": width, "height": 840}, reduced_motion="reduce")
        ctx.add_cookies([{"url": base, "name": p.split("=", 1)[0], "value": p.split("=", 1)[1]}
                         for p in v[key].split("; ")])
        page = ctx.new_page()
        page.set_default_timeout(11000)
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
        page.goto(base + path, wait_until="domcontentloaded")
        return page

    try:
        admin = page_for("admin", "/superadmin", 1280)
        admin.get_by_text("Penjadwal aktif").wait_for()
        admin.get_by_text("Lihat tagihan terbuka").click()
        admin.get_by_role("button", name="LP-").click()
        dialog = admin.get_by_role("dialog")
        dialog.get_by_label("Nominal diterima").fill("100")
        dialog.get_by_label("Referensi transaksi").fill("UJI-100")
        dialog.get_by_role("checkbox").check()
        dialog.get_by_text("Konfirmasi lunas").click()
        dialog.get_by_text("Periksa nominal").wait_for()
        admin.set_viewport_size({"width": 360, "height": 740})
        assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        dialog.get_by_label("Tutup tagihan").click()
        admin.get_by_role("button", name="Tagihan", exact=True).first.wait_for()
        owner = page_for("owner", "/owner", 390)
        notice = owner.get_by_text("Tagihan LumaPOS LP-")
        notice.wait_for()
        assert "125.000" in notice.inner_text()
        assert notice.bounding_box()["x"] + notice.bounding_box()["width"] <= 390
        owner.get_by_role("heading", name="Kesehatan bisnis").wait_for()
        owner.get_by_role("button", name="Pusat bantuan").click()
        help_panel = owner.get_by_role("dialog", name="Pusat bantuan")
        help_panel.get_by_role("button", name="Tiket & referral").click()
        help_panel.get_by_text("Buat tiket").click()
        help_panel.get_by_label("Judul tiket").fill("Printer toko")
        help_panel.get_by_label("Pesan", exact=True).fill("Cetak ulang nota")
        help_panel.get_by_text("Kirim tiket").click()
        help_panel.get_by_text("Cetak ulang nota").wait_for()
        assert help_panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        admin.get_by_text("Buka tiket bantuan member").click()
        admin.get_by_text("Printer toko").click()
        admin.get_by_label("Balasan", exact=True).fill("Silakan cek antrean")
        admin.get_by_text("Kirim balasan").click()
        admin.get_by_text("Silakan cek antrean").wait_for()
        help_panel.get_by_text("Muat ulang").click()
        help_panel.get_by_text("Silakan cek antrean").wait_for()
        help_panel.get_by_text("Selesaikan tiket").click()
        help_panel.get_by_text("Ya, selesaikan").click()
        help_panel.get_by_text("Selesai", exact=True).wait_for()
        assert not errors, errors
        print("OK Browser desktop dan seluler, daftar tagihan, validasi dan pengingat pemilik")
    finally:
        browser.close()
