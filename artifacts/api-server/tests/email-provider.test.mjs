import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EmailDeliveryError,
  sendDeliveryOtpEmail,
  sendOtpEmail,
} from "../src/lib/emailOtp.ts";

async function withResendEnv(values, callback) {
  const originalKey = process.env.RESEND_API_KEY;
  const originalSender = process.env.RESEND_FROM_EMAIL;

  if (values.apiKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = values.apiKey;

  if (values.sender === undefined) delete process.env.RESEND_FROM_EMAIL;
  else process.env.RESEND_FROM_EMAIL = values.sender;

  try {
    await callback();
  } finally {
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;

    if (originalSender === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = originalSender;
  }
}

function createFakeFetch(responses = []) {
  const calls = [];
  return {
    calls,
    async fetchImpl(url, init) {
      calls.push({ url, init });
      return responses.shift() ?? new Response(JSON.stringify({ id: "email_123" }), { status: 200 });
    },
  };
}

test("Resend sends login OTPs for customers and executives directly via Resend REST API", async () => {
  await withResendEnv(
    { apiKey: "re_test_key", sender: "no-reply@mail.shaiksroyalseafoods.shop" },
    async () => {
      const fake = createFakeFetch();
      await sendOtpEmail("customer@example.com", "654321", fake.fetchImpl);
      await sendOtpEmail("executive@example.com", "112233", fake.fetchImpl);

      assert.deepEqual(
        fake.calls.map(({ url }) => url),
        ["https://api.resend.com/emails", "https://api.resend.com/emails"],
      );
      assert.equal(fake.calls[0].init.headers.authorization, "Bearer re_test_key");

      const customerMessage = JSON.parse(fake.calls[0].init.body);
      assert.equal(
        customerMessage.from,
        "Shaik's Royal Sea Foods <no-reply@mail.shaiksroyalseafoods.shop>",
      );
      assert.equal(customerMessage.to, "customer@example.com");
      assert.equal(customerMessage.subject, "Your Shaik's Royal Sea Foods login code");
      assert.match(customerMessage.text, /654321/);
      assert.match(customerMessage.text, /expires in 10 minutes/);
      assert.match(customerMessage.html, /654321/);

      const executiveMessage = JSON.parse(fake.calls[1].init.body);
      assert.equal(executiveMessage.to, "executive@example.com");
      assert.match(executiveMessage.text, /112233/);
    },
  );
});

test("Resend keeps the existing delivery OTP template and order details", async () => {
  await withResendEnv(
    { apiKey: "re_test_key", sender: "no-reply@mail.shaiksroyalseafoods.shop" },
    async () => {
      const fake = createFakeFetch();
      await sendDeliveryOtpEmail("customer@example.com", "998877", 42, fake.fetchImpl);

      assert.equal(fake.calls.length, 1);
      assert.equal(fake.calls[0].url, "https://api.resend.com/emails");
      const message = JSON.parse(fake.calls[0].init.body);
      assert.equal(message.to, "customer@example.com");
      assert.equal(message.subject, "Delivery confirmation code for order #42");
      assert.match(message.text, /998877/);
      assert.match(message.text, /order #42/);
      assert.match(message.html, /998877/);
    },
  );
});

test("Resend requires API key + configured sender and reports sending failures", async () => {
  await withResendEnv(
    { apiKey: undefined, sender: "no-reply@mail.shaiksroyalseafoods.shop" },
    async () => {
      const fake = createFakeFetch();
      await assert.rejects(
        sendOtpEmail("customer@example.com", "123456", fake.fetchImpl),
        (error) => error instanceof EmailDeliveryError && /RESEND_API_KEY/.test(error.message),
      );
      assert.equal(fake.calls.length, 0);
    },
  );

  await withResendEnv(
    { apiKey: "re_test_key", sender: undefined },
    async () => {
      const fake = createFakeFetch();
      await assert.rejects(
        sendOtpEmail("customer@example.com", "123456", fake.fetchImpl),
        (error) => error instanceof EmailDeliveryError && /RESEND_FROM_EMAIL/.test(error.message),
      );
      assert.equal(fake.calls.length, 0);
    },
  );

  await withResendEnv(
    { apiKey: "re_test_key", sender: "no-reply@mail.shaiksroyalseafoods.shop" },
    async () => {
      const fake = createFakeFetch([new Response("provider error", { status: 403 })]);
      await assert.rejects(
        sendOtpEmail("customer@example.com", "123456", fake.fetchImpl),
        (error) => error instanceof EmailDeliveryError && /Resend returned status 403/.test(error.message),
      );
      assert.equal(fake.calls.length, 1);
    },
  );

  await withResendEnv(
    { apiKey: "re_test_key", sender: "no-reply@mail.shaiksroyalseafoods.shop" },
    async () => {
      const calls = [];
      const fetchImpl = async (url) => {
        calls.push(url);
        throw new Error("network failure");
      };
      await assert.rejects(
        sendOtpEmail("customer@example.com", "123456", fetchImpl),
        (error) => error instanceof EmailDeliveryError && /Resend email service/.test(error.message),
      );
      assert.deepEqual(calls, ["https://api.resend.com/emails"]);
    },
  );
});
