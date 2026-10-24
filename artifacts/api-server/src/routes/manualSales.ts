import { Router, type IRouter } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  db,
  manualSalesTable,
} from "@workspace/db";
import {
  CreateManualSaleBody,
  CreateManualSaleResponse,
  ListManualSalesQueryParams,
  ListManualSalesResponse,
  VoidManualSaleParams,
  VoidManualSaleResponse,
} from "@workspace/api-zod";
import { requireAuth, requireRole } from "../middlewares/auth";

const router: IRouter = Router();

function normalizeIndianPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(local)) return null;
  return `91${local}`;
}

function toCalendarDate(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
}

function serializeManualSale(sale: typeof manualSalesTable.$inferSelect) {
  return {
    ...sale,
    saleDate: toCalendarDate(sale.saleDate),
    voidedAt: sale.voidedAt?.toISOString() ?? null,
    createdAt: sale.createdAt.toISOString(),
  };
}

router.get(
  "/manual-sales",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const query = ListManualSalesQueryParams.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: query.error.message });
      return;
    }

    const date = query.data.date ? toCalendarDate(query.data.date) : undefined;
    const rows = await db
      .select()
      .from(manualSalesTable)
      .where(date ? eq(manualSalesTable.saleDate, date) : undefined)
      .orderBy(desc(manualSalesTable.createdAt))
      .limit(100);

    res.json(ListManualSalesResponse.parse(rows.map(serializeManualSale)));
  },
);

router.post(
  "/manual-sales",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const parsed = CreateManualSaleBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const customerName = parsed.data.customerName.trim();
    if (!customerName) {
      res.status(400).json({ error: "Enter the customer's name" });
      return;
    }

    const customerPhone = parsed.data.customerPhone?.trim()
      ? normalizeIndianPhone(parsed.data.customerPhone)
      : null;
    if (parsed.data.customerPhone?.trim() && !customerPhone) {
      res.status(400).json({ error: "Enter a valid Indian mobile number" });
      return;
    }

    const saleDate = toCalendarDate(parsed.data.saleDate);
    const [sale] = await db
      .insert(manualSalesTable)
      .values({
        customerName,
        customerPhone,
        amount: parsed.data.amount,
        saleDate,
        paymentMethod: parsed.data.paymentMethod,
        notes: parsed.data.notes?.trim() || null,
        createdById: req.user!.userId,
      })
      .returning();

    res.status(201).json(CreateManualSaleResponse.parse(serializeManualSale(sale)));
  },
);

router.post(
  "/manual-sales/:id/void",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const params = VoidManualSaleParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [sale] = await db
      .update(manualSalesTable)
      .set({
        voidedAt: new Date(),
        voidedById: req.user!.userId,
      })
      .where(
        and(
          eq(manualSalesTable.id, params.data.id),
          isNull(manualSalesTable.voidedAt),
        ),
      )
      .returning();

    if (!sale) {
      const [existing] = await db
        .select({ id: manualSalesTable.id })
        .from(manualSalesTable)
        .where(eq(manualSalesTable.id, params.data.id))
        .limit(1);
      res.status(existing ? 409 : 404).json({
        error: existing ? "This sale has already been voided" : "Manual sale not found",
      });
      return;
    }

    const response = serializeManualSale(sale);
    res.json(VoidManualSaleResponse.parse(response));
  },
);

export default router;
