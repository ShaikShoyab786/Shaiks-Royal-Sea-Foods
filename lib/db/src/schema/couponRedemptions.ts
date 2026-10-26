import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { couponsTable } from "./coupons";
import { ordersTable } from "./orders";
import { usersTable } from "./users";

export const couponRedemptionsTable = pgTable("coupon_redemptions", {
  id: serial("id").primaryKey(),
  couponId: integer("coupon_id").notNull().references(() => couponsTable.id, { onDelete: "restrict" }),
  orderId: integer("order_id").notNull().references(() => ordersTable.id, { onDelete: "cascade" }),
  customerId: integer("customer_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("reserved"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
  releasedAt: timestamp("released_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("coupon_redemptions_order_unique_idx").on(table.orderId),
  index("coupon_redemptions_coupon_status_idx").on(table.couponId, table.status),
  index("coupon_redemptions_customer_coupon_status_idx").on(table.customerId, table.couponId, table.status),
  check("coupon_redemptions_status_check", sql`${table.status} IN ('reserved', 'redeemed', 'released')`),
]);

export type CouponRedemption = typeof couponRedemptionsTable.$inferSelect;
