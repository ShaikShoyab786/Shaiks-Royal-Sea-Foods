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
  const fixtureDigits = fixtureKey.replaceAll("-", "");
  const executiveTestPhone = `9${String(Number.parseInt(fixtureDigits.slice(0, 8), 16) % 1_000_000_000).padStart(9, "0")}`;
  const adminOrderTestPhone = `8${String(Number.parseInt(fixtureDigits.slice(8, 16), 16) % 1_000_000_000).padStart(9, "0")}`;
  const notificationFailureFunction = `test_order_notification_failure_${fixtureKey.replaceAll("-", "")}`;
  const notificationFailureTrigger = `${notificationFailureFunction}_trigger`;
  const offerRaceFunction = `test_order_offer_race_${fixtureKey.replaceAll("-", "")}`;
  const offerRaceTrigger = `${offerRaceFunction}_trigger`;
  const userIds = {};
  const couponIds = [];
  let adminIds = [];
  let savedAddressId;
  let savedAddressLatitude;
  let savedAddressLongitude;
  let productId;
  let timeslotId;
  let adminCreatedOrderId;
  let adminCreatedCustomerId;
  const phoneOnlyOrderIds = [];
  let manualSaleId;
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
    await database.query(
      "UPDATE users SET phone = $1 WHERE id = $2",
      [executiveTestPhone, userIds.executiveB],
    );
    const savedAddress = await database.query(
      `INSERT INTO saved_addresses
        (user_id, label, address, latitude, longitude, is_primary)
       VALUES ($1, 'Home', '22 Lake View Road, Vijayawada', 16.5193, 80.6212, true)
       RETURNING id, latitude, longitude`,
      [userIds.customer],
    );
    savedAddressId = savedAddress.rows[0].id;
    savedAddressLatitude = savedAddress.rows[0].latitude;
    savedAddressLongitude = savedAddress.rows[0].longitude;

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

    async function createOrder(userKey = "customer", options = {}) {
      const submissionKey = options.submissionKey ?? randomUUID();
      return request(userKey, "POST", "/orders", {
        timeslotId,
        deliveryDate: "2030-01-15",
        mobileNumber: "+91 91234-56789",
        deliveryAddress: "22 Lake View Road, Vijayawada",
        latitude: savedAddressLatitude,
        longitude: savedAddressLongitude,
        savedAddressId,
        savedAddressVersion: 1,
        recipientType: "other",
        recipientName: "Delivery Recipient",
        submissionKey,
        paymentMethod: "cod",
        items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
        ...options,
      });
    }

    const customerOrderForbidden = await request(
      "customer",
      "POST",
      "/admin/orders",
      {},
    );
    assert.equal(customerOrderForbidden.status, 403);
    const summaryBeforeAdminOrder = await request(
      "admin",
      "GET",
      "/reports/summary",
    );
    assert.equal(summaryBeforeAdminOrder.status, 200);
    const dailyBeforeAdminOrder = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(dailyBeforeAdminOrder.status, 200);

    const adminCreatedOrder = await request("admin", "POST", "/admin/orders", {
      customerName: `Admin-created customer ${fixtureKey}`,
      customerEmail: `admin-created-${fixtureKey}@example.invalid`,
      mobileNumber: adminOrderTestPhone,
      timeslotId,
      deliveryDate: "2030-01-15",
      deliveryAddress: "22 Lake View Road, Vijayawada",
      latitude: 16.5193,
      longitude: 80.6212,
      paymentMethod: "cod",
      items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 2 }],
    });
    assert.equal(adminCreatedOrder.status, 201, JSON.stringify(adminCreatedOrder.body));
    assert.equal(adminCreatedOrder.body.orderSource, "admin");
    assert.equal(adminCreatedOrder.body.customerName, `Admin-created customer ${fixtureKey}`);
    adminCreatedOrderId = adminCreatedOrder.body.id;
    adminCreatedCustomerId = adminCreatedOrder.body.customerId;
    const dailyAfterAdminOrder = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(dailyAfterAdminOrder.status, 200);
    const adminOrderDelta = (field) => Math.round(
      (dailyAfterAdminOrder.body[field] - dailyBeforeAdminOrder.body[field]) * 100,
    ) / 100;
    assert.equal(adminOrderDelta("originalProductSubtotal"), 0);
    assert.equal(adminOrderDelta("totalCouponDiscounts"), 0);
    assert.equal(adminOrderDelta("discountedProductSales"), 0);
    assert.equal(adminOrderDelta("totalDeliveryCharges"), 0);
    assert.equal(adminOrderDelta("finalOrderValue"), 0);
    assert.equal(adminOrderDelta("totalRevenue"), 0);
    assert.equal(adminOrderDelta("codCashExpected"), adminCreatedOrder.body.total);
    assert.equal(adminOrderDelta("codCashCollected"), 0);
    assert.equal(adminOrderDelta("codCashOutstanding"), adminCreatedOrder.body.total);
    const summaryAfterAdminOrder = await request(
      "admin",
      "GET",
      "/reports/summary",
    );
    assert.ok(
      summaryAfterAdminOrder.body.totalCustomers >=
        summaryBeforeAdminOrder.body.totalCustomers + 1,
    );
    assert.ok(
      summaryAfterAdminOrder.body.customersWithOrders >=
        summaryBeforeAdminOrder.body.customersWithOrders + 1,
    );

    const filteredAdminOrder = await request(
      "admin",
      "GET",
      `/orders?date=2030-01-15&status=pending&search=${adminCreatedOrderId}`,
    );
    assert.equal(filteredAdminOrder.status, 200);
    assert.equal(filteredAdminOrder.body.length, 1);
    assert.equal(filteredAdminOrder.body[0].id, adminCreatedOrderId);

    const reportBeforeSale = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportBeforeSale.status, 200);
    const manualSale = await request("admin", "POST", "/manual-sales", {
      customerName: `Unregistered sale ${fixtureKey}`,
      customerPhone: "919876543212",
      amount: 325,
      saleDate: "2030-01-15",
      paymentMethod: "cash",
      notes: "integration test",
    });
    assert.equal(manualSale.status, 201, JSON.stringify(manualSale.body));
    manualSaleId = manualSale.body.id;
    assert.equal(manualSale.body.customerName, `Unregistered sale ${fixtureKey}`);
    const summaryWithManualSale = await request(
      "admin",
      "GET",
      "/reports/summary",
    );
    assert.ok(
      summaryWithManualSale.body.manualSalesRevenue >=
        325,
    );

    const listedManualSales = await request(
      "admin",
      "GET",
      "/manual-sales?date=2030-01-15",
    );
    assert.equal(listedManualSales.status, 200);
    assert.ok(listedManualSales.body.some((sale) => sale.id === manualSaleId));
    const reportWithSale = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(
      reportWithSale.body.manualSalesRevenue,
      reportBeforeSale.body.manualSalesRevenue + 325,
    );

    const saleForbidden = await request(
      "customer",
      "POST",
      "/manual-sales",
      {},
    );
    assert.equal(saleForbidden.status, 403);
    const voidSale = await request(
      "admin",
      "POST",
      `/manual-sales/${manualSaleId}/void`,
    );
    assert.equal(voidSale.status, 200);
    assert.ok(voidSale.body.voidedAt);
    const reportAfterVoid = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(
      reportAfterVoid.body.manualSalesRevenue,
      reportBeforeSale.body.manualSalesRevenue,
    );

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

    const placementSubmissionKey = randomUUID();
    const placed = await createOrder("customer", { submissionKey: placementSubmissionKey });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const orderId = placed.body.id;
    assert.equal(placed.body.status, "pending");
    assert.equal(placed.body.recipientName, "Delivery Recipient");
    assert.equal(placed.body.deliveryCodeRequested, true);
    const duplicatePlacement = await createOrder("customer", { submissionKey: placementSubmissionKey });
    assert.equal(duplicatePlacement.status, 200, JSON.stringify(duplicatePlacement.body));
    assert.equal(duplicatePlacement.body.id, orderId, "retries with the same key must return the original order");
    const customerCodeAtPlacement = await request(
      "customer",
      "GET",
      `/orders/${orderId}/delivery-code`,
    );
    assert.equal(customerCodeAtPlacement.status, 200);
    assert.match(customerCodeAtPlacement.body.code, /^\d{6}$/);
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
        400,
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

    const rejectionWithoutReason = await request(
      "executiveA",
      "PATCH",
      `/orders/${orderId}/assignment-offers/${offerIdA}/respond`,
      { response: "reject" },
    );
    assert.equal(rejectionWithoutReason.status, 400);
    await assertNoWorkflowWrites(orderId, expectedHistory, orderNotifications);

    const rejectedOffer = await request(
      "executiveA",
      "PATCH",
      `/orders/${orderId}/assignment-offers/${offerIdA}/respond`,
      { response: "reject", reason: "schedule_conflict" },
    );
    assert.equal(rejectedOffer.status, 200, JSON.stringify(rejectedOffer.body));
    assert.equal(rejectedOffer.body.status, "rejected");
    assert.equal(rejectedOffer.body.responseNote, "Schedule conflict");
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
      { userId: userIds.customer, type: "order_packed" },
      ...adminNotifications("assignment_accepted"),
    ];
    expectedHistory = [
      ...expectedHistory,
      {
        fromStatus: "confirmed",
        toStatus: "assigned",
        changedById: userIds.executiveB,
      },
    ];
    expectedNotifications = orderNotifications;
    assert.deepEqual(await history(orderId), expectedHistory);
    await assertNoWorkflowWrites(orderId, expectedHistory, expectedNotifications);

    const packedOrder = await request("customer", "GET", `/orders/${orderId}`);
    assert.equal(packedOrder.body.status, "assigned");
    assert.equal(packedOrder.body.executivePhone, executiveTestPhone);
    assert.equal(packedOrder.body.deliveryCodeRequested, true);

    const activeOrderOnDifferentDashboardDate = await request(
      "executiveB",
      "GET",
      "/executives/me/deliveries?date=2000-01-01",
    );
    assert.equal(activeOrderOnDifferentDashboardDate.status, 200);
    assert.ok(
      activeOrderOnDifferentDashboardDate.body.some(
        (delivery) => delivery.id === orderId && delivery.status === "assigned",
      ),
      "accepted active orders must remain visible even when the dashboard's selected date differs",
    );

    const tripStarted = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      { status: "out_for_delivery" },
    );
    assert.equal(tripStarted.status, 200, JSON.stringify(tripStarted.body));
    orderNotifications = [
      ...orderNotifications,
      { userId: userIds.customer, type: "out_for_delivery" },
      ...adminNotifications("trip_started"),
    ];
    expectedHistory = [
      ...expectedHistory,
      {
        fromStatus: "assigned",
        toStatus: "out_for_delivery",
        changedById: userIds.executiveB,
      },
    ];
    expectedNotifications = orderNotifications;
    assert.deepEqual(await history(orderId), expectedHistory);
    await assertNoWorkflowWrites(orderId, expectedHistory, expectedNotifications);

    const acceptedOrder = await request(
      "customer",
      "GET",
      `/orders/${orderId}`,
    );
    assert.equal(acceptedOrder.status, 200);
    assert.equal(acceptedOrder.body.status, "out_for_delivery");
    assert.equal(acceptedOrder.body.executiveId, userIds.executiveB);
    assert.equal(acceptedOrder.body.executivePhone, executiveTestPhone);
    assert.equal(acceptedOrder.body.deliveryCodeRequested, true);
    assert.equal(acceptedOrder.body.deliveryCodeVerified, false);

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

    const manualAssign = await request(
      "admin",
      "PATCH",
      `/orders/${orderId}/assign`,
      {
        executiveId: userIds.executiveB,
      },
    );
    assert.equal(manualAssign.status, 409);
    await assertNoWorkflowWrites(orderId, expectedHistory, expectedNotifications);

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
    assert.equal(skipToDelivered.status, 400);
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

    const duplicateDeliveryStart = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "out_for_delivery",
      },
    );
    assert.equal(duplicateDeliveryStart.status, 409);
    await assertNoWorkflowWrites(orderId, expectedHistory, expectedNotifications);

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
    assert.equal(adminCannotCompleteDelivery.status, 400);
    const unverifiedDelivered = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      { status: "delivered" },
    );
    assert.equal(unverifiedDelivered.status, 400);
    const cashWithoutVerification = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/cash-collected`,
    );
    assert.equal(cashWithoutVerification.status, 409);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    const unauthorizedOtpRequest = await request(
      "executiveA",
      "POST",
      `/orders/${orderId}/delivery-otp`,
    );
    assert.equal(unauthorizedOtpRequest.status, 403);

    const customerDeliveryCode = await request(
      "customer",
      "GET",
      `/orders/${orderId}/delivery-code`,
    );
    assert.equal(customerDeliveryCode.status, 200);
    assert.match(customerDeliveryCode.body.code, /^\d{6}$/);
    assert.ok(customerDeliveryCode.body.expiresAt);
    const adminCannotReadDeliveryCode = await request(
      "admin",
      "GET",
      `/orders/${orderId}/delivery-code`,
    );
    assert.equal(adminCannotReadDeliveryCode.status, 403);
    const otherCustomerCannotReadDeliveryCode = await request(
      "otherCustomer",
      "GET",
      `/orders/${orderId}/delivery-code`,
    );
    assert.equal(otherCustomerCannotReadDeliveryCode.status, 404);
    const deliveryCode = customerDeliveryCode.body.code;
    const wrongDeliveryCode = await request(
      "executiveB",
      "POST",
      `/orders/${orderId}/verify-delivery`,
      { code: deliveryCode === "000000" ? "000001" : "000000", cashReceived: false },
    );
    assert.equal(wrongDeliveryCode.status, 401);
    const verifiedBeforeCash = await request(
      "executiveB",
      "POST",
      `/orders/${orderId}/verify-delivery`,
      { code: deliveryCode, cashReceived: false },
    );
    assert.equal(verifiedBeforeCash.status, 200, JSON.stringify(verifiedBeforeCash.body));
    assert.equal(verifiedBeforeCash.body.status, "out_for_delivery");
    assert.equal(verifiedBeforeCash.body.deliveryCodeVerified, true);
    const customerCodeAfterVerification = await request(
      "customer",
      "GET",
      `/orders/${orderId}/delivery-code`,
    );
    assert.equal(customerCodeAfterVerification.status, 200);
    assert.equal(customerCodeAfterVerification.body.code, null);

    const delivered = await request(
      "executiveB",
      "POST",
      `/orders/${orderId}/verify-delivery`,
      { cashReceived: true },
    );
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    assert.equal(delivered.body.status, "delivered");
    assert.equal(delivered.body.cashCollected, true);
    assert.equal(delivered.body.paymentStatus, "paid");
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
    const storedOtp = await database.query(
      `SELECT attempt_count AS "attemptCount", consumed_at AS "consumedAt", verified_at AS "verifiedAt"
       FROM order_delivery_otps
       WHERE order_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [orderId],
    );
    assert.equal(storedOtp.rows[0].attemptCount, 1);
    assert.ok(storedOtp.rows[0].consumedAt);
    assert.ok(storedOtp.rows[0].verifiedAt);
    assert.deepEqual(await history(orderId), expectedHistory);
    await assertNoWorkflowWrites(
      orderId,
      expectedHistory,
      expectedNotifications,
    );

    async function createPhoneOnlyOrder(label, mobileNumber) {
      const created = await request("admin", "POST", "/admin/orders", {
        customerName: label,
        mobileNumber,
        timeslotId,
        deliveryDate: "2030-01-15",
        deliveryAddress: "22 Lake View Road, Vijayawada",
        latitude: 16.5193,
        longitude: 80.6212,
        paymentMethod: "cod",
        items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.customerId, null);
      assert.equal(created.body.orderSource, "admin");
      assert.equal(created.body.customerPhone, mobileNumber);
      assert.equal(created.body.deliveryCodeRequested, true);
      const adminCodeAtPlacement = await request(
        "admin",
        "GET",
        `/admin/orders/${created.body.id}/delivery-code`,
      );
      assert.equal(adminCodeAtPlacement.status, 200);
      assert.match(adminCodeAtPlacement.body.code, /^\d{6}$/);
      phoneOnlyOrderIds.push(created.body.id);
      return created.body;
    }

    const phoneOrderOne = await createPhoneOnlyOrder(
      `Phone-only customer one ${fixtureKey}`,
      "919876543221",
    );
    const phoneOrderTwo = await createPhoneOnlyOrder(
      `Phone-only customer two ${fixtureKey}`,
      "919876543222",
    );
    const phoneAccounts = await database.query(
      "SELECT count(*)::int AS count FROM users WHERE phone = ANY($1::text[])",
      [["919876543221", "919876543222"]],
    );
    assert.equal(phoneAccounts.rows[0].count, 0, "phone-only orders must not create customer accounts");
    const adminCannotReadRegisteredOrderCode = await request(
      "admin",
      "GET",
      `/admin/orders/${orderId}/delivery-code`,
    );
    assert.equal(adminCannotReadRegisteredOrderCode.status, 404);
    const customerCannotReadPhoneOnlyCode = await request(
      "customer",
      "GET",
      `/orders/${phoneOrderOne.id}/delivery-code`,
    );
    assert.equal(customerCannotReadPhoneOnlyCode.status, 404);

    for (const phoneOrder of [phoneOrderOne, phoneOrderTwo]) {
      const confirmedPhoneOrder = await request(
        "admin",
        "PATCH",
        `/orders/${phoneOrder.id}/status`,
        { status: "confirmed" },
      );
      assert.equal(confirmedPhoneOrder.status, 200);
      const phoneOffer = await request(
        "admin",
        "POST",
        `/orders/${phoneOrder.id}/assignment-offers`,
        { executiveId: userIds.executiveA },
      );
      assert.equal(phoneOffer.status, 201, JSON.stringify(phoneOffer.body));
      const acceptedPhoneOffer = await request(
        "executiveA",
        "PATCH",
        `/orders/${phoneOrder.id}/assignment-offers/${phoneOffer.body.id}/respond`,
        { response: "accept" },
      );
      assert.equal(acceptedPhoneOffer.status, 200);
      assert.equal(acceptedPhoneOffer.body.status, "accepted");
      const assignedPhoneOrder = await request(
        "executiveA",
        "GET",
        `/orders/${phoneOrder.id}`,
      );
      assert.equal(assignedPhoneOrder.status, 200);
      assert.equal(assignedPhoneOrder.body.status, "assigned");
      assert.equal(assignedPhoneOrder.body.customerId, null);
      assert.equal(assignedPhoneOrder.body.deliveryCodeRequested, true);
      assert.equal(assignedPhoneOrder.body.deliveryCodeVerified, false);
      const phoneTripStarted = await request(
        "executiveA",
        "PATCH",
        `/orders/${phoneOrder.id}/status`,
        { status: "out_for_delivery" },
      );
      assert.equal(phoneTripStarted.status, 200, JSON.stringify(phoneTripStarted.body));
      const requestedPhoneCode = await request(
        "executiveA",
        "POST",
        `/orders/${phoneOrder.id}/delivery-otp`,
      );
      assert.equal(requestedPhoneCode.status, 200);
      assert.match(requestedPhoneCode.body.message, /admin/i);
      const phoneOrderAfterCodeRequest = await request(
        "executiveA",
        "GET",
        `/orders/${phoneOrder.id}`,
      );
      assert.equal(phoneOrderAfterCodeRequest.body.deliveryCodeRequested, true);
      assert.equal(phoneOrderAfterCodeRequest.body.deliveryCodeVerified, false);
    }

    const phoneCodeOne = await request(
      "admin",
      "GET",
      `/admin/orders/${phoneOrderOne.id}/delivery-code`,
    );
    const phoneCodeTwo = await request(
      "admin",
      "GET",
      `/admin/orders/${phoneOrderTwo.id}/delivery-code`,
    );
    assert.equal(phoneCodeOne.status, 200);
    assert.equal(phoneCodeTwo.status, 200);
    assert.match(phoneCodeOne.body.code, /^\d{6}$/);
    assert.match(phoneCodeTwo.body.code, /^\d{6}$/);
    assert.notEqual(phoneCodeOne.body.verified, true);
    const crossOrderCode = await request(
      "executiveA",
      "POST",
      `/orders/${phoneOrderTwo.id}/verify-delivery`,
      { code: phoneCodeOne.body.code, cashReceived: false },
    );
    assert.equal(crossOrderCode.status, 401, "a code for one phone order must not verify another order");
    const cashBeforeCodeVerification = await request(
      "executiveA",
      "POST",
      `/orders/${phoneOrderTwo.id}/verify-delivery`,
      { cashReceived: true },
    );
    assert.equal(cashBeforeCodeVerification.status, 409);

    for (const [phoneOrder, codeResult] of [
      [phoneOrderTwo, phoneCodeTwo],
      [phoneOrderOne, phoneCodeOne],
    ]) {
      const codeVerified = await request(
        "executiveA",
        "POST",
        `/orders/${phoneOrder.id}/verify-delivery`,
        { code: codeResult.body.code, cashReceived: false },
      );
      assert.equal(codeVerified.status, 200, JSON.stringify(codeVerified.body));
      assert.equal(codeVerified.body.status, "out_for_delivery");
      assert.equal(codeVerified.body.deliveryCodeVerified, true);
      const adminCodeAfterVerification = await request(
        "admin",
        "GET",
        `/admin/orders/${phoneOrder.id}/delivery-code`,
      );
      assert.equal(adminCodeAfterVerification.body.code, null);
      assert.equal(adminCodeAfterVerification.body.verified, true);
      const phoneDelivered = await request(
        "executiveA",
        "POST",
        `/orders/${phoneOrder.id}/verify-delivery`,
        { cashReceived: true },
      );
      assert.equal(phoneDelivered.status, 200, JSON.stringify(phoneDelivered.body));
      assert.equal(phoneDelivered.body.status, "delivered");
      assert.equal(phoneDelivered.body.cashCollected, true);
      assert.equal(phoneDelivered.body.paymentStatus, "paid");
    }

    const executiveDeliveryHistory = await request(
      "executiveA",
      "GET",
      "/executives/me/deliveries",
    );
    assert.equal(executiveDeliveryHistory.status, 200);
    for (const phoneOrder of [phoneOrderOne, phoneOrderTwo]) {
      const deliveredOrder = executiveDeliveryHistory.body.find(
        (delivery) => delivery.id === phoneOrder.id,
      );
      assert.ok(deliveredOrder, `completed order ${phoneOrder.id} must be available in executive history`);
      assert.equal(deliveredOrder.status, "delivered");
      assert.equal(deliveredOrder.cashCollected, true);
      assert.ok(
        typeof deliveredOrder.completedAt === "string" && Number.isFinite(Date.parse(deliveredOrder.completedAt)),
        "delivered orders must include their completion time for history filters",
      );
    }

    const repeatedDelivered = await request(
      "executiveB",
      "PATCH",
      `/orders/${orderId}/status`,
      {
        status: "delivered",
      },
    );
    assert.equal(repeatedDelivered.status, 400);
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
          changedByName: "Workflow executiveB",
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

    const orderForAdminRejection = await createOrder();
    assert.equal(orderForAdminRejection.status, 201);
    const rejectedOrderId = orderForAdminRejection.body.id;
    const rejectedOrderInitialHistory = await history(rejectedOrderId);
    const rejectedOrderInitialNotifications = [
      ...adminNotifications("order_placed"),
      { userId: userIds.customer, type: "order_placed" },
    ];
    const missingAdminReason = await request(
      "admin",
      "PATCH",
      `/orders/${rejectedOrderId}/cancel`,
      {},
    );
    assert.equal(missingAdminReason.status, 400);
    await assertNoWorkflowWrites(
      rejectedOrderId,
      rejectedOrderInitialHistory,
      rejectedOrderInitialNotifications,
    );
    const reportBeforeRejection = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportBeforeRejection.status, 200);
    const adminRejection = await request(
      "admin",
      "PATCH",
      `/orders/${rejectedOrderId}/cancel`,
      { reason: "product_unavailable" },
    );
    assert.equal(adminRejection.status, 200, JSON.stringify(adminRejection.body));
    assert.equal(adminRejection.body.status, "rejected");
    const reportAfterRejection = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportAfterRejection.status, 200);
    assert.equal(
      reportAfterRejection.body.rejectedOrders,
      reportBeforeRejection.body.rejectedOrders + 1,
    );
    assert.equal(
      reportAfterRejection.body.cancelledOrders,
      reportBeforeRejection.body.cancelledOrders,
    );
    const rejectionHistory = await history(rejectedOrderId);
    const rejectionNote = await database.query(
      `SELECT note FROM order_status_history
       WHERE order_id = $1 ORDER BY id DESC LIMIT 1`,
      [rejectedOrderId],
    );
    assert.match(
      rejectionNote.rows[0].note,
      /products are not available right now/,
    );
    const rejectionNotifications = [
      ...rejectedOrderInitialNotifications,
      { userId: userIds.customer, type: "cancelled" },
    ];
    await assertNoWorkflowWrites(
      rejectedOrderId,
      rejectionHistory,
      rejectionNotifications,
    );
    const rejectedCustomerOrder = await request(
      "customer",
      "GET",
      `/orders/${rejectedOrderId}`,
    );
    assert.equal(rejectedCustomerOrder.status, 200);
    assert.equal(rejectedCustomerOrder.body.status, "rejected");
    const rejectedCustomerHistory = await request(
      "customer",
      "GET",
      `/orders/${rejectedOrderId}/status-history`,
    );
    assert.match(rejectedCustomerHistory.body.at(-1).note, /products are not available/);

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
    const reportBeforeCancellation = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportBeforeCancellation.status, 200);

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
    const reportAfterCancellation = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportAfterCancellation.status, 200);
    assert.equal(
      reportAfterCancellation.body.cancelledOrders,
      reportBeforeCancellation.body.cancelledOrders + 1,
    );
    assert.equal(
      reportAfterCancellation.body.rejectedOrders,
      reportBeforeCancellation.body.rejectedOrders,
    );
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

    const couponCode = `ROYAL${fixtureKey.replaceAll("-", "").slice(0, 18)}`.toUpperCase();
    const createdCoupon = await request("admin", "POST", "/coupons", {
      code: couponCode.toLowerCase(),
      discountType: "fixed",
      discountValue: 50,
      minimumSubtotal: 400,
      maxRedemptions: 1,
      maxRedemptionsPerCustomer: 1,
      isActive: true,
    });
    assert.equal(createdCoupon.status, 201, JSON.stringify(createdCoupon.body));
    couponIds.push(createdCoupon.body.id);
    assert.equal(createdCoupon.body.code, couponCode);

    const minimumCouponCode = `MIN${fixtureKey.replaceAll("-", "").slice(0, 18)}`.toUpperCase();
    const minimumCoupon = await request("admin", "POST", "/coupons", {
      code: minimumCouponCode,
      discountType: "fixed",
      discountValue: 10,
      minimumSubtotal: 500,
      isActive: true,
    });
    assert.equal(minimumCoupon.status, 201, JSON.stringify(minimumCoupon.body));
    couponIds.push(minimumCoupon.body.id);
    const minimumQuote = await request("customer", "POST", "/coupons/validate", {
      code: minimumCouponCode,
      items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
    });
    assert.equal(minimumQuote.body.valid, false);
    assert.equal(minimumQuote.body.reason, "minimum_subtotal");
    const unusedCouponArchive = await request(
      "admin",
      "POST",
      `/coupons/${minimumCoupon.body.id}/archive`,
    );
    assert.equal(unusedCouponArchive.status, 200, JSON.stringify(unusedCouponArchive.body));
    assert.equal(unusedCouponArchive.body.status, "archived");

    const couponQuote = await request("customer", "POST", "/coupons/validate", {
      code: couponCode.toLowerCase(),
      items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
    });
    assert.equal(couponQuote.status, 200, JSON.stringify(couponQuote.body));
    assert.equal(couponQuote.body.valid, true);
    assert.equal(couponQuote.body.merchandiseSubtotal, 450);
    assert.equal(couponQuote.body.discountAmount, 50);
    assert.equal(couponQuote.body.merchandiseAfterCoupon, 400);

    const reportBeforeCouponOrder = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportBeforeCouponOrder.status, 200);
    const firstCouponOrder = await createOrder("customer", {
      couponCode,
      submissionKey: randomUUID(),
    });
    assert.equal(firstCouponOrder.status, 201, JSON.stringify(firstCouponOrder.body));
    assert.equal(firstCouponOrder.body.subtotal, 450);
    assert.equal(firstCouponOrder.body.couponCode, couponCode);
    assert.equal(firstCouponOrder.body.couponDiscount, 50);
    assert.equal(
      firstCouponOrder.body.total,
      Math.round((firstCouponOrder.body.subtotal - firstCouponOrder.body.couponDiscount + firstCouponOrder.body.deliveryCharge) * 100) / 100,
    );
    const reportAfterCouponOrder = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportAfterCouponOrder.status, 200);
    const reportDelta = (field) => Math.round(
      (reportAfterCouponOrder.body[field] - reportBeforeCouponOrder.body[field]) * 100,
    ) / 100;
    assert.equal(reportDelta("originalProductSubtotal"), 0);
    assert.equal(reportDelta("totalCouponDiscounts"), 0);
    assert.equal(reportDelta("discountedProductSales"), 0);
    assert.equal(reportDelta("finalOrderValue"), 0);
    assert.equal(reportDelta("totalRevenue"), 0);
    assert.equal(reportDelta("codCashExpected"), firstCouponOrder.body.total);
    assert.equal(reportDelta("codCashCollected"), 0);
    assert.equal(reportDelta("codCashOutstanding"), firstCouponOrder.body.total);
    let couponOrderId = firstCouponOrder.body.id;
    let redemptionRows = await database.query(
      "SELECT status FROM coupon_redemptions WHERE order_id = $1",
      [couponOrderId],
    );
    assert.deepEqual(redemptionRows.rows.map((row) => row.status), ["reserved"]);

    const couponLimitReached = await createOrder("customer", {
      couponCode,
      submissionKey: randomUUID(),
    });
    assert.equal(couponLimitReached.status, 409, JSON.stringify(couponLimitReached.body));
    assert.equal(couponLimitReached.body.reason, "coupon_unavailable");
    assert.match(couponLimitReached.body.couponMessage, /usage limit/i);

    const couponCancellation = await request(
      "customer",
      "PATCH",
      `/orders/${couponOrderId}/cancel`,
    );
    assert.equal(couponCancellation.status, 200, JSON.stringify(couponCancellation.body));
    const reportAfterCouponCancellation = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    assert.equal(reportAfterCouponCancellation.status, 200);
    const cancellationDelta = (field) => Math.round(
      (reportAfterCouponCancellation.body[field] - reportAfterCouponOrder.body[field]) * 100,
    ) / 100;
    assert.equal(cancellationDelta("originalProductSubtotal"), 0);
    assert.equal(cancellationDelta("totalCouponDiscounts"), 0);
    assert.equal(cancellationDelta("discountedProductSales"), 0);
    assert.equal(cancellationDelta("finalOrderValue"), 0);
    assert.equal(cancellationDelta("totalRevenue"), 0);
    assert.equal(cancellationDelta("codCashExpected"), -firstCouponOrder.body.total);
    assert.equal(cancellationDelta("codCashOutstanding"), -firstCouponOrder.body.total);
    redemptionRows = await database.query(
      "SELECT status FROM coupon_redemptions WHERE order_id = $1",
      [couponOrderId],
    );
    assert.deepEqual(redemptionRows.rows.map((row) => row.status), ["released"]);

    const concurrentCouponOrders = await Promise.all([
      createOrder("customer", { couponCode, submissionKey: randomUUID() }),
      createOrder("customer", { couponCode, submissionKey: randomUUID() }),
    ]);
    assert.deepEqual(
      concurrentCouponOrders.map((result) => result.status).sort(),
      [201, 409],
      "only one concurrent order may reserve the final coupon use",
    );
    const concurrentWinner = concurrentCouponOrders.find((result) => result.status === 201);
    assert.ok(concurrentWinner);
    const concurrentCancellation = await request(
      "customer",
      "PATCH",
      `/orders/${concurrentWinner.body.id}/cancel`,
    );
    assert.equal(concurrentCancellation.status, 200, JSON.stringify(concurrentCancellation.body));

    const finalCouponOrder = await createOrder("customer", {
      couponCode,
      submissionKey: randomUUID(),
    });
    assert.equal(finalCouponOrder.status, 201, JSON.stringify(finalCouponOrder.body));
    couponOrderId = finalCouponOrder.body.id;
    const couponConfirmed = await request("admin", "PATCH", `/orders/${couponOrderId}/status`, {
      status: "confirmed",
    });
    assert.equal(couponConfirmed.status, 200, JSON.stringify(couponConfirmed.body));
    const couponOffer = await request("admin", "POST", `/orders/${couponOrderId}/assignment-offers`, {
      executiveId: userIds.executiveB,
    });
    assert.equal(couponOffer.status, 201, JSON.stringify(couponOffer.body));
    const couponAccepted = await request(
      "executiveB",
      "PATCH",
      `/orders/${couponOrderId}/assignment-offers/${couponOffer.body.id}/respond`,
      { response: "accept" },
    );
    assert.equal(couponAccepted.status, 200, JSON.stringify(couponAccepted.body));
    const couponTripStarted = await request(
      "executiveB",
      "PATCH",
      `/orders/${couponOrderId}/status`,
      { status: "out_for_delivery" },
    );
    assert.equal(couponTripStarted.status, 200, JSON.stringify(couponTripStarted.body));
    const reportBeforeCashCollection = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    const couponDeliveryCode = await request(
      "customer",
      "GET",
      `/orders/${couponOrderId}/delivery-code`,
    );
    assert.equal(couponDeliveryCode.status, 200);
    const couponVerified = await request(
      "executiveB",
      "POST",
      `/orders/${couponOrderId}/verify-delivery`,
      { code: couponDeliveryCode.body.code, cashReceived: false },
    );
    assert.equal(couponVerified.status, 200, JSON.stringify(couponVerified.body));
    const couponDelivered = await request(
      "executiveB",
      "POST",
      `/orders/${couponOrderId}/verify-delivery`,
      { cashReceived: true },
    );
    assert.equal(couponDelivered.status, 200, JSON.stringify(couponDelivered.body));
    assert.equal(couponDelivered.body.status, "delivered");
    const reportAfterCashCollection = await request(
      "admin",
      "GET",
      "/reports/daily?date=2030-01-15",
    );
    const collectedDelta = (field) => Math.round(
      (reportAfterCashCollection.body[field] - reportBeforeCashCollection.body[field]) * 100,
    ) / 100;
    assert.equal(collectedDelta("originalProductSubtotal"), 450);
    assert.equal(collectedDelta("totalCouponDiscounts"), 50);
    assert.equal(collectedDelta("discountedProductSales"), 400);
    assert.equal(collectedDelta("finalOrderValue"), couponDelivered.body.total);
    assert.equal(collectedDelta("totalRevenue"), couponDelivered.body.total);
    assert.equal(collectedDelta("codRevenue"), couponDelivered.body.total);
    assert.equal(collectedDelta("codCashCollected"), couponDelivered.body.total);
    assert.equal(collectedDelta("codCashOutstanding"), -couponDelivered.body.total);
    redemptionRows = await database.query(
      "SELECT status FROM coupon_redemptions WHERE order_id = $1",
      [couponOrderId],
    );
    assert.deepEqual(redemptionRows.rows.map((row) => row.status), ["redeemed"]);

    const couponAfterRedemption = await request("customer", "POST", "/coupons/validate", {
      code: couponCode,
      items: [{ productId, weightKg: 1, packOptionId: "test-pack", quantity: 1 }],
    });
    assert.equal(couponAfterRedemption.body.valid, false);
    assert.equal(couponAfterRedemption.body.reason, "usage_limit");
    const usedCouponArchive = await request(
      "admin",
      "POST",
      `/coupons/${createdCoupon.body.id}/archive`,
    );
    assert.equal(usedCouponArchive.status, 409);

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

    const confirmedCancelOrder = await createOrder("customer", {
      submissionKey: randomUUID(),
    });
    assert.equal(confirmedCancelOrder.status, 201, JSON.stringify(confirmedCancelOrder.body));
    const confirmedCancelId = confirmedCancelOrder.body.id;
    const confirmedForCancel = await request("admin", "PATCH", `/orders/${confirmedCancelId}/status`, {
      status: "confirmed",
    });
    assert.equal(confirmedForCancel.status, 200);
    const offeredBeforeCancel = await request("admin", "POST", `/orders/${confirmedCancelId}/assignment-offers`, {
      executiveId: userIds.executiveA,
    });
    assert.equal(offeredBeforeCancel.status, 201);
    const customerCancelConfirmed = await request(
      "customer",
      "PATCH",
      `/orders/${confirmedCancelId}/cancel`,
      { reason: "other", customReason: "Changed my mind" },
    );
    assert.equal(customerCancelConfirmed.status, 200, JSON.stringify(customerCancelConfirmed.body));
    assert.equal(customerCancelConfirmed.body.status, "cancelled");
    const withdrawnOfferRows = await database.query(
      "SELECT status FROM order_assignment_offers WHERE id = $1",
      [offeredBeforeCancel.body.id],
    );
    assert.equal(withdrawnOfferRows.rows[0].status, "withdrawn");
    const cancelReasonHistory = await database.query(
      "SELECT note FROM order_status_history WHERE order_id = $1 ORDER BY id DESC LIMIT 1",
      [confirmedCancelId],
    );
    assert.equal(cancelReasonHistory.rows[0].note, "Order cancelled by customer: Changed my mind");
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
      if (manualSaleId) {
        await database.query("DELETE FROM manual_sales WHERE id = $1", [
          manualSaleId,
        ]);
      }
      const orders = await database.query(
        "SELECT id FROM orders WHERE customer_id = ANY($1::int[])",
        [[userIds.customer, userIds.otherCustomer, adminCreatedCustomerId].filter(Boolean)],
      );
      for (const order of orders.rows) {
        await database.query("DELETE FROM order_items WHERE order_id = $1", [
          order.id,
        ]);
      }
      await database.query(
        "DELETE FROM orders WHERE customer_id = ANY($1::int[])",
        [[userIds.customer, userIds.otherCustomer, adminCreatedCustomerId].filter(Boolean)],
      );
      if (adminCreatedOrderId) {
        await database.query("DELETE FROM orders WHERE id = $1", [
          adminCreatedOrderId,
        ]);
      }
      if (phoneOnlyOrderIds.length) {
        await database.query("DELETE FROM notifications WHERE order_id = ANY($1::int[])", [phoneOnlyOrderIds]);
        await database.query("DELETE FROM order_delivery_otps WHERE order_id = ANY($1::int[])", [phoneOnlyOrderIds]);
        await database.query("DELETE FROM order_assignment_offers WHERE order_id = ANY($1::int[])", [phoneOnlyOrderIds]);
        await database.query("DELETE FROM order_status_history WHERE order_id = ANY($1::int[])", [phoneOnlyOrderIds]);
        await database.query("DELETE FROM order_items WHERE order_id = ANY($1::int[])", [phoneOnlyOrderIds]);
        await database.query("DELETE FROM orders WHERE id = ANY($1::int[])", [phoneOnlyOrderIds]);
      }
      if (couponIds.length) {
        await database.query("DELETE FROM coupons WHERE id = ANY($1::int[])", [couponIds]);
      }
      await database.query("DELETE FROM users WHERE id = ANY($1::int[])", [
        [...Object.values(userIds), adminCreatedCustomerId].filter(Boolean),
      ]);
    }
    if (productId)
      await database.query("DELETE FROM products WHERE id = $1", [productId]);
    if (timeslotId)
      await database.query("DELETE FROM timeslots WHERE id = $1", [timeslotId]);
    await database.end();
  }
});
