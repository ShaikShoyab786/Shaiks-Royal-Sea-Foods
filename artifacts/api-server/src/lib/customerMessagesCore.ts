import { z } from "zod";

export const CUSTOMER_MESSAGE_CATEGORIES = [
  "Orders",
  "Checkout validation",
  "Delivery",
  "Coupons",
  "Live Stock & Scarcity",
] as const;

export const DEFAULT_CUSTOMER_MESSAGE_CATALOG = {
  version: 1 as const,
  messages: [
    { id: "order_placed", category: "Orders", label: "Order placed successfully", content: "Order placed successfully! We’ll confirm it shortly.", active: true },
    { id: "order_received", category: "Orders", label: "Order waiting for confirmation", content: "Your order reached the store and is waiting for the admin to confirm it.", active: true },
    { id: "order_confirmation", category: "Orders", label: "Order confirmed", content: "Your order is confirmed and being prepared.", active: true },
    { id: "order_processing", category: "Orders", label: "Order processing", content: "Your order is being prepared for delivery.", active: true },
    { id: "order_out_for_delivery", category: "Orders", label: "Order out for delivery", content: "Your order is packed and out for delivery.", active: true },
    { id: "order_delivered", category: "Orders", label: "Order delivered", content: "Your order has been delivered. Thank you for choosing us!", active: true },
    { id: "order_cancelled", category: "Orders", label: "Order cancelled", content: "Your order was cancelled. Please contact us if you need help.", active: true },
    { id: "order_failed", category: "Orders", label: "Order could not be placed", content: "We couldn’t place your order. Please review the details and try again.", active: true },
    { id: "mobile_required", category: "Checkout validation", label: "Mobile number missing", content: "Enter a mobile number for delivery.", active: true },
    { id: "mobile_invalid", category: "Checkout validation", label: "Mobile number invalid", content: "Enter a valid 10-digit Indian mobile number.", active: true },
    { id: "timeslot_required", category: "Checkout validation", label: "Time slot missing", content: "Select an available delivery time slot.", active: true },
    { id: "delivery_location_required", category: "Checkout validation", label: "Delivery location missing", content: "Choose a saved delivery address to continue.", active: true },
    { id: "delivery_pin_unconfirmed", category: "Checkout validation", label: "Delivery pin not confirmed", content: "Confirm the address and map pin before continuing.", active: true },
    { id: "delivery_address_invalid", category: "Checkout validation", label: "Delivery address incomplete", content: "Enter a complete delivery address.", active: true },
    { id: "recipient_required", category: "Checkout validation", label: "Recipient name missing", content: "Enter the recipient’s name.", active: true },
    { id: "checkout_required", category: "Checkout validation", label: "Required checkout information", content: "Complete the required checkout information to continue.", active: true },
    { id: "delivery_available", category: "Delivery", label: "Delivery available", content: "Delivery is available: {{distance}} km from our hub · fee ₹{{fee}}.", active: true },
    { id: "delivery_unavailable", category: "Delivery", label: "Delivery unavailable", content: "Sorry, we currently deliver within {{maxDistance}} km of our hub. Your selected location is outside our delivery range.", active: true },
    { id: "delivery_failure", category: "Delivery", label: "Delivery calculation unavailable", content: "We couldn’t calculate the road distance. Please try again shortly; no order has been placed.", active: true },
    { id: "coupon_applied", category: "Coupons", label: "Coupon applied", content: "Coupon applied successfully! You saved ₹{{savings}}.", active: true },
    { id: "coupon_code_required", category: "Coupons", label: "Coupon code missing", content: "Enter a coupon code first.", active: true },
    { id: "coupon_cart_empty", category: "Coupons", label: "Cart is empty", content: "Add products to your cart before applying a coupon.", active: true },
    { id: "coupon_service_failure", category: "Coupons", label: "Coupon check unavailable", content: "We couldn’t check this coupon. Please try again.", active: true },
    { id: "coupon_invalid", category: "Coupons", label: "Coupon invalid", content: "This coupon code is invalid.", active: true },
    { id: "coupon_expired", category: "Coupons", label: "Coupon expired", content: "Sorry, this coupon has expired. Please try another offer.", active: true },
    { id: "coupon_minimum", category: "Coupons", label: "Minimum purchase not reached", content: "This offer requires a purchase of at least ₹{{minimum}}. Add ₹{{remaining}} more to unlock it.", active: true },
    { id: "coupon_usage_limit", category: "Coupons", label: "Coupon usage limit reached", content: "Sorry, this coupon has reached its usage limit.", active: true },
    { id: "coupon_unavailable", category: "Coupons", label: "Coupon unavailable", content: "Sorry, this coupon is currently unavailable. Please try another coupon.", active: true },
    { id: "coupon_not_active", category: "Coupons", label: "Coupon not active yet", content: "This coupon is not active yet.", active: true },
    { id: "coupon_customer_limit", category: "Coupons", label: "Customer coupon limit reached", content: "You have already used this coupon the maximum number of times.", active: true },
    { id: "coupon_not_applicable", category: "Coupons", label: "Coupon not applicable", content: "This coupon does not apply to the selected products.", active: true },
    { id: "coupon_today_only", category: "Coupons", label: "Today / instant booking coupon restriction", content: "Not eligible for advance dates — this coupon works only for Today's (Instant) booking.", active: true },
    { id: "coupon_advance_only", category: "Coupons", label: "Advance booking coupon restriction", content: "Not eligible for today — this coupon works only for Advance Bookings (Tomorrow or later).", active: true },
    { id: "stock_available", category: "Live Stock & Scarcity", label: "Live stock counter (normal)", content: "{{remaining}} more left — hurry up, catch your seafood!", active: true },
    { id: "stock_low", category: "Live Stock & Scarcity", label: "Live stock counter (low stock)", content: "Only {{remaining}} left — hurry up!", active: true },
    { id: "stock_with_advance", category: "Live Stock & Scarcity", label: "Live stock with advance orders included", content: "{{remaining}} left today ({{booked}} already advance booked!) — catch your seafood!", active: true },
    { id: "stock_sold_out_advance", category: "Live Stock & Scarcity", label: "Sold out today · advance booking open", content: "Today's catch sold out — open for Advance Booking!", active: true },
    { id: "stock_sold_out_closed", category: "Live Stock & Scarcity", label: "Sold out · booking closed", content: "Sold out right now — check back soon.", active: true },
    { id: "advance_booking_banner", category: "Live Stock & Scarcity", label: "Advance booking banner", content: "Advance Booking open up to {{days}} days ahead! Use code {{code}} for special savings.", active: true },
  ],
};

const CustomerMessageSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
  category: z.enum(CUSTOMER_MESSAGE_CATEGORIES),
  label: z.string().trim().min(1).max(100),
  content: z.string().max(500),
  active: z.boolean(),
});

export const CustomerMessageCatalogSchema = z.object({
  version: z.literal(1),
  messages: z.array(CustomerMessageSchema).min(1).max(60),
}).superRefine((catalog, context) => {
  const ids = new Set<string>();
  for (const [index, message] of catalog.messages.entries()) {
    if (ids.has(message.id)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["messages", index, "id"], message: "Message IDs must be unique." });
    }
    ids.add(message.id);
    if (message.id === "coupon_minimum" && message.active &&
        (!message.content.includes("{{minimum}}") || !message.content.includes("{{remaining}}"))) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["messages", index, "content"],
        message: "Keep both {{minimum}} and {{remaining}} placeholders so the coupon threshold stays accurate.",
      });
    }
  }
});

export type CustomerMessageCatalog = z.infer<typeof CustomerMessageCatalogSchema>;

const LEGACY_DELIVERY_UNAVAILABLE_DEFAULT =
  "Sorry, this address is outside our current delivery area. We deliver within 15 km of our hub.";

export function resolveCustomerMessage(
  catalogValue: unknown,
  id: string,
  replacements: Record<string, string | number> = {},
): string {
  const defaults = DEFAULT_CUSTOMER_MESSAGE_CATALOG.messages.find((message) => message.id === id);
  const parsed = CustomerMessageCatalogSchema.safeParse(catalogValue);
  const selected = parsed.success ? parsed.data.messages.find((message) => message.id === id) : undefined;
  const selectedContent = selected?.active ? selected.content.trim() : "";
  const isLegacyUnavailableDefault = id === "delivery_unavailable" && selectedContent === LEGACY_DELIVERY_UNAVAILABLE_DEFAULT;
  const template = selectedContent && !isLegacyUnavailableDefault
    ? selectedContent
    : defaults?.content ?? DEFAULT_CUSTOMER_MESSAGE_CATALOG.messages.find((message) => message.id === "checkout_required")!.content;

  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (placeholder, key: string) =>
    Object.hasOwn(replacements, key) ? String(replacements[key]) : placeholder,
  );
}
