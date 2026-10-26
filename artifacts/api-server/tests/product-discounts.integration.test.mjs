import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { test } from "node:test";
import app from "../dist/app.mjs";

const requireFromDbPackage = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Pool } = requireFromDbPackage("pg");

test("admin pack discounts are validated, normalized server-side, and backward compatible", async () => {
  assert.equal(process.env.NODE_ENV, "test", "run integration tests through the package script");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for product discount tests");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for product discount tests");

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const fixture = `Discount integration ${randomUUID()}`;
  const tokenFor = (role) => jwt.sign({ userId: 900002, role }, process.env.SESSION_SECRET);
  let legacyProductId;
  let discountedProductId;
  let server;

  try {
    const legacyInsert = await database.query(
      `INSERT INTO products (name, description, price_per_kg, weight_kg, pack_options, in_stock, category)
       VALUES ($1, 'Legacy pack without discount fields', 500, 1,
         '[{"id":"legacy-500g","label":"500 g","weightGrams":500,"price":250}]'::jsonb,
         true, 'seafood')
       RETURNING id`,
      [`${fixture} legacy`],
    );
    legacyProductId = legacyInsert.rows[0].id;

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseURL = `http://127.0.0.1:${address.port}/api`;
    const request = async (path, { role, method = "GET", body } = {}) => {
      const response = await fetch(`${baseURL}${path}`, {
        method,
        headers: {
          ...(role ? { authorization: `Bearer ${tokenFor(role)}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const parsed = response.status === 204 ? null : await response.json();
      return { status: response.status, body: parsed };
    };

    const rawLegacyBefore = (await database.query(
      "SELECT pack_options FROM products WHERE id = $1",
      [legacyProductId],
    )).rows[0].pack_options;
    const catalogResponse = await request("/products");
    assert.equal(catalogResponse.status, 200);
    const legacyPack = catalogResponse.body.find((product) => product.id === legacyProductId).packOptions[0];
    assert.deepEqual(
      {
        price: legacyPack.price,
        regularPrice: legacyPack.regularPrice,
        offerPrice: legacyPack.offerPrice,
        discountEnabled: legacyPack.discountEnabled,
      },
      { price: 250, regularPrice: 250, offerPrice: 250, discountEnabled: false },
    );
    assert.deepEqual(
      (await database.query("SELECT pack_options FROM products WHERE id = $1", [legacyProductId])).rows[0].pack_options,
      rawLegacyBefore,
      "reading a legacy product must not rewrite its stored prices",
    );

    const createBody = {
      name: `${fixture} offers`,
      description: "Temporary discount integration product",
      category: "Premium Catch",
      pricePerKg: 1000,
      weightKg: 1,
      inStock: true,
      packOptions: [
        {
          id: "one-kg",
          label: "1 kg",
          weightGrams: 1000,
          price: 1,
          regularPrice: 1000,
          offerPrice: 600,
          discountEnabled: true,
        },
        {
          id: "half-kg",
          label: "500 g",
          weightGrams: 500,
          price: 1,
          regularPrice: 550,
          offerPrice: 350,
          discountEnabled: true,
        },
        {
          id: "quarter-kg",
          label: "250 g",
          weightGrams: 250,
          price: 1,
          regularPrice: 280,
          offerPrice: 200,
          discountEnabled: false,
        },
      ],
    };
    const created = await request("/products", { role: "admin", method: "POST", body: createBody });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    discountedProductId = created.body.id;
    assert.deepEqual(created.body.packOptions.map((pack) => pack.price), [600, 350, 280]);
    assert.deepEqual(created.body.packOptions.map((pack) => pack.regularPrice), [1000, 550, 280]);
    assert.deepEqual(created.body.packOptions.map((pack) => pack.offerPrice), [600, 350, 200]);
    assert.deepEqual(created.body.packOptions.map((pack) => pack.discountEnabled), [true, true, false]);

    const persisted = (await database.query(
      "SELECT pack_options FROM products WHERE id = $1",
      [discountedProductId],
    )).rows[0].pack_options;
    assert.equal(persisted[0].price, 600, "the server must replace the forged client price with the offer price");
    assert.equal(persisted[1].price, 350, "each pack must use its own offer");
    assert.equal(persisted[2].price, 280, "disabled packs must use their regular price");
    assert.equal(persisted[2].offerPrice, 200, "turning a discount off must preserve the configured offer");

    const forbidden = await request(`/products/${discountedProductId}`, {
      role: "customer",
      method: "PATCH",
      body: { packOptions: createBody.packOptions },
    });
    assert.equal(forbidden.status, 403, "product pricing remains admin-only");

    const disabledPacks = createBody.packOptions.map((pack) => ({ ...pack, discountEnabled: false }));
    const disabled = await request(`/products/${discountedProductId}`, {
      role: "admin",
      method: "PATCH",
      body: { packOptions: disabledPacks },
    });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
    assert.deepEqual(disabled.body.packOptions.map((pack) => pack.price), [1000, 550, 280]);
    assert.deepEqual(disabled.body.packOptions.map((pack) => pack.offerPrice), [600, 350, 200]);

    const invalidOffer = await request(`/products/${discountedProductId}`, {
      role: "admin",
      method: "PATCH",
      body: {
        packOptions: [
          { ...createBody.packOptions[0], offerPrice: 1000, discountEnabled: true },
        ],
      },
    });
    assert.equal(invalidOffer.status, 400);
    assert.match(invalidOffer.body.error, /offer price/i);
    const afterInvalid = (await database.query(
      "SELECT pack_options FROM products WHERE id = $1",
      [discountedProductId],
    )).rows[0].pack_options;
    assert.equal(afterInvalid[0].price, 1000, "invalid pricing must not be saved");
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (discountedProductId) await database.query("DELETE FROM products WHERE id = $1", [discountedProductId]);
    if (legacyProductId) await database.query("DELETE FROM products WHERE id = $1", [legacyProductId]);
    await database.end();
  }
});
