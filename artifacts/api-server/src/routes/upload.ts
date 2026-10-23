import { Router } from "express";
import { objectStorageClient } from "../lib/objectStorage";

const router = Router();

router.get("/media/notification-sounds/:name", async (req, res): Promise<void> => {
  const bucketId = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  const name = String(req.params.name);
  if (!bucketId || !/^[a-z0-9-]+\.(mp3|ogg|wav)$/.test(name)) {
    res.status(404).end();
    return;
  }
  const file = objectStorageClient.bucket(bucketId).file(`notification-sounds/${name}`);
  const [exists] = await file.exists();
  if (!exists) {
    res.status(404).end();
    return;
  }
  const [metadata] = await file.getMetadata();
  res.setHeader("Content-Type", metadata.contentType ?? "audio/mpeg");
  res.setHeader("Cache-Control", "public, max-age=3600");
  file.createReadStream().on("error", () => res.status(500).end()).pipe(res);
});

export default router;
