import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync, readFileSync } from "node:fs";

export async function testCommerce({ base, db, cfg, request, id, clerks, branches, payload, price, initial }) {
  const clerk = clerks[0],
    { cookie, shift } = clerk;
  const { b, o, product, drawer, owner } = branches[0];
  await db.query(readFileSync("db/init/23-commerce.sql", "utf8"));
  const action = (action, fields = {}, session = cookie, code = 200) =>
    request("/api/commerce", session, { action, outletId: o, ...fields }, null, code);
  const inbox = () => request("/api/commerce?outletId=" + o, cookie);
  const exchange = async (key, body, code = 200) => {
    const response = await fetch(base + "/api/channel", {
      method: "POST",
      headers: {
        authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, code, data.error);
    return data.data;
  };
  const stock = async () =>
    Number(
      (await db.query("SELECT qty_on_hand FROM inventory_balances WHERE product_id=$1", [product])).rows[0]
        .qty_on_hand,
    );
  const count = async () =>
    Number((await db.query("SELECT count(*) FROM orders WHERE business_id=$1", [b])).rows[0].count);
  await action("connect", { channel: "menu" }, cookie, 403);
  await request("/api/commerce?outletId=" + o, clerks[1].cookie, null, null, 403);
  await request("/api/commerce?outletId=" + o, branches[2].owner.cookie, null, null, 400);
  const { key } = await action("connect", { channel: "menu", label: "A1" }, owner.cookie);
  await db.query(
    "UPDATE products SET outlet_overrides=outlet_overrides||jsonb_build_object($1::text,jsonb_build_object('sell_price',$2::int)) WHERE id=$3",
    [o, price + 500, product],
  );
  const menu = await exchange(key, { channel: "menu" });
  assert.equal(menu.products.find((p) => p.id === product).price, price + 500);
  assert.equal(menu.label, "A1");
  assert.deepEqual(
    menu.products.filter((p) => p.available).map((p) => p.id),
    [product],
  );
  assert(!menu.products.some((p) => "stock" in p || "avg_cost" in p));
  await exchange(key, { channel: "shopee" }, 400);
  const reference = randomUUID(),
    order = { channel: "menu", reference, items: [{ id: product, qty: 2, price: 1 }] };
  await exchange(key, { ...order, items: [{ id: branches[1].product, qty: 1 }] }, 400);
  await Promise.all([exchange(key, order), exchange(key, order)]);
  await exchange(key, { ...order, items: [{ id: product, qty: 3 }] }, 400);
  const queue = await inbox();
  assert.equal(queue.tickets.length, 1);
  assert.equal(queue.links.length, 0);
  assert.equal(queue.shift, shift);
  assert(queue.accounts.some((a) => a.id === drawer));
  const ticket = queue.tickets[0];
  assert.equal(ticket.total, 2 * (price + 500));
  const confirm = { id: ticket.id, shiftId: shift, accountId: drawer, confirm: true, total: ticket.total };
  await action("complete", confirm, cookie, 400);
  await action("accept", { id: ticket.id });
  await action("complete", { ...confirm, total: 1 }, cookie, 400);
  assert.equal(await stock(), initial);
  await Promise.all([action("complete", confirm), action("complete", confirm)]);
  assert.equal((await exchange(key, { channel: "menu", reference })).status, "completed");
  assert.equal(await stock(), initial - 2);
  assert.equal(await count(), 1);
  await db.query("UPDATE products SET outlet_overrides=outlet_overrides-$1::text WHERE id=$2", [o, product]);
  const links = await request("/api/commerce?outletId=" + o, owner.cookie);
  await action("disconnect", { id: links.links[0].id }, owner.cookie);
  await exchange(key, { channel: "menu" }, 400);
  console.log("OK Menu publik, isolasi cabang, harga server, pencabutan dan checkout serentak satu kali");
  for (const channel of ["gofood", "grabfood", "shopeefood", "shopee", "tokopedia"]) {
    const { key } = await action("connect", { channel }, owner.cookie);
    const feed = await exchange(key, { channel });
    assert.equal(feed.products.find((p) => p.id === product).stock, await stock());
    await exchange(key, { channel, reference: "test-1", items: [{ id: product, qty: 1 }] });
    const ticket = (await inbox()).tickets.find((t) => t.channel === channel);
    if (channel === "gofood") {
      const accountId = await id(
        "INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'Kanal','ojol_settlement','1104')",
        [b, o],
      );
      await action("accept", { id: ticket.id });
      await action("complete", { ...confirm, id: ticket.id, accountId, total: ticket.total });
    } else {
      await action("cancel", { id: ticket.id });
      assert.equal((await exchange(key, { channel, reference: "test-1" })).status, "cancelled");
    }
  }
  assert.equal(await stock(), initial - 3);
  console.log("OK Lima kanal, sinkronisasi stok, pembatalan dan penerimaan non-tunai");
  await db.query("UPDATE inventory_balances SET reorder_point=$2 WHERE product_id=$1", [product, initial]);
  const journal = await id(
    "INSERT INTO journal_entries(business_id,outlet_id,entry_date,reference_type,description) VALUES($1,$2,'2020-03-20','manual','uji')",
    [b, o],
  );
  await db.query(
    "INSERT INTO journal_lines(journal_entry_id,business_id,account_code,debit,credit) VALUES($1,$2,'1101',100,0),($1,$2,'4101',0,100)",
    [journal, b],
  );
  const insights = () => request("/api/owner/insights?month=2020-03", owner.cookie);
  const report = await insights();
  assert.equal(report.branches.length, 2);
  assert.equal(report.branches[0].sales, 2);
  assert.equal(Number(report.stock[0].restock), 3);
  assert.equal(Number(report.summary.profit), 100);
  const closing = {
    action: "close",
    month: "2020-03",
    reason: "Audit lokal",
    confirm: true,
    debit: report.summary.debit,
    journals: 1,
  };
  await request("/api/owner/insights", cookie, closing, null, 403);
  await request("/api/owner/insights", owner.cookie, { ...closing, debit: "1" }, null, 400);
  await request("/api/owner/insights", owner.cookie, closing);
  assert((await insights()).summary.closed);
  await assert.rejects(
    db.query("UPDATE journal_lines SET memo='uji' WHERE journal_entry_id=$1", [journal]),
    /ditutup/,
  );
  await assert.rejects(db.query("DELETE FROM journal_entries WHERE id=$1", [journal]), /ditutup/);
  await request("/api/owner/insights", owner.cookie, { ...closing, action: "reopen" });
  assert(!(await insights()).summary.closed);
  console.log("OK Prediksi, cabang dan penguncian buku termasuk baris jurnal");
  const endpoint = "/api/pos/gateway";
  const gateway = (body, code = 200) => request(endpoint, cookie, { outletId: o, ...body }, null, code);
  assert.equal((await request(endpoint, clerks[1].cookie, { outletId: branches[1].o })).enabled, false);
  const account = await id(
    "INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'QR','qris_settlement','1104')",
    [b, o],
  );
  const sale = {
    ...payload(clerk),
    payments: [{ method: "qris", amount: price, financial_account_id: account,
      qris_mdr: { ratePct: 0.7, freeThrough: 0, manual: true } }],
  };
  const charge = { action: "charge", payload: sale };
  const authorize = allowPosQrisMdr => request("/api/owner/finance", owner.cookie, {
    action: "update_account_mdr", accountId: account, mdrRatePct: 0, mdrMinAmount: 0, allowPosQrisMdr,
  });
  await gateway(charge, 400);
  await authorize(true);
  const first = (await gateway(charge)).payment;
  await authorize(false); // An issued charge keeps its previously authorized fee.
  assert.equal(first.state, "pending");
  assert(first.image);
  assert.equal((await gateway(charge)).payment.id, first.id);
  assert.equal((await gateway({ id: sale.idempotency_key })).payment.id, first.id);
  await gateway({ ...charge, payload: { ...sale, idempotency_key: randomUUID() } }, 400);
  await assert.rejects(db.query("UPDATE cashier_shifts SET status='closed' WHERE id=$1", [shift]), /QRIS/);
  const notification = "/api/notifications/midtrans";
  const body = { order_id: first.id, status_code: "200", gross_amount: price.toFixed(2) };
  await request(notification, "", body, null, 403);
  if (cfg.MIDTRANS_SIGNATURE_SECRET_KEY) {
    body.signature_key = createHash("sha512").update(first.id + "200" + body.gross_amount + cfg.MIDTRANS_SERVER_KEY).digest("hex");
    await request(notification, "", body, null, 403);
  }
  body.signature_key = createHash("sha512")
    .update(first.id + "200" + body.gross_amount + (cfg.MIDTRANS_SIGNATURE_SECRET_KEY ?? cfg.MIDTRANS_SERVER_KEY))
    .digest("hex");
  writeFileSync(cfg.TEST_STATUS_FILE, "mismatch");
  assert.equal((await gateway({})).payment.state, "review");
  assert.equal(await count(), 2);
  writeFileSync(cfg.TEST_STATUS_FILE, "settlement");
  await Promise.all([
    request(notification, "", body),
    request(notification, "", body),
    gateway({ id: first.id }),
  ]);
  const paid = (await gateway({ id: first.id })).payment;
  assert.equal(paid.state, "settled");
  assert(paid.invoice);
  assert.equal(await count(), 3);
  assert.equal(await stock(), initial - 4);
  const fees = await db.query(`SELECT mdr_fee_amount::float8 AS fee,net_settlement_amount::float8 AS net
    FROM order_payments WHERE financial_account_id=$1`,[account]);
  assert.deepEqual(fees.rows,[{fee:35,net:4965}]);
  await authorize(true);
  const second = (await gateway({ ...charge, payload: { ...sale, idempotency_key: randomUUID() } })).payment;
  writeFileSync(cfg.TEST_STATUS_FILE, "expire");
  assert.equal((await gateway({ id: second.id })).payment.state, "failed");
  assert.equal(await count(), 3);
  console.log("OK Simulasi QRIS, nominal salah, tanda tangan, webhook ganda, pemulihan & kedaluwarsa");
  writeFileSync(cfg.TEST_STATUS_FILE, "pending");
  execFileSync("python3", ["scripts/test-commerce-browser.py"], {
    stdio: ["pipe", "inherit", "inherit"],
    timeout: 90000,
    input: JSON.stringify({
      base,
      owner: owner.cookie,
      cashier: cookie,
      outlet: o,
      status: cfg.TEST_STATUS_FILE,
    }),
  });
  assert.equal(await count(), 5);
  assert.equal(await stock(), initial - 6);

  await db.query("UPDATE products SET product_type='variant' WHERE id=$1", [product]);
  const variant = await id(
    "INSERT INTO product_variants(business_id,product_id,sku,variant_name,sell_price,ojol_price) VALUES($1,$2,'VAR-21','Besar',8000,9000)",
    [b, product],
  );
  await db.query(
    "INSERT INTO inventory_balances(business_id,outlet_id,product_id,variant_id,qty_on_hand) VALUES($1,$2,$3,$4,7)",
    [b, o, product, variant],
  );
  await db.query(
    "INSERT INTO product_price_tiers(business_id,product_id,variant_id,min_qty,tier_price) VALUES($1,$2,$3,5,7300)",
    [b, product, variant],
  );
  const unit = await id("INSERT INTO units(business_id,name,short_name) VALUES($1,'Karton','kt')", [b]);
  await db.query(
    "INSERT INTO product_uom_conversions(business_id,product_id,unit_id,conversion_factor,sell_price) VALUES($1,$2,$3,12,55000)",
    [b, product, unit],
  );
  const catalog = await request("/api/pos/catalog?outletId=" + o, cookie);
  const item = catalog.find((p) => p.id === product);
  assert.equal(item.qty_on_hand, initial - 6);
  assert.equal(item.variants[0].qty_on_hand, 7);
  assert.equal(item.variants[0].ojol_price, 9000);
  assert.deepEqual(item.price_tiers, [{ variant_id: variant, min_qty: 5, max_qty: null, tier_price: 7300 }]);
  assert.deepEqual(item.uom_conversions, [
    {
      product_id: product,
      unit_id: unit,
      unit_short: "kt",
      conversion_factor: "12.0000",
      sell_price: "55000.00",
    },
  ]);
  console.log("OK Stok varian, harga ojol dan grosir serta konversi satuan di katalog kasir");
}
