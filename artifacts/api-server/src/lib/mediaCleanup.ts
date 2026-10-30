import {
  db,
  notificationSoundSettingsTable,
  notificationsTable,
  orderItemsTable,
  ordersTable,
  productsTable,
  siteContentTable,
} from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";

const MEDIA_URL_PATTERN = /\/api\/storage\/objects\/uploads\/([0-9a-f-]{36})/gi;

type MediaDeleter = Pick<ObjectStorageService, "deleteObjectEntityFile">;

export function getStoredMediaUrls(value: string): string[] {
  return [...value.matchAll(MEDIA_URL_PATTERN)].map(([url]) => url);
}

/**
 * Deletes only media created in this app's private uploads directory. A failed
 * reference query throws so callers can leave the object untouched.
 */
export async function deleteIfStoredMediaIsUnreferenced(
  mediaUrl: string,
  storage: MediaDeleter = new ObjectStorageService(),
): Promise<boolean> {
  const match = /^\/api\/storage\/objects\/uploads\/([0-9a-f-]{36})$/i.exec(
    mediaUrl.split(/[?#]/, 1)[0],
  );
  if (!match) return false;

  const objectId = match[1].toLowerCase();
  const [contentRows, productRows, soundRows, notificationRows, orderRows, orderItemRows] =
    await Promise.all([
      db.select({ value: siteContentTable.value }).from(siteContentTable),
      // Archived products remain part of the historical catalog.
      db.select({
        imageUrl: productsTable.imageUrl,
        additionalImageUrls: productsTable.additionalImageUrls,
      }).from(productsTable),
      db.select({ audioUrl: notificationSoundSettingsTable.audioUrl })
        .from(notificationSoundSettingsTable),
      db.select({
        title: notificationsTable.title,
        body: notificationsTable.body,
        url: notificationsTable.url,
        data: notificationsTable.data,
      }).from(notificationsTable),
      // Orders and their line items are retained as historical order records.
      db.select().from(ordersTable),
      db.select().from(orderItemsTable),
    ]);

  const persistedValues: unknown[] = [
    ...contentRows.map((row) => row.value),
    ...productRows.flatMap((row) => [row.imageUrl, ...row.additionalImageUrls]),
    ...soundRows.map((row) => row.audioUrl),
    ...notificationRows,
    ...orderRows,
    ...orderItemRows,
  ];
  if (persistedValues.some((value) => JSON.stringify(value)?.toLowerCase().includes(objectId))) {
    return false;
  }

  await storage.deleteObjectEntityFile(`/objects/uploads/${objectId}`);
  return true;
}
