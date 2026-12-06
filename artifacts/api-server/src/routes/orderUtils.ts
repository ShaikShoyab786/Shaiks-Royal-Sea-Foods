import { and, desc, eq, gte, isNull } from "drizzle-orm";
import { db, ordersTable, orderItemsTable, productsTable, usersTable, timeslotsTable, orderDeliveryOtpsTable, orderStatusHistoryTable } from "@workspace/db";

function parseCancellationReason(note: string | null | undefined): string | null {
  if (!note) return null;
  const trimmed = note.trim();
  if (!trimmed || trimmed === "Order cancelled by customer") return null;
  if (trimmed.startsWith("Order cancelled by customer:")) {
    return trimmed.slice("Order cancelled by customer:".length).trim() || null;
  }
  if (trimmed.startsWith("Order rejected by admin:")) {
    return trimmed.slice("Order rejected by admin:".length).trim() || null;
  }
  return trimmed;
}

export async function buildOrderResponse(orderId: number) {
  const [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, orderId)).limit(1);
  if (!order) return null;

  const [customer] = order.customerId
    ? await db.select().from(usersTable).where(eq(usersTable.id, order.customerId)).limit(1)
    : [];
  const [slot] = await db.select().from(timeslotsTable).where(eq(timeslotsTable.id, order.timeslotId)).limit(1);
  const [activeDeliveryCode] = ["pending", "confirmed", "assigned", "out_for_delivery"].includes(order.status)
    ? await db
        .select({
          verifiedAt: orderDeliveryOtpsTable.verifiedAt,
        })
        .from(orderDeliveryOtpsTable)
        .where(
          and(
            eq(orderDeliveryOtpsTable.orderId, order.id),
            isNull(orderDeliveryOtpsTable.consumedAt),
            isNull(orderDeliveryOtpsTable.invalidatedAt),
            gte(orderDeliveryOtpsTable.expiresAt, new Date()),
          ),
        )
        .limit(1)
    : [];

  let executiveName: string | null = null;
  let executivePhone: string | null = null;
  if (order.executiveId) {
    const [exec] = await db
      .select({ name: usersTable.name, phone: usersTable.phone })
      .from(usersTable)
      .where(eq(usersTable.id, order.executiveId))
      .limit(1);
    executiveName = exec?.name ?? null;
    if (order.status === "assigned" || order.status === "out_for_delivery" || order.status === "delivered") {
      executivePhone = exec?.phone ?? null;
    }
  }

  const items = await db
    .select({
      id: orderItemsTable.id,
      productId: orderItemsTable.productId,
      productName: productsTable.name,
      weightKg: orderItemsTable.weightKg,
      pricePerKg: orderItemsTable.pricePerKg,
      packOptionId: orderItemsTable.packOptionId,
      packLabel: orderItemsTable.packLabel,
      unitPrice: orderItemsTable.unitPrice,
      total: orderItemsTable.total,
    })
    .from(orderItemsTable)
    .innerJoin(productsTable, eq(orderItemsTable.productId, productsTable.id))
    .where(eq(orderItemsTable.orderId, orderId));

  let cancellationReason: string | null = null;
  if (order.status === "cancelled" || order.status === "rejected") {
    const [terminalHistory] = await db
      .select({ note: orderStatusHistoryTable.note })
      .from(orderStatusHistoryTable)
      .where(
        and(
          eq(orderStatusHistoryTable.orderId, order.id),
          eq(orderStatusHistoryTable.toStatus, order.status),
        ),
      )
      .orderBy(desc(orderStatusHistoryTable.createdAt))
      .limit(1);
    cancellationReason = parseCancellationReason(terminalHistory?.note);
  }

  return {
    id: order.id,
    customerId: order.customerId,
    customerName: order.customerNameSnapshot ?? customer?.name ?? "",
    customerPhone: order.deliveryPhone || customer?.phone || "",
    orderSource: order.orderSource,
    timeslotId: order.timeslotId,
    timeslotLabel: slot?.label ?? "",
    deliveryDate: order.deliveryDate,
    deliveryAddress: order.deliveryAddress,
    recipientName: order.recipientName ?? null,
    latitude: order.latitude,
    longitude: order.longitude,
    distanceKm: order.distanceKm,
    deliveryCharge: order.deliveryCharge,
    subtotal: order.subtotal,
    couponCode: order.couponCodeSnapshot ?? null,
    couponDiscountType: order.couponDiscountTypeSnapshot ?? null,
    couponDiscountValue: order.couponDiscountValueSnapshot ?? null,
    couponDiscount: order.couponDiscount,
    total: order.total,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    status: order.status,
    executiveId: order.executiveId ?? null,
    executiveName,
    executivePhone,
    cashCollected: order.cashCollected,
    deliveryCodeRequested: Boolean(activeDeliveryCode),
    deliveryCodeVerified: Boolean(activeDeliveryCode?.verifiedAt),
    notes: order.notes ?? null,
    cancellationReason,
    items,
    createdAt: order.createdAt.toISOString(),
    completedAt: order.status === "delivered" ? order.updatedAt.toISOString() : null,
  };
}
