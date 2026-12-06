import { Router, type IRouter } from "express";
import { and, sql, eq, gte, isNull } from "drizzle-orm";
import {
  db,
  manualSalesTable,
  ordersTable,
  orderItemsTable,
  productsTable,
  usersTable,
} from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import { GetDailyReportQueryParams, GetDailyReportResponse, GetOrderSummaryResponse } from "@workspace/api-zod";

const router: IRouter = Router();
const DELIVERED_ORDER_STATUS = sql`${ordersTable.status} = 'delivered'`;
const ACTIVE_NON_CANCELLED_STATUSES = sql`${ordersTable.status} not in ('cancelled','rejected')`;

function indiaDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function dateDaysBefore(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - days))
    .toISOString()
    .slice(0, 10);
}

// GET /reports/daily (admin)
router.get("/reports/daily", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const queryParams = GetDailyReportQueryParams.safeParse(req.query);
  const date = queryParams.success && queryParams.data.date
    ? queryParams.data.date.toISOString().slice(0, 10)
    : indiaDate();

  const [stats] = await db
    .select({
      totalOrders: sql<number>`count(*)::int`,
      deliveredOrders: sql<number>`count(*) filter (where ${ordersTable.status} = 'delivered')::int`,
      pendingOrders: sql<number>`count(*) filter (where ${ordersTable.status} not in ('delivered','cancelled','rejected'))::int`,
      cancelledOrders: sql<number>`count(*) filter (where ${ordersTable.status} = 'cancelled')::int`,
      rejectedOrders: sql<number>`count(*) filter (where ${ordersTable.status} = 'rejected')::int`,
      totalRevenue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      originalProductSubtotal: sql<number>`coalesce(sum(${ordersTable.subtotal}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      totalCouponDiscounts: sql<number>`coalesce(sum(${ordersTable.couponDiscount}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      discountedProductSales: sql<number>`coalesce(sum(${ordersTable.subtotal} - ${ordersTable.couponDiscount}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      finalOrderValue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      codRevenue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'cod' and ${DELIVERED_ORDER_STATUS}), 0)::float`,
      onlineRevenue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'online' and ${DELIVERED_ORDER_STATUS}), 0)::float`,
      totalDeliveryCharges: sql<number>`coalesce(sum(${ordersTable.deliveryCharge}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      codCashExpected: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'cod' and ${ACTIVE_NON_CANCELLED_STATUSES}), 0)::float`,
      codCashCollected: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'cod' and ${ordersTable.cashCollected} = true and ${ACTIVE_NON_CANCELLED_STATUSES}), 0)::float`,
      codCashOutstanding: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'cod' and ${ordersTable.cashCollected} = false and ${ACTIVE_NON_CANCELLED_STATUSES}), 0)::float`,
      morningSlotOrders: sql<number>`count(*) filter (where ${ordersTable.timeslotId} = 1 and ${ACTIVE_NON_CANCELLED_STATUSES})::int`,
      afternoonSlotOrders: sql<number>`count(*) filter (where ${ordersTable.timeslotId} = 2 and ${ACTIVE_NON_CANCELLED_STATUSES})::int`,
    })
    .from(ordersTable)
    .where(sql`${ordersTable.deliveryDate} = ${date}`);

  const [manualStats] = await db
    .select({
      manualSalesRevenue: sql<number>`coalesce(sum(${manualSalesTable.amount}), 0)::float`,
      manualSalesCount: sql<number>`count(*)::int`,
    })
    .from(manualSalesTable)
    .where(and(
      eq(manualSalesTable.saleDate, date),
      isNull(manualSalesTable.voidedAt),
    ));

  // Top products for the day
  const topProducts = await db
    .select({
      productId: orderItemsTable.productId,
      productName: productsTable.name,
      totalKg: sql<number>`sum(${orderItemsTable.weightKg})::float`,
      totalRevenue: sql<number>`sum(${orderItemsTable.total})::float`,
    })
    .from(orderItemsTable)
    .innerJoin(ordersTable, eq(orderItemsTable.orderId, ordersTable.id))
    .innerJoin(productsTable, eq(orderItemsTable.productId, productsTable.id))
    .where(sql`${ordersTable.deliveryDate} = ${date} AND ${DELIVERED_ORDER_STATUS}`)
    .groupBy(orderItemsTable.productId, productsTable.name)
    .orderBy(sql`sum(${orderItemsTable.weightKg}) desc`)
    .limit(5);

  res.json(
    GetDailyReportResponse.parse({
      date,
      ...stats,
      totalRevenue: (stats?.totalRevenue ?? 0) + (manualStats?.manualSalesRevenue ?? 0),
      manualSalesRevenue: manualStats?.manualSalesRevenue ?? 0,
      manualSalesCount: manualStats?.manualSalesCount ?? 0,
      topProducts,
    })
  );
});

// GET /reports/summary (admin)
router.get("/reports/summary", requireAuth, requireRole("admin"), async (_req, res): Promise<void> => {
  const today = indiaDate();
  const weekAgo = dateDaysBefore(today, 6);

  const [overall] = await db
    .select({
      totalOrders: sql<number>`count(*)::int`,
      totalRevenue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      pendingOrders: sql<number>`count(*) filter (where ${ordersTable.status} not in ('delivered','cancelled','rejected'))::int`,
    })
    .from(ordersTable);

  const [customerCounts] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(usersTable)
    .where(eq(usersTable.role, "customer"));

  const [customersWithOrders] = await db
    .select({ count: sql<number>`count(distinct ${ordersTable.customerId})::int` })
    .from(ordersTable);

  const [manualOverall] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${manualSalesTable.amount}), 0)::float`,
    })
    .from(manualSalesTable)
    .where(isNull(manualSalesTable.voidedAt));

  const [manualToday] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${manualSalesTable.amount}), 0)::float`,
    })
    .from(manualSalesTable)
    .where(and(
      eq(manualSalesTable.saleDate, today),
      isNull(manualSalesTable.voidedAt),
    ));

  const [manualWeek] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${manualSalesTable.amount}), 0)::float`,
    })
    .from(manualSalesTable)
    .where(and(
      gte(manualSalesTable.saleDate, weekAgo),
      isNull(manualSalesTable.voidedAt),
    ));

  const [todayStats] = await db
    .select({
      todayOrders: sql<number>`count(*)::int`,
      todayRevenue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      todayOriginalProductSubtotal: sql<number>`coalesce(sum(${ordersTable.subtotal}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      todayCouponDiscounts: sql<number>`coalesce(sum(${ordersTable.couponDiscount}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      todayDiscountedProductSales: sql<number>`coalesce(sum(${ordersTable.subtotal} - ${ordersTable.couponDiscount}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      todayDeliveryFees: sql<number>`coalesce(sum(${ordersTable.deliveryCharge}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      todayFinalOrderValue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
      todayCodCashExpected: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'cod' and ${ACTIVE_NON_CANCELLED_STATUSES}), 0)::float`,
      todayCodCashCollected: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'cod' and ${ordersTable.cashCollected} = true and ${ACTIVE_NON_CANCELLED_STATUSES}), 0)::float`,
      todayCodCashOutstanding: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${ordersTable.paymentMethod} = 'cod' and ${ordersTable.cashCollected} = false and ${ACTIVE_NON_CANCELLED_STATUSES}), 0)::float`,
    })
    .from(ordersTable)
    .where(sql`${ordersTable.deliveryDate} = ${today}`);

  const [weekStats] = await db
    .select({
      weekOrders: sql<number>`count(*)::int`,
      weekRevenue: sql<number>`coalesce(sum(${ordersTable.total}) filter (where ${DELIVERED_ORDER_STATUS}), 0)::float`,
    })
    .from(ordersTable)
    .where(sql`${ordersTable.deliveryDate} >= ${weekAgo}`);

  res.json(
    GetOrderSummaryResponse.parse({
      totalOrders: overall?.totalOrders ?? 0,
      totalRevenue: (overall?.totalRevenue ?? 0) + (manualOverall?.revenue ?? 0),
      totalCustomers: customerCounts?.count ?? 0,
      customersWithOrders: customersWithOrders?.count ?? 0,
      manualSalesRevenue: manualOverall?.revenue ?? 0,
      todayManualSalesRevenue: manualToday?.revenue ?? 0,
      weekManualSalesRevenue: manualWeek?.revenue ?? 0,
      pendingOrders: overall?.pendingOrders ?? 0,
      todayOrders: todayStats?.todayOrders ?? 0,
      todayRevenue: (todayStats?.todayRevenue ?? 0) + (manualToday?.revenue ?? 0),
      todayOriginalProductSubtotal: todayStats?.todayOriginalProductSubtotal ?? 0,
      todayCouponDiscounts: todayStats?.todayCouponDiscounts ?? 0,
      todayDiscountedProductSales: todayStats?.todayDiscountedProductSales ?? 0,
      todayDeliveryFees: todayStats?.todayDeliveryFees ?? 0,
      todayFinalOrderValue: todayStats?.todayFinalOrderValue ?? 0,
      todayCodCashExpected: todayStats?.todayCodCashExpected ?? 0,
      todayCodCashCollected: todayStats?.todayCodCashCollected ?? 0,
      todayCodCashOutstanding: todayStats?.todayCodCashOutstanding ?? 0,
      weekOrders: weekStats?.weekOrders ?? 0,
      weekRevenue: (weekStats?.weekRevenue ?? 0) + (manualWeek?.revenue ?? 0),
    })
  );
});

export default router;
