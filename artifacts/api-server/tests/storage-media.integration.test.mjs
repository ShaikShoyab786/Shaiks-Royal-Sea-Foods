import assert from "node:assert/strict";
import { createRequire } from "node:module";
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

test("admin media upload URLs, direct uploads, retrieval, and sound selection work end to end", async () => {
  assert.equal(process.env.NODE_ENV, "test", "run integration tests through the package script");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for media integration tests");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for media integration tests");

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const [previousSetting] = (await database.query(
    `SELECT label, audio_url, enabled, created_at, updated_at
     FROM notification_sound_settings WHERE role = 'admin' AND event = 'new_order'`,
  )).rows;
  let uploadedBytes = null;
  let uploadedContentType = null;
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
  } finally {
    if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
    if (directUploadServer) await new Promise((resolve) => directUploadServer.close(resolve));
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
