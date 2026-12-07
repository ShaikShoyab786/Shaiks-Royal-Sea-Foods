import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  createRazorpayOrder,
  fetchRazorpayOrderPayments,
  RazorpayError,
  refundRazorpayPayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "../src/lib/razorpay.ts";

function withEnv(t, key, value) {
  const prev = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  });
}

test("createRazorpayOrder posts amount in paise with Basic auth and validates minimum", async (t) => {
  withEnv(t, "RAZORPAY_KEY_ID", "rzp_test_sample_key");
  withEnv(t, "RAZORPAY_KEY_SECRET", "sample_secret_123");

  await assert.rejects(
    createRazorpayOrder({ amountPaise: 99, receipt: "r1" }),
    (err) => err instanceof RazorpayError && err.statusCode === 400,
  );

  let capturedUrl = "";
  let capturedInit = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(
      JSON.stringify({
        id: "order_test123",
        amount: 50000,
        currency: "INR",
        receipt: "r_500",
        status: "created",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const created = await createRazorpayOrder(
    { amountPaise: 50000, receipt: "r_500", notes: { customerId: "7" } },
    mockFetch,
  );

  assert.equal(capturedUrl, "https://api.razorpay.com/v1/orders");
  assert.equal(capturedInit.method, "POST");
  assert.equal(
    capturedInit.headers.Authorization,
    `Basic ${Buffer.from("rzp_test_sample_key:sample_secret_123").toString("base64")}`,
  );
  assert.deepEqual(JSON.parse(capturedInit.body), {
    amount: 50000,
    currency: "INR",
    receipt: "r_500",
    notes: { customerId: "7" },
  });
  assert.equal(created.id, "order_test123");
});

test("verifyRazorpayPaymentSignature and webhook signatures enforce strict HMAC-SHA256", () => {
  const secret = "test_secret_abc";
  const orderId = "order_ABC123";
  const paymentId = "pay_XYZ789";
  const validSignature = createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  assert.equal(
    verifyRazorpayPaymentSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: validSignature,
      keySecret: secret,
    }),
    true,
  );
  assert.equal(
    verifyRazorpayPaymentSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: "pay_TAMPERED",
      razorpaySignature: validSignature,
      keySecret: secret,
    }),
    false,
  );

  const rawBody = Buffer.from(JSON.stringify({ event: "payment.captured" }), "utf8");
  const webhookSig = createHmac("sha256", "whsec_123").update(rawBody).digest("hex");
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody,
      signature: webhookSig,
      webhookSecret: "whsec_123",
    }),
    true,
  );
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody,
      signature: "0".repeat(64),
      webhookSecret: "whsec_123",
    }),
    false,
  );
});

test("refundRazorpayPayment calls Razorpay refunds API cleanly", async (t) => {
  withEnv(t, "RAZORPAY_KEY_ID", "rzp_test_sample_key");
  withEnv(t, "RAZORPAY_KEY_SECRET", "sample_secret_123");

  let capturedUrl = "";
  const mockFetch = async (url) => {
    capturedUrl = url;
    return new Response(
      JSON.stringify({ id: "rfnd_123", status: "processed", amount: 50000 }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const refund = await refundRazorpayPayment(
    { paymentId: "pay_XYZ789", amountPaise: 50000 },
    mockFetch,
  );
  assert.equal(capturedUrl, "https://api.razorpay.com/v1/payments/pay_XYZ789/refund");
  assert.equal(refund.id, "rfnd_123");
  assert.equal(refund.status, "processed");
});

test("fetchRazorpayOrderPayments queries captured payments for reconciliation", async (t) => {
  withEnv(t, "RAZORPAY_KEY_ID", "rzp_test_sample_key");
  withEnv(t, "RAZORPAY_KEY_SECRET", "sample_secret_123");

  let capturedUrl = "";
  const mockFetch = async (url) => {
    capturedUrl = url;
    return new Response(
      JSON.stringify({
        items: [
          { id: "pay_failed_1", status: "failed", amount: 200, method: "upi" },
          { id: "pay_ok_2", status: "captured", amount: 200, method: "upi" },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const payments = await fetchRazorpayOrderPayments("order_test123", mockFetch);
  assert.equal(capturedUrl, "https://api.razorpay.com/v1/orders/order_test123/payments");
  assert.equal(payments.length, 2);
  assert.equal(payments.find((p) => p.status === "captured")?.id, "pay_ok_2");
});
