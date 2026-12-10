import type { LiveStockPackItem, LiveStockSnapshot } from "@workspace/api-client-react";
import { resolveCustomerMessage, type CustomerMessageCatalog } from "./customerMessages";

export interface PackStockStatus {
  trackingEnabled: boolean;
  tracked: boolean;
  todayRemaining: number | null;
  todayBooked: number;
  todayTotalStock: number | null;
  isSoldOutToday: boolean;
  isLowStockToday: boolean;
  advanceBookingOpen: boolean;
  hasAvailableAdvanceDate: boolean;
  canAddToCart: boolean;
  badgeTone: "none" | "available" | "low" | "advance" | "sold_out";
  headline: string | null;
  subline: string | null;
}

export function findPackSnapshot(
  snapshot: LiveStockSnapshot | undefined,
  productId: number,
  packOptionId?: string | null,
): LiveStockPackItem | undefined {
  if (!snapshot) return undefined;
  if (packOptionId) {
    const exact = snapshot.items.find(
      (item) => item.productId === productId && item.packOptionId === packOptionId,
    );
    if (exact) return exact;
  }
  return snapshot.items.find((item) => item.productId === productId);
}

export function getPackStockStatus(params: {
  snapshot: LiveStockSnapshot | undefined;
  catalog: CustomerMessageCatalog | undefined;
  productId: number;
  productInStock: boolean;
  packOptionId?: string | null;
}): PackStockStatus {
  const { snapshot, catalog, productId, productInStock, packOptionId } = params;

  if (!productInStock) {
    return {
      trackingEnabled: Boolean(snapshot?.settings.enabled),
      tracked: false,
      todayRemaining: 0,
      todayBooked: 0,
      todayTotalStock: 0,
      isSoldOutToday: true,
      isLowStockToday: false,
      advanceBookingOpen: false,
      hasAvailableAdvanceDate: false,
      canAddToCart: false,
      badgeTone: "sold_out",
      headline: "Currently unavailable",
      subline: null,
    };
  }

  if (!snapshot || !snapshot.settings.enabled) {
    return {
      trackingEnabled: false,
      tracked: false,
      todayRemaining: null,
      todayBooked: 0,
      todayTotalStock: null,
      isSoldOutToday: false,
      isLowStockToday: false,
      advanceBookingOpen: false,
      hasAvailableAdvanceDate: true,
      canAddToCart: true,
      badgeTone: "none",
      headline: null,
      subline: null,
    };
  }

  const item = findPackSnapshot(snapshot, productId, packOptionId);
  if (!item || !item.trackStock) {
    return {
      trackingEnabled: true,
      tracked: false,
      todayRemaining: null,
      todayBooked: 0,
      todayTotalStock: null,
      isSoldOutToday: false,
      isLowStockToday: false,
      advanceBookingOpen: snapshot.settings.advanceBookingEnabled,
      hasAvailableAdvanceDate: true,
      canAddToCart: true,
      badgeTone: "none",
      headline: null,
      subline: null,
    };
  }

  const remaining = item.todayRemaining ?? 0;
  const booked = item.todayBooked ?? 0;
  const advanceOpen = snapshot.settings.advanceBookingEnabled && item.advanceBookingEnabled;
  const hasAvailableAdvanceDate =
    advanceOpen &&
    snapshot.advanceDates.some((d) => {
      const avail = item.futureByDate?.[d.date];
      return !avail || avail.remaining === null || avail.remaining > 0;
    });

  if (remaining <= 0) {
    if (hasAvailableAdvanceDate) {
      return {
        trackingEnabled: true,
        tracked: true,
        todayRemaining: 0,
        todayBooked: booked,
        todayTotalStock: item.todayTotalStock,
        isSoldOutToday: true,
        isLowStockToday: false,
        advanceBookingOpen: true,
        hasAvailableAdvanceDate: true,
        canAddToCart: true,
        badgeTone: "advance",
        headline: resolveCustomerMessage(catalog, "stock_sold_out_advance", {
          days: snapshot.settings.advanceBookingDays,
        }),
        subline:
          snapshot.advanceCoupons.length > 0
            ? `Use code ${snapshot.advanceCoupons[0].code} on advance bookings`
            : `Book for tomorrow or up to ${snapshot.settings.advanceBookingDays} days ahead`,
      };
    }
    return {
      trackingEnabled: true,
      tracked: true,
      todayRemaining: 0,
      todayBooked: booked,
      todayTotalStock: item.todayTotalStock,
      isSoldOutToday: true,
      isLowStockToday: false,
      advanceBookingOpen: false,
      hasAvailableAdvanceDate: false,
      canAddToCart: false,
      badgeTone: "sold_out",
      headline: resolveCustomerMessage(catalog, "stock_sold_out_closed", {}),
      subline: null,
    };
  }

  if (remaining <= snapshot.settings.lowStockThreshold) {
    return {
      trackingEnabled: true,
      tracked: true,
      todayRemaining: remaining,
      todayBooked: booked,
      todayTotalStock: item.todayTotalStock,
      isSoldOutToday: false,
      isLowStockToday: true,
      advanceBookingOpen: advanceOpen,
      hasAvailableAdvanceDate,
      canAddToCart: true,
      badgeTone: "low",
      headline: resolveCustomerMessage(catalog, "stock_low", { remaining }),
      subline:
        snapshot.settings.showAdvanceBookedCount && booked > 0
          ? `${booked} already booked today`
          : null,
    };
  }

  if (snapshot.settings.showAdvanceBookedCount && booked > 0) {
    return {
      trackingEnabled: true,
      tracked: true,
      todayRemaining: remaining,
      todayBooked: booked,
      todayTotalStock: item.todayTotalStock,
      isSoldOutToday: false,
      isLowStockToday: false,
      advanceBookingOpen: advanceOpen,
      hasAvailableAdvanceDate,
      canAddToCart: true,
      badgeTone: "available",
      headline: resolveCustomerMessage(catalog, "stock_with_advance", {
        remaining,
        booked,
      }),
      subline: null,
    };
  }

  return {
    trackingEnabled: true,
    tracked: true,
    todayRemaining: remaining,
    todayBooked: booked,
    todayTotalStock: item.todayTotalStock,
    isSoldOutToday: false,
    isLowStockToday: false,
    advanceBookingOpen: advanceOpen,
    hasAvailableAdvanceDate,
    canAddToCart: true,
    badgeTone: "available",
    headline: resolveCustomerMessage(catalog, "stock_available", { remaining }),
    subline: null,
  };
}

export function formatAdvanceCouponSummary(
  coupon: LiveStockSnapshot["advanceCoupons"][number],
): string {
  const value =
    coupon.discountType === "fixed"
      ? `₹${coupon.discountValue} OFF`
      : `${coupon.discountValue}% OFF`;
  return coupon.minimumSubtotal > 0
    ? `${value} (min ₹${coupon.minimumSubtotal})`
    : value;
}
