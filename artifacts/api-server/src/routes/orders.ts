import { Router, type IRouter, type Request, type Response } from "express";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { eq, and, or, sql, desc, inArray, isNull, gte } from "drizzle-orm";
import {
  db,
  ordersTable,
  orderItemsTable,
  productsTable,
  usersTable,
  orderAssignmentOffersTable,
  orderStatusHistoryTable,
  orderDeliveryOtpsTable,
  timeslotsTable,
  savedAddressesTable,
  couponsTable,
  couponRedemptionsTable,
  type ProductPackOption,
} from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import { getRoadDeliveryQuote, RouteDistanceError } from "../lib/routeDistance";
import { getActiveDeliverySettings } from "../lib/deliverySettings";
import { MAX_DELIVERY_DISTANCE_KM } from "../lib/delivery";
import { getCouponCustomerMessage, getCustomerMessage } from "../lib/customerMessages";
import {
  ListOrdersQueryParams,
  ListOrdersResponse,
  QuoteDeliveryBody,
  QuoteDeliveryResponse,
  CreateOrderBody,
  CreateOrderResponse,
  type OrderPricingReview,
  CreateAdminOrderBody,
  CreateAdminOrderResponse,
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
  GetCustomerDeliveryCodeParams,
  GetCustomerDeliveryCodeResponse,
  GetAdminManualOrderDeliveryCodeResponse,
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
import {
  centsToMoney,
  getCouponDiscountCents,
  getCouponFailureMessage,
  getCouponFailureReason,
  getEffectivePackPrice,
  moneyToCents,
  normalizeCouponCode,
} from "../lib/couponPricing";
import {
  deliverPushNotifications,
  notifyUsers,
  persistNotifications,
} from "../lib/notifications";

const router: IRouter = Router();

async function sendRoadDistanceUnavailable(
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
const DELIVERY_OTP_EXPIRY_GRACE_MS = 24 * 60 * 60 * 1000;
const DELIVERY_OTP_MAX_ATTEMPTS = 5;

class AdminOrderInputError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "AdminOrderInputError";
  }
}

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
  code: string,
): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required to protect delivery codes");
  return createHmac("sha256", secret)
    .update(`delivery:${orderId}:${code}`)
    .digest("hex");
}

function legacyDeliveryOtpHash(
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

function hashMatches(actualHash: string, storedHash: string): boolean {
  const expected = Buffer.from(storedHash, "hex");
  const actual = Buffer.from(actualHash, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function deliveryOtpExpiry(deliveryDate: string): Date {
  const deliveryDayEnd = new Date(`${deliveryDate}T23:59:59+05:30`);
  if (Number.isNaN(deliveryDayEnd.getTime())) {
    throw new Error("Cannot create a delivery code for an invalid delivery date");
  }
  return new Date(deliveryDayEnd.getTime() + DELIVERY_OTP_EXPIRY_GRACE_MS);
}

async function createDeliveryOtp(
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

async function ensureActiveDeliveryOtp(
  executor: Pick<typeof db, "select" | "update" | "insert">,
  orderId: number,
  deliveryDate: string,
  executiveId: number,
): Promise<void> {
  const now = new Date();
  const [activeOtp] = await executor
    .select({ id: orderDeliveryOtpsTable.id, expiresAt: orderDeliveryOtpsTable.expiresAt })
    .from(orderDeliveryOtpsTable)
    .where(
      and(
        eq(orderDeliveryOtpsTable.orderId, orderId),
        isNull(orderDeliveryOtpsTable.consumedAt),
        isNull(orderDeliveryOtpsTable.invalidatedAt),
      ),
    )
    .orderBy(desc(orderDeliveryOtpsTable.createdAt))
    .limit(1);

  if (activeOtp && activeOtp.expiresAt > now) {
    await executor
      .update(orderDeliveryOtpsTable)
      .set({ executiveId })
      .where(eq(orderDeliveryOtpsTable.id, activeOtp.id));
    return;
  }
  if (activeOtp) {
    await executor
      .update(orderDeliveryOtpsTable)
      .set({ invalidatedAt: now })
      .where(eq(orderDeliveryOtpsTable.id, activeOtp.id));
  }
  await createDeliveryOtp(executor, orderId, deliveryDate, executiveId);
}

function deliveryOtpEncryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required to protect delivery codes");
  return createHash("sha256").update(`delivery-display:${secret}`).digest();
}

function encryptDeliveryOtp(code: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deliveryOtpEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return [
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

function decryptDeliveryOtp(ciphertext: string): string {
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

function getCustomerCancelReason(
  reason: string | undefined,
  customReason: string | undefined,
): string | null {
  const custom = customReason?.trim();
  if (custom) return custom;
  if (reason && reason !== "other") {
    return reason.replace(/_/g, " ");
  }
  return null;
}

// GET /orders
router.get("/orders", requireAuth, async (req, res): Promise<void> => {
  const queryParams = ListOrdersQueryParams.safeParse(req.query);
  if (!queryParams.success) {
    res.status(400).json({ error: queryParams.error.message });
    return;
  }
  const filters: any[] = [];

  if (req.user!.role === "customer") {
    filters.push(eq(ordersTable.customerId, req.user!.userId));
  }
  if (req.user!.role === "executive") {
    filters.push(eq(ordersTable.executiveId, req.user!.userId));
  }

  if (queryParams.data.status) {
    filters.push(eq(ordersTable.status, queryParams.data.status));
  }
  if (queryParams.data.date) {
    const dateStr =
      queryParams.data.date instanceof Date
        ? queryParams.data.date.toISOString().slice(0, 10)
        : String(queryParams.data.date);
    filters.push(eq(ordersTable.deliveryDate, dateStr));
  }
  if (queryParams.data.executiveId) {
    filters.push(eq(ordersTable.executiveId, queryParams.data.executiveId));
  }
  const search = queryParams.data.search?.trim();
  if (search) {
    const pattern = `%${search}%`;
    filters.push(or(
      sql`${ordersTable.id}::text = ${search}`,
      sql`${ordersTable.deliveryPhone} ilike ${pattern}`,
      sql`${ordersTable.customerNameSnapshot} ilike ${pattern}`,
      sql`exists (
        select 1 from users as searched_customer
        where searched_customer.id = ${ordersTable.customerId}
          and searched_customer.name ilike ${pattern}
      )`,
    )!);
  }

  const rows = await db
    .select()
    .from(ordersTable)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(sql`${ordersTable.createdAt} desc`);

  const orders = await Promise.all(rows.map((r) => buildOrderResponse(r.id)));
  res.json(ListOrdersResponse.parse(orders.filter(Boolean)));
});

router.post(
  "/delivery/quote",
  requireAuth,
  requireRole("customer", "admin"),
  async (req, res): Promise<void> => {
    const parsed = QuoteDeliveryBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const deliverySettings = await getActiveDeliverySettings();
    try {
      const quote = await getRoadDeliveryQuote(
        parsed.data.latitude,
        parsed.data.longitude,
        deliverySettings,
      );
      res.json(QuoteDeliveryResponse.parse(quote));
    } catch (error) {
      await sendRoadDistanceUnavailable(req, res, error, deliverySettings.maxDistanceKm);
    }
  },
);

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
      deliveryAddress: rawDeliveryAddress,
      latitude: submittedLatitude,
      longitude: submittedLongitude,
      savedAddressId,
      savedAddressVersion,
      recipientType,
      recipientName: rawRecipientName,
      submissionKey,
      paymentMethod,
      notes,
      items,
      couponCode: requestedCouponCode,
      expectedTotal,
    } = parsed.data;
    const [priorSubmission] = await db.select({ id: ordersTable.id }).from(ordersTable)
      .where(and(
        eq(ordersTable.customerId, req.user!.userId),
        eq(ordersTable.submissionKey, submissionKey),
      ))
      .limit(1);
    if (priorSubmission) {
      const priorOrder = await buildOrderResponse(priorSubmission.id);
      if (priorOrder) {
        res.status(200).json(CreateOrderResponse.parse(priorOrder));
        return;
      }
    }
    const [savedAddress] = await db.select().from(savedAddressesTable)
      .where(and(
        eq(savedAddressesTable.id, savedAddressId),
        eq(savedAddressesTable.userId, req.user!.userId),
      ))
      .limit(1);
    if (!savedAddress) {
      res.status(400).json({ error: "Choose one of your saved delivery addresses" });
      return;
    }
    if (
      savedAddress.version !== savedAddressVersion ||
      savedAddress.address !== rawDeliveryAddress.trim() ||
      savedAddress.latitude == null ||
      savedAddress.longitude == null ||
      savedAddress.latitude !== submittedLatitude ||
      savedAddress.longitude !== submittedLongitude
    ) {
      res.status(409).json({ error: "This address changed or needs map confirmation. Refresh it and confirm the pin before ordering." });
      return;
    }
    const deliveryAddress = savedAddress.address;
    const latitude = savedAddress.latitude;
    const longitude = savedAddress.longitude;
    if (deliveryAddress.length < 10) {
      res.status(400).json({ error: "Enter a complete delivery address before placing the order" });
      return;
    }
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
    const recipientName = recipientType === "other" ? rawRecipientName?.trim() : null;
    if (recipientType === "other" && (!recipientName || recipientName.length < 2)) {
      res.status(400).json({ error: "Enter the recipient's name" });
      return;
    }
    // Orval coerces format:date to Date object; convert back to YYYY-MM-DD string for DB
    const deliveryDate =
      parsed.data.deliveryDate instanceof Date
        ? parsed.data.deliveryDate.toISOString().slice(0, 10)
        : String(parsed.data.deliveryDate);

    const deliverySettings = await getActiveDeliverySettings();
    let distanceKm: number;
    let deliveryCharge: number;
    try {
      const quote = await getRoadDeliveryQuote(latitude, longitude, deliverySettings);
      distanceKm = quote.distanceKm;
      deliveryCharge = quote.deliveryCharge;
    } catch (error) {
      await sendRoadDistanceUnavailable(req, res, error, deliverySettings.maxDistanceKm);
      return;
    }

    const transactionResult = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`order-submit:${req.user!.userId}:${submissionKey}`}))`);
      const [existingOrder] = await tx.select().from(ordersTable)
        .where(and(
          eq(ordersTable.customerId, req.user!.userId),
          eq(ordersTable.submissionKey, submissionKey),
        ))
        .limit(1);
      if (existingOrder) {
        return { order: existingOrder, notificationRows: [], duplicate: true, staleAddress: false, priceReview: null };
      }

      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`saved-addresses:${req.user!.userId}`}))`);
      const [currentAddress] = await tx.select().from(savedAddressesTable)
        .where(and(
          eq(savedAddressesTable.id, savedAddressId),
          eq(savedAddressesTable.userId, req.user!.userId),
        ))
        .limit(1);
      if (
        !currentAddress ||
        currentAddress.version !== savedAddressVersion ||
        currentAddress.address !== deliveryAddress ||
        currentAddress.latitude !== latitude ||
        currentAddress.longitude !== longitude
      ) {
        return { order: null, notificationRows: [], duplicate: false, staleAddress: true, priceReview: null };
      }

      let subtotalCents = 0;
      const itemsWithPrices = [];
      for (const item of items) {
        const [product] = await tx
          .select()
          .from(productsTable)
          .where(eq(productsTable.id, item.productId))
          .for("update")
          .limit(1);
        if (!product || product.archivedAt || !product.inStock) {
          throw new Error(`Product ${item.productId} is unavailable`);
        }
        const pack = product.packOptions.find((option: ProductPackOption) => option.id === item.packOptionId)
          ?? (item.packOptionId === "default"
            ? product.packOptions.find((option: ProductPackOption) => option.weightGrams === Math.round(item.weightKg * 1000))
            : undefined);
        if (!pack) throw new Error(`Pack option ${item.packOptionId} is unavailable`);
        const unitPriceCents = moneyToCents(getEffectivePackPrice(pack));
        const totalCents = unitPriceCents * item.quantity;
        const quantity = item.quantity;
        subtotalCents += totalCents;
        itemsWithPrices.push({
          productId: item.productId,
          weightKg: (pack.weightGrams / 1000) * quantity,
          pricePerKg: (pack.regularPrice ?? pack.price) / (pack.weightGrams / 1000),
          packOptionId: pack.id,
          packLabel: quantity > 1 ? `${pack.label} × ${quantity}` : pack.label,
          unitPrice: centsToMoney(unitPriceCents),
          total: centsToMoney(totalCents),
        });
      }
      const subtotal = centsToMoney(subtotalCents);
      let couponId: number | null = null;
      let appliedCoupon: typeof couponsTable.$inferSelect | null = null;
      let couponDiscountCents = 0;
      let couponFailureMessage: string | null = null;
      const normalizedCouponCode = requestedCouponCode
        ? normalizeCouponCode(requestedCouponCode)
        : null;
      if (normalizedCouponCode) {
        const [coupon] = await tx.select().from(couponsTable)
          .where(eq(couponsTable.code, normalizedCouponCode))
          .for("update")
          .limit(1);
        if (!coupon) {
          couponFailureMessage = await getCouponCustomerMessage("invalid");
        } else {
          const [usage] = await tx.select({
            total: sql<number>`count(*) filter (where ${couponRedemptionsTable.status} in ('reserved', 'redeemed'))::int`.mapWith(Number),
            customer: sql<number>`count(*) filter (
              where ${couponRedemptionsTable.customerId} = ${req.user!.userId}
                and ${couponRedemptionsTable.status} in ('reserved', 'redeemed')
            )::int`.mapWith(Number),
          }).from(couponRedemptionsTable)
            .where(eq(couponRedemptionsTable.couponId, coupon.id));
          const failureReason = getCouponFailureReason(coupon, {
            subtotalCents,
            usageCount: usage?.total ?? 0,
            customerUsageCount: usage?.customer ?? 0,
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
      const deliveryChargeCents = moneyToCents(deliveryCharge);
      const totalCents = subtotalCents - couponDiscountCents + deliveryChargeCents;
      const pricingReview: OrderPricingReview = {
        error: couponFailureMessage ?? "The order total changed. Review the updated price before placing it.",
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
        (expectedTotal !== undefined && moneyToCents(expectedTotal) !== totalCents)
      ) {
        return {
          order: null,
          notificationRows: [],
          duplicate: false,
          staleAddress: false,
          priceReview: pricingReview,
        };
      }
      const total = centsToMoney(totalCents);

      const [order] = await tx
        .insert(ordersTable)
        .values({
          customerId: req.user!.userId,
          submissionKey,
          timeslotId,
          deliveryDate,
          deliveryPhone,
          recipientName,
          deliveryAddress,
          latitude,
          longitude,
          distanceKm,
          deliveryCharge,
          subtotal,
          couponId,
          couponCodeSnapshot: appliedCoupon?.code ?? null,
          couponDiscountTypeSnapshot: appliedCoupon?.discountType ?? null,
          couponDiscountValueSnapshot: appliedCoupon?.discountValue ?? null,
          couponDiscount: centsToMoney(couponDiscountCents),
          total,
          paymentMethod,
          paymentStatus: paymentMethod === "online" ? "paid" : "pending",
          status: "pending",
          notes: notes ?? null,
        })
        .returning();

      if (appliedCoupon) {
        await tx.insert(couponRedemptionsTable).values({
          couponId: appliedCoupon.id,
          orderId: order.id,
          customerId: req.user!.userId,
          status: "reserved",
        });
      }
      await createDeliveryOtp(tx, order.id, deliveryDate);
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
      return { order, notificationRows, duplicate: false, staleAddress: false, priceReview: null };
    });
    if (transactionResult.priceReview) {
      res.status(409).json(transactionResult.priceReview);
      return;
    }
    if (transactionResult.staleAddress || !transactionResult.order) {
      res.status(409).json({ error: "This address changed while the order was being confirmed. Review the current address and try again." });
      return;
    }
    const { order, notificationRows, duplicate } = transactionResult;
    if (!duplicate) await deliverPushNotifications(notificationRows);

    const orderData = await buildOrderResponse(order.id);
    res.status(duplicate ? 200 : 201).json(CreateOrderResponse.parse(orderData));
  },
);

// POST /admin/orders (admin-created phone/email orders)
router.post(
  "/admin/orders",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const parsed = CreateAdminOrderBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const input = parsed.data;
    const customerName = input.customerName.trim();
    const customerEmail = input.customerEmail?.trim().toLowerCase() ?? "";
    const deliveryPhone = normalizeIndianPhone(input.mobileNumber);
    if (!customerName) {
      res.status(400).json({ error: "Enter the customer's name" });
      return;
    }
    if (!deliveryPhone) {
      res.status(400).json({ error: "Enter a valid Indian mobile number" });
      return;
    }
    if (
      !Number.isFinite(input.latitude) ||
      input.latitude < -90 ||
      input.latitude > 90 ||
      !Number.isFinite(input.longitude) ||
      input.longitude < -180 ||
      input.longitude > 180
    ) {
      res.status(400).json({ error: "Confirm a valid delivery location on the map" });
      return;
    }

    const deliveryDate = input.deliveryDate instanceof Date
      ? input.deliveryDate.toISOString().slice(0, 10)
      : String(input.deliveryDate);
    const deliverySettings = await getActiveDeliverySettings();
    let distanceKm: number;
    let deliveryCharge: number;
    try {
      const quote = await getRoadDeliveryQuote(input.latitude, input.longitude, deliverySettings);
      distanceKm = quote.distanceKm;
      deliveryCharge = quote.deliveryCharge;
    } catch (error) {
      await sendRoadDistanceUnavailable(req, res, error, deliverySettings.maxDistanceKm);
      return;
    }
    const nameParts = customerName.split(/\s+/);
    const firstName = nameParts[0] ?? customerName;
    const lastName = nameParts.slice(1).join(" ") || null;

    try {
      const { order, notificationRows } = await db.transaction(async (tx) => {
        const [existingCustomer] = customerEmail
          ? await tx
              .select()
              .from(usersTable)
              .where(eq(usersTable.email, customerEmail))
              .limit(1)
          : [];

        if (customerEmail && existingCustomer && existingCustomer.role !== "customer") {
          throw new AdminOrderInputError(
            "That email belongs to a different portal. Use the customer's own account email.",
            409,
          );
        }
        if (customerEmail && existingCustomer && existingCustomer.isActive !== "true") {
          throw new AdminOrderInputError(
            "That customer account is inactive. Reactivate it before creating an order.",
            409,
          );
        }

        const [phoneOwner] = customerEmail
          ? await tx
              .select({ id: usersTable.id })
              .from(usersTable)
              .where(eq(usersTable.phone, deliveryPhone))
              .limit(1)
          : [];
        if (customerEmail && phoneOwner && phoneOwner.id !== existingCustomer?.id) {
          throw new AdminOrderInputError(
            "That phone number is linked to another account. Use the email registered to that customer.",
            409,
          );
        }

        let customerId: number | null = null;
        if (!customerEmail) {
          customerId = null;
        } else if (existingCustomer) {
          customerId = existingCustomer.id;
          if (!existingCustomer.phone) {
            await tx
              .update(usersTable)
              .set({ phone: deliveryPhone })
              .where(eq(usersTable.id, existingCustomer.id));
          }
        } else {
          const [newCustomer] = await tx
            .insert(usersTable)
            .values({
              email: customerEmail,
              phone: deliveryPhone,
              name: customerName,
              firstName,
              lastName,
              defaultAddress: input.deliveryAddress,
              defaultLatitude: input.latitude,
              defaultLongitude: input.longitude,
              role: "customer",
            })
            .returning({ id: usersTable.id });
          customerId = newCustomer.id;
        }

        const [slot] = await tx
          .select()
          .from(timeslotsTable)
          .where(eq(timeslotsTable.id, input.timeslotId))
          .limit(1);
        if (!slot || !slot.isActive) {
          throw new AdminOrderInputError("Choose an active delivery time slot");
        }

        let subtotalCents = 0;
        const itemsWithPrices = [];
        for (const item of input.items) {
          const [product] = await tx
            .select()
            .from(productsTable)
            .where(eq(productsTable.id, item.productId))
            .limit(1);
          if (!product || product.archivedAt || !product.inStock) {
            throw new AdminOrderInputError(
              `Product ${item.productId} is unavailable`,
              409,
            );
          }
          const pack = product.packOptions.find((option) => option.id === item.packOptionId);
          if (!pack) {
            throw new AdminOrderInputError(
              `Pack option ${item.packOptionId} is unavailable`,
              409,
            );
          }
          const weightKg = (pack.weightGrams / 1000) * item.quantity;
          const totalCents = Math.round(pack.price * 100) * item.quantity;
          const total = totalCents / 100;
          subtotalCents += totalCents;
          itemsWithPrices.push({
            productId: item.productId,
            weightKg,
            pricePerKg: (pack.regularPrice ?? pack.price) / (pack.weightGrams / 1000),
            packOptionId: pack.id,
            packLabel: item.quantity > 1 ? `${pack.label} × ${item.quantity}` : pack.label,
            unitPrice: pack.price,
            total,
          });
        }

        const subtotal = subtotalCents / 100;
        const [order] = await tx
          .insert(ordersTable)
          .values({
            customerId,
            customerNameSnapshot: customerName,
            orderSource: "admin",
            timeslotId: input.timeslotId,
            deliveryDate,
            deliveryPhone,
            deliveryAddress: input.deliveryAddress.trim(),
            latitude: input.latitude,
            longitude: input.longitude,
            distanceKm,
            deliveryCharge,
            subtotal,
            total: subtotal + deliveryCharge,
            paymentMethod: input.paymentMethod,
            paymentStatus: input.paymentMethod === "online" ? "paid" : "pending",
            status: "pending",
            notes: input.notes?.trim() || null,
          })
          .returning();

        await createDeliveryOtp(tx, order.id, deliveryDate);
        await tx
          .insert(orderItemsTable)
          .values(itemsWithPrices.map((item) => ({ orderId: order.id, ...item })));
        await recordStatusChange(
          tx,
          order.id,
          null,
          "pending",
          req.user!.userId,
          "Order created by admin from a phone order",
        );

        const admins = await tx
          .select({ id: usersTable.id })
          .from(usersTable)
          .where(eq(usersTable.role, "admin"));
        const notificationRows = await persistNotifications(
          tx,
          [...admins.map((admin) => admin.id), ...(customerId === null ? [] : [customerId])],
          {
            orderId: order.id,
            type: "order_placed",
            title: "New phone order received",
            body: `Order #${order.id} is waiting for confirmation.`,
            url: `/admin/orders/${order.id}`,
            data: { orderId: order.id, source: "admin" },
          },
        );
        return { order, notificationRows };
      });

      await deliverPushNotifications(notificationRows);
      const orderData = await buildOrderResponse(order.id);
      res.status(201).json(CreateAdminOrderResponse.parse(orderData));
    } catch (error) {
      if (error instanceof AdminOrderInputError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      if (error instanceof Error && error.message.includes("users_phone_unique")) {
        res.status(409).json({
          error: "That phone number is already linked to another account.",
        });
        return;
      }
      throw error;
    }
  },
);

// GET /admin/orders/:id/delivery-code (admin-only view for admin-created orders)
router.get(
  "/admin/orders/:id/delivery-code",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const params = GetOrderParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [order] = await db
      .select({
        id: ordersTable.id,
        customerId: ordersTable.customerId,
        orderSource: ordersTable.orderSource,
        status: ordersTable.status,
      })
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!order || order.orderSource !== "admin") {
      res.status(404).json({ error: "Admin-created delivery order not found" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    if (order.status === "delivered" || order.status === "cancelled" || order.status === "rejected") {
      res.json(
        GetAdminManualOrderDeliveryCodeResponse.parse({
          code: null,
          expiresAt: null,
          verified: false,
        }),
      );
      return;
    }

    const now = new Date();
    const [activeOtp] = await db
      .select({
        codeCiphertext: orderDeliveryOtpsTable.codeCiphertext,
        expiresAt: orderDeliveryOtpsTable.expiresAt,
        verifiedAt: orderDeliveryOtpsTable.verifiedAt,
      })
      .from(orderDeliveryOtpsTable)
      .where(
        and(
          eq(orderDeliveryOtpsTable.orderId, order.id),
          isNull(orderDeliveryOtpsTable.consumedAt),
          isNull(orderDeliveryOtpsTable.invalidatedAt),
          gte(orderDeliveryOtpsTable.expiresAt, now),
        ),
      )
      .orderBy(desc(orderDeliveryOtpsTable.createdAt))
      .limit(1);
    if (!activeOtp?.codeCiphertext) {
      res.json(
        GetAdminManualOrderDeliveryCodeResponse.parse({
          code: null,
          expiresAt: null,
          verified: false,
        }),
      );
      return;
    }
    try {
      res.json(
        GetAdminManualOrderDeliveryCodeResponse.parse({
          code: activeOtp.verifiedAt
            ? null
            : decryptDeliveryOtp(activeOtp.codeCiphertext),
          expiresAt: activeOtp.expiresAt,
          verified: Boolean(activeOtp.verifiedAt),
        }),
      );
    } catch (error) {
      req.log.error(
        { err: error, orderId: order.id },
        "Could not decrypt active admin-assisted delivery code",
      );
      res.status(500).json({ error: "Could not load the delivery code" });
    }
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
              status: "assigned",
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

          await ensureActiveDeliveryOtp(
            tx,
            order.id,
            order.deliveryDate,
            req.user!.userId,
          );
          await recordStatusChange(
            tx,
            order.id,
            "confirmed",
            "assigned",
            req.user!.userId,
            `${executive?.name ?? "Delivery executive"} accepted the delivery invitation; trip not started`,
          );
          const customerRows = await persistNotifications(
            tx,
            order.customerId === null ? [] : [order.customerId],
            {
              orderId: order.id,
              type: "order_packed",
              title: "Order packed",
              body: `Your order is packed. ${executive?.name ?? "A delivery executive"} accepted the delivery and will start the trip soon.`,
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
              title: "Executive accepted the order",
              body: `${executive?.name ?? "A delivery executive"} accepted order #${order.id}. It is packed; the trip has not started.`,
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
        transitionNote = "Delivery executive started the trip";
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

      if (
        req.user!.role === "executive" &&
        currentOrder.status === "assigned" &&
        nextStatus === "out_for_delivery"
      ) {
        await ensureActiveDeliveryOtp(
          tx,
          currentOrder.id,
          currentOrder.deliveryDate,
          req.user!.userId,
        );
      }
      await recordStatusChange(
        tx,
        currentOrder.id,
        currentOrder.status,
        nextStatus,
        req.user!.userId,
        transitionNote,
      );
      const customerRows = await persistNotifications(tx, currentOrder.customerId === null ? [] : [currentOrder.customerId], {
        orderId: currentOrder.id,
        ...notification,
        url: `/orders/${currentOrder.id}`,
        data: { orderId: currentOrder.id },
      });
      if (
        req.user!.role === "executive" &&
        currentOrder.status === "assigned" &&
        nextStatus === "out_for_delivery"
      ) {
        const admins = await tx
          .select({ id: usersTable.id })
          .from(usersTable)
          .where(eq(usersTable.role, "admin"));
        const adminRows = await persistNotifications(
          tx,
          admins.map((admin) => admin.id),
          {
            orderId: currentOrder.id,
            type: "trip_started",
            title: "Executive started the trip",
            body: `The delivery executive started the trip for order #${currentOrder.id} (${currentOrder.customerNameSnapshot ?? currentOrder.deliveryPhone}).`,
            url: `/admin/orders/${currentOrder.id}`,
            data: { orderId: currentOrder.id, executiveId: req.user!.userId },
          },
        );
        return [...customerRows, ...adminRows];
      }
      return customerRows;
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
      currentOrder.status !== "pending" &&
      currentOrder.status !== "confirmed"
    ) {
      res.status(409).json({
        error: isAdminReject
          ? "This order can no longer be cancelled"
          : "You can't cancel this order after the product is packed",
      });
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
    const customerReason = isAdminReject
      ? null
      : getCustomerCancelReason(parsed.data.reason, parsed.data.customReason);
    const nextStatus = isAdminReject ? "rejected" : "cancelled";
    const historyNote = isAdminReject
      ? `Order rejected by admin: ${reason}`
      : customerReason
        ? `Order cancelled by customer: ${customerReason}`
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
      const withdrawnOffers = await tx
        .update(orderAssignmentOffersTable)
        .set({ status: "withdrawn", respondedAt: new Date() })
        .where(
          and(
            eq(orderAssignmentOffersTable.orderId, currentOrder.id),
            eq(orderAssignmentOffersTable.status, "offered"),
          ),
        )
        .returning({ executiveId: orderAssignmentOffersTable.executiveId });
      await tx
        .update(couponRedemptionsTable)
        .set({ status: "released", releasedAt: new Date() })
        .where(
          and(
            eq(couponRedemptionsTable.orderId, currentOrder.id),
            eq(couponRedemptionsTable.status, "reserved"),
          ),
        );
      const customerNotificationRows = await persistNotifications(
        tx,
        currentOrder.customerId === null ? [] : [currentOrder.customerId],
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
          body: customerReason
            ? `Order #${currentOrder.id} was cancelled by the customer (${customerReason}).`
            : `Order #${currentOrder.id} was cancelled by the customer.`,
          url: `/admin/orders/${currentOrder.id}`,
          data: { orderId: currentOrder.id },
        },
      );
      const executiveIds = withdrawnOffers.map((offer) => offer.executiveId);
      const executiveNotificationRows = executiveIds.length > 0
        ? await persistNotifications(tx, executiveIds, {
            orderId: currentOrder.id,
            type: "cancelled",
            title: "Delivery request cancelled",
            body: `Order #${currentOrder.id} was cancelled by the customer.`,
            url: "/executive",
            data: { orderId: currentOrder.id },
          })
        : [];
      return [
        ...customerNotificationRows,
        ...adminNotificationRows,
        ...executiveNotificationRows,
      ];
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

// POST /orders/:id/delivery-otp (legacy clients; never replaces the order's code)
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
    const now = new Date();
    await db.transaction((tx) =>
      ensureActiveDeliveryOtp(tx, order.id, order.deliveryDate, req.user!.userId),
    );
    const [otpRecord] = await db
      .select({ expiresAt: orderDeliveryOtpsTable.expiresAt })
      .from(orderDeliveryOtpsTable)
      .where(
        and(
          eq(orderDeliveryOtpsTable.orderId, order.id),
          isNull(orderDeliveryOtpsTable.consumedAt),
          isNull(orderDeliveryOtpsTable.invalidatedAt),
          gte(orderDeliveryOtpsTable.expiresAt, now),
        ),
      )
      .orderBy(desc(orderDeliveryOtpsTable.createdAt))
      .limit(1);
    if (!otpRecord) {
      res.status(409).json({ error: "No active delivery code is available" });
      return;
    }

    res.json(
      RequestDeliveryOtpResponse.parse({
        message: order.customerId === null
          ? "The admin can view this phone order's delivery code"
          : "The customer can view the code in the order page",
        expiresIn: Math.max(0, Math.floor((otpRecord.expiresAt.getTime() - now.getTime()) / 1000)),
      }),
    );
  },
);

// GET /orders/:id/delivery-code (authenticated customer)
router.get(
  "/orders/:id/delivery-code",
  requireAuth,
  requireRole("customer"),
  async (req, res): Promise<void> => {
    const params = GetCustomerDeliveryCodeParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [order] = await db
      .select({
        id: ordersTable.id,
        customerId: ordersTable.customerId,
        status: ordersTable.status,
      })
      .from(ordersTable)
      .where(eq(ordersTable.id, params.data.id))
      .limit(1);
    if (!order || order.customerId !== req.user!.userId) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");

    if (
      order.status === "delivered" ||
      order.status === "cancelled" ||
      order.status === "rejected"
    ) {
      res.json(GetCustomerDeliveryCodeResponse.parse({ code: null, expiresAt: null }));
      return;
    }

    const now = new Date();
    const [activeOtp] = await db
      .select({
        codeCiphertext: orderDeliveryOtpsTable.codeCiphertext,
        expiresAt: orderDeliveryOtpsTable.expiresAt,
        verifiedAt: orderDeliveryOtpsTable.verifiedAt,
      })
      .from(orderDeliveryOtpsTable)
      .where(
        and(
          eq(orderDeliveryOtpsTable.orderId, order.id),
          isNull(orderDeliveryOtpsTable.consumedAt),
          isNull(orderDeliveryOtpsTable.invalidatedAt),
          gte(orderDeliveryOtpsTable.expiresAt, now),
        ),
      )
      .orderBy(desc(orderDeliveryOtpsTable.createdAt))
      .limit(1);

    if (!activeOtp?.codeCiphertext || activeOtp.verifiedAt) {
      res.json(GetCustomerDeliveryCodeResponse.parse({ code: null, expiresAt: null }));
      return;
    }

    try {
      res.json(
        GetCustomerDeliveryCodeResponse.parse({
          code: decryptDeliveryOtp(activeOtp.codeCiphertext),
          expiresAt: activeOtp.expiresAt,
        }),
      );
    } catch (error) {
      req.log.error(
        { err: error, orderId: order.id },
        "Could not decrypt active customer delivery code",
      );
      res.status(500).json({ error: "Could not load the delivery code" });
    }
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
    const needsCodeVerification =
      order.paymentMethod !== "cod" || !parsed.data.cashReceived;
    if (
      !activeOtp ||
      activeOtp.expiresAt <= now ||
      activeOtp.attemptCount >= DELIVERY_OTP_MAX_ATTEMPTS
    ) {
      res.status(401).json({ error: "Delivery code is invalid or expired" });
      return;
    }
    if (order.paymentMethod === "cod" && parsed.data.cashReceived && !activeOtp.verifiedAt) {
      res.status(409).json({
        error: "Verify the customer code before collecting COD payment",
      });
      return;
    }
    if (needsCodeVerification && !/^\d{6}$/.test(parsed.data.code ?? "")) {
      res.status(400).json({ error: "Enter the six-digit customer delivery code" });
      return;
    }
    const submittedCode = parsed.data.code ?? "";
    const validDeliveryCode =
      hashMatches(deliveryOtpHash(order.id, submittedCode), activeOtp.codeHash) ||
      hashMatches(
        legacyDeliveryOtpHash(order.id, req.user!.userId, submittedCode),
        activeOtp.codeHash,
      );
    if (needsCodeVerification && !validDeliveryCode) {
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

    if (order.paymentMethod === "cod" && !parsed.data.cashReceived) {
      const [verifiedOtp] = await db
        .update(orderDeliveryOtpsTable)
        .set({ verifiedAt: activeOtp.verifiedAt ?? now })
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
      if (!verifiedOtp) {
        res.status(409).json({
          error: "The code expired before it could be verified. Request a new code.",
        });
        return;
      }
      const updatedOrder = await buildOrderResponse(order.id);
      res.json(VerifyDeliveryOtpResponse.parse(updatedOrder));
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

        await tx
          .update(couponRedemptionsTable)
          .set({ status: "redeemed", redeemedAt: now })
          .where(
            and(
              eq(couponRedemptionsTable.orderId, order.id),
              eq(couponRedemptionsTable.status, "reserved"),
            ),
          );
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
        return persistNotifications(tx, order.customerId === null ? [] : [order.customerId], {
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
