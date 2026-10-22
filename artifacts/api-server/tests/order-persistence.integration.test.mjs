import assert from "node:assert/strict";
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
  let productId;
  let timeslotId;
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

    const productResult = await database.query(
      `INSERT INTO products (name, description, price_per_kg, weight_kg, pack_options, in_stock, category)
       VALUES ('Integration test seafood', 'Temporary integration-test product', 450, 1,
         '[{"id":"test-pack","label":"1 kg","weightGrams":1000,"price":450}]'::jsonb,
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
    const createOrder = (latitude, longitude) => fetch(`http://127.0.0.1:${address.port}/api/orders`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        timeslotId,
        deliveryDate: "2030-01-15",
        mobileNumber: "+91 91234-56789",
        deliveryAddress: "22 Lake View Road, Vijayawada",
        latitude,
        longitude,
        paymentMethod: "cod",
        items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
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
    }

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
