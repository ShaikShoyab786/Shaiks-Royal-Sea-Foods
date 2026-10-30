import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EmailDeliveryError,
  resolveOtpEmailProvider,
  sendDeliveryOtpEmail,
  sendOtpEmail,
} from "../src/lib/emailOtp.ts";

const environmentKeys = [
  "NODE_ENV",
  "REPLIT_DEPLOYMENT",
  "OTP_EMAIL_PROVIDER",
  "OTP_FROM_EMAIL",
  "RESEND_FROM_EMAIL",
];

async function withEnvironment(values, callback) {
  const original = new Map(environmentKeys.map((key) => [key, process.env[key]]));
  for (const key of environmentKeys) {
    if (Object.hasOwn(values, key)) {
      if (values[key] === undefined) delete process.env[key];
      else process.env[key] = values[key];
    } else {
      delete process.env[key];
    }
  }

  try {
    await callback();
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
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

test("email provider selection is environment-configurable and defaults safely to SendGrid", async (t) => {
  await t.test("defaults to SendGrid for missing and invalid provider values", async () => {
    await withEnvironment({}, async () => {
      assert.equal(resolveOtpEmailProvider(), "sendgrid");
    });
    await withEnvironment({ OTP_EMAIL_PROVIDER: "not-a-provider" }, async () => {
      assert.equal(resolveOtpEmailProvider(), "sendgrid");
    });
  });

  await t.test("published production can explicitly select Resend", async () => {
    await withEnvironment({
      NODE_ENV: "production",
      REPLIT_DEPLOYMENT: "1",
      OTP_EMAIL_PROVIDER: "resend",
      OTP_FROM_EMAIL: "production-sender@example.com",
      RESEND_FROM_EMAIL: "preview-sender@example.com",
    }, async () => {
      assert.equal(resolveOtpEmailProvider(), "resend");
      const fake = createFakeConnector();
      await sendOtpEmail("customer@example.com", "123456", fake.connector);
      assert.deepEqual(fake.calls.map(({ name, path }) => ({ name, path })), [
        { name: "resend", path: "/emails" },
      ]);
      const body = JSON.parse(fake.calls[0].init.body);
      assert.equal(body.from, "Shaik's Royal Sea Foods <preview-sender@example.com>");
    });
  });

  await t.test("published production defaults to SendGrid when the provider is missing or invalid", async () => {
    for (const providerValue of [undefined, "not-a-provider"]) {
      await withEnvironment({
        NODE_ENV: "production",
        REPLIT_DEPLOYMENT: "1",
        OTP_EMAIL_PROVIDER: providerValue,
        OTP_FROM_EMAIL: "production-sender@example.com",
        RESEND_FROM_EMAIL: "resend-sender@example.com",
      }, async () => {
        assert.equal(resolveOtpEmailProvider(), "sendgrid");
        const fake = createFakeConnector();
        await sendOtpEmail("customer@example.com", "123456", fake.connector);
        assert.deepEqual(fake.calls.map(({ name, path }) => ({ name, path })), [
          { name: "sendgrid", path: "/v3/mail/send" },
        ]);
      });
    }
  });

  await t.test("uses Resend's API payload in Preview when explicitly selected", async () => {
    await withEnvironment({
      NODE_ENV: "development",
      OTP_EMAIL_PROVIDER: "resend",
      RESEND_FROM_EMAIL: "no-reply@mail.shaiksroyalseafoods.shop",
      OTP_FROM_EMAIL: "sendgrid-sender@example.com",
    }, async () => {
      assert.equal(resolveOtpEmailProvider(), "resend");
      const fake = createFakeConnector();
      await sendOtpEmail("customer@example.com", "654321", fake.connector);
      assert.equal(fake.calls.length, 1);
      assert.equal(fake.calls[0].name, "resend");
      assert.equal(fake.calls[0].path, "/emails");
      const body = JSON.parse(fake.calls[0].init.body);
      assert.equal(body.from, "Shaik's Royal Sea Foods <no-reply@mail.shaiksroyalseafoods.shop>");
      assert.equal(body.to, "customer@example.com");
      assert.equal(body.subject, "Your Shaik's Royal Sea Foods login code");
      assert.match(body.text, /654321/);
      assert.match(body.html, /654321/);
    });
  });

  await t.test("keeps the existing SendGrid sender and request format", async () => {
    await withEnvironment({
      NODE_ENV: "development",
      OTP_EMAIL_PROVIDER: "sendgrid",
      OTP_FROM_EMAIL: "sendgrid-sender@example.com",
      RESEND_FROM_EMAIL: "resend-sender@example.com",
    }, async () => {
      const fake = createFakeConnector();
      await sendOtpEmail("executive@example.com", "111222", fake.connector);
      assert.equal(fake.calls.length, 1);
      assert.equal(fake.calls[0].name, "sendgrid");
      assert.equal(fake.calls[0].path, "/v3/mail/send");
      const body = JSON.parse(fake.calls[0].init.body);
      assert.equal(body.from.email, "sendgrid-sender@example.com");
      assert.equal(body.from.name, "Shaik's Royal Sea Foods");
      assert.equal(body.personalizations[0].to[0].email, "executive@example.com");
    });
  });

  await t.test("does not fall back to SendGrid when Resend configuration or sending fails", async () => {
    await withEnvironment({
      NODE_ENV: "development",
      OTP_EMAIL_PROVIDER: "resend",
      RESEND_FROM_EMAIL: undefined,
      OTP_FROM_EMAIL: "sendgrid-sender@example.com",
    }, async () => {
      const fake = createFakeConnector();
      await assert.rejects(
        sendOtpEmail("customer@example.com", "123456", fake.connector),
        (error) => error instanceof EmailDeliveryError && /RESEND_FROM_EMAIL/.test(error.message),
      );
      assert.equal(fake.calls.length, 0);
    });

    await withEnvironment({
      NODE_ENV: "development",
      OTP_EMAIL_PROVIDER: "resend",
      RESEND_FROM_EMAIL: "no-reply@mail.shaiksroyalseafoods.shop",
      OTP_FROM_EMAIL: "sendgrid-sender@example.com",
    }, async () => {
      const fake = createFakeConnector([new Response("provider error", { status: 403 })]);
      await assert.rejects(
        sendOtpEmail("customer@example.com", "123456", fake.connector),
        (error) => error instanceof EmailDeliveryError && /Resend returned status 403/.test(error.message),
      );
      assert.deepEqual(fake.calls.map(({ name }) => name), ["resend"]);
    });

    await withEnvironment({
      NODE_ENV: "development",
      OTP_EMAIL_PROVIDER: "resend",
      RESEND_FROM_EMAIL: "no-reply@mail.shaiksroyalseafoods.shop",
    }, async () => {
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
      assert.deepEqual(calls.map(({ name }) => name), ["resend"]);
    });
  });

  await t.test("routes the delivery OTP helper through the selected provider", async () => {
    await withEnvironment({
      NODE_ENV: "development",
      OTP_EMAIL_PROVIDER: "resend",
      RESEND_FROM_EMAIL: "no-reply@mail.shaiksroyalseafoods.shop",
    }, async () => {
      const fake = createFakeConnector();
      await sendDeliveryOtpEmail("customer@example.com", "998877", 42, fake.connector);
      assert.equal(fake.calls[0].name, "resend");
      const body = JSON.parse(fake.calls[0].init.body);
      assert.equal(body.subject, "Delivery confirmation code for order #42");
      assert.match(body.text, /order #42/);
      assert.match(body.html, /998877/);
    });
  });
});
