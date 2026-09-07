import { pgTable, text, serial, timestamp, boolean, integer } from "drizzle-orm/pg-core";

export const otpsTable = pgTable("otps", {
  id: serial("id").primaryKey(),
  phone: text("phone"),
  email: text("email"),
  purpose: text("purpose").notNull().default("customer"),
  code: text("code").notNull(),
  used: boolean("used").notNull().default(false),
  attempts: integer("attempts").notNull().default(0),
  requestIp: text("request_ip"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Otp = typeof otpsTable.$inferSelect;
