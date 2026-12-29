// Local standalone test process only. Never contact a real gateway.
const { readFileSync } = require("node:fs");
if (!process.env.TEST_STATUS_FILE || process.env.HOSTNAME !== "127.0.0.1") throw Error("Local test only");
const original = global.fetch;
const orders = new Map();
global.fetch = async (input, opts = {}) => {
  const url = new URL(input.url ?? input);
  if (url.hostname === "127.0.0.1") return original(input, opts);
  const auth = new Headers(opts.headers).get("authorization");
  if (auth !== "Basic " + Buffer.from(process.env.BILLING_MIDTRANS_SERVER_KEY + ":").toString("base64"))
    throw Error("Invalid authorization");
  if (url.href === "https://app.sandbox.midtrans.com/snap/v1/transactions") {
    const { transaction_details: t, callbacks } = JSON.parse(opts.body);
    if (
      !t.order_id.startsWith("LP-") ||
      orders.has(t.order_id) ||
      !Number.isInteger(t.gross_amount) ||
      callbacks.finish !== "https://example.invalid/renew"
    )
      throw Error("Invalid Snap request");
    orders.set(t.order_id, t.gross_amount);
    return Response.json(
      { redirect_url: "https://app.sandbox.midtrans.com/snap/v4/redirection/" + t.order_id },
      { status: 201 },
    );
  }
  if (url.origin !== "https://api.sandbox.midtrans.com") throw Error("External requests forbidden");
  const id = url.pathname.split("/")[2];
  const status = readFileSync(process.env.TEST_STATUS_FILE, "utf8");
  if (!orders.has(id) || status === "notfound") return Response.json({ status_code: "404" }, { status: 404 });
  return Response.json({
    order_id: id,
    transaction_id: "test-" + id,
    currency: "IDR",
    payment_type: "qris",
    merchant_id: status === "other" ? "different" : process.env.BILLING_MIDTRANS_MERCHANT_ID,
    gross_amount: (orders.get(id) + (status === "wrong" ? 1 : 0)).toFixed(2),
    transaction_status: status,
    status_code: status === "pending" ? "201" : "200",
    fraud_status: "accept",
  });
};
