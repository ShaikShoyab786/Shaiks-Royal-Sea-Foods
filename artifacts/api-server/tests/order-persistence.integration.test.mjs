import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import app from "../dist/app.mjs";
import {
  calcDeliveryCharge,
  haversineKm,
  HUB_LAT,
  HUB_LNG,
} from "../../../lib/delivery/src/index.ts";

const requireFromDbPackage = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Pool } = requireFromDbPackage("pg");

test("validates coordinate boundaries before saving orders and preserves customer profile data", async () => {
  assert.equal(process.env.NODE_ENV, "test", "run integration tests through the package script");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for database integration tests");

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const customerEmail = `order-persistence-${crypto.randomUUID()}@example.invalid`;
  const profilePhone = `919${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;
  const profile = {
    phone: profilePhone,
    first_name: "Integration",
    last_name: "Customer",
    name: "Integration Customer",
    default_address: "Existing profile address, Vijayawada",
    default_latitude: 16.5193,
    default_longitude: 80.6212,
  };

  let customerId;
  let savedAddressId;
  let productId;
  let timeslotId;
  let firstDiscountedOrderId;
  let server;

  try {
    const customerResult = await database.query(
      `INSERT INTO users
        (email, phone, first_name, last_name, name, default_address, default_latitude, default_longitude, role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'customer')
       RETURNING id`,
      [
        customerEmail,
        profile.phone,
        profile.first_name,
        profile.last_name,
        profile.name,
        profile.default_address,
        profile.default_latitude,
        profile.default_longitude,
      ],
    );
    customerId = customerResult.rows[0].id;
    const savedAddressResult = await database.query(
      `INSERT INTO saved_addresses
        (user_id, label, address, latitude, longitude, is_primary)
       VALUES ($1, 'Home', $2, $3, $4, true)
       RETURNING id`,
      [customerId, profile.default_address, profile.default_latitude, profile.default_longitude],
    );
    savedAddressId = savedAddressResult.rows[0].id;

    const productResult = await database.query(
      `INSERT INTO products (name, description, price_per_kg, weight_kg, pack_options, in_stock, category)
       VALUES ('Integration test seafood', 'Temporary integration-test product', 1000, 1,
         '[{"id":"test-pack","label":"1 kg","weightGrams":1000,"price":600,"regularPrice":1000,"offerPrice":600,"discountEnabled":true}]'::jsonb,
         true, 'seafood')
       RETURNING id`,
    );
    productId = productResult.rows[0].id;

    const timeslotResult = await database.query(
      `INSERT INTO timeslots (label, start_hour, end_hour, is_active, max_orders)
       VALUES ('Integration test slot', 7, 11, true, 1)
       RETURNING id`,
    );
    timeslotId = timeslotResult.rows[0].id;

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const address = server.address();
    assert.ok(address && typeof address === "object");
    const token = jwt.sign(
      { userId: customerId, role: "customer" },
      process.env.SESSION_SECRET ?? "shaiks-royal-seafoods-secret",
    );
    const createOrder = async (latitude, longitude, deliveryAddress = "22 Lake View Road, Vijayawada", clientDeliveryCharge) => {
      const canonicalAddress = await database.query(
        `UPDATE saved_addresses
         SET address = $1, latitude = $2, longitude = $3, version = version + 1, updated_at = now()
         WHERE id = $4 AND user_id = $5
         RETURNING latitude, longitude, version`,
        [deliveryAddress, latitude, longitude, savedAddressId, customerId],
      );
      const confirmedLatitude = canonicalAddress.rows[0].latitude;
      const confirmedLongitude = canonicalAddress.rows[0].longitude;
      const body = {
        timeslotId,
        deliveryDate: "2030-01-15",
        mobileNumber: "+91 91234-56789",
        deliveryAddress,
        latitude: confirmedLatitude,
        longitude: confirmedLongitude,
        savedAddressId,
        savedAddressVersion: canonicalAddress.rows[0].version,
        recipientType: "self",
        submissionKey: randomUUID(),
        paymentMethod: "cod",
        items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
      };
      if (clientDeliveryCharge !== undefined) body.deliveryCharge = clientDeliveryCharge;
      return fetch(`http://127.0.0.1:${address.port}/api/orders`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    };

    const updateProfile = (defaultAddress, defaultLatitude, defaultLongitude) =>
      fetch(`http://127.0.0.1:${address.port}/api/auth/me`, {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          firstName: profile.first_name,
          lastName: profile.last_name,
          phone: profile.phone,
          defaultAddress,
          ...(defaultLatitude !== undefined ? { defaultLatitude } : {}),
          ...(defaultLongitude !== undefined ? { defaultLongitude } : {}),
        }),
      });

    for (const [latitude, longitude] of [[90, 0], [-90, 0], [0, 180], [0, -180]]) {
      const boundaryResponse = await createOrder(latitude, longitude);
      const boundaryBody = await boundaryResponse.json();
      assert.equal(boundaryResponse.status, 201, JSON.stringify(boundaryBody));
      assert.equal(boundaryBody.latitude, latitude);
      assert.equal(boundaryBody.longitude, longitude);
    }

    for (const [latitude, longitude] of [[90.0001, 0], [-90.0001, 0], [0, 180.0001], [0, -180.0001]]) {
      const before = await database.query("SELECT count(*)::int AS count FROM orders WHERE customer_id = $1", [customerId]);
      const invalidResponse = await createOrder(latitude, longitude);
      const invalidBody = await invalidResponse.json();
      assert.equal(invalidResponse.status, 400, JSON.stringify(invalidBody));
      const after = await database.query("SELECT count(*)::int AS count FROM orders WHERE customer_id = $1", [customerId]);
      assert.equal(after.rows[0].count, before.rows[0].count, "invalid coordinates must not create an order");
    }

    for (const [distanceKm, expectedCharge] of [
      [0, 0],
      [0.24, 2],
      [0.5, 5],
      [1.26, 13],
      [3, 30],
    ]) {
      const latitude = HUB_LAT + (distanceKm / 6371) * (180 / Math.PI);
      const expectedDistance = haversineKm(HUB_LAT, HUB_LNG, latitude, HUB_LNG);
      const response = await createOrder(latitude, HUB_LNG);
      const responseBody = await response.json();
      assert.equal(response.status, 201, JSON.stringify(responseBody));
      assert.ok(Math.abs(responseBody.distanceKm - expectedDistance) < 1e-6);
      assert.equal(responseBody.deliveryCharge, calcDeliveryCharge(expectedDistance));
      assert.equal(responseBody.deliveryCharge, expectedCharge);

      const persistedOrder = await database.query(
        `SELECT delivery_phone, delivery_address, latitude, longitude, distance_km, delivery_charge
         FROM orders WHERE id = $1 AND customer_id = $2`,
        [responseBody.id, customerId],
      );
      assert.equal(persistedOrder.rowCount, 1);
      assert.equal(persistedOrder.rows[0].delivery_phone, "919123456789");
      assert.equal(persistedOrder.rows[0].delivery_address, "22 Lake View Road, Vijayawada");
      assert.ok(Math.abs(persistedOrder.rows[0].latitude - latitude) < 1e-5);
      assert.ok(Math.abs(persistedOrder.rows[0].longitude - HUB_LNG) < 1e-5);
      assert.ok(Math.abs(persistedOrder.rows[0].distance_km - responseBody.distanceKm) < 1e-6);
      assert.equal(persistedOrder.rows[0].delivery_charge, expectedCharge);
      if (!firstDiscountedOrderId) firstDiscountedOrderId = responseBody.id;
      const persistedItem = await database.query(
        `SELECT unit_price, total, price_per_kg
         FROM order_items WHERE order_id = $1 AND product_id = $2`,
        [responseBody.id, productId],
      );
      assert.equal(persistedItem.rowCount, 1);
      assert.equal(persistedItem.rows[0].unit_price, 600);
      assert.equal(persistedItem.rows[0].total, 600);
      assert.ok(
        Math.abs(persistedItem.rows[0].price_per_kg - 1000) < 0.01,
        "the order snapshot keeps the regular reference rate",
      );
    }

    await database.query(
      `UPDATE products
       SET pack_options = '[{"id":"test-pack","label":"1 kg","weightGrams":1000,"price":500,"regularPrice":1000,"offerPrice":500,"discountEnabled":true}]'::jsonb
       WHERE id = $1`,
      [productId],
    );
    const afterDiscountChange = await createOrder(HUB_LAT, HUB_LNG);
    const afterDiscountChangeBody = await afterDiscountChange.json();
    assert.equal(afterDiscountChange.status, 201, JSON.stringify(afterDiscountChangeBody));
    const newOrderItem = await database.query(
      "SELECT unit_price, total FROM order_items WHERE order_id = $1 AND product_id = $2",
      [afterDiscountChangeBody.id, productId],
    );
    assert.equal(newOrderItem.rows[0].unit_price, 500, "new orders use the current server-side offer");
    assert.equal(newOrderItem.rows[0].total, 500);
    const oldOrderItem = await database.query(
      "SELECT unit_price, total FROM order_items WHERE order_id = $1 AND product_id = $2",
      [firstDiscountedOrderId, productId],
    );
    assert.equal(oldOrderItem.rows[0].unit_price, 600, "changing a product offer must not rewrite old orders");
    assert.equal(oldOrderItem.rows[0].total, 600);

    const checkoutLocations = [
      ["manually confirmed coordinates", 16.5062, 80.648],
      ["GPS coordinates", 16.5124, 80.6371],
      ["map-confirmed coordinates", 16.525, 80.635],
    ];
    for (const [confirmationMethod, latitude, longitude] of checkoutLocations) {
      const expectedDistance = haversineKm(HUB_LAT, HUB_LNG, latitude, longitude);
      const expectedCharge = calcDeliveryCharge(expectedDistance);
      const response = await createOrder(latitude, longitude);
      const responseBody = await response.json();
      assert.equal(response.status, 201, `${confirmationMethod}: ${JSON.stringify(responseBody)}`);
      assert.ok(
        Math.abs(responseBody.distanceKm - expectedDistance) < 1e-6,
        `${confirmationMethod}: response distance must match the confirmed coordinates`,
      );
      assert.equal(
        responseBody.deliveryCharge,
        expectedCharge,
        `${confirmationMethod}: response fee must use the checkout delivery rate`,
      );

      const persistedOrder = await database.query(
        `SELECT latitude, longitude, distance_km, delivery_charge
         FROM orders WHERE id = $1 AND customer_id = $2`,
        [responseBody.id, customerId],
      );
      assert.equal(persistedOrder.rowCount, 1);
      assert.ok(Math.abs(persistedOrder.rows[0].latitude - latitude) < 1e-5);
      assert.ok(Math.abs(persistedOrder.rows[0].longitude - longitude) < 1e-5);
      assert.ok(
        Math.abs(persistedOrder.rows[0].distance_km - expectedDistance) < 1e-6,
        `${confirmationMethod}: saved distance must match the checkout estimate`,
      );
      assert.equal(
        persistedOrder.rows[0].delivery_charge,
        expectedCharge,
        `${confirmationMethod}: saved fee must match the checkout estimate`,
      );
    }

    const addressB = "44 Riverside Avenue, Vijayawada";
    const latitudeB = 16.5124;
    const longitudeB = 80.6371;
    const updateB = await updateProfile(addressB, latitudeB, longitudeB);
    const updateBBody = await updateB.json();
    assert.equal(updateB.status, 200, JSON.stringify(updateBBody));
    assert.equal(updateBBody.user.defaultAddress, addressB);
    assert.equal(updateBBody.user.defaultLatitude, latitudeB);
    assert.equal(updateBBody.user.defaultLongitude, longitudeB);

    const addressC = "8 Kanuru Main Road, Vijayawada";
    const latitudeC = 16.514;
    const longitudeC = 80.651;
    const updateC = await updateProfile(addressC, latitudeC, longitudeC);
    const updateCBody = await updateC.json();
    assert.equal(updateC.status, 200, JSON.stringify(updateCBody));
    assert.equal(updateCBody.user.defaultAddress, addressC);
    assert.equal(updateCBody.user.defaultLatitude, latitudeC);
    assert.equal(updateCBody.user.defaultLongitude, longitudeC);

    const unconfirmedAddress = await updateProfile("New unconfirmed address, Vijayawada");
    assert.equal(unconfirmedAddress.status, 400, "a changed saved address must not keep old coordinates");
    const incompleteCoordinatePair = await updateProfile(
      "Another unconfirmed address, Vijayawada",
      16.52,
    );
    assert.equal(incompleteCoordinatePair.status, 400, "partial coordinate pairs must be rejected");

    const latestLocationOrder = await createOrder(
      latitudeC,
      longitudeC,
      addressC,
      999999,
    );
    const latestLocationBody = await latestLocationOrder.json();
    assert.equal(latestLocationOrder.status, 201, JSON.stringify(latestLocationBody));
    assert.equal(latestLocationBody.deliveryAddress, addressC);
    assert.equal(latestLocationBody.latitude, latitudeC);
    assert.equal(latestLocationBody.longitude, longitudeC);
    assert.equal(
      latestLocationBody.deliveryCharge,
      calcDeliveryCharge(haversineKm(HUB_LAT, HUB_LNG, latitudeC, longitudeC)),
      "the server must calculate the fee from the latest selected coordinates",
    );
    assert.notEqual(latestLocationBody.deliveryCharge, 999999, "client-submitted fee must be ignored");

    const orderCountBeforeShortAddress = await database.query(
      "SELECT count(*)::int AS count FROM orders WHERE customer_id = $1",
      [customerId],
    );
    const shortAddressOrder = await createOrder(latitudeC, longitudeC, "Kanuru");
    assert.equal(shortAddressOrder.status, 400, "incomplete addresses must be rejected");
    const orderCountAfterShortAddress = await database.query(
      "SELECT count(*)::int AS count FROM orders WHERE customer_id = $1",
      [customerId],
    );
    assert.equal(
      orderCountAfterShortAddress.rows[0].count,
      orderCountBeforeShortAddress.rows[0].count,
      "an incomplete address must not create an order",
    );

    const restoreProfile = await updateProfile(
      profile.default_address,
      profile.default_latitude,
      profile.default_longitude,
    );
    assert.equal(restoreProfile.status, 200);

    const persistedProfile = await database.query(
      `SELECT phone, first_name, last_name, name, default_address, default_latitude, default_longitude
       FROM users WHERE id = $1`,
      [customerId],
    );
    assert.deepEqual(persistedProfile.rows[0], profile);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (customerId) {
      const orders = await database.query("SELECT id FROM orders WHERE customer_id = $1", [customerId]);
      for (const order of orders.rows) {
        await database.query("DELETE FROM order_items WHERE order_id = $1", [order.id]);
      }
      await database.query("DELETE FROM orders WHERE customer_id = $1", [customerId]);
      await database.query("DELETE FROM users WHERE id = $1", [customerId]);
    }
    if (productId) await database.query("DELETE FROM products WHERE id = $1", [productId]);
    if (timeslotId) await database.query("DELETE FROM timeslots WHERE id = $1", [timeslotId]);
    await database.end();
  }
});
