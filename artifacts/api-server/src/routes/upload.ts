import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { getMediaStorageDir } from "../lib/objectStorage";

const router = Router();

const AUDIO_CONTENT_TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
};

router.get("/media/notification-sounds/:name", async (req, res): Promise<void> => {
  const name = String(req.params.name);
  if (!/^[a-z0-9-]+\.(mp3|ogg|wav)$/.test(name)) {
    res.status(404).end();
    return;
  }

  const filePath = path.join(getMediaStorageDir(), "notification-sounds", name);
  try {
    await access(filePath);
  } catch {
    res.status(404).end();
    return;
  }

  const ext = path.extname(name).toLowerCase();
  res.setHeader("Content-Type", AUDIO_CONTENT_TYPES[ext] ?? "audio/mpeg");
  res.setHeader("Cache-Control", "public, max-age=3600");
  createReadStream(filePath).on("error", () => res.status(500).end()).pipe(res);
});

export default router;
