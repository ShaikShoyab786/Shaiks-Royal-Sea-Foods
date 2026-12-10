import { eq } from "drizzle-orm";
import { db, siteContentTable } from "@workspace/db";
import {
  DEFAULT_CUSTOMER_MESSAGE_CATALOG,
  resolveCustomerMessage,
} from "./customerMessagesCore";

export {
  CUSTOMER_MESSAGE_CATEGORIES,
  CustomerMessageCatalogSchema,
  DEFAULT_CUSTOMER_MESSAGE_CATALOG,
  resolveCustomerMessage,
} from "./customerMessagesCore";

export async function getCustomerMessage(
  id: string,
  replacements: Record<string, string | number> = {},
): Promise<string> {
  try {
    const [row] = await db.select({ value: siteContentTable.value })
      .from(siteContentTable)
      .where(eq(siteContentTable.key, "customer_messages"))
      .limit(1);
    const catalog = row ? JSON.parse(row.value) as unknown : DEFAULT_CUSTOMER_MESSAGE_CATALOG;
    return resolveCustomerMessage(catalog, id, replacements);
  } catch {
    return resolveCustomerMessage(DEFAULT_CUSTOMER_MESSAGE_CATALOG, id, replacements);
  }
}

function formatMessageMoney(value: number): string {
  return (Math.round((value + Number.EPSILON) * 100) / 100)
    .toFixed(2)
    .replace(/\.00$/, "")
    .replace(/(\.\d)0$/, "$1");
}

export async function getCouponCustomerMessage(
  reason: string,
  values: { minimum?: number; subtotal?: number; savings?: number } = {},
): Promise<string> {
  const ids: Record<string, string> = {
    applied: "coupon_applied",
    invalid: "coupon_invalid",
    unavailable: "coupon_unavailable",
    expired: "coupon_expired",
    not_yet_active: "coupon_not_active",
    minimum_subtotal: "coupon_minimum",
    usage_limit: "coupon_usage_limit",
    customer_limit: "coupon_customer_limit",
    not_applicable: "coupon_not_applicable",
    today_only: "coupon_today_only",
    advance_only: "coupon_advance_only",
  };
  const minimum = values.minimum ?? 0;
  const subtotal = values.subtotal ?? 0;
  return getCustomerMessage(ids[reason] ?? "coupon_invalid", {
    minimum: formatMessageMoney(minimum),
    remaining: formatMessageMoney(Math.max(0, minimum - subtotal)),
    savings: formatMessageMoney(values.savings ?? 0),
  });
}
