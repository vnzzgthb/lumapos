import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export async function testSupport({ db, request, owner, other, admin, clerk }) {
  await db.query(readFileSync("db/init/33-member-care.sql", "utf8"));
  const mine = "/api/owner/support",
    desk = "/api/superadmin/support";
  const form = {
    action: "create",
    subject: "Bukti pembayaran",
    category: "Pembayaran",
    message: "Periksa bukti transaksi.",
  };
  await request(mine, clerk, null, null, 403);
  await request(desk, owner, null, null, 403);
  await request(desk, admin, form, null, 403);
  await request(mine, owner, { ...form, message: " " }, null, 400);
  await request(mine, owner, { ...form, category: "invalid" }, null, 400);
  await request(mine, owner, { ...form, message: "x".repeat(1501) }, null, 400);
  const { id } = await request(mine, owner, { ...form, admin: true });
  await request(mine, owner, form, null, 409);
  assert.equal((await request(mine, other)).tickets.length, 0);
  const detail = "?id=" + id;
  await request(mine + detail, other, null, null, 404);
  const reply = { action: "reply", id, version: 1, message: "Sudah diperiksa." };
  await request(mine, other, reply, null, 404);
  assert.equal((await request(mine + detail, owner)).messages[0].admin, false);
  assert.equal((await request(desk + "?state=open", admin)).tickets[0].id, id);
  await request(desk, admin, reply);
  await request(desk, admin, reply, null, 409);
  const ticket = await request(mine + detail, owner);
  assert.equal(ticket.messages.length, 2);
  assert.equal(ticket.messages[1].admin, true);
  assert.equal(ticket.state, "answered");
  await request(mine, owner, { ...reply, version: 2, message: "Terima kasih" });
  assert.equal((await request(desk + detail, admin)).state, "open");
  await request(mine, owner, { action: "close", id, version: 3 });
  await request(desk, admin, { ...reply, version: 4 }, null, 409);
  assert.equal((await request(mine + "?state=closed", owner)).tickets.length, 1);
  assert.equal(
    (
      await db.query(`SELECT has_table_privilege('lumapos_app','platform_tickets','SELECT')
    OR has_table_privilege('lumapos_auth','platform_tickets','SELECT') AS leaked`)
    ).rows[0].leaked,
    false,
  );
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL ROLE lumapos_platform");
    assert.equal((await db.query("SELECT * FROM platform_tickets")).rowCount, 0);
  } finally {
    await db.query("ROLLBACK");
  }
  console.log("OK Tiket privat, isolasi pemilik, peran, duplikat, konflik versi dan penyelesaian");
}
