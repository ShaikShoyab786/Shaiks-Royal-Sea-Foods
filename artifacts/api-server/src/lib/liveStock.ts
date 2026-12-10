import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import {
  couponsTable,
  db,
  orderItemsTable,
  ordersTable,
  productDailyStockTable,
  productsTable,
  siteContentTable,
} from "@workspace/db";
import {
  LIVE_STOCK_SETTINGS_KEY,
  LiveStockSettingsSchema,
  DEFAULT_LIVE_STOCK_SETTINGS,
  indiaDateString,
  listDeliveryDateWindow,
  formatAdvanceDateLabels,
  normalizeLiveStockSettings,
  computePackDateAvailability,
  type LiveStockSettings,
  type PackDateAvailability,
} from "./liveStockCore";

export {
  LIVE_STOCK_SETTINGS_KEY,
  LiveStockSettingsSchema,
  DEFAULT_LIVE_STOCK_SETTINGS,
  indiaDateString,
  listDeliveryDateWindow,
  formatAdvanceDateLabels,
  normalizeLiveStockSettings,
  computePackDateAvailability,
  type LiveStockSettings,
  type PackDateAvailability,
};

export async function getLiveStockSettings(
  executor: Pick<typeof db, "select"> = db,
): Promise<LiveStockSettings> {
  try {
    const [row] = await executor
      .select({ value: siteContentTable.value })
      .from(siteContentTable)
      .where(eq(siteContentTable.key, LIVE_STOCK_SETTINGS_KEY))
      .limit(1);
    if (!row) return DEFAULT_LIVE_STOCK_SETTINGS;
    return normalizeLiveStockSettings(JSON.parse(row.value));
  } catch {
    return DEFAULT_LIVE_STOCK_SETTINGS;
  }
}

export async function loadBookedCountsMap(
  executor: Pick<typeof db, "select">,
  dates: string[],
): Promise<Map<string, number>> {
  if (dates.length === 0) return new Map();
  const rows = await executor
    .select({
      productId: orderItemsTable.productId,
      packOptionId: sql<string>`coalesce(${orderItemsTable.packOptionId}, 'default')`,
      deliveryDate: ordersTable.deliveryDate,
      booked: sql<number>`coalesce(sum(${orderItemsTable.quantity}), 0)::int`.mapWith(Number),
    })
    .from(orderItemsTable)
    .innerJoin(ordersTable, eq(orderItemsTable.orderId, ordersTable.id))
    .where(
      and(
        inArray(ordersTable.deliveryDate, dates),
        notInArray(ordersTable.status, ["cancelled", "rejected"]),
      ),
    )
    .groupBy(
      orderItemsTable.productId,
      sql`coalesce(${orderItemsTable.packOptionId}, 'default')`,
      ordersTable.deliveryDate,
    );

  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(`${row.productId}:${row.packOptionId}:${row.deliveryDate}`, row.booked);
  }
  return map;
}

export async function loadDailyStockMap(
  executor: Pick<typeof db, "select">,
  dates: string[],
): Promise<Map<string, { totalStock: number | null; advanceCap: number | null }>> {
  if (dates.length === 0) return new Map();
  const rows = await executor
    .select()
    .from(productDailyStockTable)
    .where(inArray(productDailyStockTable.stockDate, dates));

  const map = new Map<string, { totalStock: number | null; advanceCap: number | null }>();
  for (const row of rows) {
    map.set(`${row.productId}:${row.packOptionId}:${row.stockDate}`, {
      totalStock: row.totalStock ?? null,
      advanceCap: row.advanceCap ?? null,
    });
  }
  return map;
}

export async function buildPublicLiveStockSnapshot() {
  const settings = await getLiveStockSettings(db);
  const todayDate = indiaDateString(0);
  const allDates = listDeliveryDateWindow(settings.advanceBookingDays);
  const advanceDates = allDates.slice(1).map((d) => formatAdvanceDateLabels(d, todayDate));

  const products = await db
    .select()
    .from(productsTable)
    .where(isNull(productsTable.archivedAt))
    .orderBy(productsTable.id);

  const [bookedMap, stockMap, activeCoupons] = await Promise.all([
    loadBookedCountsMap(db, allDates),
    loadDailyStockMap(db, allDates),
    db
      .select()
      .from(couponsTable)
      .where(
        and(
          eq(couponsTable.isActive, true),
          inArray(couponsTable.orderDateScope, ["advance_only", "today_only"]),
          isNull(couponsTable.archivedAt),
        ),
      ),
  ]);

  const nowMs = Date.now();
  const validScopedCoupons = activeCoupons.filter(
    (coupon) =>
      (!coupon.startsAt || coupon.startsAt.getTime() <= nowMs) &&
      (!coupon.expiresAt || coupon.expiresAt.getTime() > nowMs),
  );
  const toScopedSummary = (coupon: typeof couponsTable.$inferSelect) => ({
    code: coupon.code,
    discountType: coupon.discountType as "fixed" | "percentage",
    discountValue: coupon.discountValue,
    minimumSubtotal: coupon.minimumSubtotal,
    maximumDiscountAmount: coupon.maximumDiscountAmount ?? null,
  });
  const advanceCoupons = validScopedCoupons
    .filter((coupon) => coupon.orderDateScope === "advance_only")
    .map(toScopedSummary);
  const instantCoupons = validScopedCoupons
    .filter((coupon) => coupon.orderDateScope === "today_only")
    .map(toScopedSummary);

  const items: Array<{
    productId: number;
    packOptionId: string;
    trackStock: boolean;
    todayTotalStock: number | null;
    todayBooked: number;
    todayRemaining: number | null;
    advanceBookingEnabled: boolean;
    advanceMaxPerDay: number | null;
    futureByDate: Record<
      string,
      { totalStock: number | null; advanceCap: number | null; booked: number; remaining: number | null }
    >;
  }> = [];

  for (const product of products) {
    for (const pack of product.packOptions ?? []) {
      const todayKey = `${product.id}:${pack.id}:${todayDate}`;
      const todayAvailability = computePackDateAvailability({
        pack,
        stockDate: todayDate,
        todayStr: todayDate,
        dailyRow: stockMap.get(todayKey),
        bookedQty: bookedMap.get(todayKey) ?? 0,
        settings,
      });

      const futureByDate: Record<
        string,
        { totalStock: number | null; advanceCap: number | null; booked: number; remaining: number | null }
      > = {};

      for (const adv of advanceDates) {
        const key = `${product.id}:${pack.id}:${adv.date}`;
        const availability = computePackDateAvailability({
          pack,
          stockDate: adv.date,
          todayStr: todayDate,
          dailyRow: stockMap.get(key),
          bookedQty: bookedMap.get(key) ?? 0,
          settings,
        });
        futureByDate[adv.date] = {
          totalStock: availability.totalStock,
          advanceCap: availability.advanceCap,
          booked: availability.booked,
          remaining: availability.remaining,
        };
      }

      items.push({
        productId: product.id,
        packOptionId: pack.id,
        trackStock: pack.trackStock ?? false,
        todayTotalStock: todayAvailability.totalStock,
        todayBooked: todayAvailability.booked,
        todayRemaining: todayAvailability.remaining,
        advanceBookingEnabled: pack.advanceBookingEnabled ?? true,
        advanceMaxPerDay: pack.advanceMaxPerDay ?? null,
        futureByDate,
      });
    }
  }

  return {
    settings,
    todayDate,
    advanceDates,
    advanceCoupons,
    instantCoupons,
    items,
  };
}
