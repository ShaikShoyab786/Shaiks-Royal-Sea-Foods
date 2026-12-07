import { pgTable, serial, integer, text, boolean, timestamp, real, pgEnum, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { timeslotsTable } from "./timeslots";
import { couponsTable } from "./coupons";

export const orderStatusEnum = pgEnum("order_status", ["pending", "confirmed", "assigned", "out_for_delivery", "delivered", "cancelled", "rejected"]);
export const paymentMethodEnum = pgEnum("payment_method", ["cod", "online"]);
export const paymentStatusEnum = pgEnum("payment_status", ["pending", "paid"]);
export const orderSourceEnum = pgEnum("order_source", ["customer", "admin"]);

export const ordersTable = pgTable("orders", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").references(() => usersTable.id),
  customerNameSnapshot: text("customer_name_snapshot"),
  orderSource: orderSourceEnum("order_source").notNull().default("customer"),
  executiveId: integer("executive_id").references(() => usersTable.id),
  timeslotId: integer("timeslot_id").notNull().references(() => timeslotsTable.id),
  deliveryDate: text("delivery_date").notNull(),
  deliveryPhone: text("delivery_phone").notNull(),
  recipientName: text("recipient_name"),
  deliveryAddress: text("delivery_address").notNull(),
  latitude: real("latitude").notNull(),
  longitude: real("longitude").notNull(),
  distanceKm: real("distance_km").notNull().default(0),
  deliveryCharge: real("delivery_charge").notNull().default(0),
  subtotal: real("subtotal").notNull(),
  couponId: integer("coupon_id").references(() => couponsTable.id, { onDelete: "set null" }),
  couponCodeSnapshot: text("coupon_code_snapshot"),
  couponDiscountTypeSnapshot: text("coupon_discount_type_snapshot"),
  couponDiscountValueSnapshot: real("coupon_discount_value_snapshot"),
  couponDiscount: real("coupon_discount").notNull().default(0),
  total: real("total").notNull(),
  paymentMethod: paymentMethodEnum("payment_method").notNull(),
  paymentStatus: paymentStatusEnum("payment_status").notNull().default("pending"),
  status: orderStatusEnum("status").notNull().default("pending"),
  cashCollected: boolean("cash_collected").notNull().default(false),
  razorpayOrderId: text("razorpay_order_id"),
  razorpayPaymentId: text("razorpay_payment_id"),
  razorpayRefundId: text("razorpay_refund_id"),
  refundStatus: text("refund_status"),
  notes: text("notes"),
  submissionKey: text("submission_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  uniqueIndex("orders_submission_key_unique_idx")
    .on(table.customerId, table.submissionKey)
    .where(sql`${table.submissionKey} IS NOT NULL`),
]);

export type Order = typeof ordersTable.$inferSelect;
