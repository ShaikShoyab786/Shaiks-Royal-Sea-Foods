import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import app from "../dist/app.mjs";

const requireFromDbPackage = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Pool } = requireFromDbPackage("pg");

test("mark-all-read updates only unread notifications owned by the authenticated portal user", async () => {
  assert.equal(process.env.NODE_ENV, "test", "run integration tests through the package script");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for database integration tests");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for integration tests");

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const fixture = randomUUID();
  const userIds = {};
  let server;

  try {
    for (const role of ["admin", "executive"]) {
      const inserted = await database.query(
        `INSERT INTO users (email, name, role)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [`notifications-${role}-${fixture}@example.invalid`, `Notification ${role}`, role],
      );
      userIds[role] = inserted.rows[0].id;
    }

    await database.query(
      `INSERT INTO notifications (user_id, type, title, body, url, data, read_at)
       VALUES
         ($1, 'test', 'Unread one', 'Test notification', '/admin', '{}'::jsonb, NULL),
         ($1, 'test', 'Unread two', 'Test notification', '/admin', '{}'::jsonb, NULL),
         ($1, 'test', 'Already read', 'Test notification', '/admin', '{}'::jsonb, NOW()),
         ($2, 'test', 'Executive unread', 'Test notification', '/executive', '{}'::jsonb, NULL)`,
      [userIds.admin, userIds.executive],
    );
    await database.query(
      `INSERT INTO notifications (user_id, type, title, body, url, data, read_at)
       SELECT $1, 'test', 'Additional unread ' || n, 'Test notification', '/admin', '{}'::jsonb, NULL
       FROM generate_series(1, 51) AS n`,
      [userIds.admin],
    );

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");

    const tokens = Object.fromEntries(Object.entries(userIds).map(([role, userId]) => [
      role,
      jwt.sign({ userId, role }, process.env.SESSION_SECRET),
    ]));

    async function request(role, method, path) {
      const response = await fetch(`http://127.0.0.1:${serverAddress.port}/api${path}`, {
        method,
        headers: role ? { authorization: `Bearer ${tokens[role]}` } : {},
      });
      const text = await response.text();
      let body;
      try { body = text ? JSON.parse(text) : undefined; }
      catch { body = { error: text }; }
      return { status: response.status, body };
    }

    const unauthenticated = await request(null, "PATCH", "/notifications/read-all");
    assert.equal(unauthenticated.status, 401);

    const adminListBefore = await request("admin", "GET", "/notifications/me");
    assert.equal(adminListBefore.status, 200, JSON.stringify(adminListBefore.body));
    assert.equal(adminListBefore.body.notifications.length, 50, "the recent notifications list remains capped");
    assert.equal(adminListBefore.body.unreadCount, 53, "the unread count includes records older than the visible list");

    const adminResult = await request("admin", "PATCH", "/notifications/read-all");
    assert.equal(adminResult.status, 200, JSON.stringify(adminResult.body));
    assert.equal(adminResult.body.updatedCount, 53);

    const adminUnread = await database.query(
      "SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL",
      [userIds.admin],
    );
    const executiveUnreadBefore = await database.query(
      "SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL",
      [userIds.executive],
    );
    assert.equal(adminUnread.rows[0].count, 0);
    assert.equal(executiveUnreadBefore.rows[0].count, 1, "admin action must not update executive notifications");

    const adminListAfterRefresh = await request("admin", "GET", "/notifications/me");
    assert.equal(adminListAfterRefresh.body.unreadCount, 0, "admin read status persists when notifications are fetched again");
    assert.equal(adminListAfterRefresh.body.notifications.length, 50);
    assert.ok(adminListAfterRefresh.body.notifications.every((item) => item.readAt));

    const repeatedAdminResult = await request("admin", "PATCH", "/notifications/read-all");
    assert.equal(repeatedAdminResult.body.updatedCount, 0, "repeating the action does not count already-read notifications");

    const executiveResult = await request("executive", "PATCH", "/notifications/read-all");
    assert.equal(executiveResult.status, 200, JSON.stringify(executiveResult.body));
    assert.equal(executiveResult.body.updatedCount, 1);

    const executiveListAfterRefresh = await request("executive", "GET", "/notifications/me");
    assert.equal(executiveListAfterRefresh.body.unreadCount, 0);
    assert.ok(executiveListAfterRefresh.body.notifications.every((item) => item.readAt));

    const executiveUnreadAfter = await database.query(
      "SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL",
      [userIds.executive],
    );
    const adminReadAfter = await database.query(
      "SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read_at IS NOT NULL",
      [userIds.admin],
    );
    assert.equal(executiveUnreadAfter.rows[0].count, 0);
    assert.equal(adminReadAfter.rows[0].count, 54, "executive action must not alter admin notifications");
  } finally {
    if (server) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
    if (Object.keys(userIds).length) {
      await database.query(
        "DELETE FROM notifications WHERE user_id = ANY($1::int[])",
        [Object.values(userIds)],
      );
      await database.query("DELETE FROM users WHERE id = ANY($1::int[])", [Object.values(userIds)]);
    }
    await database.end();
  }
});
