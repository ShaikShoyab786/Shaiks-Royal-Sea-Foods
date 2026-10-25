import { sql } from "drizzle-orm";
import {
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { ordersTable } from "./orders";
import { usersTable } from "./users";

export const orderDeliveryOtpsTable = pgTable(
  "order_delivery_otps",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => ordersTable.id, { onDelete: "cascade" }),
    executiveId: integer("executive_id")
      .notNull()
      .references(() => usersTable.id),
    codeHash: text("code_hash").notNull(),
    codeCiphertext: text("code_ciphertext"),
    attemptCount: integer("attempt_count").notNull().default(0),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
  },
  (table) => [
    index("order_delivery_otps_order_created_idx").on(
      table.orderId,
      table.createdAt,
    ),
    uniqueIndex("order_delivery_otps_one_active_per_order_idx")
      .on(table.orderId)
      .where(
        sql`${table.consumedAt} IS NULL AND ${table.invalidatedAt} IS NULL`,
      ),
  ],
);

export type OrderDeliveryOtp = typeof orderDeliveryOtpsTable.$inferSelect;
