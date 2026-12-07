import { pgTable, serial, integer, text, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { ordersTable } from "./orders";

export const razorpayCheckoutsTable = pgTable("razorpay_checkouts", {
  id: serial("id").primaryKey(),
  razorpayOrderId: text("razorpay_order_id").notNull().unique(),
  customerId: integer("customer_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  submissionKey: text("submission_key").notNull(),
  amountPaise: integer("amount_paise").notNull(),
  currency: text("currency").notNull().default("INR"),
  payloadJson: text("payload_json").notNull(),
  status: text("status").notNull().default("created"),
  razorpayPaymentId: text("razorpay_payment_id"),
  razorpayRefundId: text("razorpay_refund_id"),
  refundStatus: text("refund_status"),
  failureReason: text("failure_reason"),
  orderId: integer("order_id").references(() => ordersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type RazorpayCheckout = typeof razorpayCheckoutsTable.$inferSelect;
