import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Only invoked by the disposable loopback fixture. Sequences survive rollback so
// a deliberately interrupted first attempt can succeed on the next transaction.
export async function testCheckout({ base, db, request, clerks, payload, price, initial, until }) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  await db.query(readFileSync("db/init/32-checkout-reliability.sql", "utf8"));
  const [clerk, other] = clerks;
  const { b, o, drawer, product } = clerk.branch;
  const post = (body, status = 200, c = clerk) => request("/api/pos/checkout", c.cookie, body, null, status);
  const { userId } = await request("/api/auth/me", clerk.cookie);
  const verify = (body) => ({
    ...body,
    offline_check: { cashier_id: userId, net_amount: price, verify_only: true },
  });

  async function check(n) {
    const {
      rows: [row],
    } = await db.query(
      `SELECT
      (SELECT count(*)::int FROM orders) AS orders,
      (SELECT count(DISTINCT invoice_number)::int FROM orders) AS invoices,
      (SELECT count(*)::int FROM order_payments) AS payments,
      (SELECT count(*)::int FROM journal_entries WHERE reference_type='pos_order') AS journals,
      (SELECT count(*)::int FROM stock_movements WHERE reference_id IN (SELECT id FROM orders)) AS moves,
      (SELECT count(*)::int FROM audit_logs WHERE action='POS_CHECKOUT') AS audits,
      (SELECT current_balance::int FROM financial_accounts WHERE id=$1) AS balance,
      (SELECT qty_on_hand::int FROM inventory_balances WHERE product_id=$2 AND outlet_id=$3) AS stock`,
      [drawer, product, o],
    );
    assert.deepEqual(row, {
      orders: n,
      invoices: n,
      payments: n,
      journals: n,
      moves: n,
      audits: n,
      balance: n * price,
      stock: initial - n,
    });
  }
  const first = await post(payload(clerk));
  await db.query(`CREATE SEQUENCE test_invoice_attempt;
    CREATE FUNCTION test_collision() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF nextval('public.test_invoice_attempt')<>2 THEN
        SELECT invoice_number INTO NEW.invoice_number FROM public.orders LIMIT 1;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER test_invoice BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION test_collision()`);
  const body = payload(clerk);
  const second = await post(body);
  assert.notEqual(second.invoice_number, first.invoice_number);
  assert.match(second.invoice_number, /-[0-9A-F]{12}$/);
  assert.equal((await db.query("SELECT last_value::int AS n FROM test_invoice_attempt")).rows[0].n, 2);
  await post(payload(clerk), 400);
  assert.equal((await db.query("SELECT last_value::int AS n FROM test_invoice_attempt")).rows[0].n, 5);
  await db.query("DROP TRIGGER test_invoice ON orders");
  await check(2);
  console.log("OK Nomor nota berbenturan, nomor baru dibuat tanpa efek ganda");

  await post({ ...body, notes: "pesanan berbeda" }, 400);
  await post(body, 403, other);
  await post(body, 400, clerks[4]);
  await post({ ...payload(clerks[2]), idempotency_key: body.idempotency_key }, 409, clerks[2]);
  await post(verify(payload(clerk)), 400);
  assert.equal((await post(verify(body))).order_id, second.order_id);
  const same = payload(clerk);
  const receipts = await Promise.all(Array.from({ length: 8 }, () => post(same)));
  assert.equal(new Set(receipts.map((r) => r.order_id)).size, 1);
  assert.equal(receipts.filter((r) => r.idempotent_replay).length, 7);
  await check(3);
  console.log("OK 8 kiriman satu nota, perubahan pesanan dan cabang lain ditolak");

  await db.query(`CREATE SEQUENCE test_failure;
    CREATE FUNCTION test_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE attempt integer:=nextval('public.test_failure');
    BEGIN
      IF attempt=1 THEN RAISE EXCEPTION 'fixture' USING ERRCODE='40P01'; END IF;
      IF attempt=2 OR attempt>3 THEN RAISE EXCEPTION 'fixture' USING ERRCODE='40001'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER test_failure AFTER INSERT ON audit_logs FOR EACH ROW
      WHEN (NEW.action='POS_CHECKOUT') EXECUTE FUNCTION test_rollback()`);
  await post(payload(clerk));
  const interrupted = payload(clerk);
  await post(interrupted, 503);
  assert.equal((await db.query("SELECT last_value::int AS n FROM test_failure")).rows[0].n, 6);
  await db.query("DROP TRIGGER test_failure ON audit_logs");
  await post(verify(interrupted), 400);
  await check(4);
  console.log("OK Rollback saat konflik serentak, pembayaran, kas, stok dan jurnal tepat satu kali");

  // Hold the stock row until both the sale and its receipt check are in flight.
  const pending = interrupted;
  await db.query("BEGIN");
  let sale, lookup;
  try {
    await db.query(
      "SELECT 1 FROM inventory_balances WHERE business_id=$1 AND outlet_id=$2 AND product_id=$3 FOR UPDATE",
      [b, o, product],
    );
    sale = post(pending);
    await until(
      async () =>
        (
          await db.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount > 0,
    );
    lookup = post(verify(pending));
    await until(
      async () =>
        (
          await db.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount > 0,
    );
  } finally {
    await db.query("ROLLBACK");
  }
  const [created, recovered] = await Promise.all([sale, lookup]);
  assert.equal(recovered.order_id, created.order_id);
  assert.equal(recovered.idempotent_replay, true);
  await check(5);
  console.log("OK Pemeriksaan nota menunggu transaksi asal selesai");

  const last = {
    ...payload(clerk),
    items: [
      { product_id: product, qty: initial - 5 },
      { product_id: product, qty: 1 },
    ],
  };
  last.payments[0].amount = (initial - 4) * price;
  const rejected = await fetch(base + "/api/pos/checkout", {
    method: "POST",
    headers: { cookie: clerk.cookie, origin: base, "Content-Type": "application/json" },
    body: JSON.stringify(last),
  });
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /Stok produk tidak cukup/);
  await check(5);
  const review = await db.query(readFileSync("db/admin/ledger-review.sql", "utf8"));
  assert.deepEqual(
    Object.values(review.find((r) => r.command === "SELECT").rows[0]).map(Number),
    [0, 0, 0, 0, 0],
  );
  console.log("OK Baris berulang melebihi stok dibatalkan utuh dan buku besar cocok");
}
