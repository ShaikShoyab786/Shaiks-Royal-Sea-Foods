import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_LIVE_STOCK_SETTINGS,
  computePackDateAvailability,
  indiaDateString,
  listDeliveryDateWindow,
} from "../src/lib/liveStockCore.ts";
import { getCouponFailureReason } from "../src/lib/couponPricing.ts";
import {
  DEFAULT_CUSTOMER_MESSAGE_CATALOG,
  resolveCustomerMessage,
} from "../src/lib/customerMessagesCore.ts";

test("master toggle OFF disables live stock tracking while preserving unlimited ordering", () => {
  const availability = computePackDateAvailability({
    pack: { id: "pk-1kg", label: "1 kg", weightGrams: 1000, price: 600, trackStock: true },
    stockDate: "2026-12-10",
    todayStr: "2026-12-10",
    dailyRow: { totalStock: 0, advanceCap: null },
    bookedQty: 5,
    settings: { ...DEFAULT_LIVE_STOCK_SETTINGS, enabled: false },
  });

  assert.equal(availability.tracked, false);
  assert.equal(availability.remaining, null);
});

test("advance bookings roll over into today's total catch cleanly (50 total - 30 advance booked = 20 remaining)", () => {
  const todayStr = "2026-12-11";
  const availability = computePackDateAvailability({
    pack: { id: "pk-1kg", label: "1 kg", weightGrams: 1000, price: 600, trackStock: true },
    stockDate: todayStr,
    todayStr,
    dailyRow: { totalStock: 50, advanceCap: null },
    bookedQty: 30,
    settings: DEFAULT_LIVE_STOCK_SETTINGS,
  });

  assert.equal(availability.tracked, true);
  assert.equal(availability.totalStock, 50);
  assert.equal(availability.booked, 30);
  assert.equal(availability.remaining, 20);
  assert.equal(
    resolveCustomerMessage(DEFAULT_CUSTOMER_MESSAGE_CATALOG, "stock_with_advance", {
      remaining: 20,
      booked: 30,
    }),
    "20 left today (30 already advance booked!) — catch your seafood!",
  );
});

test("7-day advance booking date window accepts unlimited unless advance cap or day total is set", () => {
  const windowDates = listDeliveryDateWindow(7, new Date("2026-12-10T06:00:00Z"));
  assert.equal(windowDates.length, 8);

  const unlimitedFuture = computePackDateAvailability({
    pack: { id: "pk-500g", label: "500 g", weightGrams: 500, price: 320, trackStock: true, advanceBookingEnabled: true },
    stockDate: windowDates[7],
    todayStr: windowDates[0],
    dailyRow: null,
    bookedQty: 18,
    settings: DEFAULT_LIVE_STOCK_SETTINGS,
  });
  assert.equal(unlimitedFuture.advanceOpen, true);
  assert.equal(unlimitedFuture.remaining, null);

  const cappedFuture = computePackDateAvailability({
    pack: { id: "pk-500g", label: "500 g", weightGrams: 500, price: 320, trackStock: true, advanceBookingEnabled: true, advanceMaxPerDay: 25 },
    stockDate: windowDates[2],
    todayStr: windowDates[0],
    dailyRow: null,
    bookedQty: 20,
    settings: DEFAULT_LIVE_STOCK_SETTINGS,
  });
  assert.equal(cappedFuture.remaining, 5);
});

test("advance_only coupons fail for today's date and succeed for advance dates", () => {
  const today = indiaDateString(0);
  const tomorrow = indiaDateString(1);
  const coupon = {
    id: 1,
    code: "ADVANCE10",
    discountType: "percentage",
    discountValue: 10,
    minimumSubtotal: 300,
    maximumDiscountAmount: 100,
    startsAt: null,
    expiresAt: null,
    maxRedemptions: null,
    maxRedemptionsPerCustomer: null,
    orderDateScope: "advance_only",
    isActive: true,
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  assert.equal(
    getCouponFailureReason(coupon, {
      subtotalCents: 50_000,
      usageCount: 0,
      customerUsageCount: 0,
      deliveryDate: today,
    }),
    "advance_only",
  );

  assert.equal(
    getCouponFailureReason(coupon, {
      subtotalCents: 50_000,
      usageCount: 0,
      customerUsageCount: 0,
      deliveryDate: tomorrow,
    }),
    null,
  );
});

test("today_only coupons succeed for today's date and fail for advance dates", () => {
  const today = indiaDateString(0);
  const tomorrow = indiaDateString(1);
  const coupon = {
    id: 2,
    code: "INSTANT100",
    discountType: "fixed",
    discountValue: 100,
    minimumSubtotal: 500,
    maximumDiscountAmount: null,
    startsAt: null,
    expiresAt: null,
    maxRedemptions: null,
    maxRedemptionsPerCustomer: null,
    orderDateScope: "today_only",
    isActive: true,
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  assert.equal(
    getCouponFailureReason(coupon, {
      subtotalCents: 60_000,
      usageCount: 0,
      customerUsageCount: 0,
      deliveryDate: tomorrow,
    }),
    "today_only",
  );

  assert.equal(
    getCouponFailureReason(coupon, {
      subtotalCents: 60_000,
      usageCount: 0,
      customerUsageCount: 0,
      deliveryDate: today,
    }),
    null,
  );
});
