import type { Coupon, ProductPackOption } from "@workspace/db";

export type CouponFailureReason =
  | "invalid"
  | "unavailable"
  | "expired"
  | "not_yet_active"
  | "minimum_subtotal"
  | "usage_limit"
  | "customer_limit"
  | "today_only"
  | "advance_only";

export const moneyToCents = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100);

export const centsToMoney = (value: number): number =>
  Math.round(value) / 100;

export function getEffectivePackPrice(pack: ProductPackOption): number {
  const regularPrice = pack.regularPrice ?? pack.price;
  const offerPrice = pack.offerPrice ?? pack.price;
  return pack.discountEnabled ? offerPrice : regularPrice;
}

export function getCouponFailureReason(
  coupon: Coupon,
  {
    subtotalCents,
    usageCount,
    customerUsageCount,
    deliveryDate,
    todayDate,
    now = new Date(),
  }: {
    subtotalCents: number;
    usageCount: number;
    customerUsageCount: number;
    deliveryDate?: string | null;
    todayDate?: string;
    now?: Date;
  },
): CouponFailureReason | null {
  if (coupon.archivedAt || !coupon.isActive) return "unavailable";
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= now.getTime()) return "expired";
  if (coupon.startsAt && coupon.startsAt.getTime() > now.getTime()) return "not_yet_active";
  if (coupon.orderDateScope === "advance_only" || coupon.orderDateScope === "today_only") {
    const todayStr =
      todayDate ??
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(now);
    if (coupon.orderDateScope === "advance_only" && (!deliveryDate || deliveryDate <= todayStr)) {
      return "advance_only";
    }
    if (coupon.orderDateScope === "today_only" && (!deliveryDate || deliveryDate > todayStr)) {
      return "today_only";
    }
  }
  if (subtotalCents < moneyToCents(coupon.minimumSubtotal)) return "minimum_subtotal";
  if (coupon.maxRedemptions !== null && usageCount >= coupon.maxRedemptions) return "usage_limit";
  if (
    coupon.maxRedemptionsPerCustomer !== null &&
    customerUsageCount >= coupon.maxRedemptionsPerCustomer
  ) return "customer_limit";
  return null;
}

export function getCouponFailureMessage(reason: CouponFailureReason): string {
  switch (reason) {
    case "invalid":
      return "This coupon code is invalid.";
    case "unavailable":
      return "Sorry, this coupon is currently unavailable. Please try another coupon.";
    case "expired":
      return "Sorry, this coupon has expired. Please try another offer.";
    case "not_yet_active":
      return "This coupon is not active yet.";
    case "minimum_subtotal":
      return "Add more eligible items to use this coupon.";
    case "usage_limit":
      return "Sorry, this coupon has reached its usage limit.";
    case "customer_limit":
      return "You have already used this coupon the maximum number of times.";
    case "today_only":
      return "Not eligible for advance dates — this coupon works only for Today's (Instant) booking.";
    case "advance_only":
      return "Not eligible for today — this coupon works only for Advance Bookings (Tomorrow or later).";
  }
}

export function getCouponDiscountCents(coupon: Coupon, merchandiseSubtotalCents: number): number {
  if (merchandiseSubtotalCents <= 0) return 0;
  let discountCents = coupon.discountType === "fixed"
    ? moneyToCents(coupon.discountValue)
    : Math.round(merchandiseSubtotalCents * coupon.discountValue / 100);
  if (coupon.maximumDiscountAmount !== null) {
    discountCents = Math.min(discountCents, moneyToCents(coupon.maximumDiscountAmount));
  }
  return Math.max(0, Math.min(discountCents, merchandiseSubtotalCents));
}

export function getCouponStatus(coupon: Coupon, now = new Date()):
  | "active"
  | "inactive"
  | "expired"
  | "not_yet_active"
  | "archived" {
  if (coupon.archivedAt) return "archived";
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= now.getTime()) return "expired";
  if (coupon.startsAt && coupon.startsAt.getTime() > now.getTime()) return "not_yet_active";
  return coupon.isActive ? "active" : "inactive";
}

export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}
