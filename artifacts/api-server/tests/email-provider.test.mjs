import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EmailDeliveryError,
  sendDeliveryOtpEmail,
  sendOtpEmail,
} from "../src/lib/emailOtp.ts";

async function withSender(value, callback) {
  const original = process.env.RESEND_FROM_EMAIL;
  if (value === undefined) delete process.env.RESEND_FROM_EMAIL;
  else process.env.RESEND_FROM_EMAIL = value;

  try {
    await callback();
  } finally {
    if (original === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = original;
  }
}

function createFakeConnector(responses = []) {
  const calls = [];
  return {
    calls,
    connector: {
      async proxy(name, path, init) {
        calls.push({ name, path, init });
        return responses.shift() ?? new Response(null, { status: 202 });
      },
    },
  };
}

test("Resend sends login OTPs for customers and executives with the existing template", async () => {
  await withSender("no-reply@mail.shaiksroyalseafoods.shop", async () => {
    const fake = createFakeConnector();
    await sendOtpEmail("customer@example.com", "654321", fake.connector);
    await sendOtpEmail("executive@example.com", "112233", fake.connector);

    assert.deepEqual(fake.calls.map(({ name, path }) => ({ name, path })), [
      { name: "resend", path: "/emails" },
      { name: "resend", path: "/emails" },
    ]);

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
  });
});

test("Resend keeps the existing delivery OTP template and order details", async () => {
  await withSender("no-reply@mail.shaiksroyalseafoods.shop", async () => {
    const fake = createFakeConnector();
    await sendDeliveryOtpEmail("customer@example.com", "998877", 42, fake.connector);

    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0].name, "resend");
    assert.equal(fake.calls[0].path, "/emails");
    const message = JSON.parse(fake.calls[0].init.body);
    assert.equal(message.to, "customer@example.com");
    assert.equal(message.subject, "Delivery confirmation code for order #42");
    assert.match(message.text, /998877/);
    assert.match(message.text, /order #42/);
    assert.match(message.html, /998877/);
  });
});

test("Resend requires its configured sender and reports sending failures", async () => {
  await withSender(undefined, async () => {
    const fake = createFakeConnector();
    await assert.rejects(
      sendOtpEmail("customer@example.com", "123456", fake.connector),
      (error) => error instanceof EmailDeliveryError && /RESEND_FROM_EMAIL/.test(error.message),
    );
    assert.equal(fake.calls.length, 0);
  });

  await withSender("no-reply@mail.shaiksroyalseafoods.shop", async () => {
    const fake = createFakeConnector([new Response("provider error", { status: 403 })]);
    await assert.rejects(
      sendOtpEmail("customer@example.com", "123456", fake.connector),
      (error) => error instanceof EmailDeliveryError && /Resend returned status 403/.test(error.message),
    );
    assert.deepEqual(fake.calls.map(({ name }) => name), ["resend"]);
  });

  await withSender("no-reply@mail.shaiksroyalseafoods.shop", async () => {
    const calls = [];
    const connector = {
      async proxy(name, path) {
        calls.push({ name, path });
        throw new Error("network failure");
      },
    };
    await assert.rejects(
      sendOtpEmail("customer@example.com", "123456", connector),
      (error) => error instanceof EmailDeliveryError && /Resend email service/.test(error.message),
    );
    assert.deepEqual(calls, [{ name: "resend", path: "/emails" }]);
  });
});
