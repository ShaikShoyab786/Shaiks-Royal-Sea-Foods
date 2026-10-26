import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import app from "../dist/app.mjs";

const requireFromDbPackage = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Pool } = requireFromDbPackage("pg");

test("saved addresses enforce ownership and primary rules; checkout rejects stale pins and preserves order snapshots", async () => {
  assert.equal(process.env.NODE_ENV, "test", "run integration tests through the package script");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for database integration tests");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for integration tests");

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const fixture = randomUUID();
  const userIds = {};
  let productId;
  let timeslotId;
  let orderId;
  let server;

  try {
    for (const [key, role] of [["customer", "customer"], ["otherCustomer", "customer"], ["executive", "executive"]]) {
      const inserted = await database.query(
        `INSERT INTO users
          (email, name, first_name, last_name, phone, default_address, default_latitude, default_longitude, role)
         VALUES ($1, $2, 'Original', 'Customer', $3, 'Legacy profile address, Vijayawada', 16.51, 80.62, $4)
         RETURNING id`,
        [`saved-address-${key}-${fixture}@example.invalid`, `Saved ${key}`, key === "customer" ? "919876541234" : null, role],
      );
      userIds[key] = inserted.rows[0].id;
    }
    const product = await database.query(
      `INSERT INTO products (name, description, price_per_kg, weight_kg, pack_options, in_stock, category)
       VALUES ($1, 'Temporary integration-test product', 450, 1,
         '[{"id":"test-pack","label":"1 kg","weightGrams":1000,"price":450}]'::jsonb,
         true, 'seafood')
       RETURNING id`,
      [`Saved address test product ${fixture}`],
    );
    productId = product.rows[0].id;
    const timeslot = await database.query(
      `INSERT INTO timeslots (label, start_hour, end_hour, is_active, max_orders)
       VALUES ($1, 7, 11, true, 10) RETURNING id`,
      [`Saved address test slot ${fixture}`],
    );
    timeslotId = timeslot.rows[0].id;

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const tokens = Object.fromEntries(Object.entries(userIds).map(([key, userId]) => [
      key,
      jwt.sign(
        { userId, role: key === "executive" ? "executive" : "customer" },
        process.env.SESSION_SECRET,
      ),
    ]));

    async function request(userKey, method, path, body) {
      const response = await fetch(`http://127.0.0.1:${serverAddress.port}/api${path}`, {
        method,
        headers: {
          authorization: `Bearer ${tokens[userKey]}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let parsed;
      try { parsed = text ? JSON.parse(text) : undefined; }
      catch { parsed = { error: text }; }
      return { status: response.status, body: parsed };
    }

    const accountOnlyUpdate = await request("customer", "PATCH", "/auth/me", {
      firstName: "Updated",
      lastName: "Customer",
      phone: "919876541234",
    });
    assert.equal(accountOnlyUpdate.status, 200, JSON.stringify(accountOnlyUpdate.body));
    const legacyAddressList = await request("customer", "GET", "/addresses");
    assert.equal(legacyAddressList.body.length, 1);
    assert.equal(legacyAddressList.body[0].latitude, null);
    assert.equal(legacyAddressList.body[0].longitude, null, "editing profile details must not revive old profile coordinates");
    assert.equal((await request("customer", "DELETE", `/addresses/${legacyAddressList.body[0].id}`)).status, 204);

    const requestedAddressA = {
      label: "Home",
      address: "22 Lake View Road, Vijayawada",
      latitude: 16.5193,
      longitude: 80.6212,
      isPrimary: true,
    };
    const createdA = await request("customer", "POST", "/addresses", requestedAddressA);
    assert.equal(createdA.status, 201, JSON.stringify(createdA.body));
    assert.equal(createdA.body.isPrimary, true);
    const addressA = {
      ...requestedAddressA,
      latitude: createdA.body.latitude,
      longitude: createdA.body.longitude,
    };
    const addressAId = createdA.body.id;
    const addressAVersion = createdA.body.version;

    const createdB = await request("customer", "POST", "/addresses", {
      label: "Office",
      address: "14 Kanuru Main Road, Vijayawada",
      latitude: 16.514,
      longitude: 80.651,
      isPrimary: false,
    });
    assert.equal(createdB.status, 201, JSON.stringify(createdB.body));
    assert.equal(createdB.body.isPrimary, false);
    const addressBId = createdB.body.id;

    assert.deepEqual((await request("otherCustomer", "GET", "/addresses")).body, []);
    assert.equal((await request("executive", "GET", "/addresses")).status, 403);
    assert.equal(
      (await request("otherCustomer", "PATCH", `/addresses/${addressAId}`, addressA)).status,
      404,
      "a customer cannot modify another customer's address",
    );

    const madeBPrimary = await request("customer", "POST", `/addresses/${addressBId}/primary`);
    assert.equal(madeBPrimary.status, 200, JSON.stringify(madeBPrimary.body));
    const afterPromotion = await request("customer", "GET", "/addresses");
    assert.equal(afterPromotion.body.filter((address) => address.isPrimary).length, 1);
    assert.equal(afterPromotion.body.find((address) => address.id === addressBId).isPrimary, true);

    const originalProfile = await database.query(
      "SELECT name, first_name, last_name, phone FROM users WHERE id = $1",
      [userIds.customer],
    );
    const profileFieldsBeforeOrder = originalProfile.rows[0];

    const submissionKey = randomUUID();
    const orderBody = {
      timeslotId,
      deliveryDate: "2030-01-15",
      mobileNumber: "9876543210",
      deliveryAddress: addressA.address,
      latitude: addressA.latitude,
      longitude: addressA.longitude,
      savedAddressId: addressAId,
      savedAddressVersion: addressAVersion,
      recipientType: "other",
      recipientName: "Doorstep Recipient",
      submissionKey,
      paymentMethod: "cod",
      items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
    };
    const placed = await request("customer", "POST", "/orders", orderBody);
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    orderId = placed.body.id;
    assert.equal(placed.body.recipientName, "Doorstep Recipient");

    const repeated = await request("customer", "POST", "/orders", orderBody);
    assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
    assert.equal(repeated.body.id, orderId);

    const changedA = await request("customer", "PATCH", `/addresses/${addressAId}`, {
      label: "Home",
      address: "55 New Lake View Road, Vijayawada",
      latitude: 16.525,
      longitude: 80.635,
      isPrimary: false,
    });
    assert.equal(changedA.status, 200, JSON.stringify(changedA.body));
    assert.equal(changedA.body.version, addressAVersion + 1, "editing the address and pin must invalidate its prior snapshot");

    const replayAfterAddressChange = await request("customer", "POST", "/orders", orderBody);
    assert.equal(replayAfterAddressChange.status, 200, JSON.stringify(replayAfterAddressChange.body));
    assert.equal(replayAfterAddressChange.body.id, orderId, "an idempotent retry should return the order even if the address book changes afterward");

    const staleOrder = await request("customer", "POST", "/orders", {
      ...orderBody,
      submissionKey: randomUUID(),
    });
    assert.equal(staleOrder.status, 409, JSON.stringify(staleOrder.body));

    const snapshots = await database.query(
      "SELECT delivery_address, latitude, longitude, recipient_name FROM orders WHERE id = $1",
      [orderId],
    );
    assert.deepEqual(snapshots.rows[0], {
      delivery_address: addressA.address,
      latitude: addressA.latitude,
      longitude: addressA.longitude,
      recipient_name: "Doorstep Recipient",
    });
    const profileAfterOrder = await database.query(
      "SELECT name, first_name, last_name, phone FROM users WHERE id = $1",
      [userIds.customer],
    );
    assert.deepEqual(profileAfterOrder.rows[0], profileFieldsBeforeOrder, "recipient details must not overwrite account profile fields");

    const deletePrimary = await request("customer", "DELETE", `/addresses/${addressBId}`);
    assert.equal(deletePrimary.status, 204);
    const promotedAfterDelete = await request("customer", "GET", "/addresses");
    assert.equal(promotedAfterDelete.body.filter((address) => address.isPrimary).length, 1);
    assert.equal(promotedAfterDelete.body[0].id, addressAId);
    assert.equal(promotedAfterDelete.body[0].isPrimary, true);

    assert.equal((await request("customer", "DELETE", `/addresses/${addressAId}`)).status, 204);
    assert.deepEqual((await request("customer", "GET", "/addresses")).body, []);
    const clearedProfile = await database.query(
      "SELECT default_address, default_latitude, default_longitude FROM users WHERE id = $1",
      [userIds.customer],
    );
    assert.deepEqual(clearedProfile.rows[0], {
      default_address: null,
      default_latitude: null,
      default_longitude: null,
    });
    const preservedOrder = await database.query(
      "SELECT delivery_address, recipient_name FROM orders WHERE id = $1",
      [orderId],
    );
    assert.deepEqual(preservedOrder.rows[0], {
      delivery_address: addressA.address,
      recipient_name: "Doorstep Recipient",
    });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (orderId) {
      await database.query("DELETE FROM notifications WHERE order_id = $1", [orderId]);
      await database.query("DELETE FROM order_delivery_otps WHERE order_id = $1", [orderId]);
      await database.query("DELETE FROM order_assignment_offers WHERE order_id = $1", [orderId]);
      await database.query("DELETE FROM order_status_history WHERE order_id = $1", [orderId]);
      await database.query("DELETE FROM order_items WHERE order_id = $1", [orderId]);
      await database.query("DELETE FROM orders WHERE id = $1", [orderId]);
    }
    if (Object.values(userIds).length) {
      await database.query("DELETE FROM users WHERE id = ANY($1::int[])", [Object.values(userIds)]);
    }
    if (productId) await database.query("DELETE FROM products WHERE id = $1", [productId]);
    if (timeslotId) await database.query("DELETE FROM timeslots WHERE id = $1", [timeslotId]);
    await database.end();
  }
});
