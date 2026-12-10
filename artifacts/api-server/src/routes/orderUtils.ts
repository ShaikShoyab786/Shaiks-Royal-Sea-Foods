import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
} from "node:crypto";
import type { Request, Response } from "express";
import { and, desc, eq, gte, isNull, notInArray, sql } from "drizzle-orm";
import {
  db,
  ordersTable,
  orderItemsTable,
  productDailyStockTable,
  productsTable,
  usersTable,
  timeslotsTable,
  orderDeliveryOtpsTable,
  orderStatusHistoryTable,
  savedAddressesTable,
  couponsTable,
  couponRedemptionsTable,
  type ProductPackOption,
} from "@workspace/db";
import type { CreateOrderBody, OrderPricingReview } from "@workspace/api-zod";
import type z from "zod";
import { RouteDistanceError } from "../lib/routeDistance";
import { getCouponCustomerMessage, getCustomerMessage } from "../lib/customerMessages";
import { MAX_DELIVERY_DISTANCE_KM } from "../lib/delivery";
import {
  centsToMoney,
  getCouponDiscountCents,
  getCouponFailureReason,
  getEffectivePackPrice,
  moneyToCents,
  normalizeCouponCode,
} from "../lib/couponPricing";
import { persistNotifications } from "../lib/notifications";
import {
  computePackDateAvailability,
  getLiveStockSettings,
  indiaDateString,
  listDeliveryDateWindow,
} from "../lib/liveStock";

export const DELIVERY_OTP_EXPIRY_GRACE_MS = 24 * 60 * 60 * 1000;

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

export async function sendRoadDistanceUnavailable(
  req: Request,
  res: Response,
  error: unknown,
  maxDistanceKm: number = MAX_DELIVERY_DISTANCE_KM,
) {
  if (error instanceof RouteDistanceError && error.reason === "delivery_unavailable") {
    res.status(422).json({
      error: await getCustomerMessage("delivery_unavailable", {
        maxDistance: maxDistanceKm,
      }),
    });
    return;
  }
  const details = error instanceof RouteDistanceError
    ? { reason: error.reason, upstreamStatus: error.upstreamStatus }
    : { reason: "unexpected_error" };
  req.log.error(details, "Google Routes road-distance calculation failed");
  res.status(503).json({
    error: await getCustomerMessage("delivery_failure"),
  });
}

export async function recordStatusChange(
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

export function normalizeIndianPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  const local =
    digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(local)) return null;
  return `91${local}`;
}

export function deliveryOtpHash(orderId: number, code: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required to protect delivery codes");
  return createHmac("sha256", secret)
    .update(`delivery:${orderId}:${code}`)
    .digest("hex");
}

export function legacyDeliveryOtpHash(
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

function deliveryOtpEncryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required to protect delivery codes");
  return createHash("sha256").update(`delivery-display:${secret}`).digest();
}

export function encryptDeliveryOtp(code: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deliveryOtpEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return [
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

export function decryptDeliveryOtp(ciphertext: string): string {
  const [ivText, tagText, encryptedText] = ciphertext.split(".");
  if (!ivText || !tagText || !encryptedText) {
    throw new Error("Invalid encrypted delivery code");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    deliveryOtpEncryptionKey(),
    Buffer.from(ivText, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedText, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function deliveryOtpExpiry(deliveryDate: string): Date {
  const deliveryDayEnd = new Date(`${deliveryDate}T23:59:59+05:30`);
  if (Number.isNaN(deliveryDayEnd.getTime())) {
    throw new Error("Cannot create a delivery code for an invalid delivery date");
  }
  return new Date(deliveryDayEnd.getTime() + DELIVERY_OTP_EXPIRY_GRACE_MS);
}

export async function createDeliveryOtp(
  executor: Pick<typeof db, "insert">,
  orderId: number,
  deliveryDate: string,
  executiveId: number | null = null,
): Promise<void> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await executor.insert(orderDeliveryOtpsTable).values({
    orderId,
    executiveId,
    codeHash: deliveryOtpHash(orderId, code),
    codeCiphertext: encryptDeliveryOtp(code),
    expiresAt: deliveryOtpExpiry(deliveryDate),
  });
}

export type CustomerOrderInput = z.infer<typeof CreateOrderBody>;

export interface ValidatedCustomerOrderDraft {
  timeslotId: number;
  deliveryDate: string;
  deliveryPhone: string;
  recipientName: string | null;
  deliveryAddress: string;
  latitude: number;
  longitude: number;
  savedAddressId: number;
  savedAddressVersion: number;
  distanceKm: number;
  deliveryCharge: number;
  subtotal: number;
  couponId: number | null;
  couponCodeSnapshot: string | null;
  couponDiscountTypeSnapshot: string | null;
  couponDiscountValueSnapshot: number | null;
  couponDiscount: number;
  total: number;
  notes: string | null;
  itemsWithPrices: Array<{
    productId: number;
    weightKg: number;
    pricePerKg: number;
    packOptionId: string;
    packLabel: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }>;
}

export async function resolveValidatedSavedAddress(
  customerId: number,
  data: CustomerOrderInput,
): Promise<
  | {
      ok: true;
      deliveryAddress: string;
      latitude: number;
      longitude: number;
      deliveryPhone: string;
      recipientName: string | null;
      deliveryDate: string;
    }
  | { ok: false; status: number; body: Record<string, unknown> }
> {
  const [savedAddress] = await db
    .select()
    .from(savedAddressesTable)
    .where(
      and(
        eq(savedAddressesTable.id, data.savedAddressId),
        eq(savedAddressesTable.userId, customerId),
      ),
    )
    .limit(1);

  if (!savedAddress) {
    return {
      ok: false,
      status: 400,
      body: { error: "Choose one of your saved delivery addresses" },
    };
  }
  if (
    savedAddress.version !== data.savedAddressVersion ||
    savedAddress.address !== data.deliveryAddress.trim() ||
    savedAddress.latitude == null ||
    savedAddress.longitude == null ||
    savedAddress.latitude !== data.latitude ||
    savedAddress.longitude !== data.longitude
  ) {
    return {
      ok: false,
      status: 409,
      body: {
        error:
          "This address changed or needs map confirmation. Refresh it and confirm the pin before ordering.",
      },
    };
  }

  const deliveryAddress = savedAddress.address;
  const latitude = savedAddress.latitude;
  const longitude = savedAddress.longitude;

  if (deliveryAddress.length < 10) {
    return {
      ok: false,
      status: 400,
      body: { error: "Enter a complete delivery address before placing the order" },
    };
  }
  if (
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return {
      ok: false,
      status: 400,
      body: { error: "Enter valid delivery coordinates before placing the order" },
    };
  }

  const deliveryPhone = normalizeIndianPhone(data.mobileNumber);
  if (!deliveryPhone) {
    return {
      ok: false,
      status: 400,
      body: { error: "Enter a valid Indian mobile number" },
    };
  }

  const recipientName =
    data.recipientType === "other" ? data.recipientName?.trim() ?? null : null;
  if (data.recipientType === "other" && (!recipientName || recipientName.length < 2)) {
    return {
      ok: false,
      status: 400,
      body: { error: "Enter the recipient's name" },
    };
  }

  const deliveryDate =
    data.deliveryDate instanceof Date
      ? data.deliveryDate.toISOString().slice(0, 10)
      : String(data.deliveryDate);

  const liveStockSettings = await getLiveStockSettings(db);
  const allowedDates =
    liveStockSettings.enabled && liveStockSettings.advanceBookingEnabled
      ? new Set(listDeliveryDateWindow(liveStockSettings.advanceBookingDays))
      : new Set([indiaDateString(0), indiaDateString(1)]);

  if (!allowedDates.has(deliveryDate)) {
    return {
      ok: false,
      status: 400,
      body: {
        error: "Selected delivery date is outside our available booking window.",
      },
    };
  }

  return {
    ok: true,
    deliveryAddress,
    latitude,
    longitude,
    deliveryPhone,
    recipientName,
    deliveryDate,
  };
}

export async function prepareCustomerOrderDraftInTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  customerId: number,
  data: CustomerOrderInput,
  resolved: {
    deliveryAddress: string;
    latitude: number;
    longitude: number;
    deliveryPhone: string;
    recipientName: string | null;
    deliveryDate: string;
    distanceKm: number;
    deliveryCharge: number;
  },
): Promise<
  | { ok: true; draft: ValidatedCustomerOrderDraft }
  | { ok: false; status: number; body: Record<string, unknown> | OrderPricingReview }
> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`saved-addresses:${customerId}`}))`);
  const [currentAddress] = await tx
    .select()
    .from(savedAddressesTable)
    .where(
      and(
        eq(savedAddressesTable.id, data.savedAddressId),
        eq(savedAddressesTable.userId, customerId),
      ),
    )
    .limit(1);

  if (
    !currentAddress ||
    currentAddress.version !== data.savedAddressVersion ||
    currentAddress.address !== resolved.deliveryAddress ||
    currentAddress.latitude !== resolved.latitude ||
    currentAddress.longitude !== resolved.longitude
  ) {
    return {
      ok: false,
      status: 409,
      body: {
        error:
          "This address changed while the order was being confirmed. Review the current address and try again.",
      },
    };
  }

  const liveStockSettings = await getLiveStockSettings(tx);
  const todayStr = indiaDateString(0);
  const requestedQtyByKey = new Map<string, number>();

  let subtotalCents = 0;
  const itemsWithPrices: ValidatedCustomerOrderDraft["itemsWithPrices"] = [];

  for (const item of data.items) {
    const [product] = await tx
      .select()
      .from(productsTable)
      .where(eq(productsTable.id, item.productId))
      .for("update")
      .limit(1);
    if (!product || product.archivedAt || !product.inStock) {
      throw new Error(`Product ${item.productId} is unavailable`);
    }
    const pack =
      product.packOptions.find(
        (option: ProductPackOption) => option.id === item.packOptionId,
      ) ??
      (item.packOptionId === "default"
        ? product.packOptions.find(
            (option: ProductPackOption) =>
              option.weightGrams === Math.round(item.weightKg * 1000),
          )
        : undefined);
    if (!pack) throw new Error(`Pack option ${item.packOptionId} is unavailable`);

    if (liveStockSettings.enabled && pack.trackStock) {
      const packKey = `${product.id}:${pack.id}`;
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`stock:${packKey}:${resolved.deliveryDate}`}))`,
      );
      const [dailyRow] = await tx
        .select({
          totalStock: productDailyStockTable.totalStock,
          advanceCap: productDailyStockTable.advanceCap,
        })
        .from(productDailyStockTable)
        .where(
          and(
            eq(productDailyStockTable.productId, product.id),
            eq(productDailyStockTable.packOptionId, pack.id),
            eq(productDailyStockTable.stockDate, resolved.deliveryDate),
          ),
        )
        .limit(1);

      const [bookedRow] = await tx
        .select({
          booked: sql<number>`coalesce(sum(${orderItemsTable.quantity}), 0)::int`.mapWith(Number),
        })
        .from(orderItemsTable)
        .innerJoin(ordersTable, eq(orderItemsTable.orderId, ordersTable.id))
        .where(
          and(
            eq(orderItemsTable.productId, product.id),
            eq(sql`coalesce(${orderItemsTable.packOptionId}, 'default')`, pack.id),
            eq(ordersTable.deliveryDate, resolved.deliveryDate),
            notInArray(ordersTable.status, ["cancelled", "rejected"]),
          ),
        );

      const availability = computePackDateAvailability({
        pack,
        stockDate: resolved.deliveryDate,
        todayStr,
        dailyRow: dailyRow ?? null,
        bookedQty: bookedRow?.booked ?? 0,
        settings: liveStockSettings,
      });

      const priorQty = requestedQtyByKey.get(packKey) ?? 0;
      const nextTotalQty = priorQty + item.quantity;
      requestedQtyByKey.set(packKey, nextTotalQty);

      if (resolved.deliveryDate > todayStr && !availability.advanceOpen) {
        return {
          ok: false,
          status: 409,
          body: {
            error: `${product.name} (${pack.label}) is not available for advance booking on ${resolved.deliveryDate}.`,
          },
        };
      }

      if (availability.remaining !== null && nextTotalQty > availability.remaining) {
        const message =
          resolved.deliveryDate <= todayStr
            ? availability.advanceOpen
              ? `${product.name} (${pack.label}) only has ${availability.remaining} left for today (${availability.booked} already booked). Select Tomorrow or an advance date instead.`
              : `${product.name} (${pack.label}) only has ${availability.remaining} left for today.`
            : `${product.name} (${pack.label}) only has ${availability.remaining} left for ${resolved.deliveryDate}.`;
        return {
          ok: false,
          status: 409,
          body: { error: message },
        };
      }
    }

    const unitPriceCents = moneyToCents(getEffectivePackPrice(pack));
    const totalCents = unitPriceCents * item.quantity;
    subtotalCents += totalCents;
    itemsWithPrices.push({
      productId: item.productId,
      weightKg: (pack.weightGrams / 1000) * item.quantity,
      pricePerKg: (pack.regularPrice ?? pack.price) / (pack.weightGrams / 1000),
      packOptionId: pack.id,
      packLabel: item.quantity > 1 ? `${pack.label} × ${item.quantity}` : pack.label,
      quantity: item.quantity,
      unitPrice: centsToMoney(unitPriceCents),
      total: centsToMoney(totalCents),
    });
  }

  const subtotal = centsToMoney(subtotalCents);
  let couponId: number | null = null;
  let appliedCoupon: typeof couponsTable.$inferSelect | null = null;
  let couponDiscountCents = 0;
  let couponFailureMessage: string | null = null;

  const normalizedCouponCode = data.couponCode
    ? normalizeCouponCode(data.couponCode)
    : null;
  if (normalizedCouponCode) {
    const [coupon] = await tx
      .select()
      .from(couponsTable)
      .where(eq(couponsTable.code, normalizedCouponCode))
      .for("update")
      .limit(1);
    if (!coupon) {
      couponFailureMessage = await getCouponCustomerMessage("invalid");
    } else {
      const [usage] = await tx
        .select({
          total: sql<number>`count(*) filter (where ${couponRedemptionsTable.status} in ('reserved', 'redeemed'))::int`.mapWith(Number),
          customer: sql<number>`count(*) filter (
            where ${couponRedemptionsTable.customerId} = ${customerId}
              and ${couponRedemptionsTable.status} in ('reserved', 'redeemed')
          )::int`.mapWith(Number),
        })
        .from(couponRedemptionsTable)
        .where(eq(couponRedemptionsTable.couponId, coupon.id));

      const failureReason = getCouponFailureReason(coupon, {
        subtotalCents,
        usageCount: usage?.total ?? 0,
        customerUsageCount: usage?.customer ?? 0,
        deliveryDate: resolved.deliveryDate,
      });
      if (failureReason) {
        couponFailureMessage = await getCouponCustomerMessage(failureReason, {
          minimum: coupon.minimumSubtotal,
          subtotal: subtotalCents / 100,
        });
      } else {
        appliedCoupon = coupon;
        couponId = coupon.id;
        couponDiscountCents = getCouponDiscountCents(coupon, subtotalCents);
      }
    }
  }

  const deliveryChargeCents = moneyToCents(resolved.deliveryCharge);
  const totalCents = subtotalCents - couponDiscountCents + deliveryChargeCents;
  const pricingReview: OrderPricingReview = {
    error:
      couponFailureMessage ??
      "The order total changed. Review the updated price before placing it.",
    reason: couponFailureMessage ? "coupon_unavailable" : "pricing_changed",
    couponMessage: couponFailureMessage,
    couponCode: appliedCoupon?.code ?? null,
    merchandiseSubtotal: subtotal,
    couponDiscount: centsToMoney(couponDiscountCents),
    deliveryCharge: centsToMoney(deliveryChargeCents),
    total: centsToMoney(totalCents),
  };

  if (
    couponFailureMessage ||
    (data.expectedTotal !== undefined &&
      moneyToCents(data.expectedTotal) !== totalCents)
  ) {
    return {
      ok: false,
      status: 409,
      body: pricingReview,
    };
  }

  return {
    ok: true,
    draft: {
      timeslotId: data.timeslotId,
      deliveryDate: resolved.deliveryDate,
      deliveryPhone: resolved.deliveryPhone,
      recipientName: resolved.recipientName,
      deliveryAddress: resolved.deliveryAddress,
      latitude: resolved.latitude,
      longitude: resolved.longitude,
      savedAddressId: data.savedAddressId,
      savedAddressVersion: data.savedAddressVersion,
      distanceKm: resolved.distanceKm,
      deliveryCharge: resolved.deliveryCharge,
      subtotal,
      couponId,
      couponCodeSnapshot: appliedCoupon?.code ?? null,
      couponDiscountTypeSnapshot: appliedCoupon?.discountType ?? null,
      couponDiscountValueSnapshot: appliedCoupon?.discountValue ?? null,
      couponDiscount: centsToMoney(couponDiscountCents),
      total: centsToMoney(totalCents),
      notes: data.notes ?? null,
      itemsWithPrices,
    },
  };
}

export async function insertCustomerOrderInTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    customerId: number;
    submissionKey: string;
    draft: ValidatedCustomerOrderDraft;
    paymentMethod: "cod" | "online";
    paymentStatus: "pending" | "paid";
    razorpayOrderId?: string | null;
    razorpayPaymentId?: string | null;
  },
) {
  const { draft } = params;
  const [order] = await tx
    .insert(ordersTable)
    .values({
      customerId: params.customerId,
      submissionKey: params.submissionKey,
      timeslotId: draft.timeslotId,
      deliveryDate: draft.deliveryDate,
      deliveryPhone: draft.deliveryPhone,
      recipientName: draft.recipientName,
      deliveryAddress: draft.deliveryAddress,
      latitude: draft.latitude,
      longitude: draft.longitude,
      distanceKm: draft.distanceKm,
      deliveryCharge: draft.deliveryCharge,
      subtotal: draft.subtotal,
      couponId: draft.couponId,
      couponCodeSnapshot: draft.couponCodeSnapshot,
      couponDiscountTypeSnapshot: draft.couponDiscountTypeSnapshot,
      couponDiscountValueSnapshot: draft.couponDiscountValueSnapshot,
      couponDiscount: draft.couponDiscount,
      total: draft.total,
      paymentMethod: params.paymentMethod,
      paymentStatus: params.paymentStatus,
      razorpayOrderId: params.razorpayOrderId ?? null,
      razorpayPaymentId: params.razorpayPaymentId ?? null,
      status: "pending",
      notes: draft.notes,
    })
    .returning();

  if (draft.couponId) {
    await tx.insert(couponRedemptionsTable).values({
      couponId: draft.couponId,
      orderId: order.id,
      customerId: params.customerId,
      status: "reserved",
    });
  }
  await createDeliveryOtp(tx, order.id, draft.deliveryDate);
  await tx
    .insert(orderItemsTable)
    .values(draft.itemsWithPrices.map((item) => ({ orderId: order.id, ...item })));

  await recordStatusChange(
    tx,
    order.id,
    null,
    "pending",
    params.customerId,
    params.paymentMethod === "online"
      ? `Order placed by customer (Paid via Razorpay UPI: ${params.razorpayPaymentId})`
      : "Order placed by customer",
  );

  const admins = await tx
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.role, "admin"));
  const notificationRows = await persistNotifications(
    tx,
    [...admins.map((admin) => admin.id), params.customerId],
    {
      orderId: order.id,
      type: "order_placed",
      title: "New order received",
      body: `Order #${order.id} is waiting for confirmation.`,
      url: `/admin/orders/${order.id}`,
      data: { orderId: order.id },
    },
  );

  return { order, notificationRows };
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
    razorpayPaymentId: order.razorpayPaymentId ?? null,
    refundStatus: order.refundStatus ?? null,
    items,
    createdAt: order.createdAt.toISOString(),
    completedAt: order.status === "delivered" ? order.updatedAt.toISOString() : null,
  };
}
