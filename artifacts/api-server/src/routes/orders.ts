import { Router, type IRouter } from "express";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { eq, and, sql, desc, inArray, isNull, gte } from "drizzle-orm";
import {
  db,
  ordersTable,
  orderItemsTable,
  productsTable,
  usersTable,
  orderAssignmentOffersTable,
  orderStatusHistoryTable,
  orderDeliveryOtpsTable,
} from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import {
  haversineKm,
  calcDeliveryCharge,
  HUB_LAT,
  HUB_LNG,
} from "../lib/delivery";
import {
  ListOrdersQueryParams,
  ListOrdersResponse,
  CreateOrderBody,
  CreateOrderResponse,
  GetOrderParams,
  GetOrderResponse,
  AssignOrderParams,
  UpdateOrderStatusParams,
  UpdateOrderStatusBody,
  UpdateOrderStatusResponse,
  CancelOrderParams,
  CancelOrderBody,
  CancelOrderResponse,
  MarkCashCollectedParams,
  RequestDeliveryOtpParams,
  RequestDeliveryOtpResponse,
  VerifyDeliveryOtpParams,
  VerifyDeliveryOtpBody,
  VerifyDeliveryOtpResponse,
  ListOrderAssignmentOffersParams,
  ListOrderAssignmentOffersResponse,
  CreateOrderAssignmentOfferParams,
  CreateOrderAssignmentOfferBody,
  CreateOrderAssignmentOfferResponse,
  RespondToAssignmentOfferParams,
  RespondToAssignmentOfferBody,
  RespondToAssignmentOfferResponse,
  ListOrderStatusHistoryParams,
  ListOrderStatusHistoryResponse,
  GetMyAssignmentOffersResponse,
} from "@workspace/api-zod";
import { buildOrderResponse } from "./orderUtils";
import { EmailDeliveryError, sendDeliveryOtpEmail } from "../lib/emailOtp";
import {
  deliverPushNotifications,
  notifyUsers,
  persistNotifications,
} from "../lib/notifications";

const router: IRouter = Router();
const DELIVERY_OTP_EXPIRY_SECONDS = 10 * 60;
const DELIVERY_OTP_RESEND_SECONDS = 60;
const DELIVERY_OTP_HOURLY_LIMIT = 5;
const DELIVERY_OTP_MAX_ATTEMPTS = 5;

const ADMIN_REJECTION_REASONS: Record<string, string> = {
  product_unavailable:
    "Sorry for the inconvenience — one or more products are not available right now.",
  no_executive_available:
    "Sorry for the inconvenience — no delivery executive is available for this order.",
  delivery_slot_unavailable:
    "Sorry for the inconvenience — the selected delivery time is unavailable.",
  outside_delivery_area:
    "Sorry for the inconvenience — this delivery address is outside our service area.",
  unable_to_fulfil:
    "Sorry for the inconvenience — we are unable to fulfil this order at this time.",
  order_details_issue:
    "Sorry for the inconvenience — we need to resolve an issue with the order details.",
};

const EXECUTIVE_REJECTION_REASONS: Record<string, string> = {
  schedule_conflict: "Schedule conflict",
  vehicle_issue: "Vehicle issue",
  outside_delivery_area: "Delivery location is outside my service area",
  unable_to_contact_customer: "Unable to contact the customer",
  personal_emergency: "Personal emergency",
};

const toAssignmentOffer = (row: {
  offer: typeof orderAssignmentOffersTable.$inferSelect;
  executiveName: string;
}) => ({
  ...row.offer,
  executiveName: row.executiveName,
});

function isActiveOfferConflict(error: unknown): boolean {
  let cause = error;
  while (typeof cause === "object" && cause !== null) {
    const databaseError = cause as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (
      databaseError.code === "23505" &&
      databaseError.constraint === "assignment_offers_one_active_per_order_idx"
    ) {
      return true;
    }
    cause = databaseError.cause;
  }
  return false;
}

function isActiveDeliveryOtpConflict(error: unknown): boolean {
  let cause = error;
  while (typeof cause === "object" && cause !== null) {
    const databaseError = cause as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (
      databaseError.code === "23505" &&
      databaseError.constraint ===
        "order_delivery_otps_one_active_per_order_idx"
    ) {
      return true;
    }
    cause = databaseError.cause;
  }
  return false;
}

async function recordStatusChange(
  executor: Pick<typeof db, "insert">,
  orderId: number,
  fromStatus: typeof ordersTable.$inferSelect.status | null,
  toStatus: typeof ordersTable.$inferSelect.status,
  changedById: number | null,
  note: string,
): Promise<void> {
  await executor.insert(orderStatusHistoryTable).values({
    orderId,
    fromStatus,
    toStatus,
    changedById,
    note,
  });
}

function normalizeIndianPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  const local =
    digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(local)) return null;
  return `91${local}`;
}

function deliveryOtpHash(
  orderId: number,
  executiveId: number,
  code: string,
): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required to protect delivery codes");
  return createHmac("sha256", secret)
    .update(`delivery:${orderId}:${executiveId}:${code}`)
    .digest("hex");
}

function deliveryOtpMatches(
  orderId: number,
  executiveId: number,
  code: string,
  storedHash: string,
): boolean {
  const expected = Buffer.from(storedHash, "hex");
  const actual = Buffer.from(deliveryOtpHash(orderId, executiveId, code), "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function getRejectionReason(
  reason: string | undefined,
  customReason: string | undefined,
  predefined: Record<string, string>,
): string | null {
  if (reason === "other") {
    const custom = customReason?.trim();
    return custom ? `Other: ${custom}` : null;
  }
  return reason ? predefined[reason] ?? null : null;
}

// GET /orders
router.get("/orders", requireAuth, async (req, res): Promise<void> => {
  const queryParams = ListOrdersQueryParams.safeParse(req.query);
  const filters: any[] = [];

  if (req.user!.role === "customer") {
    filters.push(eq(ordersTable.customerId, req.user!.userId));
  }
  if (req.user!.role === "executive") {
    filters.push(eq(ordersTable.executiveId, req.user!.userId));
  }

  if (queryParams.success) {
    if (queryParams.data.status) {
      filters.push(sql`${ordersTable.status} = ${queryParams.data.status}`);
    }
    if (queryParams.data.date) {
      const dateStr =
        queryParams.data.date instanceof Date
          ? queryParams.data.date.toISOString().slice(0, 10)
          : String(queryParams.data.date);
      filters.push(sql`${ordersTable.deliveryDate} = ${dateStr}`);
    }
    if (queryParams.data.executiveId) {
      filters.push(eq(ordersTable.executiveId, queryParams.data.executiveId));
    }
  }

  const rows = await db
    .select()
    .from(ordersTable)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(sql`${ordersTable.createdAt} desc`);

  const orders = await Promise.all(rows.map((r) => buildOrderResponse(r.id)));
  res.json(ListOrdersResponse.parse(orders.filter(Boolean)));
});

// POST /orders
router.post(
  "/orders",
  requireAuth,
  requireRole("customer"),
  async (req, res): Promise<void> => {
    const parsed = CreateOrderBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const {
      timeslotId,
      mobileNumber,
      deliveryAddress,
      latitude,
      longitude,
      paymentMethod,
      notes,
      items,
    } = parsed.data;
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      res.status(400).json({
        error: "Enter valid delivery coordinates before placing the order",
      });
      return;
    }

    const deliveryPhone = normalizeIndianPhone(mobileNumber);
    if (!deliveryPhone) {
      res.status(400).json({ error: "Enter a valid Indian mobile number" });
      return;
    }
    // Orval coerces format:date to Date object; convert back to YYYY-MM-DD string for DB
    const deliveryDate =
      parsed.data.deliveryDate instanceof Date
        ? parsed.data.deliveryDate.toISOString().slice(0, 10)
        : String(parsed.data.deliveryDate);

    // Calculate delivery distance and charge
    const distanceKm = haversineKm(HUB_LAT, HUB_LNG, latitude, longitude);
    const deliveryCharge = calcDeliveryCharge(distanceKm);

    // Calculate subtotal from products
    let subtotal = 0;
    const itemsWithPrices = await Promise.all(
      items.map(async (item) => {
        const [product] = await db
          .select()
          .from(productsTable)
          .where(eq(productsTable.id, item.productId))
          .limit(1);
        if (!product || product.archivedAt || !product.inStock) {
          throw new Error(`Product ${item.productId} is unavailable`);
        }
        const pack = product.packOptions.find((option) => option.id === item.packOptionId)
          ?? (item.packOptionId === "default"
            ? product.packOptions.find((option) => option.weightGrams === Math.round(item.weightKg * 1000))
            : undefined);
        if (!pack) throw new Error(`Pack option ${item.packOptionId} is unavailable`);
        const quantity = item.quantity;
        const weightKg = (pack.weightGrams / 1000) * quantity;
        const total = pack.price * quantity;
        subtotal += total;
        return {
          productId: item.productId,
          weightKg,
          pricePerKg: total / weightKg,
          packOptionId: pack.id,
          packLabel: quantity > 1 ? `${pack.label} × ${quantity}` : pack.label,
          unitPrice: pack.price,
          total,
        };
      }),
    );

    const total = subtotal + deliveryCharge;

    const { order, notificationRows } = await db.transaction(async (tx) => {
      const [order] = await tx
        .insert(ordersTable)
        .values({
          customerId: req.user!.userId,
          timeslotId,
          deliveryDate,
          deliveryPhone,
          deliveryAddress,
          latitude,
          longitude,
          distanceKm,
          deliveryCharge,
          subtotal,
          total,
          paymentMethod,
          paymentStatus: paymentMethod === "online" ? "paid" : "pending",
          status: "pending",
          notes: notes ?? null,
        })
        .returning();

      await tx
        .insert(orderItemsTable)
        .values(
          itemsWithPrices.map((item) => ({ orderId: order.id, ...item })),
        );
      await recordStatusChange(
        tx,
        order.id,
        null,
        "pending",
        req.user!.userId,
        "Order placed by customer",
      );

      const admins = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.role, "admin"));
      const notification = {
        orderId: order.id,
        type: "order_placed",
        title: "New order received",
        body: `Order #${order.id} is waiting for confirmation.`,
        url: `/admin/orders/${order.id}`,
        data: { orderId: order.id },
      };
      const notificationRows = await persistNotifications(
        tx,
        [...admins.map((admin) => admin.id), req.user!.userId],
        notification,
      );
      return { order, notificationRows };
    });
    await deliverPushNotifications(notificationRows);

    const orderData = await buildOrderResponse(order.id);
    res.status(201).json(CreateOrderResponse.parse(orderData));
  },
);

// GET /orders/:id
router.get("/orders/:id", requireAuth, async (req, res): Promise<void> => {
  const params = GetOrderParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const order = await buildOrderResponse(params.data.id);
  if (!order) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  if (
    (req.user!.role === "customer" &&
      order.customerId !== req.user!.userId) ||
    (req.user!.role === "executive" &&
      order.executiveId !== req.user!.userId)
  ) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  res.json(GetOrderResponse.parse(order));
});

// PATCH /orders/:id/assign (admin)
router.patch(
  "/orders/:id/assign",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const params = AssignOrderParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    res.status(409).json({
      error:
        "Assignment is automatic when the invited delivery executive accepts the request",
    });
  },
);

// GET /orders/:id/assignment-offers (admin)
router.get(
  "/orders/:id/assignment-offers",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const params = ListOrderAssignmentOffersParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const rows = await db
      .select({
        offer: orderAssignmentOffersTable,
        executiveName: usersTable.name,
      })
      .from(orderAssignmentOffersTable)
      .innerJoin(
        usersTable,
        eq(orderAssignmentOffersTable.executiveId, usersTable.id),
      )
      .where(eq(orderAssignmentOffersTable.orderId, params.data.id))
      .orderBy(desc(orderAssignmentOffersTable.createdAt));
    res.json(
      ListOrderAssignmentOffersResponse.parse(rows.map(toAssignmentOffer)),
    );
  },
);

// POST /orders/:id/assignment-offers (admin)
router.post(
  "/orders/:id/assignment-offers",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const params = CreateOrderAssignmentOfferParams.safeParse(req.params);
    const parsed = CreateOrderAssignmentOfferBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [order] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (order.status !== "confirmed") {
      res.status(409).json({
        error: "Only confirmed orders can be offered to a delivery person",
      });
      return;
    }
    const [executive] = await db
      .select({ id: usersTable.id, name: usersTable.name })
      .from(usersTable)
      .where(
        and(
          eq(usersTable.id, parsed.data.executiveId),
          eq(usersTable.role, "executive"),
        ),
      )
      .limit(1);
    if (!executive) {
      res.status(404).json({ error: "Delivery person not found" });
      return;
    }
    const [activeOffer] = await db
      .select({ id: orderAssignmentOffersTable.id })
      .from(orderAssignmentOffersTable)
      .where(
        and(
          eq(orderAssignmentOffersTable.orderId, order.id),
          inArray(orderAssignmentOffersTable.status, ["offered", "accepted"]),
        ),
      )
      .limit(1);
    if (activeOffer) {
      res.status(409).json({
        error:
          "A delivery offer is already awaiting a response or admin confirmation",
      });
      return;
    }
    let offer: typeof orderAssignmentOffersTable.$inferSelect;
    try {
      [offer] = await db
        .insert(orderAssignmentOffersTable)
        .values({
          orderId: order.id,
          executiveId: executive.id,
          offeredById: req.user!.userId,
        })
        .returning();
    } catch (error) {
      if (!isActiveOfferConflict(error)) throw error;
      res.status(409).json({
        error:
          "A delivery offer is already awaiting a response or admin confirmation",
      });
      return;
    }
    await notifyUsers([executive.id], {
      orderId: order.id,
      type: "assignment_offer",
      title: "New delivery request",
      body: `Order #${order.id} is available for delivery. Accept or reject it in your portal.`,
      url: "/executive",
      data: { orderId: order.id, offerId: offer.id },
    });
    res.status(201).json(
      CreateOrderAssignmentOfferResponse.parse({
        ...offer,
        executiveName: executive.name,
      }),
    );
  },
);

// GET /executives/me/assignment-offers
router.get(
  "/executives/me/assignment-offers",
  requireAuth,
  requireRole("executive"),
  async (req, res): Promise<void> => {
    const rows = await db
      .select({
        offer: orderAssignmentOffersTable,
        executiveName: usersTable.name,
      })
      .from(orderAssignmentOffersTable)
      .innerJoin(
        usersTable,
        eq(orderAssignmentOffersTable.executiveId, usersTable.id),
      )
      .where(
        and(
          eq(orderAssignmentOffersTable.executiveId, req.user!.userId),
          eq(orderAssignmentOffersTable.status, "offered"),
        ),
      )
      .orderBy(desc(orderAssignmentOffersTable.createdAt));

    const offers = await Promise.all(
      rows.map(async (row) => {
        const order = await buildOrderResponse(row.offer.orderId);
        if (!order || order.status !== "confirmed") return null;
        return { offer: toAssignmentOffer(row), order };
      }),
    );
    res.json(GetMyAssignmentOffersResponse.parse(offers.filter(Boolean)));
  },
);

// PATCH /orders/:id/assignment-offers/:offerId/respond (executive)
router.patch(
  "/orders/:id/assignment-offers/:offerId/respond",
  requireAuth,
  requireRole("executive"),
  async (req, res): Promise<void> => {
    const params = RespondToAssignmentOfferParams.safeParse(req.params);
    const parsed = RespondToAssignmentOfferBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [offer] = await db
      .select()
      .from(orderAssignmentOffersTable)
      .where(
        and(
          eq(orderAssignmentOffersTable.id, params.data.offerId),
          eq(orderAssignmentOffersTable.orderId, params.data.id),
          eq(orderAssignmentOffersTable.executiveId, req.user!.userId),
        ),
      )
      .limit(1);
    if (!offer || offer.status !== "offered") {
      res.status(404).json({ error: "Pending delivery offer not found" });
      return;
    }
    const [order] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, offer.orderId))
      .limit(1);
    if (!order || order.status !== "confirmed") {
      res.status(409).json({
        error: "This order is no longer available for delivery acceptance",
      });
      return;
    }
    const [executive] = await db
      .select({ name: usersTable.name })
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.userId))
      .limit(1);
    const nextStatus =
      parsed.data.response === "accept" ? "accepted" : "rejected";
    const responseNote =
      parsed.data.response === "reject"
        ? getRejectionReason(
            parsed.data.reason,
            parsed.data.customReason,
            EXECUTIVE_REJECTION_REASONS,
          )
        : null;
    if (parsed.data.response === "reject" && !responseNote) {
      res.status(400).json({
        error: "Select a rejection reason and provide text for Other",
      });
      return;
    }

    let notificationRows:
      | Awaited<ReturnType<typeof persistNotifications>>
      | null = null;
    let updatedOffer: typeof orderAssignmentOffersTable.$inferSelect | null =
      null;
    try {
      const result = await db.transaction(async (tx) => {
        const [savedOffer] = await tx
          .update(orderAssignmentOffersTable)
          .set({
            status: nextStatus,
            responseNote,
            respondedAt: new Date(),
          })
          .where(
            and(
              eq(orderAssignmentOffersTable.id, offer.id),
              eq(orderAssignmentOffersTable.status, "offered"),
            ),
          )
          .returning();
        if (!savedOffer) return null;

        if (nextStatus === "accepted") {
          const [updatedOrder] = await tx
            .update(ordersTable)
            .set({
              executiveId: req.user!.userId,
              status: "out_for_delivery",
            })
            .where(
              and(
                eq(ordersTable.id, order.id),
                eq(ordersTable.status, "confirmed"),
                isNull(ordersTable.executiveId),
              ),
            )
            .returning({ id: ordersTable.id });
          if (!updatedOrder) {
            throw new Error("ASSIGNMENT_OFFER_CONFLICT");
          }

          await recordStatusChange(
            tx,
            order.id,
            "confirmed",
            "out_for_delivery",
            req.user!.userId,
            `${executive?.name ?? "Delivery executive"} accepted the invitation; packed and out for delivery`,
          );
          const customerRows = await persistNotifications(
            tx,
            [order.customerId],
            {
              orderId: order.id,
              type: "out_for_delivery",
              title: "Packed and out for delivery",
              body: `Your order is packed and on its way with ${executive?.name ?? "your delivery executive"}.`,
              url: `/orders/${order.id}`,
              data: { orderId: order.id },
            },
          );
          const admins = await tx
            .select({ id: usersTable.id })
            .from(usersTable)
            .where(eq(usersTable.role, "admin"));
          const adminRows = await persistNotifications(
            tx,
            admins.map((admin) => admin.id),
            {
              orderId: order.id,
              type: "assignment_accepted",
              title: "Executive accepted — out for delivery",
              body: `${executive?.name ?? "A delivery executive"} accepted order #${order.id}. It is now packed and out for delivery.`,
              url: `/admin/orders/${order.id}`,
              data: {
                orderId: order.id,
                offerId: offer.id,
                executiveId: req.user!.userId,
              },
            },
          );
          return {
            offer: savedOffer,
            notifications: [...customerRows, ...adminRows],
          };
        }

        const admins = await tx
          .select({ id: usersTable.id })
          .from(usersTable)
          .where(eq(usersTable.role, "admin"));
        const adminRows = await persistNotifications(
          tx,
          admins.map((admin) => admin.id),
          {
            orderId: order.id,
            type: "assignment_rejected",
            title: "Delivery offer rejected",
            body: `${executive?.name ?? "A delivery executive"} rejected order #${order.id}: ${responseNote}`,
            url: `/admin/orders/${order.id}`,
            data: {
              orderId: order.id,
              offerId: offer.id,
              executiveId: req.user!.userId,
            },
          },
        );
        return { offer: savedOffer, notifications: adminRows };
      });
      if (result) {
        updatedOffer = result.offer;
        notificationRows = result.notifications;
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "ASSIGNMENT_OFFER_CONFLICT"
      ) {
        res.status(409).json({
          error: "This order changed before the delivery response was saved",
        });
        return;
      }
      throw error;
    }
    if (!updatedOffer || !notificationRows) {
      res
        .status(409)
        .json({ error: "This delivery offer has already been answered" });
      return;
    }
    await deliverPushNotifications(notificationRows);
    res.json(
      RespondToAssignmentOfferResponse.parse({
        ...updatedOffer,
        executiveName: executive?.name ?? "",
      }),
    );
  },
);

// GET /orders/:id/status-history
router.get(
  "/orders/:id/status-history",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = ListOrderStatusHistoryParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [order] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (
      (req.user!.role === "customer" &&
        order.customerId !== req.user!.userId) ||
      (req.user!.role === "executive" && order.executiveId !== req.user!.userId)
    ) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const rows = await db
      .select({
        history: orderStatusHistoryTable,
        changedByName: usersTable.name,
      })
      .from(orderStatusHistoryTable)
      .leftJoin(
        usersTable,
        eq(orderStatusHistoryTable.changedById, usersTable.id),
      )
      .where(eq(orderStatusHistoryTable.orderId, order.id))
      .orderBy(orderStatusHistoryTable.createdAt);
    res.json(
      ListOrderStatusHistoryResponse.parse(
        rows.map((row) => ({
          ...row.history,
          changedByName: row.changedByName,
        })),
      ),
    );
  },
);

// PATCH /orders/:id/status
router.patch(
  "/orders/:id/status",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = UpdateOrderStatusParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = UpdateOrderStatusBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [currentOrder] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!currentOrder) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    const nextStatus = parsed.data.status;
    let transitionNote = "";
    if (req.user!.role === "admin") {
      if (currentOrder.status === "pending" && nextStatus === "confirmed") {
        transitionNote = "Order confirmed by admin";
      } else {
        res.status(409).json({
          error:
            "Admin can confirm an order here; reject it with a reason using the reject action",
        });
        return;
      }
    } else if (req.user!.role === "executive") {
      if (currentOrder.executiveId !== req.user!.userId) {
        res.status(403).json({ error: "This order is not assigned to you" });
        return;
      }
      if (
        currentOrder.status === "assigned" &&
        nextStatus === "out_for_delivery"
      ) {
        transitionNote = "Delivery person started the delivery";
      } else {
        res.status(409).json({
          error:
            "Delivery can be completed only after the customer delivery code is verified",
        });
        return;
      }
    } else {
      res.status(403).json({ error: "Customers cannot change order status" });
      return;
    }

    const notification =
      nextStatus === "confirmed"
        ? {
            type: "order_confirmed",
            title: "Order confirmed",
            body: "Your order is confirmed and is being prepared.",
          }
        : {
            type: "out_for_delivery",
            title: "Out for delivery",
            body: "Your order is packed and on its way to you.",
          };
    const notificationRows = await db.transaction(async (tx) => {
      const [updatedOrder] = await tx
        .update(ordersTable)
        .set({ status: nextStatus })
        .where(
          and(
            eq(ordersTable.id, params.data.id),
            eq(ordersTable.status, currentOrder.status),
          ),
        )
        .returning({ id: ordersTable.id });
      if (!updatedOrder) return null;

      await recordStatusChange(
        tx,
        currentOrder.id,
        currentOrder.status,
        nextStatus,
        req.user!.userId,
        transitionNote,
      );
      return persistNotifications(tx, [currentOrder.customerId], {
        orderId: currentOrder.id,
        ...notification,
        url: `/orders/${currentOrder.id}`,
        data: { orderId: currentOrder.id },
      });
    });
    if (!notificationRows) {
      res.status(409).json({ error: "This order has already changed" });
      return;
    }
    await deliverPushNotifications(notificationRows);

    const order = await buildOrderResponse(params.data.id);
    res.json(UpdateOrderStatusResponse.parse(order));
  },
);

// PATCH /orders/:id/cancel
router.patch(
  "/orders/:id/cancel",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = CancelOrderParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const parsed = CancelOrderBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [currentOrder] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!currentOrder) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (
      req.user!.role === "customer" &&
      currentOrder.customerId !== req.user!.userId
    ) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    if (req.user!.role !== "customer" && req.user!.role !== "admin") {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const isAdminReject = req.user!.role === "admin";
    if (
      (isAdminReject &&
        currentOrder.status !== "pending" &&
        currentOrder.status !== "confirmed") ||
      (!isAdminReject && currentOrder.status !== "pending")
    ) {
      res.status(409).json({ error: "This order can no longer be cancelled" });
      return;
    }
    const reason = isAdminReject
      ? getRejectionReason(
          parsed.data.reason,
          parsed.data.customReason,
          ADMIN_REJECTION_REASONS,
        )
      : null;
    if (isAdminReject && !reason) {
      res.status(400).json({
        error: "Select a rejection reason and provide text for Other",
      });
      return;
    }
    const nextStatus = isAdminReject ? "rejected" : "cancelled";
    const historyNote = isAdminReject
      ? `Order rejected by admin: ${reason}`
      : "Order cancelled by customer";
    const notificationRows = await db.transaction(async (tx) => {
      const [updatedOrder] = await tx
        .update(ordersTable)
        .set({ status: nextStatus })
        .where(
          and(
            eq(ordersTable.id, params.data.id),
            eq(ordersTable.status, currentOrder.status),
          ),
        )
        .returning({ id: ordersTable.id });
      if (!updatedOrder) return null;

      await recordStatusChange(
        tx,
        currentOrder.id,
        currentOrder.status,
        nextStatus,
        req.user!.userId,
        historyNote,
      );
      if (isAdminReject) {
        await tx
          .update(orderAssignmentOffersTable)
          .set({ status: "withdrawn", respondedAt: new Date() })
          .where(
            and(
              eq(orderAssignmentOffersTable.orderId, currentOrder.id),
              eq(orderAssignmentOffersTable.status, "offered"),
            ),
          );
      }
      const customerNotificationRows = await persistNotifications(
        tx,
        [currentOrder.customerId],
        {
          orderId: currentOrder.id,
          type: "cancelled",
          title: isAdminReject ? "Order not accepted" : "Order cancelled",
          body: isAdminReject
            ? reason!
            : "Your order has been cancelled.",
          url: `/orders/${currentOrder.id}`,
          data: { orderId: currentOrder.id },
        },
      );
      if (isAdminReject) return customerNotificationRows;

      const admins = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.role, "admin"));
      const adminNotificationRows = await persistNotifications(
        tx,
        admins.map((admin) => admin.id),
        {
          orderId: currentOrder.id,
          type: "customer_cancelled",
          title: "Order cancelled by customer",
          body: `Order #${currentOrder.id} was cancelled by the customer.`,
          url: `/admin/orders/${currentOrder.id}`,
          data: { orderId: currentOrder.id },
        },
      );
      return [...customerNotificationRows, ...adminNotificationRows];
    });
    if (!notificationRows) {
      res.status(409).json({ error: "This order has already changed" });
      return;
    }
    await deliverPushNotifications(notificationRows);
    const order = await buildOrderResponse(params.data.id);
    res.json(CancelOrderResponse.parse(order));
  },
);

// POST /orders/:id/delivery-otp (assigned executive)
router.post(
  "/orders/:id/delivery-otp",
  requireAuth,
  requireRole("executive"),
  async (req, res): Promise<void> => {
    const params = RequestDeliveryOtpParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [order] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (
      order.executiveId !== req.user!.userId ||
      order.status !== "out_for_delivery"
    ) {
      res.status(403).json({
        error: "Only the assigned executive can request a delivery code",
      });
      return;
    }
    const [customer] = await db
      .select({ email: usersTable.email })
      .from(usersTable)
      .where(eq(usersTable.id, order.customerId))
      .limit(1);
    if (!customer?.email) {
      res.status(409).json({
        error: "This customer account has no email address for delivery verification",
      });
      return;
    }

    const now = new Date();
    const recentCodes = await db
      .select({
        createdAt: orderDeliveryOtpsTable.createdAt,
      })
      .from(orderDeliveryOtpsTable)
      .where(
        and(
          eq(orderDeliveryOtpsTable.orderId, order.id),
          gte(
            orderDeliveryOtpsTable.createdAt,
            new Date(now.getTime() - 60 * 60 * 1000),
          ),
        ),
      )
      .orderBy(desc(orderDeliveryOtpsTable.createdAt));
    const latestRequest = recentCodes[0];
    if (
      latestRequest &&
      now.getTime() - latestRequest.createdAt.getTime() <
        DELIVERY_OTP_RESEND_SECONDS * 1000
    ) {
      res.status(429).json({
        error: "Please wait before requesting another delivery code",
      });
      return;
    }
    if (recentCodes.length >= DELIVERY_OTP_HOURLY_LIMIT) {
      res.status(429).json({
        error: "Too many delivery code requests for this order. Try again later.",
      });
      return;
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    let otpRecord: typeof orderDeliveryOtpsTable.$inferSelect;
    try {
      [otpRecord] = await db.transaction(async (tx) => {
        await tx
          .update(orderDeliveryOtpsTable)
          .set({ invalidatedAt: now })
          .where(
            and(
              eq(orderDeliveryOtpsTable.orderId, order.id),
              isNull(orderDeliveryOtpsTable.consumedAt),
              isNull(orderDeliveryOtpsTable.invalidatedAt),
            ),
          );
        return tx
          .insert(orderDeliveryOtpsTable)
          .values({
            orderId: order.id,
            executiveId: req.user!.userId,
            codeHash: deliveryOtpHash(order.id, req.user!.userId, code),
            expiresAt: new Date(
              now.getTime() + DELIVERY_OTP_EXPIRY_SECONDS * 1000,
            ),
          })
          .returning();
      });
    } catch (error) {
      if (!isActiveDeliveryOtpConflict(error)) throw error;
      req.log.warn({ err: error, orderId: order.id }, "Delivery code request conflict");
      res.status(429).json({
        error: "A delivery code was just requested. Wait before trying again.",
      });
      return;
    }

    try {
      await sendDeliveryOtpEmail(customer.email, code, order.id);
    } catch (error) {
      await db
        .update(orderDeliveryOtpsTable)
        .set({ invalidatedAt: new Date() })
        .where(eq(orderDeliveryOtpsTable.id, otpRecord.id));
      req.log.error({ err: error, orderId: order.id }, "Delivery code email failed");
      res.status(error instanceof EmailDeliveryError ? 503 : 500).json({
        error: "Could not send the delivery code email. Please try again.",
      });
      return;
    }

    res.json(
      RequestDeliveryOtpResponse.parse({
        message: "Delivery confirmation code sent to the customer's email",
        expiresIn: DELIVERY_OTP_EXPIRY_SECONDS,
      }),
    );
  },
);

// POST /orders/:id/verify-delivery (assigned executive)
router.post(
  "/orders/:id/verify-delivery",
  requireAuth,
  requireRole("executive"),
  async (req, res): Promise<void> => {
    const params = VerifyDeliveryOtpParams.safeParse(req.params);
    const parsed = VerifyDeliveryOtpBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [order] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (order.executiveId !== req.user!.userId) {
      res.status(403).json({ error: "This order is not assigned to you" });
      return;
    }
    if (order.status !== "out_for_delivery") {
      res.status(409).json({ error: "This order is not awaiting delivery verification" });
      return;
    }
    if (order.paymentMethod === "cod" && !parsed.data.cashReceived) {
      res.status(400).json({
        error: "Confirm that the cash payment was received before completing delivery",
      });
      return;
    }
    if (order.paymentMethod !== "cod" && parsed.data.cashReceived) {
      res.status(400).json({
        error: "Cash received can only be confirmed for cash-on-delivery orders",
      });
      return;
    }

    const now = new Date();
    const [activeOtp] = await db
      .select()
      .from(orderDeliveryOtpsTable)
      .where(
        and(
          eq(orderDeliveryOtpsTable.orderId, order.id),
          eq(orderDeliveryOtpsTable.executiveId, req.user!.userId),
          isNull(orderDeliveryOtpsTable.consumedAt),
          isNull(orderDeliveryOtpsTable.invalidatedAt),
        ),
      )
      .orderBy(desc(orderDeliveryOtpsTable.createdAt))
      .limit(1);
    if (
      !activeOtp ||
      activeOtp.expiresAt <= now ||
      activeOtp.attemptCount >= DELIVERY_OTP_MAX_ATTEMPTS
    ) {
      res.status(401).json({ error: "Delivery code is invalid or expired" });
      return;
    }
    if (
      !deliveryOtpMatches(
        order.id,
        req.user!.userId,
        parsed.data.code,
        activeOtp.codeHash,
      )
    ) {
      await db
        .update(orderDeliveryOtpsTable)
        .set({ attemptCount: sql`${orderDeliveryOtpsTable.attemptCount} + 1` })
        .where(
          and(
            eq(orderDeliveryOtpsTable.id, activeOtp.id),
            sql`${orderDeliveryOtpsTable.attemptCount} < ${DELIVERY_OTP_MAX_ATTEMPTS}`,
            isNull(orderDeliveryOtpsTable.consumedAt),
            isNull(orderDeliveryOtpsTable.invalidatedAt),
          ),
        );
      res.status(401).json({ error: "Delivery code is invalid or expired" });
      return;
    }

    let notificationRows:
      | Awaited<ReturnType<typeof persistNotifications>>
      | null = null;
    try {
      notificationRows = await db.transaction(async (tx) => {
        const [consumedOtp] = await tx
          .update(orderDeliveryOtpsTable)
          .set({ consumedAt: now })
          .where(
            and(
              eq(orderDeliveryOtpsTable.id, activeOtp.id),
              isNull(orderDeliveryOtpsTable.consumedAt),
              isNull(orderDeliveryOtpsTable.invalidatedAt),
              gte(orderDeliveryOtpsTable.expiresAt, now),
              sql`${orderDeliveryOtpsTable.attemptCount} < ${DELIVERY_OTP_MAX_ATTEMPTS}`,
            ),
          )
          .returning({ id: orderDeliveryOtpsTable.id });
        if (!consumedOtp) {
          throw new Error("DELIVERY_VERIFY_CONFLICT");
        }

        const [updatedOrder] = await tx
          .update(ordersTable)
          .set({
            status: "delivered",
            ...(order.paymentMethod === "cod"
              ? { cashCollected: true, paymentStatus: "paid" as const }
              : {}),
          })
          .where(
            and(
              eq(ordersTable.id, order.id),
              eq(ordersTable.executiveId, req.user!.userId),
              eq(ordersTable.status, "out_for_delivery"),
            ),
          )
          .returning({ id: ordersTable.id });
        if (!updatedOrder) {
          throw new Error("DELIVERY_VERIFY_CONFLICT");
        }

        await recordStatusChange(
          tx,
          order.id,
          "out_for_delivery",
          "delivered",
          req.user!.userId,
          order.paymentMethod === "cod"
            ? "Customer delivery code verified; cash received and delivery completed"
            : "Customer delivery code verified; delivery completed",
        );
        return persistNotifications(tx, [order.customerId], {
          orderId: order.id,
          type: "delivered",
          title: "Order delivered",
          body: "Your delivery code was verified and the order was marked delivered.",
          url: `/orders/${order.id}`,
          data: { orderId: order.id },
        });
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "DELIVERY_VERIFY_CONFLICT"
      ) {
        res.status(409).json({
          error: "This delivery code or order has already been completed",
        });
        return;
      }
      req.log.error({ err: error, orderId: order.id }, "Delivery completion failed");
      res.status(500).json({ error: "Could not complete delivery. Please retry." });
      return;
    }
    if (!notificationRows) {
      res.status(409).json({
        error: "This delivery code or order has already been completed",
      });
      return;
    }
    await deliverPushNotifications(notificationRows);
    const updatedOrder = await buildOrderResponse(order.id);
    res.json(VerifyDeliveryOtpResponse.parse(updatedOrder));
  },
);

// PATCH /orders/:id/cash-collected (executive)
router.patch(
  "/orders/:id/cash-collected",
  requireAuth,
  requireRole("executive"),
  async (req, res): Promise<void> => {
    const params = MarkCashCollectedParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [currentOrder] = await db
      .select()
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!currentOrder) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (currentOrder.executiveId !== req.user!.userId) {
      res.status(403).json({ error: "This order is not assigned to you" });
      return;
    }
    res.status(409).json({
      error:
        "Cash collection is recorded only after the customer's delivery code is verified",
    });
  },
);

export default router;
