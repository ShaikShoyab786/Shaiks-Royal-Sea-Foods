import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import jwt from "jsonwebtoken";
import { test } from "node:test";
import { createApp } from "../dist/app.mjs";

const requireFromDbPackage = createRequire(
  new URL("../../../lib/db/package.json", import.meta.url),
);
const { Pool } = requireFromDbPackage("pg");

const mediaId = "b19f112a-79cb-4f42-b07b-678c2c58b511";
const savedAudioUrl = `/api/storage/objects/uploads/${mediaId}`;
const cleanupMediaId = "a04bb3ac-71dc-4bce-99f7-c2c8eef731f0";
const cleanupMediaUrl = `/api/storage/objects/uploads/${cleanupMediaId}`;

test("admin media upload URLs, direct uploads, retrieval, and sound selection work end to end", async () => {
  assert.equal(process.env.NODE_ENV, "test", "run integration tests through the package script");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for media integration tests");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for media integration tests");

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const [previousSetting] = (await database.query(
    `SELECT label, audio_url, enabled, created_at, updated_at
     FROM notification_sound_settings WHERE role = 'admin' AND event = 'new_order'`,
  )).rows;
  const [previousCleanupContent] = (await database.query(
    "SELECT value FROM site_content WHERE key = 'cleanup_test_content'",
  )).rows;
  const [previousCleanupSound] = (await database.query(
    `SELECT label, audio_url, enabled, created_at, updated_at
     FROM notification_sound_settings WHERE role = 'customer' AND event = 'cart_added'`,
  )).rows;
  let cleanupProductId;
  let cleanupUserId;
  let cleanupTimeslotId;
  let cleanupOrderId;
  let uploadedBytes = null;
  let uploadedContentType = null;
  const deletedPaths = [];
  let apiServer;
  let directUploadServer;

  try {
    directUploadServer = createServer(async (request, response) => {
      if (request.method !== "PUT" || request.url !== `/direct-upload/${mediaId}`) {
        response.writeHead(404).end();
        return;
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      uploadedBytes = Buffer.concat(chunks);
      uploadedContentType = request.headers["content-type"];
      response.writeHead(200).end();
    });
    directUploadServer.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      directUploadServer.once("listening", resolve);
      directUploadServer.once("error", reject);
    });
    const uploadAddress = directUploadServer.address();
    assert.ok(uploadAddress && typeof uploadAddress === "object");
    const uploadURL = `http://127.0.0.1:${uploadAddress.port}/direct-upload/${mediaId}`;

    const storage = {
      async getObjectEntityUploadURL() {
        return uploadURL;
      },
      normalizeObjectEntityPath() {
        return `/objects/uploads/${mediaId}`;
      },
      async getObjectEntityFile(objectPath) {
        assert.equal(objectPath, `/objects/uploads/${mediaId}`);
        if (uploadedBytes === null) throw new Error("Object not found before upload");
        return {
          async getMetadata() {
            return [{ contentType: uploadedContentType, size: uploadedBytes.length }];
          },
          createReadStream() {
            return Readable.from([uploadedBytes]);
          },
        };
      },
      async deleteObjectEntityFile(objectPath) {
        deletedPaths.push(objectPath);
      },
    };

    const app = createApp(storage);
    apiServer = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      apiServer.once("listening", resolve);
      apiServer.once("error", reject);
    });
    const apiAddress = apiServer.address();
    assert.ok(apiAddress && typeof apiAddress === "object");
    const baseURL = `http://127.0.0.1:${apiAddress.port}`;

    const tokenFor = (role) => jwt.sign(
      { userId: 900001, role },
      process.env.SESSION_SECRET,
    );
    const request = (path, { role, method = "GET", body } = {}) => fetch(
      `${baseURL}/api${path}`,
      {
        method,
        headers: {
          ...(role ? { authorization: `Bearer ${tokenFor(role)}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );

    const uploadDetails = {
      name: "new-order-tone.mp3",
      size: 14,
      contentType: "audio/mpeg",
    };
    const unauthorized = await request("/storage/uploads/request-url", {
      method: "POST",
      body: uploadDetails,
    });
    assert.equal(unauthorized.status, 401);

    const customerAttempt = await request("/storage/uploads/request-url", {
      role: "customer",
      method: "POST",
      body: uploadDetails,
    });
    assert.equal(customerAttempt.status, 403);

    const invalidType = await request("/storage/uploads/request-url", {
      role: "admin",
      method: "POST",
      body: { ...uploadDetails, contentType: "text/plain" },
    });
    assert.equal(invalidType.status, 400);

    const urlResponse = await request("/storage/uploads/request-url", {
      role: "admin",
      method: "POST",
      body: uploadDetails,
    });
    const urlBody = await urlResponse.json();
    assert.equal(urlResponse.status, 200, JSON.stringify(urlBody));
    assert.deepEqual(urlBody, {
      uploadURL,
      objectPath: `/objects/uploads/${mediaId}`,
      metadata: uploadDetails,
    });

    const bytes = Buffer.from("ID3-upload-regression");
    const directUpload = await fetch(urlBody.uploadURL, {
      method: "PUT",
      headers: { "content-type": uploadDetails.contentType },
      body: bytes,
    });
    assert.equal(directUpload.status, 200);
    assert.deepEqual(uploadedBytes, bytes);
    assert.equal(uploadedContentType, uploadDetails.contentType);

    const retrieval = await request(`/storage/objects/uploads/${mediaId}`);
    assert.equal(retrieval.status, 200);
    assert.equal(retrieval.headers.get("content-type"), uploadDetails.contentType);
    assert.equal(retrieval.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.deepEqual(Buffer.from(await retrieval.arrayBuffer()), bytes);

    const soundResponse = await request("/notification-sounds/admin/new_order", {
      role: "admin",
      method: "PUT",
      body: { audioUrl: savedAudioUrl, enabled: true },
    });
    const soundBody = await soundResponse.json();
    assert.equal(soundResponse.status, 200, JSON.stringify(soundBody));
    assert.equal(soundBody.audioUrl, savedAudioUrl);

    const settingsResponse = await request("/notification-sounds", { role: "admin" });
    const settings = await settingsResponse.json();
    assert.equal(settingsResponse.status, 200);
    assert.equal(
      settings.find((setting) => setting.role === "admin" && setting.event === "new_order")?.audioUrl,
      savedAudioUrl,
      "the selected sound URL should remain saved after fetching the admin sound settings",
    );
    const disableSoundResponse = await request("/notification-sounds/admin/new_order", {
      role: "admin",
      method: "PUT",
      body: { enabled: false },
    });
    const disabledSound = await disableSoundResponse.json();
    assert.equal(disableSoundResponse.status, 200, JSON.stringify(disabledSound));
    assert.equal(disabledSound.enabled, false);
    assert.equal(disabledSound.audioUrl, savedAudioUrl, "disabling a sound should preserve its uploaded audio");

    const disabledSettingsResponse = await request("/notification-sounds", { role: "admin" });
    const disabledSettings = await disabledSettingsResponse.json();
    const reloadedDisabledSound = disabledSettings.find(
      (setting) => setting.role === "admin" && setting.event === "new_order",
    );
    assert.equal(reloadedDisabledSound?.enabled, false, "the disabled state should persist when settings are reloaded");
    assert.equal(reloadedDisabledSound?.audioUrl, savedAudioUrl);

    const enableSoundResponse = await request("/notification-sounds/admin/new_order", {
      role: "admin",
      method: "PUT",
      body: { enabled: true },
    });
    const enabledSound = await enableSoundResponse.json();
    assert.equal(enableSoundResponse.status, 200, JSON.stringify(enabledSound));
    assert.equal(enabledSound.enabled, true);
    assert.equal(enabledSound.audioUrl, savedAudioUrl, "re-enabling should restore the existing uploaded sound");
    deletedPaths.length = 0;

    const [product] = (await database.query(
      `INSERT INTO products (name, description, image_url, price_per_kg, weight_kg, archived_at)
       VALUES ('Cleanup test product', '', $1, 1, 1, NOW())
       RETURNING id`,
      [cleanupMediaUrl],
    )).rows;
    cleanupProductId = product.id;
    await database.query(
      `INSERT INTO notification_sound_settings (role, event, label, audio_url, enabled)
       VALUES ('customer', 'cart_added', 'Cleanup test sound', $1, TRUE)
       ON CONFLICT (role, event) DO UPDATE SET audio_url = EXCLUDED.audio_url`,
      [cleanupMediaUrl],
    );
    await database.query(
      `INSERT INTO site_content (key, value) VALUES ('cleanup_test_content', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ image: cleanupMediaUrl })],
    );
    const fixtureSuffix = randomUUID();
    const [user] = (await database.query(
      "INSERT INTO users (email, name) VALUES ($1, 'Media cleanup test') RETURNING id",
      [`media-cleanup-${fixtureSuffix}@test.invalid`],
    )).rows;
    cleanupUserId = user.id;
    const [timeslot] = (await database.query(
      `INSERT INTO timeslots (label, start_hour, end_hour)
       VALUES ($1, 8, 10) RETURNING id`,
      [`media-cleanup-${fixtureSuffix}`],
    )).rows;
    cleanupTimeslotId = timeslot.id;
    const [order] = (await database.query(
      `INSERT INTO orders
        (customer_id, timeslot_id, delivery_date, delivery_phone, delivery_address,
         latitude, longitude, subtotal, total, payment_method, notes)
       VALUES ($1, $2, '2099-01-01', '1234567890', 'Test address', 0, 0, 1, 1, 'cod', $3)
       RETURNING id`,
      [cleanupUserId, cleanupTimeslotId, cleanupMediaUrl],
    )).rows;
    cleanupOrderId = order.id;

    const clearPageImage = await request("/content/cleanup_test_content", {
      role: "admin",
      method: "PUT",
      body: { value: {} },
    });
    assert.equal(clearPageImage.status, 200);
    assert.deepEqual(deletedPaths, [], "archived product, sound, and historical order references must protect the object");

    const replaceProductImage = await request(`/products/${cleanupProductId}`, {
      role: "admin",
      method: "PATCH",
      body: { imageUrl: null },
    });
    assert.equal(replaceProductImage.status, 200);
    await database.query(
      "UPDATE site_content SET value = $1 WHERE key = 'cleanup_test_content'",
      [JSON.stringify({ image: cleanupMediaUrl })],
    );
    const clearSecondPageImage = await request("/content/cleanup_test_content", {
      role: "admin",
      method: "PUT",
      body: { value: {} },
    });
    assert.equal(clearSecondPageImage.status, 200);
    assert.deepEqual(deletedPaths, [], "saved notification sounds must protect the object");

    const replaceSound = await request("/notification-sounds/customer/cart_added", {
      role: "admin",
      method: "PUT",
      body: { audioUrl: savedAudioUrl, enabled: true },
    });
    assert.equal(replaceSound.status, 200);
    assert.deepEqual(deletedPaths, [], "historical order data must continue protecting the object");

    await database.query("UPDATE orders SET notes = NULL WHERE id = $1", [cleanupOrderId]);
    await database.query(
      "UPDATE site_content SET value = $1 WHERE key = 'cleanup_test_content'",
      [JSON.stringify({ image: cleanupMediaUrl })],
    );
    const clearLastPageImage = await request("/content/cleanup_test_content", {
      role: "admin",
      method: "PUT",
      body: { value: {} },
    });
    assert.equal(clearLastPageImage.status, 200);
    assert.deepEqual(
      deletedPaths,
      [`/objects/uploads/${cleanupMediaId}`],
      "the old object should be deleted after its last saved reference is replaced",
    );
  } finally {
    if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
    if (directUploadServer) await new Promise((resolve) => directUploadServer.close(resolve));
    if (cleanupProductId) {
      await database.query("DELETE FROM products WHERE id = $1", [cleanupProductId]);
    }
    if (cleanupOrderId) await database.query("DELETE FROM orders WHERE id = $1", [cleanupOrderId]);
    if (cleanupTimeslotId) await database.query("DELETE FROM timeslots WHERE id = $1", [cleanupTimeslotId]);
    if (cleanupUserId) await database.query("DELETE FROM users WHERE id = $1", [cleanupUserId]);
    if (previousCleanupContent) {
      await database.query(
        `INSERT INTO site_content (key, value) VALUES ('cleanup_test_content', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [previousCleanupContent.value],
      );
    } else {
      await database.query("DELETE FROM site_content WHERE key = 'cleanup_test_content'");
    }
    if (previousCleanupSound) {
      await database.query(
        `INSERT INTO notification_sound_settings
          (role, event, label, audio_url, enabled, created_at, updated_at)
         VALUES ('customer', 'cart_added', $1, $2, $3, $4, $5)
         ON CONFLICT (role, event) DO UPDATE SET
           label = EXCLUDED.label, audio_url = EXCLUDED.audio_url,
           enabled = EXCLUDED.enabled, created_at = EXCLUDED.created_at,
           updated_at = EXCLUDED.updated_at`,
        [
          previousCleanupSound.label,
          previousCleanupSound.audio_url,
          previousCleanupSound.enabled,
          previousCleanupSound.created_at,
          previousCleanupSound.updated_at,
        ],
      );
    } else {
      await database.query(
        "DELETE FROM notification_sound_settings WHERE role = 'customer' AND event = 'cart_added'",
      );
    }
    if (previousSetting) {
      await database.query(
        `INSERT INTO notification_sound_settings
          (role, event, label, audio_url, enabled, created_at, updated_at)
         VALUES ('admin', 'new_order', $1, $2, $3, $4, $5)
         ON CONFLICT (role, event) DO UPDATE SET
           label = EXCLUDED.label, audio_url = EXCLUDED.audio_url,
           enabled = EXCLUDED.enabled, created_at = EXCLUDED.created_at,
           updated_at = EXCLUDED.updated_at`,
        [
          previousSetting.label,
          previousSetting.audio_url,
          previousSetting.enabled,
          previousSetting.created_at,
          previousSetting.updated_at,
        ],
      );
    } else {
      await database.query(
        "DELETE FROM notification_sound_settings WHERE role = 'admin' AND event = 'new_order'",
      );
    }
    await database.end();
  }
});
