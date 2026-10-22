import { Router, type IRouter } from "express";
import { isIP } from "node:net";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  notificationsTable,
  notificationPreferencesTable,
  pushSubscriptionsTable,
} from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import {
  ListMyNotificationsResponse,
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

const router: IRouter = Router();

router.get("/notifications/me", requireAuth, async (req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(notificationsTable)
    .where(eq(notificationsTable.userId, req.user!.userId))
    .orderBy(desc(notificationsTable.createdAt))
    .limit(50);
  res.json(ListMyNotificationsResponse.parse(rows));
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

export default router;
