import { Router, type IRouter } from "express";
import { desc, eq, sql } from "drizzle-orm";
import {
  couponsTable,
  couponRedemptionsTable,
  db,
  productsTable,
  type Coupon,
  type ProductPackOption,
} from "@workspace/db";
import {
  ArchiveCouponParams,
  ArchiveCouponResponse,
  CreateCouponBody,
  CreateCouponResponse,
  ListCouponsResponse,
  UpdateCouponBody,
  UpdateCouponParams,
  UpdateCouponResponse,
  ValidateCouponBody,
  ValidateCouponResponse,
} from "@workspace/api-zod";
import { requireAuth, requireRole } from "../middlewares/auth";
import {
  centsToMoney,
  getCouponDiscountCents,
  getCouponFailureReason,
  getCouponStatus,
  getEffectivePackPrice,
  moneyToCents,
  normalizeCouponCode,
} from "../lib/couponPricing";
import { getCouponCustomerMessage } from "../lib/customerMessages";

const router: IRouter = Router();

function isMoneyAmount(value: number): boolean {
  return Number.isFinite(value) && value >= 0 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;
}

function validateCouponFields(
  values: {
    code: string;
    discountType: string;
    discountValue: number;
    minimumSubtotal: number;
    maximumDiscountAmount?: number | null;
    startsAt?: string | Date | null;
    expiresAt?: string | Date | null;
    maxRedemptions?: number | null;
    maxRedemptionsPerCustomer?: number | null;
  },
): string | null {
  const code = normalizeCouponCode(values.code);
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
    return "Use 3–32 letters, numbers, hyphens, or underscores for the coupon code.";
  }
  if (!Number.isFinite(values.discountValue) || values.discountValue <= 0) {
    return "Discount value must be greater than zero.";
  }
  if (values.discountType === "percentage" && values.discountValue > 100) {
    return "Percentage discounts cannot exceed 100%.";
  }
  if (
    values.discountType === "fixed" &&
    values.maximumDiscountAmount != null
  ) {
    return "A maximum discount amount is only used with percentage coupons.";
  }
  if (!isMoneyAmount(values.minimumSubtotal)) {
    return "Minimum subtotal must be a non-negative amount with at most two decimal places.";
  }
  if (
    values.maximumDiscountAmount != null &&
    (!isMoneyAmount(values.maximumDiscountAmount) || values.maximumDiscountAmount <= 0)
  ) {
    return "Maximum discount must be a positive amount with at most two decimal places.";
  }
  if (!isMoneyAmount(values.discountType === "fixed" ? values.discountValue : 0)) {
    return "Fixed discounts must use at most two decimal places.";
  }
  const startsAt = values.startsAt ? new Date(values.startsAt) : null;
  const expiresAt = values.expiresAt ? new Date(values.expiresAt) : null;
  if ((startsAt && Number.isNaN(startsAt.getTime())) || (expiresAt && Number.isNaN(expiresAt.getTime()))) {
    return "Enter valid start and expiry dates.";
  }
  if (startsAt && expiresAt && startsAt >= expiresAt) {
    return "Expiry must be later than the start date.";
  }
  return null;
}

function couponToResponse(
  coupon: Coupon,
  usageCount: number,
  redemptionCount: number,
) {
  return {
    ...coupon,
    orderDateScope:
      coupon.orderDateScope === "advance_only" || coupon.orderDateScope === "today_only"
        ? coupon.orderDateScope
        : "all",
    startsAt: coupon.startsAt?.toISOString() ?? null,
    expiresAt: coupon.expiresAt?.toISOString() ?? null,
    archivedAt: coupon.archivedAt?.toISOString() ?? null,
    status: getCouponStatus(coupon),
    usageCount,
    redemptionCount,
  };
}

async function getCouponResponse(id: number) {
  const [coupon] = await db.select().from(couponsTable).where(eq(couponsTable.id, id)).limit(1);
  if (!coupon) return null;
  const [counts] = await db
    .select({
      usageCount: sql<number>`count(*) filter (where ${couponRedemptionsTable.status} in ('reserved', 'redeemed'))::int`.mapWith(Number),
      redemptionCount: sql<number>`count(*) filter (where ${couponRedemptionsTable.status} = 'redeemed')::int`.mapWith(Number),
    })
    .from(couponRedemptionsTable)
    .where(eq(couponRedemptionsTable.couponId, id));
  return couponToResponse(coupon, counts?.usageCount ?? 0, counts?.redemptionCount ?? 0);
}

function isUniqueViolation(error: unknown): boolean {
  let current = error;
  while (current && typeof current === "object") {
    if ("code" in current && (current as { code?: unknown }).code === "23505") return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : null;
  }
  return false;
}

async function getCurrentMerchandiseSubtotalCents(
  items: Array<{ productId: number; packOptionId: string; quantity: number }>,
): Promise<number> {
  let subtotalCents = 0;
  for (const item of items) {
    const [product] = await db.select().from(productsTable).where(eq(productsTable.id, item.productId)).limit(1);
    if (!product || product.archivedAt || !product.inStock) {
      throw new Error("One or more products are no longer available. Refresh your cart and try again.");
    }
    const pack = product.packOptions.find((option: ProductPackOption) => option.id === item.packOptionId);
    if (!pack) {
      throw new Error("A selected pack is no longer available. Refresh your cart and try again.");
    }
    subtotalCents += moneyToCents(getEffectivePackPrice(pack)) * item.quantity;
  }
  return subtotalCents;
}

async function readCouponUsage(couponId: number, customerId: number) {
  const [usage] = await db
    .select({
      total: sql<number>`count(*) filter (where ${couponRedemptionsTable.status} in ('reserved', 'redeemed'))::int`.mapWith(Number),
      customer: sql<number>`count(*) filter (
        where ${couponRedemptionsTable.customerId} = ${customerId}
          and ${couponRedemptionsTable.status} in ('reserved', 'redeemed')
      )::int`.mapWith(Number),
    })
    .from(couponRedemptionsTable)
    .where(eq(couponRedemptionsTable.couponId, couponId));
  return { total: usage?.total ?? 0, customer: usage?.customer ?? 0 };
}

router.get("/coupons", requireAuth, requireRole("admin"), async (_req, res): Promise<void> => {
  const rows = await db.select({
    coupon: couponsTable,
    usageCount: sql<number>`(
      select count(*)::int from coupon_redemptions cr
      where cr.coupon_id = ${couponsTable.id} and cr.status in ('reserved', 'redeemed')
    )`.mapWith(Number),
    redemptionCount: sql<number>`(
      select count(*)::int from coupon_redemptions cr
      where cr.coupon_id = ${couponsTable.id} and cr.status = 'redeemed'
    )`.mapWith(Number),
  }).from(couponsTable).orderBy(desc(couponsTable.createdAt));
  res.json(ListCouponsResponse.parse(
    rows.map(({ coupon, usageCount, redemptionCount }) =>
      couponToResponse(coupon, usageCount, redemptionCount)),
  ));
});

router.post("/coupons", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const parsed = CreateCouponBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const validationError = validateCouponFields(parsed.data);
  if (validationError) {
    res.status(400).json({ error: validationError });
    return;
  }
  try {
    const [coupon] = await db.insert(couponsTable).values({
      code: normalizeCouponCode(parsed.data.code),
      discountType: parsed.data.discountType,
      discountValue: parsed.data.discountValue,
      minimumSubtotal: parsed.data.minimumSubtotal,
      maximumDiscountAmount: parsed.data.maximumDiscountAmount ?? null,
      startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : null,
      expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
      maxRedemptions: parsed.data.maxRedemptions ?? null,
      maxRedemptionsPerCustomer: parsed.data.maxRedemptionsPerCustomer ?? null,
      orderDateScope: parsed.data.orderDateScope ?? "all",
      isActive: parsed.data.isActive ?? false,
    }).returning();
    const response = await getCouponResponse(coupon.id);
    res.status(201).json(CreateCouponResponse.parse(response));
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "A coupon with this code already exists." });
      return;
    }
    throw error;
  }
});

router.post("/coupons/validate", requireAuth, requireRole("customer"), async (req, res): Promise<void> => {
  const parsed = ValidateCouponBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  let subtotalCents: number;
  try {
    subtotalCents = await getCurrentMerchandiseSubtotalCents(parsed.data.items);
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Refresh your cart and try again." });
    return;
  }
  const normalizedCode = normalizeCouponCode(parsed.data.code);
  const [coupon] = await db.select().from(couponsTable)
    .where(eq(couponsTable.code, normalizedCode))
    .limit(1);
  if (!coupon) {
    res.json(ValidateCouponResponse.parse({
      valid: false,
      reason: "invalid",
      message: await getCouponCustomerMessage("invalid"),
      couponCode: null,
      discountType: null,
      discountValue: null,
      merchandiseSubtotal: centsToMoney(subtotalCents),
      discountAmount: 0,
      merchandiseAfterCoupon: centsToMoney(subtotalCents),
    }));
    return;
  }
  const usage = await readCouponUsage(coupon.id, req.user!.userId);
  const deliveryDate =
    parsed.data.deliveryDate == null
      ? undefined
      : parsed.data.deliveryDate instanceof Date
        ? parsed.data.deliveryDate.toISOString().slice(0, 10)
        : String(parsed.data.deliveryDate);
  const reason = getCouponFailureReason(coupon, {
    subtotalCents,
    usageCount: usage.total,
    customerUsageCount: usage.customer,
    deliveryDate,
  });
  if (reason) {
    res.json(ValidateCouponResponse.parse({
      valid: false,
      reason,
      message: await getCouponCustomerMessage(reason, {
        minimum: coupon.minimumSubtotal,
        subtotal: subtotalCents / 100,
      }),
      couponCode: null,
      discountType: null,
      discountValue: null,
      merchandiseSubtotal: centsToMoney(subtotalCents),
      discountAmount: 0,
      merchandiseAfterCoupon: centsToMoney(subtotalCents),
    }));
    return;
  }
  const discountCents = getCouponDiscountCents(coupon, subtotalCents);
  res.json(ValidateCouponResponse.parse({
    valid: true,
    reason: null,
    message: await getCouponCustomerMessage("applied", {
      savings: centsToMoney(discountCents),
    }),
    couponCode: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    merchandiseSubtotal: centsToMoney(subtotalCents),
    discountAmount: centsToMoney(discountCents),
    merchandiseAfterCoupon: centsToMoney(subtotalCents - discountCents),
  }));
});

router.patch("/coupons/:id", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const params = UpdateCouponParams.safeParse(req.params);
  const parsed = UpdateCouponBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: "Choose at least one coupon field to update." });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(couponsTable)
        .where(eq(couponsTable.id, params.data.id))
        .for("update")
        .limit(1);
      if (!existing || existing.archivedAt) return { status: 404 as const };

      const merged = {
        code: parsed.data.code ?? existing.code,
        discountType: parsed.data.discountType ?? existing.discountType,
        discountValue: parsed.data.discountValue ?? existing.discountValue,
        minimumSubtotal: parsed.data.minimumSubtotal ?? existing.minimumSubtotal,
        maximumDiscountAmount: parsed.data.maximumDiscountAmount === undefined
          ? existing.maximumDiscountAmount
          : parsed.data.maximumDiscountAmount,
        startsAt: parsed.data.startsAt === undefined
          ? existing.startsAt?.toISOString() ?? null
          : parsed.data.startsAt,
        expiresAt: parsed.data.expiresAt === undefined
          ? existing.expiresAt?.toISOString() ?? null
          : parsed.data.expiresAt,
        maxRedemptions: parsed.data.maxRedemptions === undefined
          ? existing.maxRedemptions
          : parsed.data.maxRedemptions,
        maxRedemptionsPerCustomer: parsed.data.maxRedemptionsPerCustomer === undefined
          ? existing.maxRedemptionsPerCustomer
          : parsed.data.maxRedemptionsPerCustomer,
        orderDateScope: parsed.data.orderDateScope ?? existing.orderDateScope,
      };
      const validationError = validateCouponFields(merged);
      if (validationError) return { status: 400 as const, error: validationError };

      const [usage] = await tx.select({
        count: sql<number>`count(*) filter (where ${couponRedemptionsTable.status} in ('reserved', 'redeemed'))::int`.mapWith(Number),
      }).from(couponRedemptionsTable)
        .where(eq(couponRedemptionsTable.couponId, existing.id));
      if (normalizeCouponCode(merged.code) !== existing.code && (usage?.count ?? 0) > 0) {
        return { status: 409 as const, error: "A coupon code cannot be changed after it has been used." };
      }
      const [updated] = await tx.update(couponsTable).set({
        code: normalizeCouponCode(merged.code),
        discountType: merged.discountType,
        discountValue: merged.discountValue,
        minimumSubtotal: merged.minimumSubtotal,
        maximumDiscountAmount: merged.maximumDiscountAmount,
        startsAt: merged.startsAt ? new Date(merged.startsAt) : null,
        expiresAt: merged.expiresAt ? new Date(merged.expiresAt) : null,
        maxRedemptions: merged.maxRedemptions,
        maxRedemptionsPerCustomer: merged.maxRedemptionsPerCustomer,
        orderDateScope: merged.orderDateScope,
        ...(parsed.data.isActive === undefined ? {} : { isActive: parsed.data.isActive }),
        updatedAt: new Date(),
      }).where(eq(couponsTable.id, existing.id)).returning();
      return { status: 200 as const, couponId: updated.id };
    });
    if (result.status !== 200) {
      res.status(result.status).json({ error: "error" in result ? result.error : "Coupon not found." });
      return;
    }
    const response = await getCouponResponse(result.couponId);
    res.json(UpdateCouponResponse.parse(response));
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "A coupon with this code already exists." });
      return;
    }
    throw error;
  }
});

router.post("/coupons/:id/archive", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const params = ArchiveCouponParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [coupon] = await tx.select().from(couponsTable)
      .where(eq(couponsTable.id, params.data.id))
      .for("update")
      .limit(1);
    if (!coupon) return { status: 404 as const };
    const [usage] = await tx.select({
      count: sql<number>`count(*) filter (where ${couponRedemptionsTable.status} in ('reserved', 'redeemed'))::int`.mapWith(Number),
    }).from(couponRedemptionsTable)
      .where(eq(couponRedemptionsTable.couponId, coupon.id));
    if ((usage?.count ?? 0) > 0) {
      return { status: 409 as const, error: "A coupon with active or completed order history cannot be archived." };
    }
    await tx.update(couponsTable).set({
      isActive: false,
      archivedAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(couponsTable.id, coupon.id));
    return { status: 200 as const, couponId: coupon.id };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: "error" in result ? result.error : "Coupon not found." });
    return;
  }
  const response = await getCouponResponse(result.couponId);
  res.json(ArchiveCouponResponse.parse(response));
});

export default router;
