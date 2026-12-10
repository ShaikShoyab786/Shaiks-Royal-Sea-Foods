import { boolean, check, index, integer, pgTable, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const couponsTable = pgTable("coupons", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  discountType: text("discount_type").notNull(),
  discountValue: real("discount_value").notNull(),
  minimumSubtotal: real("minimum_subtotal").notNull().default(0),
  maximumDiscountAmount: real("maximum_discount_amount"),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  maxRedemptions: integer("max_redemptions"),
  maxRedemptionsPerCustomer: integer("max_redemptions_per_customer"),
  orderDateScope: text("order_date_scope").notNull().default("all"),
  isActive: boolean("is_active").notNull().default(false),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  uniqueIndex("coupons_code_unique_idx").on(table.code),
  index("coupons_active_dates_idx").on(table.isActive, table.startsAt, table.expiresAt),
  check("coupons_code_format_check", sql`${table.code} ~ '^[A-Z0-9_-]{3,32}$'`),
  check("coupons_discount_type_check", sql`${table.discountType} IN ('fixed', 'percentage')`),
  check("coupons_discount_value_positive_check", sql`${table.discountValue} > 0`),
  check("coupons_percentage_range_check", sql`${table.discountType} <> 'percentage' OR ${table.discountValue} <= 100`),
  check("coupons_minimum_subtotal_nonnegative_check", sql`${table.minimumSubtotal} >= 0`),
  check("coupons_maximum_discount_check", sql`${table.maximumDiscountAmount} IS NULL OR (${table.discountType} = 'percentage' AND ${table.maximumDiscountAmount} > 0)`),
  check("coupons_max_redemptions_positive_check", sql`${table.maxRedemptions} IS NULL OR ${table.maxRedemptions} > 0`),
  check("coupons_customer_limit_positive_check", sql`${table.maxRedemptionsPerCustomer} IS NULL OR ${table.maxRedemptionsPerCustomer} > 0`),
  check("coupons_validity_dates_check", sql`${table.startsAt} IS NULL OR ${table.expiresAt} IS NULL OR ${table.startsAt} < ${table.expiresAt}`),
  check("coupons_order_date_scope_check", sql`${table.orderDateScope} IN ('all', 'today_only', 'advance_only')`),
]);

export type Coupon = typeof couponsTable.$inferSelect;
export type InsertCoupon = typeof couponsTable.$inferInsert;
