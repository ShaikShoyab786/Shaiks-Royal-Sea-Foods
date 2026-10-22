import { Router, type IRouter } from "express";
import { eq, and, sql, desc, inArray } from "drizzle-orm";
import {
  db,
  ordersTable,
  orderItemsTable,
  productsTable,
  usersTable,
  orderAssignmentOffersTable,
  orderStatusHistoryTable,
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
  AssignOrderBody,
  AssignOrderResponse,
  UpdateOrderStatusParams,
  UpdateOrderStatusBody,
  UpdateOrderStatusResponse,
  CancelOrderParams,
  CancelOrderResponse,
  MarkCashCollectedParams,
  MarkCashCollectedResponse,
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
import {
  deliverPushNotifications,
  notifyRole,
  notifyUsers,
  persistNotifications,
} from "../lib/notifications";

const router: IRouter = Router();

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

// GET /orders
router.get("/orders", requireAuth, async (req, res): Promise<void> => {
  const queryParams = ListOrdersQueryParams.safeParse(req.query);
  const filters: any[] = [];

  if (req.user!.role === "customer") {
    filters.push(eq(ordersTable.customerId, req.user!.userId));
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
  if (req.user!.role === "customer" && order.customerId !== req.user!.userId) {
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
    const parsed = AssignOrderBody.safeParse(req.body);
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
    if (currentOrder.status !== "confirmed") {
      res.status(409).json({
        error:
          "Confirm the order and get a delivery person's acceptance before marking it packed",
      });
      return;
    }
    const [acceptedOffer] = await db
      .select()
      .from(orderAssignmentOffersTable)
      .where(
        and(
          eq(orderAssignmentOffersTable.orderId, currentOrder.id),
          eq(orderAssignmentOffersTable.executiveId, parsed.data.executiveId),
          eq(orderAssignmentOffersTable.status, "accepted"),
        ),
      )
      .orderBy(desc(orderAssignmentOffersTable.respondedAt))
      .limit(1);
    if (!acceptedOffer) {
      res.status(409).json({
        error: "The selected delivery person has not accepted this order offer",
      });
      return;
    }

    const notificationRows = await db.transaction(async (tx) => {
      const [updatedOrder] = await tx
        .update(ordersTable)
        .set({ executiveId: parsed.data.executiveId, status: "assigned" })
        .where(
          and(
            eq(ordersTable.id, params.data.id),
            eq(ordersTable.status, "confirmed"),
          ),
        )
        .returning({ id: ordersTable.id });
      if (!updatedOrder) return null;

      await recordStatusChange(
        tx,
        currentOrder.id,
        currentOrder.status,
        "assigned",
        req.user!.userId,
        "Delivery person accepted; admin marked order packed",
      );
      const customerNotificationRows = await persistNotifications(
        tx,
        [currentOrder.customerId],
        {
          orderId: currentOrder.id,
          type: "order_packed",
          title: "Order packed",
          body: "Your order is packed and a delivery person has been assigned.",
          url: `/orders/${currentOrder.id}`,
          data: { orderId: currentOrder.id },
        },
      );
      const executiveNotificationRows = await persistNotifications(
        tx,
        [parsed.data.executiveId],
        {
          orderId: currentOrder.id,
          type: "order_assigned",
          title: "Order assigned to you",
          body: `Order #${currentOrder.id} is packed and ready for delivery.`,
          url: `/executive/orders/${currentOrder.id}`,
          data: { orderId: currentOrder.id },
        },
      );
      return [...customerNotificationRows, ...executiveNotificationRows];
    });
    if (!notificationRows) {
      res.status(409).json({ error: "This order has already changed" });
      return;
    }
    await deliverPushNotifications(notificationRows);

    const order = await buildOrderResponse(params.data.id);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    res.json(AssignOrderResponse.parse(order));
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
          inArray(orderAssignmentOffersTable.status, ["offered", "accepted"]),
        ),
      )
      .orderBy(desc(orderAssignmentOffersTable.createdAt));

    const offers = await Promise.all(
      rows.map(async (row) => {
        const order = await buildOrderResponse(row.offer.orderId);
        if (
          !order ||
          (row.offer.status === "accepted" && order.status !== "confirmed")
        )
          return null;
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
    const nextStatus =
      parsed.data.response === "accept" ? "accepted" : "rejected";
    const [updatedOffer] = await db
      .update(orderAssignmentOffersTable)
      .set({
        status: nextStatus,
        responseNote: parsed.data.note ?? null,
        respondedAt: new Date(),
      })
      .where(
        and(
          eq(orderAssignmentOffersTable.id, offer.id),
          eq(orderAssignmentOffersTable.status, "offered"),
        ),
      )
      .returning();
    if (!updatedOffer) {
      res
        .status(409)
        .json({ error: "This delivery offer has already been answered" });
      return;
    }
    await notifyRole("admin", {
      orderId: order.id,
      type:
        nextStatus === "accepted"
          ? "assignment_accepted"
          : "assignment_rejected",
      title:
        nextStatus === "accepted"
          ? "Delivery offer accepted"
          : "Delivery offer rejected",
      body: `A delivery person ${nextStatus} order #${order.id}.`,
      url: `/admin/orders/${order.id}`,
      data: {
        orderId: order.id,
        offerId: offer.id,
        executiveId: req.user!.userId,
      },
    });

    const [executive] = await db
      .select({ name: usersTable.name })
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.userId))
      .limit(1);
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
      } else if (
        (currentOrder.status === "pending" ||
          currentOrder.status === "confirmed") &&
        nextStatus === "cancelled"
      ) {
        transitionNote = "Order cancelled by admin";
      } else {
        res.status(409).json({
          error:
            "Admin can confirm or cancel an order here; packing requires an accepted delivery offer",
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
      } else if (
        currentOrder.status === "out_for_delivery" &&
        nextStatus === "delivered"
      ) {
        transitionNote = "Delivery person marked the order delivered";
      } else {
        res.status(409).json({
          error:
            "Delivery status must move from packed to out for delivery, then delivered",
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
        : nextStatus === "out_for_delivery"
          ? {
              type: "out_for_delivery",
              title: "Out for delivery",
              body: "Your order is on its way to you.",
            }
          : nextStatus === "delivered"
            ? {
                type: "delivered",
                title: "Order delivered",
                body: "Your order has been delivered.",
              }
            : {
                type: "cancelled",
                title: "Order cancelled",
                body: "Your order has been cancelled.",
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
    if (
      currentOrder.status !== "pending" &&
      !(req.user!.role === "admin" && currentOrder.status === "confirmed")
    ) {
      res.status(409).json({ error: "This order can no longer be cancelled" });
      return;
    }
    const notificationRows = await db.transaction(async (tx) => {
      const [updatedOrder] = await tx
        .update(ordersTable)
        .set({ status: "cancelled" })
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
        "cancelled",
        req.user!.userId,
        `Order cancelled by ${req.user!.role}`,
      );
      const customerNotificationRows = await persistNotifications(
        tx,
        [currentOrder.customerId],
        {
          orderId: currentOrder.id,
          type: "cancelled",
          title: "Order cancelled",
          body: "Your order has been cancelled.",
          url: `/orders/${currentOrder.id}`,
          data: { orderId: currentOrder.id },
        },
      );
      if (req.user!.role !== "customer") return customerNotificationRows;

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
    if (currentOrder.paymentMethod !== "cod") {
      res
        .status(409)
        .json({ error: "This order is not a cash-on-delivery order" });
      return;
    }
    if (
      currentOrder.status !== "out_for_delivery" &&
      currentOrder.status !== "delivered"
    ) {
      res.status(409).json({
        error: "Cash can be recorded only while delivering the order",
      });
      return;
    }
    await db
      .update(ordersTable)
      .set({ cashCollected: true, paymentStatus: "paid" })
      .where(eq(ordersTable.id, params.data.id));

    const order = await buildOrderResponse(params.data.id);
    if (!order) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    res.json(MarkCashCollectedResponse.parse(order));
  },
);

export default router;
