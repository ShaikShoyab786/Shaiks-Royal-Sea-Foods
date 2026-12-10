import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db, productDailyStockTable, productsTable, siteContentTable } from "@workspace/db";
import {
  GetPublicLiveStockResponse,
  UpdateLiveStockEntryBody,
  UpdateLiveStockEntryResponse,
  UpdateLiveStockSettingsBody,
  UpdateLiveStockSettingsResponse,
} from "@workspace/api-zod";
import { requireAuth, requireRole } from "../middlewares/auth";
import {
  LIVE_STOCK_SETTINGS_KEY,
  LiveStockSettingsSchema,
  buildPublicLiveStockSnapshot,
  indiaDateString,
  listDeliveryDateWindow,
} from "../lib/liveStock";

const router = Router();

router.get("/live-stock", async (_req, res): Promise<void> => {
  const snapshot = await buildPublicLiveStockSnapshot();
  res.json(GetPublicLiveStockResponse.parse(snapshot));
});

router.put(
  "/admin/live-stock/settings",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const parsed = UpdateLiveStockSettingsBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? parsed.error.message });
      return;
    }
    const settingsParsed = LiveStockSettingsSchema.safeParse(parsed.data);
    if (!settingsParsed.success) {
      res.status(400).json({
        error: settingsParsed.error.issues[0]?.message ?? "Invalid live stock settings",
      });
      return;
    }

    await db
      .insert(siteContentTable)
      .values({
        key: LIVE_STOCK_SETTINGS_KEY,
        value: JSON.stringify(settingsParsed.data),
      })
      .onConflictDoUpdate({
        target: siteContentTable.key,
        set: { value: JSON.stringify(settingsParsed.data) },
      });

    res.json(UpdateLiveStockSettingsResponse.parse(settingsParsed.data));
  },
);

router.put(
  "/admin/live-stock/entry",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const parsed = UpdateLiveStockEntryBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? parsed.error.message });
      return;
    }

    const input = parsed.data;
    const stockDate =
      input.stockDate == null
        ? null
        : input.stockDate instanceof Date
          ? input.stockDate.toISOString().slice(0, 10)
          : String(input.stockDate);

    if (stockDate) {
      const allowedDates = new Set(listDeliveryDateWindow(7));
      const todayStr = indiaDateString(0);
      if (stockDate < todayStr || !allowedDates.has(stockDate)) {
        res.status(400).json({
          error: "Stock date must be between today and the next 7 days.",
        });
        return;
      }
    }

    const [product] = await db
      .select()
      .from(productsTable)
      .where(eq(productsTable.id, input.productId))
      .limit(1);

    if (!product || product.archivedAt) {
      res.status(404).json({ error: "Product not found" });
      return;
    }

    const packExists = (product.packOptions ?? []).some(
      (pack) => pack.id === input.packOptionId,
    );
    if (!packExists) {
      res.status(404).json({ error: "Pack option not found" });
      return;
    }

    if (
      input.trackStock !== undefined ||
      input.advanceBookingEnabled !== undefined ||
      input.advanceMaxPerDay !== undefined
    ) {
      const updatedPacks = (product.packOptions ?? []).map((pack) => {
        if (pack.id !== input.packOptionId) return pack;
        return {
          ...pack,
          trackStock:
            input.trackStock !== undefined ? input.trackStock : (pack.trackStock ?? false),
          advanceBookingEnabled:
            input.advanceBookingEnabled !== undefined
              ? input.advanceBookingEnabled
              : (pack.advanceBookingEnabled ?? true),
          advanceMaxPerDay:
            input.advanceMaxPerDay !== undefined
              ? input.advanceMaxPerDay
              : (pack.advanceMaxPerDay ?? null),
        };
      });
      await db
        .update(productsTable)
        .set({ packOptions: updatedPacks })
        .where(eq(productsTable.id, product.id));
    }

    if (stockDate && (input.totalStock !== undefined || input.advanceCap !== undefined)) {
      const [existingRow] = await db
        .select()
        .from(productDailyStockTable)
        .where(
          and(
            eq(productDailyStockTable.productId, product.id),
            eq(productDailyStockTable.packOptionId, input.packOptionId),
            eq(productDailyStockTable.stockDate, stockDate),
          ),
        )
        .limit(1);

      const nextTotalStock =
        input.totalStock !== undefined ? input.totalStock : (existingRow?.totalStock ?? null);
      const nextAdvanceCap =
        input.advanceCap !== undefined ? input.advanceCap : (existingRow?.advanceCap ?? null);

      await db
        .insert(productDailyStockTable)
        .values({
          productId: product.id,
          packOptionId: input.packOptionId,
          stockDate,
          totalStock: nextTotalStock,
          advanceCap: nextAdvanceCap,
        })
        .onConflictDoUpdate({
          target: [
            productDailyStockTable.productId,
            productDailyStockTable.packOptionId,
            productDailyStockTable.stockDate,
          ],
          set: {
            totalStock: nextTotalStock,
            advanceCap: nextAdvanceCap,
            updatedAt: new Date(),
          },
        });
    }

    const snapshot = await buildPublicLiveStockSnapshot();
    res.json(UpdateLiveStockEntryResponse.parse(snapshot));
  },
);

export default router;
