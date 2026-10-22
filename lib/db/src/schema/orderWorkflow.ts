import { sql } from "drizzle-orm";
import {
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { ordersTable, orderStatusEnum } from "./orders";

export const assignmentOfferStatusEnum = pgEnum("assignment_offer_status", ["offered", "accepted", "rejected", "withdrawn"]);

export const orderAssignmentOffersTable = pgTable("order_assignment_offers", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => ordersTable.id, { onDelete: "cascade" }),
  executiveId: integer("executive_id").notNull().references(() => usersTable.id),
  offeredById: integer("offered_by_id").notNull().references(() => usersTable.id),
  status: assignmentOfferStatusEnum("status").notNull().default("offered"),
  responseNote: text("response_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
}, (table) => [
  index("assignment_offers_order_created_idx").on(table.orderId, table.createdAt),
  index("assignment_offers_executive_status_idx").on(table.executiveId, table.status),
  uniqueIndex("assignment_offers_one_active_per_order_idx")
    .on(table.orderId)
    .where(sql`${table.status} IN ('offered', 'accepted')`),
]);

export const orderStatusHistoryTable = pgTable("order_status_history", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => ordersTable.id, { onDelete: "cascade" }),
  fromStatus: orderStatusEnum("from_status"),
  toStatus: orderStatusEnum("to_status").notNull(),
  changedById: integer("changed_by_id").references(() => usersTable.id, { onDelete: "set null" }),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("order_status_history_order_created_idx").on(table.orderId, table.createdAt),
]);

export type OrderAssignmentOffer = typeof orderAssignmentOffersTable.$inferSelect;
export type OrderStatusHistory = typeof orderStatusHistoryTable.$inferSelect;
