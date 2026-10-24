import { sql } from "drizzle-orm";
import {
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const manualSalePaymentMethodEnum = pgEnum("manual_sale_payment_method", [
  "cash",
  "upi",
  "card",
  "bank_transfer",
  "other",
]);

export const manualSalesTable = pgTable(
  "manual_sales",
  {
    id: serial("id").primaryKey(),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone"),
    amount: real("amount").notNull(),
    saleDate: date("sale_date", { mode: "string" }).notNull(),
    paymentMethod: manualSalePaymentMethodEnum("payment_method").notNull(),
    notes: text("notes"),
    createdById: integer("created_by_id")
      .notNull()
      .references(() => usersTable.id),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedById: integer("voided_by_id").references(() => usersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("manual_sales_sale_date_idx").on(table.saleDate),
    index("manual_sales_active_date_idx")
      .on(table.saleDate)
      .where(sql`${table.voidedAt} IS NULL`),
  ],
);

export type ManualSale = typeof manualSalesTable.$inferSelect;
