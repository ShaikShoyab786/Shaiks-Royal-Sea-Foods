import { pgTable, text, serial, timestamp, boolean, real, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export type ProductPackOption = {
  id: string;
  label: string;
  weightGrams: number;
  /** Active server-calculated selling price; retained for existing clients and order creation. */
  price: number;
  regularPrice?: number;
  offerPrice?: number;
  discountEnabled?: boolean;
  trackStock?: boolean;
  advanceBookingEnabled?: boolean;
  advanceMaxPerDay?: number | null;
};

export const productsTable = pgTable("products", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  imageUrl: text("image_url"),
  additionalImageUrls: jsonb("additional_image_urls").$type<string[]>().notNull().default([]),
  highlights: jsonb("highlights").$type<string[]>().notNull().default([]),
  quickViewEnabled: boolean("quick_view_enabled").notNull().default(true),
  pricePerKg: real("price_per_kg").notNull(),
  weightKg: real("weight_kg").notNull().default(1.0),
  packOptions: jsonb("pack_options").$type<ProductPackOption[]>().notNull().default([]),
  inStock: boolean("in_stock").notNull().default(true),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  category: text("category").notNull().default("seafood"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertProductSchema = createInsertSchema(productsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertProduct = z.infer<typeof insertProductSchema>;
export type Product = typeof productsTable.$inferSelect;
