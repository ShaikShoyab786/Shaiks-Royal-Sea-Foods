import { integer, pgTable, serial, text, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";
import { productsTable } from "./products";

export const productDailyStockTable = pgTable(
  "product_daily_stock",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => productsTable.id, { onDelete: "cascade" }),
    packOptionId: text("pack_option_id").notNull(),
    stockDate: text("stock_date").notNull(),
    totalStock: integer("total_stock"),
    advanceCap: integer("advance_cap"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("product_daily_stock_unique_idx").on(
      table.productId,
      table.packOptionId,
      table.stockDate,
    ),
    index("product_daily_stock_date_idx").on(table.stockDate),
  ],
);

export type ProductDailyStock = typeof productDailyStockTable.$inferSelect;
