import { z } from "zod";
import type { ProductPackOption } from "@workspace/db";

export const LIVE_STOCK_SETTINGS_KEY = "live_stock_settings";

export const LiveStockSettingsSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean(),
  advanceBookingEnabled: z.boolean(),
  advanceBookingDays: z.number().int().min(1).max(7),
  lowStockThreshold: z.number().int().min(1).max(50),
  showAdvanceBookedCount: z.boolean(),
});

export type LiveStockSettings = z.infer<typeof LiveStockSettingsSchema>;

export const DEFAULT_LIVE_STOCK_SETTINGS: LiveStockSettings = {
  version: 1,
  enabled: true,
  advanceBookingEnabled: true,
  advanceBookingDays: 7,
  lowStockThreshold: 5,
  showAdvanceBookedCount: true,
};

export function indiaDateString(offsetDays = 0, baseDate = new Date()): string {
  const istToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(baseDate);
  if (offsetDays === 0) return istToday;
  const [year, month, day] = istToday.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offsetDays))
    .toISOString()
    .slice(0, 10);
}

export function listDeliveryDateWindow(
  advanceDays: number,
  baseDate = new Date(),
): string[] {
  const count = Math.max(1, Math.min(7, Math.trunc(advanceDays)));
  const dates: string[] = [];
  for (let offset = 0; offset <= count; offset++) {
    dates.push(indiaDateString(offset, baseDate));
  }
  return dates;
}

function indiaDateStringFromBase(baseDateStr: string, offsetDays: number): string {
  const [year, month, day] = baseDateStr.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offsetDays))
    .toISOString()
    .slice(0, 10);
}

export function formatAdvanceDateLabels(dateStr: string, todayStr: string): {
  date: string;
  label: string;
  shortLabel: string;
} {
  const tomorrowStr = indiaDateStringFromBase(todayStr, 1);
  const [year, month, day] = dateStr.split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const shortDate = new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(utcDate);
  const weekday = new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    weekday: "short",
  }).format(utcDate);

  if (dateStr === todayStr) {
    return { date: dateStr, label: `Today (${shortDate})`, shortLabel: `Today` };
  }
  if (dateStr === tomorrowStr) {
    return { date: dateStr, label: `Tomorrow (${shortDate})`, shortLabel: `Tomorrow` };
  }
  return {
    date: dateStr,
    label: `${weekday}, ${shortDate} (Advance)`,
    shortLabel: `${weekday} ${shortDate}`,
  };
}

export function normalizeLiveStockSettings(input: unknown): LiveStockSettings {
  const parsed = LiveStockSettingsSchema.safeParse(input);
  return parsed.success ? parsed.data : DEFAULT_LIVE_STOCK_SETTINGS;
}

export interface PackDateAvailability {
  tracked: boolean;
  totalStock: number | null;
  advanceCap: number | null;
  booked: number;
  remaining: number | null;
  advanceOpen: boolean;
}

export function computePackDateAvailability(params: {
  pack: ProductPackOption;
  stockDate: string;
  todayStr: string;
  dailyRow?: { totalStock: number | null; advanceCap: number | null } | null;
  bookedQty: number;
  settings: LiveStockSettings;
}): PackDateAvailability {
  const { pack, stockDate, todayStr, dailyRow, bookedQty, settings } = params;
  if (!settings.enabled || !pack.trackStock) {
    return {
      tracked: false,
      totalStock: null,
      advanceCap: null,
      booked: bookedQty,
      remaining: null,
      advanceOpen: false,
    };
  }

  const advanceOpen =
    settings.advanceBookingEnabled && (pack.advanceBookingEnabled ?? true);

  if (stockDate <= todayStr) {
    const totalStock = dailyRow?.totalStock ?? 0;
    const remaining = Math.max(0, totalStock - bookedQty);
    return {
      tracked: true,
      totalStock,
      advanceCap: null,
      booked: bookedQty,
      remaining,
      advanceOpen,
    };
  }

  if (!advanceOpen) {
    return {
      tracked: true,
      totalStock: dailyRow?.totalStock ?? 0,
      advanceCap: 0,
      booked: bookedQty,
      remaining: 0,
      advanceOpen: false,
    };
  }

  if (dailyRow?.totalStock !== null && dailyRow?.totalStock !== undefined) {
    return {
      tracked: true,
      totalStock: dailyRow.totalStock,
      advanceCap: dailyRow.advanceCap ?? pack.advanceMaxPerDay ?? null,
      booked: bookedQty,
      remaining: Math.max(0, dailyRow.totalStock - bookedQty),
      advanceOpen: true,
    };
  }

  const cap = dailyRow?.advanceCap ?? pack.advanceMaxPerDay ?? null;
  return {
    tracked: true,
    totalStock: null,
    advanceCap: cap,
    booked: bookedQty,
    remaining: cap === null ? null : Math.max(0, cap - bookedQty),
    advanceOpen: true,
  };
}
