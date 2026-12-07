import { Router, type IRouter, type Request } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, ordersTable, razorpayCheckoutsTable, usersTable } from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import {
  CreateRazorpayOrderBody,
  CreateRazorpayOrderResponse,
  GetRazorpayConfigResponse,
  ReconcileRazorpayOrderBody,
  ReconcileRazorpayOrderResponse,
  RecordRazorpayFailureBody,
  VerifyRazorpayPaymentBody,
  VerifyRazorpayPaymentResponse,
} from "@workspace/api-zod";
import { getActiveDeliverySettings } from "../lib/deliverySettings";
import { getRoadDeliveryQuote } from "../lib/routeDistance";
import { deliverPushNotifications } from "../lib/notifications";
import {
  createRazorpayOrder,
  fetchRazorpayOrderPayments,
  getRazorpayCredentials,
  getRazorpayMode,
  isRazorpayConfigured,
  RazorpayError,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "../lib/razorpay";
import {
  buildOrderResponse,
  insertCustomerOrderInTx,
  prepareCustomerOrderDraftInTx,
  resolveValidatedSavedAddress,
  sendRoadDistanceUnavailable,
  type ValidatedCustomerOrderDraft,
} from "./orderUtils";

const router: IRouter = Router();

async function finalizePaidRazorpayCheckout(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  expectedCustomerId?: number;
}): Promise<{ orderId: number | null; forbidden?: boolean; notFound?: boolean }> {
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`rzp-checkout:${params.razorpayOrderId}`}))`,
    );
    const [checkout] = await tx
      .select()
      .from(razorpayCheckoutsTable)
      .where(eq(razorpayCheckoutsTable.razorpayOrderId, params.razorpayOrderId))
      .for("update")
      .limit(1);

    if (!checkout) {
      return { orderId: null, notFound: true, notificationRows: [] };
    }
    if (
      params.expectedCustomerId !== undefined &&
      checkout.customerId !== params.expectedCustomerId
    ) {
      return { orderId: null, forbidden: true, notificationRows: [] };
    }
    if (checkout.orderId) {
      return { orderId: checkout.orderId, notificationRows: [] };
    }

    const [existingBySubmission] = await tx
      .select({ id: ordersTable.id })
      .from(ordersTable)
      .where(
        and(
          eq(ordersTable.customerId, checkout.customerId),
          eq(ordersTable.submissionKey, checkout.submissionKey),
        ),
      )
      .limit(1);

    if (existingBySubmission) {
      await tx
        .update(razorpayCheckoutsTable)
        .set({
          status: "paid",
          razorpayPaymentId: params.razorpayPaymentId,
          orderId: existingBySubmission.id,
        })
        .where(eq(razorpayCheckoutsTable.id, checkout.id));
      return { orderId: existingBySubmission.id, notificationRows: [] };
    }

    const draft = JSON.parse(checkout.payloadJson) as ValidatedCustomerOrderDraft;
    const { order, notificationRows } = await insertCustomerOrderInTx(tx, {
      customerId: checkout.customerId,
      submissionKey: checkout.submissionKey,
      draft,
      paymentMethod: "online",
      paymentStatus: "paid",
      razorpayOrderId: checkout.razorpayOrderId,
      razorpayPaymentId: params.razorpayPaymentId,
    });

    await tx
      .update(razorpayCheckoutsTable)
      .set({
        status: "paid",
        razorpayPaymentId: params.razorpayPaymentId,
        orderId: order.id,
      })
      .where(eq(razorpayCheckoutsTable.id, checkout.id));

    return { orderId: order.id, notificationRows };
  });

  if (result.notificationRows.length > 0) {
    await deliverPushNotifications(result.notificationRows);
  }
  return {
    orderId: result.orderId,
    forbidden: result.forbidden,
    notFound: result.notFound,
  };
}

// GET /payments/razorpay/config
router.get("/payments/razorpay/config", (_req, res): void => {
  res.json(
    GetRazorpayConfigResponse.parse({
      enabled: isRazorpayConfigured(),
      mode: getRazorpayMode(),
    }),
  );
});

// POST /payments/razorpay/create-order
router.post(
  "/payments/razorpay/create-order",
  requireAuth,
  requireRole("customer"),
  async (req, res): Promise<void> => {
    const creds = getRazorpayCredentials();
    if (!creds) {
      res.status(503).json({
        error: "Online UPI payment is not configured yet. Please use Cash on Delivery.",
      });
      return;
    }

    const parsed = CreateRazorpayOrderBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const resolvedAddress = await resolveValidatedSavedAddress(
      req.user!.userId,
      parsed.data,
    );
    if (!resolvedAddress.ok) {
      res.status(resolvedAddress.status).json(resolvedAddress.body);
      return;
    }

    const deliverySettings = await getActiveDeliverySettings();
    let distanceKm: number;
    let deliveryCharge: number;
    try {
      const quote = await getRoadDeliveryQuote(
        resolvedAddress.latitude,
        resolvedAddress.longitude,
        deliverySettings,
      );
      distanceKm = quote.distanceKm;
      deliveryCharge = quote.deliveryCharge;
    } catch (error) {
      await sendRoadDistanceUnavailable(
        req,
        res,
        error,
        deliverySettings.maxDistanceKm,
      );
      return;
    }

    let draftResult: Awaited<ReturnType<typeof prepareCustomerOrderDraftInTx>> | { alreadyPlaced: true };
    try {
      draftResult = await db.transaction(async (tx) => {
        const [prior] = await tx
          .select({ id: ordersTable.id })
          .from(ordersTable)
          .where(
            and(
              eq(ordersTable.customerId, req.user!.userId),
              eq(ordersTable.submissionKey, parsed.data.submissionKey),
            ),
          )
          .limit(1);
        if (prior) {
          return { alreadyPlaced: true as const };
        }
        return prepareCustomerOrderDraftInTx(tx, req.user!.userId, parsed.data, {
          ...resolvedAddress,
          distanceKm,
          deliveryCharge,
        });
      });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : "One or more selected items are unavailable",
      });
      return;
    }

    if ("alreadyPlaced" in draftResult) {
      res.status(409).json({
        error: "This order was already placed. Check My Orders.",
      });
      return;
    }
    if (!draftResult.ok) {
      res.status(draftResult.status).json(draftResult.body);
      return;
    }

    const amountPaise = Math.round(draftResult.draft.total * 100);
    if (!Number.isInteger(amountPaise) || amountPaise < 100) {
      res.status(400).json({
        error:
          "Online UPI checkout requires a payable total of at least ₹1.00. Choose Cash on Delivery for smaller totals.",
      });
      return;
    }

    let razorpayOrder: Awaited<ReturnType<typeof createRazorpayOrder>>;
    try {
      razorpayOrder = await createRazorpayOrder({
        amountPaise,
        receipt: `sr_${req.user!.userId}_${Date.now()}`,
        notes: {
          customerId: String(req.user!.userId),
          submissionKey: parsed.data.submissionKey,
        },
      });
    } catch (error) {
      if (error instanceof RazorpayError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      res.status(502).json({ error: "Could not initialize UPI payment. Please try again." });
      return;
    }

    await db.insert(razorpayCheckoutsTable).values({
      razorpayOrderId: razorpayOrder.id,
      customerId: req.user!.userId,
      submissionKey: parsed.data.submissionKey,
      amountPaise,
      currency: razorpayOrder.currency,
      payloadJson: JSON.stringify(draftResult.draft),
      status: "created",
    });

    const [customer] = await db
      .select({ name: usersTable.name, email: usersTable.email })
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.userId))
      .limit(1);

    res.json(
      CreateRazorpayOrderResponse.parse({
        keyId: creds.keyId,
        razorpayOrderId: razorpayOrder.id,
        amountPaise,
        currency: razorpayOrder.currency,
        businessName: "Shaik's Royal Sea Foods",
        customerPrefill: {
          name: customer?.name || "Customer",
          email: customer?.email || "",
          contact: resolvedAddress.deliveryPhone,
        },
      }),
    );
  },
);

// POST /payments/razorpay/verify
router.post(
  "/payments/razorpay/verify",
  requireAuth,
  requireRole("customer"),
  async (req, res): Promise<void> => {
    const parsed = VerifyRazorpayPaymentBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = parsed.data;
    const validSignature = verifyRazorpayPaymentSignature({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    });
    if (!validSignature) {
      res.status(400).json({
        error: "Payment signature could not be verified. Order was not confirmed.",
      });
      return;
    }

    const finalized = await finalizePaidRazorpayCheckout({
      razorpayOrderId,
      razorpayPaymentId,
      expectedCustomerId: req.user!.userId,
    });

    if (finalized.notFound) {
      res.status(404).json({ error: "Payment session not found." });
      return;
    }
    if (finalized.forbidden) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    if (!finalized.orderId) {
      res.status(500).json({ error: "Could not finalize paid order." });
      return;
    }

    const order = await buildOrderResponse(finalized.orderId);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    res.json(VerifyRazorpayPaymentResponse.parse(order));
  },
);

// POST /payments/razorpay/fail
router.post(
  "/payments/razorpay/fail",
  requireAuth,
  requireRole("customer"),
  async (req, res): Promise<void> => {
    const parsed = RecordRazorpayFailureBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    await db
      .update(razorpayCheckoutsTable)
      .set({
        status: "failed",
        failureReason: parsed.data.reason?.trim() || "Payment cancelled by customer",
      })
      .where(
        and(
          eq(razorpayCheckoutsTable.razorpayOrderId, parsed.data.razorpayOrderId),
          eq(razorpayCheckoutsTable.customerId, req.user!.userId),
          eq(razorpayCheckoutsTable.status, "created"),
        ),
      );

    res.json({ recorded: true });
  },
);

// POST /payments/razorpay/reconcile
router.post(
  "/payments/razorpay/reconcile",
  requireAuth,
  requireRole("customer"),
  async (req, res): Promise<void> => {
    const parsed = ReconcileRazorpayOrderBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { razorpayOrderId } = parsed.data;
    const [checkout] = await db
      .select()
      .from(razorpayCheckoutsTable)
      .where(eq(razorpayCheckoutsTable.razorpayOrderId, razorpayOrderId))
      .limit(1);

    if (!checkout) {
      res.status(404).json({ error: "Payment session not found." });
      return;
    }
    if (checkout.customerId !== req.user!.userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    if (checkout.orderId) {
      const existingOrder = await buildOrderResponse(checkout.orderId);
      res.json(
        ReconcileRazorpayOrderResponse.parse({
          paid: Boolean(existingOrder),
          order: existingOrder ?? null,
        }),
      );
      return;
    }

    if (!isRazorpayConfigured()) {
      res.json(ReconcileRazorpayOrderResponse.parse({ paid: false, order: null }));
      return;
    }

    try {
      const payments = await fetchRazorpayOrderPayments(razorpayOrderId);
      const capturedPayment = payments.find((item) => item.status === "captured");
      if (!capturedPayment) {
        res.json(ReconcileRazorpayOrderResponse.parse({ paid: false, order: null }));
        return;
      }

      const finalized = await finalizePaidRazorpayCheckout({
        razorpayOrderId,
        razorpayPaymentId: capturedPayment.id,
        expectedCustomerId: req.user!.userId,
      });
      if (!finalized.orderId) {
        res.json(ReconcileRazorpayOrderResponse.parse({ paid: false, order: null }));
        return;
      }
      const order = await buildOrderResponse(finalized.orderId);
      res.json(
        ReconcileRazorpayOrderResponse.parse({
          paid: Boolean(order),
          order: order ?? null,
        }),
      );
    } catch {
      res.json(ReconcileRazorpayOrderResponse.parse({ paid: false, order: null }));
    }
  },
);

// POST /payments/razorpay/webhook
router.post("/payments/razorpay/webhook", async (req, res): Promise<void> => {
  const signature = req.get("x-razorpay-signature")?.trim() ?? "";
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || !verifyRazorpayWebhookSignature({ rawBody, signature })) {
    res.status(400).json({ error: "Invalid webhook signature" });
    return;
  }

  const event = req.body as {
    event?: string;
    payload?: {
      payment?: { entity?: { id?: string; order_id?: string } };
      refund?: { entity?: { id?: string; payment_id?: string; status?: string } };
    };
  };

  if (event?.event === "payment.captured") {
    const razorpayOrderId = event.payload?.payment?.entity?.order_id;
    const razorpayPaymentId = event.payload?.payment?.entity?.id;
    if (razorpayOrderId && razorpayPaymentId) {
      await finalizePaidRazorpayCheckout({ razorpayOrderId, razorpayPaymentId });
    }
  } else if (event?.event === "refund.processed") {
    const refundEntity = event.payload?.refund?.entity;
    if (refundEntity?.payment_id) {
      await db
        .update(ordersTable)
        .set({
          refundStatus: "processed",
          ...(refundEntity.id ? { razorpayRefundId: refundEntity.id } : {}),
        })
        .where(eq(ordersTable.razorpayPaymentId, refundEntity.payment_id));
      await db
        .update(razorpayCheckoutsTable)
        .set({
          status: "refunded",
          refundStatus: "processed",
          ...(refundEntity.id ? { razorpayRefundId: refundEntity.id } : {}),
        })
        .where(eq(razorpayCheckoutsTable.razorpayPaymentId, refundEntity.payment_id));
    }
  }

  res.json({ ok: true });
});

export default router;
