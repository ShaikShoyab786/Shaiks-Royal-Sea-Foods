import {
  pgTable,
  serial,
  integer,
  text,
  doublePrecision,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";

export const savedAddressesTable = pgTable(
  "saved_addresses",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    address: text("address").notNull(),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    isPrimary: boolean("is_primary").notNull().default(false),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    index("saved_addresses_user_id_idx").on(table.userId),
    uniqueIndex("saved_addresses_one_primary_per_user_idx")
      .on(table.userId)
      .where(sql`${table.isPrimary} = true`),
    check(
      "saved_addresses_label_check",
      sql`${table.label} IN ('Home', 'Office', 'Other')`,
    ),
    check(
      "saved_addresses_coordinates_pair_check",
      sql`(${table.latitude} IS NULL AND ${table.longitude} IS NULL) OR (${table.latitude} IS NOT NULL AND ${table.longitude} IS NOT NULL)`,
    ),
    check("saved_addresses_version_check", sql`${table.version} > 0`),
  ],
);

export type SavedAddress = typeof savedAddressesTable.$inferSelect;
