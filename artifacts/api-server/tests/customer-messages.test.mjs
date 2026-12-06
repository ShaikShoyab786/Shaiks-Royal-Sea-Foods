import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_CUSTOMER_MESSAGE_CATALOG,
  resolveCustomerMessage,
} from "../src/lib/customerMessagesCore.ts";

test("customer message defaults are used when a saved message is absent or inactive", () => {
  const disabledCatalog = {
    version: 1,
    messages: [{
      id: "coupon_invalid",
      category: "Coupons",
      label: "Coupon invalid",
      content: "",
      active: false,
    }],
  };
  assert.equal(
    resolveCustomerMessage(disabledCatalog, "coupon_invalid"),
    "This coupon code is invalid.",
  );
  assert.match(
    resolveCustomerMessage(undefined, "delivery_unavailable", { maxDistance: 30 }),
    /within 30 km/i,
  );
  assert.match(
    resolveCustomerMessage(undefined, "delivery_unavailable", { maxDistance: 40 }),
    /within 40 km/i,
  );
});

test("coupon minimum messages interpolate the real minimum and remaining amount", () => {
  assert.equal(
    resolveCustomerMessage(DEFAULT_CUSTOMER_MESSAGE_CATALOG, "coupon_minimum", {
      minimum: "500",
      remaining: "200",
    }),
    "This offer requires a purchase of at least ₹500. Add ₹200 more to unlock it.",
  );
});

test("admin-edited customer messages are rendered with their placeholders", () => {
  const customCatalog = {
    ...DEFAULT_CUSTOMER_MESSAGE_CATALOG,
    messages: DEFAULT_CUSTOMER_MESSAGE_CATALOG.messages.map((message) =>
      message.id === "delivery_available"
        ? { ...message, content: "We can deliver {{distance}} km away for ₹{{fee}}." }
        : message,
    ),
  };
  assert.equal(
    resolveCustomerMessage(customCatalog, "delivery_available", { distance: "7.2", fee: 63 }),
    "We can deliver 7.2 km away for ₹63.",
  );
});
