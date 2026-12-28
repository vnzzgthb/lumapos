// Preload only in the isolated commerce test child. No external HTTP allowed.
const { readFileSync } = require("node:fs");
if (!process.env.TEST_STATUS_FILE || process.env.HOSTNAME !== "127.0.0.1") throw Error("Local test only");
const original = global.fetch;
const charges = new Map();
global.fetch = async (input, options = {}) => {
  const url = new URL(input.url ?? input);
  if (url.hostname === "127.0.0.1") return original(input, options);
  if (url.origin !== "https://api.sandbox.midtrans.com") throw Error("External requests forbidden");
  const create = url.pathname === "/v2/charge";
  const body = create ? JSON.parse(options.body).transaction_details : null;
  const id = body?.order_id ?? url.pathname.split("/")[2];
  if (create) {
    if (charges.has(id)) throw Error("Double charge");
    charges.set(id, body.gross_amount);
  }
  if (!charges.has(id)) return Response.json({}, { status: 404 });
  const state = create ? "pending" : readFileSync(process.env.TEST_STATUS_FILE, "utf8");
  return Response.json({
    order_id: id,
    transaction_id: "mock-" + id,
    payment_type: "qris",
    currency: "IDR",
    merchant_id: process.env.MIDTRANS_MERCHANT_ID,
    fraud_status: "accept",
    gross_amount: (charges.get(id) + (state === "mismatch" ? 1 : 0)).toFixed(2),
    transaction_status: state === "mismatch" ? "settlement" : state,
    status_code: state === "pending" ? "201" : "200",
    actions: [{ name: "generate-qr-code", url: url.origin + "/v2/qris/" + id + "/qr-code" }],
  });
};
