import { eq } from "drizzle-orm";
import { db, siteContentTable } from "@workspace/db";
import {
  DEFAULT_DELIVERY_SETTINGS,
  normalizeDeliverySettings,
  type DeliverySettings,
} from "@workspace/delivery";

const SETTINGS_CACHE_TTL_MS = 30 * 1000;
let cachedSettings: { value: DeliverySettings; expiresAt: number } | null = null;

export function invalidateDeliverySettingsCache() {
  cachedSettings = null;
}

export async function getActiveDeliverySettings(): Promise<DeliverySettings> {
  const now = Date.now();
  if (cachedSettings && cachedSettings.expiresAt > now) {
    return cachedSettings.value;
  }

  try {
    const [row] = await db
      .select({ value: siteContentTable.value })
      .from(siteContentTable)
      .where(eq(siteContentTable.key, "delivery_settings"))
      .limit(1);

    const parsed = row ? (JSON.parse(row.value) as unknown) : DEFAULT_DELIVERY_SETTINGS;
    const normalized = normalizeDeliverySettings(parsed);
    cachedSettings = {
      value: normalized,
      expiresAt: now + SETTINGS_CACHE_TTL_MS,
    };
    return normalized;
  } catch {
    return DEFAULT_DELIVERY_SETTINGS;
  }
}
