// Local standalone test process only. Never contact a real gateway.
const { readFileSync } = require("node:fs");
if (!process.env.TEST_STATUS_FILE || process.env.HOSTNAME !== "127.0.0.1") throw Error("Local test only");
const original = global.fetch;
const orders = new Map();
global.fetch = async (input, opts = {}) => {
  const url = new URL(input.url ?? input);
  if (url.hostname === "127.0.0.1") return original(input, opts);
  if (
    url.href === "https://api.resend.com/emails" &&
    opts.headers.Authorization === "Bearer " + process.env.BILLING_RESEND_KEY
  ) {
    const msg = JSON.parse(opts.body);
    if (!msg.to[0].endsWith("@example.invalid") || !opts.headers["Idempotency-Key"])
      throw Error("Unexpected recipient");
    require("node:fs").appendFileSync(process.env.TEST_MAIL_FILE, JSON.stringify(msg) + "\n", {
      mode: 0o600,
    });
    // Message delivered, but the provider acknowledgement never reached the server.
    if (msg.to[0] === "mobile@example.invalid" && msg.subject === "Kode verifikasi LumaPOS")
      throw new Error("Lost acknowledgement");
    return Response.json({ id: "local" });
  }
  const auth = new Headers(opts.headers).get("authorization");
  if (auth !== "Basic " + Buffer.from(process.env.BILLING_MIDTRANS_SERVER_KEY + ":").toString("base64"))
    throw Error("Invalid authorization");
  if (url.href === "https://api.sandbox.midtrans.com/v2/charge") {
    const { transaction_details: t, payment_type, custom_expiry } = JSON.parse(opts.body);
    if (
      payment_type !== "qris" ||
      !t.order_id.startsWith("LP-") ||
      orders.has(t.order_id) ||
      custom_expiry.expiry_duration !== 15 ||
      !Number.isInteger(t.gross_amount)
    )
      throw Error("Invalid QRIS request");
    orders.set(t.order_id, t.gross_amount);
    const ref = "test-" + t.order_id;
    return Response.json(
      {
        order_id: t.order_id,
        transaction_id: ref,
        status_code: "201",
        currency: "IDR",
        merchant_id: process.env.BILLING_MIDTRANS_MERCHANT_ID,
        gross_amount: t.gross_amount.toFixed(2),
        transaction_status: "pending",
        payment_type: "qris",
        actions: [{ name: "generate-qr-code", url: url.origin + "/v2/qris/" + ref + "/qr-code" }],
      },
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
    payment_type: status === "nonqr" ? "bank_transfer" : "qris",
    merchant_id: status === "other" ? "different" : process.env.BILLING_MIDTRANS_MERCHANT_ID,
    gross_amount: (orders.get(id) + (status === "wrong" ? 1 : 0)).toFixed(2),
    transaction_status: status,
    status_code: status === "pending" ? "201" : "200",
    fraud_status: "accept",
  });
};
