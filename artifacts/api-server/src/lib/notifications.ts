import webpush from "web-push";
import { and, eq } from "drizzle-orm";
import {
  db,
  notificationsTable,
  notificationPreferencesTable,
  pushSubscriptionsTable,
  usersTable,
} from "@workspace/db";
import { logger } from "./logger";

export type NewNotification = {
  orderId?: number | null;
  type: string;
  title: string;
  body: string;
  url: string;
  data?: Record<string, unknown>;
};

type NotificationInsertExecutor = Pick<typeof db, "insert">;

export async function persistNotifications(
  executor: NotificationInsertExecutor,
  userIds: number[],
  notification: NewNotification,
): Promise<(typeof notificationsTable.$inferSelect)[]> {
  const uniqueUserIds = [...new Set(userIds)];
  if (uniqueUserIds.length === 0) return [];

  return executor
    .insert(notificationsTable)
    .values(
      uniqueUserIds.map((userId) => ({
        userId,
        orderId: notification.orderId ?? null,
        type: notification.type,
        title: notification.title,
        body: notification.body,
        url: notification.url,
        data: notification.data ?? {},
      })),
    )
    .returning();
}

export function getPushConfiguration() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || null;
  const enabled = configureWebPush();
  return {
    enabled,
    publicKey: enabled ? publicKey : null,
  };
}

let configuredPair = "";

function configureWebPush(): boolean {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return false;

  const pair = `${publicKey}:${privateKey}`;
  if (configuredPair !== pair) {
    try {
      webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || "mailto:no-reply@mail.shaiksroyalseafoods.shop",
        publicKey,
        privateKey,
      );
      configuredPair = pair;
    } catch {
      logger.error(
        "Browser push configuration is invalid; key values were not logged",
      );
      return false;
    }
  }
  return true;
}

export async function deliverPushNotifications(
  rows: (typeof notificationsTable.$inferSelect)[],
): Promise<void> {
  if (rows.length === 0) return;
  if (!configureWebPush()) return;

  await Promise.all(
    rows.map(async (row) => {
      try {
        const [preference] = await db
          .select({
            enabled: notificationPreferencesTable.notificationsEnabled,
            vibrationEnabled: notificationPreferencesTable.vibrationEnabled,
          })
          .from(notificationPreferencesTable)
          .where(eq(notificationPreferencesTable.userId, row.userId))
          .limit(1);
        if (preference && !preference.enabled) return;

        const subscriptions = await db
          .select()
          .from(pushSubscriptionsTable)
          .where(eq(pushSubscriptionsTable.userId, row.userId));

        const payload = JSON.stringify({
          notificationId: row.id,
          type: row.type,
          title: row.title,
          body: row.body,
          url: row.url,
          vibrate: preference?.vibrationEnabled ?? true,
          createdAt: row.createdAt.toISOString(),
        });

        await Promise.all(
          subscriptions.map(async (subscription) => {
            try {
              await webpush.sendNotification(
                {
                  endpoint: subscription.endpoint,
                  keys: {
                    p256dh: subscription.p256dh,
                    auth: subscription.auth,
                  },
                },
                payload,
                { TTL: 60 * 60 * 24, urgency: "high" },
              );
            } catch (error) {
              const statusCode = (error as { statusCode?: number }).statusCode;
              if (statusCode === 404 || statusCode === 410) {
                await db
                  .delete(pushSubscriptionsTable)
                  .where(eq(pushSubscriptionsTable.id, subscription.id));
                return;
              }
              logger.warn(
                { statusCode, notificationId: row.id },
                "Browser push delivery failed",
              );
            }
          }),
        );
      } catch (error) {
        logger.warn(
          { error, notificationId: row.id },
          "Could not deliver browser push notification",
        );
      }
    }),
  );
}

export async function notifyUsers(
  userIds: number[],
  notification: NewNotification,
): Promise<void> {
  const rows = await persistNotifications(db, userIds, notification);
  await deliverPushNotifications(rows);
}

export async function notifyRole(
  role: "admin" | "customer" | "executive",
  notification: NewNotification,
): Promise<void> {
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.role, role));
  await notifyUsers(
    users.map((user) => user.id),
    notification,
  );
}
