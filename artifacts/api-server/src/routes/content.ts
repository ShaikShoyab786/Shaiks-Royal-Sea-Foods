import { Router } from "express";
import { db, siteContentTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth, requireRole } from "../middlewares/auth";
import z from "zod";
import type { MediaStorageService } from "./storage";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  deleteIfStoredMediaIsUnreferenced,
  getStoredMediaUrls,
} from "../lib/mediaCleanup";
import {
  CustomerMessageCatalogSchema,
  DEFAULT_CUSTOMER_MESSAGE_CATALOG,
} from "../lib/customerMessages";
import {
  DEFAULT_DELIVERY_SETTINGS,
  normalizeDeliverySettings,
  validateDeliverySettings,
} from "@workspace/delivery";
import { invalidateDeliverySettingsCache } from "../lib/deliverySettings";
import { invalidateRouteQuoteCache } from "../lib/routeDistance";
import {
  DEFAULT_LIVE_STOCK_SETTINGS,
  LiveStockSettingsSchema,
  normalizeLiveStockSettings,
} from "../lib/liveStock";

const ThemeColorsSchema = z.object({
  primary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  surface: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  text: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  border: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  muted: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  success: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  warning: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  danger: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const SiteThemeSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/),
  name: z.string().trim().min(1).max(60),
  description: z.string().max(180),
  colors: ThemeColorsSchema,
});

const ThemeSettingsSchema = z.object({
  version: z.literal(1),
  activeThemeId: z.string().min(1).max(80),
  themes: z.array(SiteThemeSchema).min(1).max(24),
}).superRefine((settings, context) => {
  const ids = new Set<string>();
  for (const [index, theme] of settings.themes.entries()) {
    if (ids.has(theme.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["themes", index, "id"],
        message: "Theme IDs must be unique.",
      });
    }
    ids.add(theme.id);
  }
  if (!ids.has(settings.activeThemeId)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["activeThemeId"],
      message: "The active theme must exist in the theme list.",
    });
  }
});

const DEFAULT_THEME_SETTINGS = {
  version: 1 as const,
  activeThemeId: "minimal-elegant-light",
  themes: [{
    id: "minimal-elegant-light",
    name: "Minimal Elegant Light",
    description: "A clear, composed palette for the storefront and operations.",
    colors: {
      primary: "#082B3A",
      secondary: "#168C91",
      accent: "#D4A437",
      background: "#F8F7F2",
      surface: "#FFFFFF",
      text: "#334155",
      border: "#E8D8BD",
      muted: "#64748B",
      success: "#247A5A",
      warning: "#A66513",
      danger: "#B54747",
    },
  }],
};

const BusinessInfoSchema = z.object({
  version: z.literal(1),
  businessName: z.string().trim().min(2).max(120),
  operationalAddress: z.string().trim().min(10).max(500),
  supportEmail: z.string().trim().email().max(254),
  supportPhones: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[0-9+\-\s]{10,16}$/, "Enter valid support phone numbers"),
    )
    .min(1)
    .max(5),
  supportHours: z.string().trim().min(3).max(120),
  refundTimelineText: z.string().trim().min(3).max(120),
  damageReportWindowHours: z.number().int().min(1).max(48),
});

const DEFAULT_BUSINESS_INFO = {
  version: 1 as const,
  businessName: "Shaik's Royal Sea Foods",
  operationalAddress:
    "Sri Keerthi Function Hall, 80 Feet Road, Kanuru, Vijayawada, Andhra Pradesh – 520007",
  supportEmail: "support@shaiksroyalseafoods.shop",
  supportPhones: ["9908998659", "9908352959"],
  supportHours: "Daily, 7:00 AM – 8:00 PM IST",
  refundTimelineText: "5–7 business days",
  damageReportWindowHours: 2,
};

export function createContentRouter(
  mediaStorage: MediaStorageService = new ObjectStorageService(),
) {
const router = Router();

// ─── Seed defaults ────────────────────────────────────────────────────────────
const SEED_DATA: Record<string, unknown> = {
  royal_standard: [
    {
      image: "/images/quality-export.png",
      title: "Export Quality",
      desc: "Sourced from the finest catch and carefully selected to meet premium quality standards.",
      detail:
        "Every product in our lineup undergoes rigorous inspection to meet international export standards. We partner with certified processors who maintain HACCP and ISO 22000 compliance, ensuring each batch meets the highest benchmark of quality. Our selection criteria prioritise freshness, size consistency and zero contamination — so what reaches your table is the very finest the sea has to offer.",
    },
    {
      image: "/images/quality-hygiene.png",
      title: "Hygienically Cleaned",
      desc: "Professionally cleaned in a hygienic environment using safe food handling practices.",
      detail:
        "Our processing facility operates under strict food-safety protocols enforced by certified food handlers wearing PPE at all times. Every piece of seafood is meticulously cleaned, deveined and rinsed under potable water to eliminate bacteria and contaminants. We maintain a zero-tolerance policy for cross-contamination, so your family receives seafood that is not just clean — but clinically clean.",
    },
    {
      image: "/images/quality-frozen.png",
      title: "Flash Frozen \u201318\u00b0C",
      desc: "Instantly frozen at \u201318\u00b0C to lock freshness, taste and nutritional value.",
      detail:
        "Using industrial blast-freeze technology, our seafood is frozen within hours of processing — locking in peak freshness, natural flavour and vital nutrients like Omega-3 fatty acids. Unlike slow freezing which damages cell structure, our flash-freeze process preserves texture and taste at the molecular level. The result is seafood that is virtually indistinguishable from fresh-caught when properly prepared.",
    },
    {
      image: "/images/quality-temp.png",
      title: "Temperature Controlled",
      desc: "Maintained under strict cold-chain conditions from our facility to your doorstep.",
      detail:
        "Our cold-chain logistics ensure your order never deviates from the optimal \u201318\u00b0C to \u201320\u00b0C range from the moment it leaves our facility to the moment it arrives at your door. Deliveries are packed in high-density insulated thermocol boxes with ice packs rated to maintain temperature for up to 8 hours. Our field executives are trained to handle each parcel with the same care as a pharmaceutical cold-chain delivery.",
    },
  ],
  journey_steps: [
    {
      image: "/images/step1.png",
      title: "Select Your Catch",
      desc: "Browse our premium seafood collection including White Prawns, Apollo Fish and other carefully selected products.",
      detail:
        "Our catalogue features handpicked frozen seafood sourced from the finest coastal harvests. From peeled and deveined White Prawns to golden Apollo Fish Steaks and Tiger Prawns, every product is packed in export-quality 1 KG portions. Simply browse, choose what you love, and add it to your cart — it's that effortless.",
    },
    {
      image: "/images/step2.png",
      title: "Choose Delivery Slot",
      desc: "Choose your preferred delivery date, delivery time and delivery location before confirming your order.",
      detail:
        "Select your ideal delivery date and a time slot that suits your schedule — Morning (7 AM\u201311 AM) or Afternoon (3 PM\u20136 PM). Then confirm your delivery address using our interactive map. Our system validates every slot for freshness and logistics, so your order is always timed perfectly.",
    },
    {
      image: "/images/step3.png",
      title: "Royal Delivery",
      desc: "Our delivery executive safely delivers your seafood in a temperature-controlled insulated box to maintain maximum freshness.",
      detail:
        "Your order is packaged in a premium insulated thermocol box with ice packs sealed to maintain \u201318\u00b0C during transit. Our uniformed field executives deliver on time, handle your parcel with care, and confirm delivery at your doorstep. Cold-chain integrity is never compromised — from our facility to your hands.",
    },
  ],
  event_cta: {
    phone: "919908998659",
    backgroundImage: "/images/event-hero.png",
  },
  products_hero: {
    backgroundImage: "/images/products-hero.png",
  },
  site_identity: {
    logoUrl: "/brand-logo-circle.png",
    faviconUrl: "/brand-favicon-circle.png?v=1",
  },
  footer_background: {
    backgroundImage: "",
  },
  theme_settings: DEFAULT_THEME_SETTINGS,
  customer_messages: DEFAULT_CUSTOMER_MESSAGE_CATALOG,
  delivery_settings: DEFAULT_DELIVERY_SETTINGS,
  business_info: DEFAULT_BUSINESS_INFO,
  live_stock_settings: DEFAULT_LIVE_STOCK_SETTINGS,
};

/** Insert seed if key doesn't exist yet. Returns current value. */
async function getOrSeed(key: string): Promise<unknown> {
  const [row] = await db
    .select()
    .from(siteContentTable)
    .where(eq(siteContentTable.key, key))
    .limit(1);

  if (row) {
    let value: unknown;
    try {
      value = JSON.parse(row.value);
    } catch {
      if (key === "theme_settings") return DEFAULT_THEME_SETTINGS;
      throw new Error(`Stored content for ${key} is not valid JSON`);
    }
    if (key === "theme_settings") {
      const parsedThemeSettings = ThemeSettingsSchema.safeParse(value);
      return parsedThemeSettings.success
        ? parsedThemeSettings.data
        : DEFAULT_THEME_SETTINGS;
    }
    if (key === "customer_messages") {
      const parsedMessages = CustomerMessageCatalogSchema.safeParse(value);
      return parsedMessages.success
        ? parsedMessages.data
        : DEFAULT_CUSTOMER_MESSAGE_CATALOG;
    }
    if (key === "delivery_settings") {
      return normalizeDeliverySettings(value);
    }
    if (key === "business_info") {
      const parsedBusinessInfo = BusinessInfoSchema.safeParse(value);
      return parsedBusinessInfo.success
        ? parsedBusinessInfo.data
        : DEFAULT_BUSINESS_INFO;
    }
    if (key === "live_stock_settings") {
      return normalizeLiveStockSettings(value);
    }
    return value;
  }

  // Seed defaults for ALL known keys in one shot (idempotent)
  for (const [k, v] of Object.entries(SEED_DATA)) {
    await db
      .insert(siteContentTable)
      .values({ key: k, value: JSON.stringify(v) })
      .onConflictDoNothing();
  }

  return SEED_DATA[key] ?? null;
}

// GET /api/content/:key — public
router.get("/content/:key", async (req, res): Promise<void> => {
  const key = req.params.key as string;
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(key)) {
    res.status(400).json({ error: "Invalid content key" });
    return;
  }

  try {
    const value = await getOrSeed(key);
    res.json({ key, value });
  } catch (err) {
    res.status(500).json({ error: "Failed to load content" });
  }
});

const ContentPutBody = z.object({
  value: z.unknown(),
});

// PUT /api/content/:key — admin only
router.put("/content/:key", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const key = req.params.key as string;
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(key)) {
    res.status(400).json({ error: "Invalid content key" });
    return;
  }
  const parsed = ContentPutBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  let value = parsed.data.value;
  if (key === "theme_settings") {
    const parsedThemeSettings = ThemeSettingsSchema.safeParse(value);
    if (!parsedThemeSettings.success) {
      res.status(400).json({
        error: parsedThemeSettings.error.issues[0]?.message ?? "Invalid theme settings",
      });
      return;
    }
    value = parsedThemeSettings.data;
  }
  if (key === "customer_messages") {
    const parsedMessages = CustomerMessageCatalogSchema.safeParse(value);
    if (!parsedMessages.success) {
      res.status(400).json({
        error: parsedMessages.error.issues[0]?.message ?? "Invalid customer message settings",
      });
      return;
    }
    value = parsedMessages.data;
  }
  if (key === "delivery_settings") {
    const validated = validateDeliverySettings(value);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    value = validated.data;
  }
  if (key === "business_info") {
    const parsedBusinessInfo = BusinessInfoSchema.safeParse(value);
    if (!parsedBusinessInfo.success) {
      res.status(400).json({
        error:
          parsedBusinessInfo.error.issues[0]?.message ??
          "Invalid business contact & policy settings",
      });
      return;
    }
    value = parsedBusinessInfo.data;
  }
  if (key === "live_stock_settings") {
    const parsedLiveStock = LiveStockSettingsSchema.safeParse(value);
    if (!parsedLiveStock.success) {
      res.status(400).json({
        error: parsedLiveStock.error.issues[0]?.message ?? "Invalid live stock settings",
      });
      return;
    }
    value = parsedLiveStock.data;
  }

  try {
    const [previous] = await db
      .select({ value: siteContentTable.value })
      .from(siteContentTable)
      .where(eq(siteContentTable.key, key))
      .limit(1);
    await db
      .insert(siteContentTable)
      .values({ key, value: JSON.stringify(value) })
      .onConflictDoUpdate({
        target: siteContentTable.key,
        set: { value: JSON.stringify(value) },
      });
    if (key === "delivery_settings") {
      invalidateDeliverySettingsCache();
      invalidateRouteQuoteCache();
    }
    for (const mediaUrl of new Set(getStoredMediaUrls(previous?.value ?? ""))) {
      try {
        await deleteIfStoredMediaIsUnreferenced(mediaUrl, mediaStorage);
      } catch (error) {
        req.log.warn({ err: error, mediaUrl }, "Could not clean up replaced page media");
      }
    }
    res.json({ key, value });
  } catch (err) {
    res.status(500).json({ error: "Failed to update content" });
  }
});

return router;
}

export default createContentRouter();
