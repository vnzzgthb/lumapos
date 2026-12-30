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
        admin.get_by_text("Harga harian & voucher", exact=False).click()
        assert admin.get_by_label("Harga per hari").input_value() == "2000"
        assert admin.get_by_label("Voucher (satu").input_value() == "HEMAT 20"
        owner = page_for("owner", "/renew", 360)
        owner.get_by_role("button", name="Bayar dengan QRIS").wait_for()
        owner.get_by_role("button", name="Ubah paket").click()
        assert owner.get_by_role("spinbutton").count() == 0
        assert "Midtrans" not in owner.content() and "/hari" not in owner.content()
        for hidden in (7, 15, 60):
            assert not owner.get_by_role("button", name=f"{hidden} hari", exact=True).count()
        owner.get_by_role("button", name="30 hari", exact=True).click()
        owner.get_by_text("Total Rp 81.000", exact=False).wait_for()
        owner.get_by_label("Voucher (opsional)").fill("hemat")
        owner.get_by_role("button", name="Terapkan").click()
        owner.get_by_text("Total Rp 72.000", exact=False).wait_for()
        owner.get_by_text("Hemat Rp 9.000", exact=False).wait_for()
        assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        print("OK Tarif admin dan kalkulator voucher pada lebar 360 px")
    finally:
        browser.close()
