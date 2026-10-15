import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import app from "../dist/app.mjs";

const requireFromDbPackage = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Pool } = requireFromDbPackage("pg");

test("a wrong-portal attempt does not consume the OTP and the correct portal can sign in", async () => {
  assert.equal(process.env.NODE_ENV, "test", "run integration tests through the package script");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for database integration tests");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for OTP integration tests");

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const email = `otp-portal-${crypto.randomUUID()}@example.invalid`;
  const otp = "123456";
  const otpHash = createHmac("sha256", process.env.SESSION_SECRET)
    .update(`${email}:${otp}`)
    .digest("hex");
  let userId;
  let server;

  try {
    const userResult = await database.query(
      `INSERT INTO users (email, name, role)
       VALUES ($1, 'OTP Portal Test', 'executive')
       RETURNING id`,
      [email],
    );
    userId = userResult.rows[0].id;

    await database.query(
      `INSERT INTO otps (email, purpose, code, used, attempts, expires_at)
       VALUES ($1, 'customer', $2, false, 0, now() + interval '10 minutes')`,
      [email, otpHash],
    );

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const address = server.address();
    assert.ok(address && typeof address === "object");
    const verifyOtp = (portal) => fetch(`http://127.0.0.1:${address.port}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, otp, portal }),
    });

    const wrongPortalResponse = await verifyOtp("customer");
    const wrongPortalBody = await wrongPortalResponse.json();
    assert.equal(wrongPortalResponse.status, 403);
    assert.match(wrongPortalBody.error, /Field Executive Portal/);

    const otpAfterWrongPortal = await database.query(
      "SELECT used, attempts FROM otps WHERE email = $1 AND purpose = 'customer'",
      [email],
    );
    assert.deepEqual(otpAfterWrongPortal.rows[0], { used: false, attempts: 0 });

    const retryResponse = await verifyOtp("customer");
    assert.equal(retryResponse.status, 403, "retry should still explain the portal mismatch, not say expired");

    await database.query(
      `INSERT INTO otps (email, purpose, code, used, attempts, expires_at)
       VALUES ($1, 'executive', $2, false, 0, now() + interval '10 minutes')`,
      [email, otpHash],
    );
    const correctPortalResponse = await verifyOtp("executive");
    const correctPortalBody = await correctPortalResponse.json();
    assert.equal(correctPortalResponse.status, 200, JSON.stringify(correctPortalBody));
    assert.equal(correctPortalBody.user.role, "executive");
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await database.query("DELETE FROM otps WHERE email = $1", [email]);
    if (userId) await database.query("DELETE FROM users WHERE id = $1", [userId]);
    await database.end();
  }
});
