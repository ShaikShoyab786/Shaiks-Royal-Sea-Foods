import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import app from "../dist/app.mjs";

const requireFromDbPackage = createRequire(
  new URL("../../../lib/db/package.json", import.meta.url),
);
const { Pool } = requireFromDbPackage("pg");

test("order workflow accepts only valid role-owned transitions and records matching history and notifications", async () => {
  assert.equal(
    process.env.NODE_ENV,
    "test",
    "run integration tests through the package script",
  );
  assert.ok(
    process.env.DATABASE_URL,
    "DATABASE_URL is required for database integration tests",
  );
  assert.ok(
    process.env.SESSION_SECRET,
    "SESSION_SECRET is required for order workflow integration tests",
  );

  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  const fixtureKey = randomUUID();
  const notificationFailureFunction = `test_order_notification_failure_${fixtureKey.replaceAll("-", "")}`;
  const notificationFailureTrigger = `${notificationFailureFunction}_trigger`;
  const offerRaceFunction = `test_order_offer_race_${fixtureKey.replaceAll("-", "")}`;
  const offerRaceTrigger = `${offerRaceFunction}_trigger`;
  const userIds = {};
  let adminIds = [];
  let productId;
  let timeslotId;
  let notificationFailureOrderId;
  let notificationFailureTriggerInstalled = false;
  let offerRaceTriggerInstalled = false;
  let server;

  try {
    for (const [key, role] of [
      ["customer", "customer"],
      ["otherCustomer", "customer"],
      ["admin", "admin"],
      ["adminB", "admin"],
      ["executiveA", "executive"],
      ["executiveB", "executive"],
    ]) {
      const result = await database.query(
        `INSERT INTO users (email, name, role)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [
          `order-workflow-${key}-${fixtureKey}@example.invalid`,
          `Workflow ${key}`,
          role,
        ],
      );
      userIds[key] = result.rows[0].id;
    }
    const admins = await database.query(
      "SELECT id FROM users WHERE role = 'admin' ORDER BY id",
    );
    adminIds = admins.rows.map((row) => row.id);

    const product = await database.query(
      `INSERT INTO products (name, description, price_per_kg, weight_kg, pack_options, in_stock, category)
       VALUES ($1, 'Temporary integration-test product', 450, 1,
         '[{"id":"test-pack","label":"1 kg","weightGrams":1000,"price":450}]'::jsonb,
         true, 'seafood')
       RETURNING id`,
      [`Workflow test seafood ${fixtureKey}`],
    );
    productId = product.rows[0].id;

    const timeslot = await database.query(
      `INSERT INTO timeslots (label, start_hour, end_hour, is_active, max_orders)
       VALUES ($1, 7, 11, true, 20)
       RETURNING id`,
      [`Workflow test slot ${fixtureKey}`],
    );
    timeslotId = timeslot.rows[0].id;

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const tokens = Object.fromEntries(
      Object.entries(userIds).map(([key, userId]) => [
        key,
        jwt.sign(
          {
            userId,
            role: key.includes("executive")
              ? "executive"
              : key.startsWith("admin")
                ? "admin"
                : "customer",
          },
          process.env.SESSION_SECRET,
        ),
      ]),
    );

    async function request(userKey, method, path, body) {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api${path}`,
        {
          method,
          headers: {
            authorization: `Bearer ${tokens[userKey]}`,
            ...(body === undefined
              ? {}
              : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      );
      const responseText = await response.text();
      let responseBody;
      try {
        responseBody = JSON.parse(responseText);
      } catch {
        responseBody = { error: responseText };
      }
      return { status: response.status, body: responseBody };
    }

    async function createOrder(userKey = "customer") {
      return request(userKey, "POST", "/orders", {
        timeslotId,
        deliveryDate: "2030-01-15",
        mobileNumber: "+91 91234-56789",
        deliveryAddress: "22 Lake View Road, Vijayawada",
        latitude: 16.5193,
        longitude: 80.6212,
        paymentMethod: "cod",
        items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
      });
    }

    async function history(orderId) {
      const result = await database.query(
        `SELECT from_status AS "fromStatus", to_status AS "toStatus", changed_by_id AS "changedById"
         FROM order_status_history WHERE order_id = $1 ORDER BY id`,
        [orderId],
      );
      return result.rows;
    }

    async function notifications(orderId) {
      const result = await database.query(
        `SELECT user_id AS "userId", type
         FROM notifications WHERE order_id = $1 ORDER BY id`,
        [orderId],
      );
      return result.rows.sort(
        (a, b) => a.userId - b.userId || a.type.localeCompare(b.type),
      );
    }

    async function assignmentOffers(orderId) {
      const result = await database.query(
        `SELECT id, executive_id AS "executiveId", status
         FROM order_assignment_offers WHERE order_id = $1 ORDER BY id`,
        [orderId],
      );
      return result.rows;
    }

    const adminNotifications = (type) =>
      adminIds.map((userId) => ({ userId, type }));

    async function assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    ) {
      assert.deepEqual(await history(orderId), expectedHistory);
      assert.deepEqual(
        await notifications(orderId),
        [...expectedNotifications].sort(
          (a, b) => a.userId - b.userId || a.type.localeCompare(b.type),
        ),
      );
    }

    const placed = await createOrder();
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const orderId = placed.body.id;
    assert.equal(placed.body.status, "pending");
    assert.deepEqual(await history(orderId), [
      { fromStatus: null, toStatus: "pending", changedById: userIds.customer },
    ]);
    const pendingNotifications = [
      ...adminNotifications("order_placed"),
      { userId: userIds.customer, type: "order_placed" },
    ];
    notificationFailureOrderId = orderId;
    await assertNoWorkflowWrites(
      orderId,
      [
        {
          fromStatus: null,
          toStatus: "pending",
          changedById: userIds.customer,
        },
      ],
      pendingNotifications,
    );

    const pendingHistory = await history(orderId);
    for (const [userKey, method, path, body, expectedStatus] of [
      [
        "customer",
        "PATCH",
        `/orders/${orderId}/status`,
        { status: "confirmed" },
        403,
      ],
      [
        "admin",
        "PATCH",
        `/orders/${orderId}/status`,
        { status: "assigned" },
        409,
      ],
      [
        "admin",
        "PATCH",
        `/orders/${orderId}/status`,
        { status: "out_for_delivery" },
        409,
      ],
      [
        "admin",
        "PATCH",
        `/orders/${orderId}/assign`,
        { executiveId: userIds.executiveA },
        409,
      ],
      [
        "admin",
        "POST",
        `/orders/${orderId}/assignment-offers`,
        { executiveId: userIds.executiveA },
        409,
      ],
    ]) {
      const rejected = await request(userKey, method, path, body);
      assert.equal(
        rejected.status,
        expectedStatus,
        JSON.stringify(rejected.body),
      );
      await assertNoWorkflowWrites(
        orderId,
        pendingHistory,
        pendingNotifications,
      );
    }

    await database.query(`
      CREATE FUNCTION "${notificationFailureFunction}"() RETURNS trigger AS $body$
      BEGIN
        IF NEW.order_id = ${orderId} AND NEW.type = 'order_confirmed' THEN
          RAISE EXCEPTION 'intentional order workflow integration-test notification failure';
        END IF;
        RETURN NEW;
      END;
      $body$ LANGUAGE plpgsql
    `);
    await database.query(`
      CREATE TRIGGER "${notificationFailureTrigger}"
      BEFORE INSERT ON notifications
      FOR EACH ROW EXECUTE FUNCTION "${notificationFailureFunction}"()
    `);
    notificationFailureTriggerInstalled = true;

    const failedConfirmation = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/status`,
      { status: "confirmed" },
    );
    assert.equal(
      failedConfirmation.status,
      500,
      JSON.stringify(failedConfirmation.body),
    );
    const orderAfterFailedConfirmation = await database.query(
      "SELECT status FROM orders WHERE id = $1",
      [orderId],
    );
    assert.equal(orderAfterFailedConfirmation.rows[0].status, "pending");
    await assertNoWorkflowWrites(orderId, pendingHistory, pendingNotifications);

    await database.query(
      `DROP TRIGGER "${notificationFailureTrigger}" ON notifications`,
    );
    await database.query(`DROP FUNCTION "${notificationFailureFunction}"()`);
    notificationFailureTriggerInstalled = false;

    const confirmed = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/status`,
      { status: "confirmed" },
    );
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.status, "confirmed");
    let expectedHistory = [
      ...pendingHistory,
      {
        fromStatus: "pending",
        toStatus: "confirmed",
        changedById: userIds.admin,
      },
    ];
    let expectedNotifications = [
      ...pendingNotifications,
      { userId: userIds.customer, type: "order_confirmed" },
    ];
    assert.deepEqual(await history(orderId), expectedHistory);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const offerA = await request(
      "admin",
      "POST",
      `/orders/${orderId}/assignment-offers`,
      {
        executiveId: userIds.executiveA,
      },
    );
    assert.equal(offerA.status, 201, JSON.stringify(offerA.body));
    let orderNotifications = [
      ...expectedNotifications,
      { userId: userIds.executiveA, type: "assignment_offer" },
    ];
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);
    const offerIdA = offerA.body.id;

    const wrongExecutiveResponse = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/assignment-offers/${offerIdA}/respond`,
      { response: "accept" },
    );
    assert.equal(wrongExecutiveResponse.status, 404);
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);

    const rejectedOffer = await request(
      "executiveA",
      "PATCH",
      `/orders/${orderId}/assignment-offers/${offerIdA}/respond`,
      { response: "reject", note: "Unavailable for this delivery" },
    );
    assert.equal(rejectedOffer.status, 200, JSON.stringify(rejectedOffer.body));
    assert.equal(rejectedOffer.body.status, "rejected");
    orderNotifications = [
      ...orderNotifications,
      ...adminNotifications("assignment_rejected"),
    ];
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);

    const repeatedOfferResponse = await request(
      "executiveA",
      "PATCH",
      `/orders/${orderId}/assignment-offers/${offerIdA}/respond`,
      { response: "accept" },
    );
    assert.equal(repeatedOfferResponse.status, 404);
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);

    const offerB = await request(
      "admin",
      "POST",
      `/orders/${orderId}/assignment-offers`,
      {
        executiveId: userIds.executiveB,
      },
    );
    assert.equal(offerB.status, 201, JSON.stringify(offerB.body));
    const offerIdB = offerB.body.id;
    orderNotifications = [
      ...orderNotifications,
      { userId: userIds.executiveB, type: "assignment_offer" },
    ];
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);

    const acceptedOffer = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/assignment-offers/${offerIdB}/respond`,
      { response: "accept" },
    );
    assert.equal(acceptedOffer.status, 200, JSON.stringify(acceptedOffer.body));
    assert.equal(acceptedOffer.body.status, "accepted");
    orderNotifications = [
      ...orderNotifications,
      ...adminNotifications("assignment_accepted"),
    ];
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);

    const wrongAcceptedDriver = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/assign`,
      {
        executiveId: userIds.executiveA,
      },
    );
    assert.equal(wrongAcceptedDriver.status, 409);
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);

    const packed = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/assign`,
      {
        executiveId: userIds.executiveB,
      },
    );
    assert.equal(packed.status, 200, JSON.stringify(packed.body));
    assert.equal(packed.body.status, "assigned");
    assert.equal(packed.body.executiveId, userIds.executiveB);
    expectedHistory = [
      ...expectedHistory,
      {
        fromStatus: "confirmed",
        toStatus: "assigned",
        changedById: userIds.admin,
      },
    ];
    expectedNotifications = [
      ...orderNotifications,
      { userId: userIds.customer, type: "order_packed" },
      { userId: userIds.executiveB, type: "order_assigned" },
    ];
    assert.deepEqual(await history(orderId), expectedHistory);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const repeatedPack = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/assign`,
      {
        executiveId: userIds.executiveB,
      },
    );
    assert.equal(repeatedPack.status, 409);
    const skipToDelivered = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "delivered",
      },
    );
    assert.equal(skipToDelivered.status, 409);
    const wrongDriverStart = await request(
      "executiveA",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "out_for_delivery",
      },
    );
    assert.equal(wrongDriverStart.status, 403);
    const customerCancelAfterPacking = await request(
      "customer",
      "PATCH",
      `/orders/${orderId}/cancel`,
    );
    assert.equal(customerCancelAfterPacking.status, 409);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const startedDelivery = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "out_for_delivery",
      },
    );
    assert.equal(
      startedDelivery.status,
      200,
      JSON.stringify(startedDelivery.body),
    );
    assert.equal(startedDelivery.body.status, "out_for_delivery");
    expectedHistory = [
      ...expectedHistory,
      {
        fromStatus: "assigned",
        toStatus: "out_for_delivery",
        changedById: userIds.executiveB,
      },
    ];
    expectedNotifications = [
      ...expectedNotifications,
      { userId: userIds.customer, type: "out_for_delivery" },
    ];
    assert.deepEqual(await history(orderId), expectedHistory);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const repeatedDeliveryStart = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "out_for_delivery",
      },
    );
    assert.equal(repeatedDeliveryStart.status, 409);
    const adminCannotCompleteDelivery = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "delivered",
      },
    );
    assert.equal(adminCannotCompleteDelivery.status, 409);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const delivered = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "delivered",
      },
    );
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    assert.equal(delivered.body.status, "delivered");
    expectedHistory = [
      ...expectedHistory,
      {
        fromStatus: "out_for_delivery",
        toStatus: "delivered",
        changedById: userIds.executiveB,
      },
    ];
    expectedNotifications = [
      ...expectedNotifications,
      { userId: userIds.customer, type: "delivered" },
    ];
    assert.deepEqual(await history(orderId), expectedHistory);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const repeatedDelivered = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "delivered",
      },
    );
    assert.equal(repeatedDelivered.status, 409);
    const cancelDelivered = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/cancel`,
    );
    assert.equal(cancelDelivered.status, 409);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const customerHistoryResponse = await request(
      "customer",
      "GET",
      `/orders/${orderId}/status-history`,
    );
    assert.equal(
      customerHistoryResponse.status,
      200,
      JSON.stringify(customerHistoryResponse.body),
    );
    assert.deepEqual(
      customerHistoryResponse.body.map(
        ({ fromStatus, toStatus, changedByName }) => ({
          fromStatus,
          toStatus,
          changedByName,
        }),
      ),
      [
        {
          fromStatus: null,
          toStatus: "pending",
          changedByName: "Workflow customer",
        },
        {
          fromStatus: "pending",
          toStatus: "confirmed",
          changedByName: "Workflow admin",
        },
        {
          fromStatus: "confirmed",
          toStatus: "assigned",
          changedByName: "Workflow admin",
        },
        {
          fromStatus: "assigned",
          toStatus: "out_for_delivery",
          changedByName: "Workflow executiveB",
        },
        {
          fromStatus: "out_for_delivery",
          toStatus: "delivered",
          changedByName: "Workflow executiveB",
        },
      ],
    );
    const assignedExecutiveHistory = await request(
      "executiveB",
      "GET",
      `/orders/${orderId}/status-history`,
    );
    assert.equal(assignedExecutiveHistory.status, 200);
    const unassignedExecutiveHistory = await request(
      "executiveA",
      "GET",
      `/orders/${orderId}/status-history`,
    );
    assert.equal(unassignedExecutiveHistory.status, 403);
    const otherCustomerHistory = await request(
      "otherCustomer",
      "GET",
      `/orders/${orderId}/status-history`,
    );
    assert.equal(otherCustomerHistory.status, 403);

    const otherCustomerRead = await request(
      "otherCustomer",
      "GET",
      `/orders/${orderId}`,
    );
    assert.equal(otherCustomerRead.status, 403);

    const concurrentOrder = await createOrder();
    assert.equal(
      concurrentOrder.status,
      201,
      JSON.stringify(concurrentOrder.body),
    );
    const concurrentOrderId = concurrentOrder.body.id;
    const concurrentConfirmation = await request(
      "admin",
      "PATCH",
      `/orders/${concurrentOrderId}/status`,
      { status: "confirmed" },
    );
    assert.equal(
      concurrentConfirmation.status,
      200,
      JSON.stringify(concurrentConfirmation.body),
    );
    const notificationsBeforeConcurrentOffers =
      await notifications(concurrentOrderId);
    await database.query(`
      CREATE FUNCTION "${offerRaceFunction}"() RETURNS trigger AS $body$
      BEGIN
        IF NEW.order_id = ${concurrentOrderId} THEN
          PERFORM pg_sleep(0.25);
        END IF;
        RETURN NEW;
      END;
      $body$ LANGUAGE plpgsql
    `);
    await database.query(`
      CREATE TRIGGER "${offerRaceTrigger}"
      BEFORE INSERT ON order_assignment_offers
      FOR EACH ROW EXECUTE FUNCTION "${offerRaceFunction}"()
    `);
    offerRaceTriggerInstalled = true;
    const concurrentOfferRequests = await Promise.all([
      request(
        "admin",
        "POST",
        `/orders/${concurrentOrderId}/assignment-offers`,
        { executiveId: userIds.executiveA },
      ),
      request(
        "adminB",
        "POST",
        `/orders/${concurrentOrderId}/assignment-offers`,
        { executiveId: userIds.executiveB },
      ),
    ]);
    await database.query(
      `DROP TRIGGER "${offerRaceTrigger}" ON order_assignment_offers`,
    );
    await database.query(`DROP FUNCTION "${offerRaceFunction}"()`);
    offerRaceTriggerInstalled = false;
    const winningResponses = concurrentOfferRequests.filter(
      (response) => response.status === 201,
    );
    const losingResponses = concurrentOfferRequests.filter(
      (response) => response.status === 409,
    );
    assert.equal(
      winningResponses.length,
      1,
      JSON.stringify(concurrentOfferRequests),
    );
    assert.equal(
      losingResponses.length,
      1,
      JSON.stringify(concurrentOfferRequests),
    );

    const concurrentOffers = await assignmentOffers(concurrentOrderId);
    assert.equal(concurrentOffers.length, 1);
    assert.equal(
      concurrentOffers.filter(({ status }) =>
        ["offered", "accepted"].includes(status),
      ).length,
      1,
    );
    const expectedConcurrentNotifications = [
      ...notificationsBeforeConcurrentOffers,
      {
        userId: winningResponses[0].body.executiveId,
        type: "assignment_offer",
      },
    ];
    assert.deepEqual(
      await notifications(concurrentOrderId),
      [...expectedConcurrentNotifications].sort(
        (a, b) => a.userId - b.userId || a.type.localeCompare(b.type),
      ),
    );
    await assert.rejects(
      database.query(
        `INSERT INTO order_assignment_offers
           (order_id, executive_id, offered_by_id, status)
         VALUES ($1, $2, $3, 'offered')`,
        [
          concurrentOrderId,
          winningResponses[0].body.executiveId === userIds.executiveA
            ? userIds.executiveB
            : userIds.executiveA,
          userIds.admin,
        ],
      ),
      (error) =>
        error.code === "23505" &&
        error.constraint === "assignment_offers_one_active_per_order_idx",
    );
    assert.equal((await assignmentOffers(concurrentOrderId)).length, 1);
    assert.deepEqual(
      await notifications(concurrentOrderId),
      [...expectedConcurrentNotifications].sort(
        (a, b) => a.userId - b.userId || a.type.localeCompare(b.type),
      ),
    );

    const pendingCancellation = await createOrder();
    assert.equal(
      pendingCancellation.status,
      201,
      JSON.stringify(pendingCancellation.body),
    );
    const cancelledOrderId = pendingCancellation.body.id;
    const initialCancelHistory = await history(cancelledOrderId);
    const initialCancelNotifications = [
      ...adminNotifications("order_placed"),
      { userId: userIds.customer, type: "order_placed" },
    ];
    await assertNoWorkflowWrites(
      cancelledOrderId,
      initialCancelHistory,
      initialCancelNotifications,
    );

    const otherCustomerCancel = await request(
      "otherCustomer",
      "PATCH",
      `/orders/${cancelledOrderId}/cancel`,
    );
    assert.equal(otherCustomerCancel.status, 403);
    await assertNoWorkflowWrites(
      cancelledOrderId,
      initialCancelHistory,
      initialCancelNotifications,
    );

    const cancellation = await request(
      "customer",
      "PATCH",
      `/orders/${cancelledOrderId}/cancel`,
    );
    assert.equal(cancellation.status, 200, JSON.stringify(cancellation.body));
    assert.equal(cancellation.body.status, "cancelled");
    assert.deepEqual(await history(cancelledOrderId), [
      ...initialCancelHistory,
      {
        fromStatus: "pending",
        toStatus: "cancelled",
        changedById: userIds.customer,
      },
    ]);
    const cancelledNotifications = [
      ...initialCancelNotifications,
      { userId: userIds.customer, type: "cancelled" },
      ...adminNotifications("customer_cancelled"),
    ];
    await assertNoWorkflowWrites(
      cancelledOrderId,
      [
        ...initialCancelHistory,
        {
          fromStatus: "pending",
          toStatus: "cancelled",
          changedById: userIds.customer,
        },
      ],
      cancelledNotifications,
    );

    const repeatedCancellation = await request(
      "customer",
      "PATCH",
      `/orders/${cancelledOrderId}/cancel`,
    );
    assert.equal(repeatedCancellation.status, 409);
    await assertNoWorkflowWrites(
      cancelledOrderId,
      [
        ...initialCancelHistory,
        {
          fromStatus: "pending",
          toStatus: "cancelled",
          changedById: userIds.customer,
        },
      ],
      cancelledNotifications,
    );
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (notificationFailureTriggerInstalled) {
      await database.query(
        `DROP TRIGGER IF EXISTS "${notificationFailureTrigger}" ON notifications`,
      );
      await database.query(
        `DROP FUNCTION IF EXISTS "${notificationFailureFunction}"()`,
      );
    }
    if (offerRaceTriggerInstalled) {
      await database.query(
        `DROP TRIGGER IF EXISTS "${offerRaceTrigger}" ON order_assignment_offers`,
      );
      await database.query(`DROP FUNCTION IF EXISTS "${offerRaceFunction}"()`);
    }
    if (Object.keys(userIds).length > 0) {
      const orders = await database.query(
        "SELECT id FROM orders WHERE customer_id = ANY($1::int[])",
        [[userIds.customer, userIds.otherCustomer].filter(Boolean)],
      );
      for (const order of orders.rows) {
        await database.query("DELETE FROM order_items WHERE order_id = $1", [
          order.id,
        ]);
      }
      await database.query(
        "DELETE FROM orders WHERE customer_id = ANY($1::int[])",
        [[userIds.customer, userIds.otherCustomer].filter(Boolean)],
      );
      await database.query("DELETE FROM users WHERE id = ANY($1::int[])", [
        Object.values(userIds),
      ]);
    }
    if (productId)
      await database.query("DELETE FROM products WHERE id = $1", [productId]);
    if (timeslotId)
      await database.query("DELETE FROM timeslots WHERE id = $1", [timeslotId]);
    await database.end();
  }
});
