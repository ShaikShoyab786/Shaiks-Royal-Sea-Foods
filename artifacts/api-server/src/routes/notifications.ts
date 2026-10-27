import { Router, type IRouter } from "express";
import { isIP } from "node:net";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import {
  db,
  notificationsTable,
  notificationPreferencesTable,
  notificationSoundSettingsTable,
  pushSubscriptionsTable,
} from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import {
  ListMyNotificationsResponse,
  MarkAllMyNotificationsReadResponse,
  MarkNotificationReadParams,
  MarkNotificationReadResponse,
  GetMyNotificationPreferencesResponse,
  UpdateMyNotificationPreferencesBody,
  UpdateMyNotificationPreferencesResponse,
  GetPushConfigurationResponse,
  SavePushSubscriptionBody,
  DeletePushSubscriptionBody,
} from "@workspace/api-zod";
import { getPushConfiguration } from "../lib/notifications";
import type { MediaStorageService } from "./storage";
import { ObjectStorageService } from "../lib/objectStorage";
import { deleteIfStoredMediaIsUnreferenced } from "../lib/mediaCleanup";

export function createNotificationsRouter(
  mediaStorage: MediaStorageService = new ObjectStorageService(),
): IRouter {
const router: IRouter = Router();

const SOUND_EVENTS: Record<string, Array<{ event: string; label: string; defaultUrl: string }>> = {
  admin: [{ event: "new_order", label: "New order", defaultUrl: "/audio/admin-new-order.mp3" }],
  executive: [{ event: "assignment_offer", label: "Delivery assignment offer", defaultUrl: "/audio/executive-offer.mp3" }],
  customer: [
    { event: "order_update", label: "Order status update", defaultUrl: "/audio/customer-order-update.mp3" },
    { event: "cart_added", label: "Item added to cart", defaultUrl: "/audio/cart-added.mp3" },
    { event: "order_placed", label: "Order placed", defaultUrl: "/audio/order-placed.mp3" },
  ],
};

function withSoundDefaults(rows: typeof notificationSoundSettingsTable.$inferSelect[]) {
  return Object.entries(SOUND_EVENTS).flatMap(([role, events]) =>
    events.map((entry) => {
      const saved = rows.find((row) => row.role === role && row.event === entry.event);
      return {
        role,
        event: entry.event,
        label: saved?.label ?? entry.label,
        audioUrl: saved?.audioUrl ?? entry.defaultUrl,
        enabled: saved?.enabled ?? true,
      };
    }),
  );
}

router.get("/notifications/me", requireAuth, async (req, res): Promise<void> => {
  const [rows, unreadRows] = await Promise.all([
    db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, req.user!.userId))
      .orderBy(desc(notificationsTable.createdAt))
      .limit(50),
    db
      .select({ unreadCount: count() })
      .from(notificationsTable)
      .where(and(
        eq(notificationsTable.userId, req.user!.userId),
        isNull(notificationsTable.readAt),
      )),
  ]);
  res.json(ListMyNotificationsResponse.parse({
    notifications: rows,
    unreadCount: Number(unreadRows[0]?.unreadCount ?? 0),
  }));
});

router.patch("/notifications/read-all", requireAuth, async (req, res): Promise<void> => {
  const updatedRows = await db
    .update(notificationsTable)
    .set({ readAt: new Date() })
    .where(and(
      eq(notificationsTable.userId, req.user!.userId),
      isNull(notificationsTable.readAt),
    ))
    .returning({ id: notificationsTable.id });

  res.json(MarkAllMyNotificationsReadResponse.parse({ updatedCount: updatedRows.length }));
});

router.patch("/notifications/:id/read", requireAuth, async (req, res): Promise<void> => {
  const params = MarkNotificationReadParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [row] = await db
    .update(notificationsTable)
    .set({ readAt: new Date() })
    .where(and(
      eq(notificationsTable.id, params.data.id),
      eq(notificationsTable.userId, req.user!.userId),
    ))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Notification not found" });
    return;
  }
  res.json(MarkNotificationReadResponse.parse(row));
});

router.get("/notifications/preferences/me", requireAuth, async (req, res): Promise<void> => {
  const [row] = await db
    .select()
    .from(notificationPreferencesTable)
    .where(eq(notificationPreferencesTable.userId, req.user!.userId))
    .limit(1);
  const preferences = row ?? {
    notificationsEnabled: true,
    soundEnabled: true,
    vibrationEnabled: true,
  };
  res.json(GetMyNotificationPreferencesResponse.parse(preferences));
});

router.put("/notifications/preferences/me", requireAuth, async (req, res): Promise<void> => {
  const parsed = UpdateMyNotificationPreferencesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [row] = await db
    .insert(notificationPreferencesTable)
    .values({ userId: req.user!.userId, ...parsed.data })
    .onConflictDoUpdate({
      target: notificationPreferencesTable.userId,
      set: { ...parsed.data, updatedAt: new Date() },
    })
    .returning();
  res.json(UpdateMyNotificationPreferencesResponse.parse(row));
});

router.get("/notification-sounds/me", requireAuth, async (req, res): Promise<void> => {
  const rows = await db.select().from(notificationSoundSettingsTable);
  res.json(withSoundDefaults(rows).filter((setting) => setting.role === req.user!.role));
});

router.get(
  "/notification-sounds",
  requireAuth,
  requireRole("admin"),
  async (_req, res): Promise<void> => {
    const rows = await db.select().from(notificationSoundSettingsTable);
    res.json(withSoundDefaults(rows));
  },
);

router.put(
  "/notification-sounds/:role/:event",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const role = String(req.params.role);
    const event = String(req.params.event);
    const definition = SOUND_EVENTS[role]?.find((item) => item.event === event);
    if (!definition) {
      res.status(400).json({ error: "Unknown notification sound" });
      return;
    }
    const enabled = req.body?.enabled !== false;
    const label = typeof req.body?.label === "string" && req.body.label.trim()
      ? req.body.label.trim()
      : definition.label;
    const audioUrlProvided = Object.prototype.hasOwnProperty.call(req.body ?? {}, "audioUrl");
    const requestedAudioUrl = req.body?.audioUrl;
    if (audioUrlProvided && requestedAudioUrl !== null &&
        (typeof requestedAudioUrl !== "string" ||
         !/^\/api\/storage\/objects\/uploads\/[0-9a-f-]{36}$/.test(requestedAudioUrl) &&
         !/^\/api\/media\/notification-sounds\/[a-z0-9-]+\.(mp3|ogg|wav)$/.test(requestedAudioUrl))) {
      res.status(400).json({ error: "Invalid notification sound URL" });
      return;
    }
    const audioUrl = typeof requestedAudioUrl === "string" ? requestedAudioUrl : null;
    const [previous] = await db
      .select({ audioUrl: notificationSoundSettingsTable.audioUrl })
      .from(notificationSoundSettingsTable)
      .where(and(
        eq(notificationSoundSettingsTable.role, role),
        eq(notificationSoundSettingsTable.event, event),
      ))
      .limit(1);
    const [row] = await db
      .insert(notificationSoundSettingsTable)
      .values({ role, event, label, audioUrl, enabled })
      .onConflictDoUpdate({
        target: [notificationSoundSettingsTable.role, notificationSoundSettingsTable.event],
        set: { label, enabled, updatedAt: new Date(), ...(audioUrlProvided ? { audioUrl } : {}) },
      })
      .returning();
    if (audioUrlProvided && previous?.audioUrl && previous.audioUrl !== audioUrl) {
      try {
        await deleteIfStoredMediaIsUnreferenced(previous.audioUrl, mediaStorage);
      } catch (error) {
        req.log.warn({ err: error, mediaUrl: previous.audioUrl }, "Could not clean up replaced notification sound");
      }
    }
    res.json({ ...row, audioUrl: row.audioUrl ?? definition.defaultUrl });
  },
);

router.get("/notifications/push/config", requireAuth, (req, res): void => {
  res.json(GetPushConfigurationResponse.parse(getPushConfiguration()));
});

router.post("/notifications/push/subscriptions", requireAuth, async (req, res): Promise<void> => {
  const parsed = SavePushSubscriptionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!getPushConfiguration().enabled) {
    res.status(503).json({ error: "Background notifications are not configured" });
    return;
  }
  const { endpoint, keys } = parsed.data;
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    res.status(400).json({ error: "Invalid browser push endpoint" });
    return;
  }
  const hostname = endpointUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    endpointUrl.protocol !== "https:" ||
    endpointUrl.username ||
    endpointUrl.password ||
    (endpointUrl.port && endpointUrl.port !== "443") ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    isIP(hostname) !== 0
  ) {
    res.status(400).json({ error: "Invalid browser push endpoint" });
    return;
  }
  await db
    .insert(pushSubscriptionsTable)
    .values({
      userId: req.user!.userId,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
    })
    .onConflictDoUpdate({
      target: pushSubscriptionsTable.endpoint,
      set: { userId: req.user!.userId, p256dh: keys.p256dh, auth: keys.auth },
    });
  res.status(204).end();
});

router.delete("/notifications/push/subscriptions", requireAuth, async (req, res): Promise<void> => {
  const parsed = DeletePushSubscriptionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  await db.delete(pushSubscriptionsTable).where(and(
    eq(pushSubscriptionsTable.endpoint, parsed.data.endpoint),
    eq(pushSubscriptionsTable.userId, req.user!.userId),
  ));
  res.status(204).end();
});

return router;
}

export default createNotificationsRouter();
