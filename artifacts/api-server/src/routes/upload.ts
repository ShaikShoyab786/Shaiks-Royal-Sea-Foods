import { Router } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { randomUUID } from "node:crypto";
import { Storage } from "@google-cloud/storage";
import { db, notificationSoundSettingsTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireAuth, requireRole } from "../middlewares/auth";

// Save uploads directly into the frontend's public/images folder so Vite serves them
const UPLOAD_DIR =
  process.env["UPLOAD_DIR"] ??
  path.resolve("/home/runner/workspace/artifacts/shaiks-royal-seafoods/public/images");

// Ensure directory exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    cb(null, unique + path.extname(file.originalname).toLowerCase());
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp/;
    const ok = allowed.test(path.extname(file.originalname).toLowerCase()) &&
               allowed.test(file.mimetype);
    if (ok) cb(null, true);
    else cb(new Error("Only image files (jpg, png, webp) are allowed"));
  },
});

const soundUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = new Set(["audio/mpeg", "audio/ogg", "audio/wav", "audio/x-wav"]);
    if (allowed.has(file.mimetype)) cb(null, true);
    else cb(new Error("Only MP3, OGG, or WAV audio is allowed"));
  },
});

const objectStorage = new Storage();
const soundEvents: Record<string, Set<string>> = {
  admin: new Set(["new_order"]),
  executive: new Set(["assignment_offer"]),
  customer: new Set(["order_update", "cart_added", "order_placed"]),
};

const router = Router();

// POST /api/upload — admin-only image upload
router.post(
  "/upload",
  requireAuth,
  requireRole("admin"),
  upload.single("image"),
  (req, res): void => {
    if (!req.file) {
      res.status(400).json({ error: "No file uploaded" });
      return;
    }
    res.json({ url: `/images/${req.file.filename}` });
  }
);

router.post(
  "/upload/sound/:role/:event",
  requireAuth,
  requireRole("admin"),
  soundUpload.single("audio"),
  async (req, res): Promise<void> => {
    const role = String(req.params.role);
    const event = String(req.params.event);
    if (!soundEvents[role]?.has(event)) {
      res.status(400).json({ error: "Unknown notification sound" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: "No audio file uploaded" });
      return;
    }
    const bucketId = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
    if (!bucketId) {
      res.status(503).json({ error: "Media storage is not configured" });
      return;
    }
    const extension = req.file.mimetype === "audio/ogg" ? "ogg" : req.file.mimetype.includes("wav") ? "wav" : "mp3";
    const objectName = `notification-sounds/${role}-${event}-${randomUUID()}.${extension}`;
    await objectStorage.bucket(bucketId).file(objectName).save(req.file.buffer, {
      contentType: req.file.mimetype,
      resumable: false,
      metadata: { cacheControl: "public, max-age=3600" },
    });
    const audioUrl = `/api/media/${objectName}`;
    const label = event.split("_").map((part) => part[0].toUpperCase() + part.slice(1)).join(" ");
    await db
      .insert(notificationSoundSettingsTable)
      .values({ role, event, label, audioUrl, enabled: true })
      .onConflictDoUpdate({
        target: [notificationSoundSettingsTable.role, notificationSoundSettingsTable.event],
        set: { audioUrl, updatedAt: new Date() },
      });
    res.json({ audioUrl });
  },
);

router.get("/media/notification-sounds/:name", async (req, res): Promise<void> => {
  const bucketId = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  const name = String(req.params.name);
  if (!bucketId || !/^[a-z0-9-]+\.(mp3|ogg|wav)$/.test(name)) {
    res.status(404).end();
    return;
  }
  const file = objectStorage.bucket(bucketId).file(`notification-sounds/${name}`);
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

// POST /api/upload/hero — upload a new hero background (saves as hero.jpg)
router.post(
  "/upload/hero",
  requireAuth,
  requireRole("admin"),
  upload.single("image"),
  (req, res): void => {
    if (!req.file) {
      res.status(400).json({ error: "No file uploaded" });
      return;
    }
    // Rename to hero.jpg so the landing page always reads the same URL
    const target = path.join(UPLOAD_DIR, "hero.jpg");
    fs.renameSync(req.file.path, target);
    res.json({ url: "/images/hero.jpg" });
  }
);

// POST /api/upload/content/:key/:index
// Saves image with a timestamped filename and updates the site_content DB row.
router.post(
  "/upload/content/:key/:index",
  requireAuth,
  requireRole("admin"),
  upload.single("image"),
  async (req, res): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: "No file uploaded" });
      return;
    }

    const key = req.params.key as string;
    const indexStr = req.params.index as string;
    const index = parseInt(indexStr, 10);

    try {
      // Import lazily to avoid circular deps
      const { db, siteContentTable } = await import("@workspace/db");
      const { eq } = await import("drizzle-orm");

      const newUrl = `/images/${req.file.filename}`;

      // Fetch current value and patch the image field
      const [row] = await db
        .select()
        .from(siteContentTable)
        .where(eq(siteContentTable.key, key))
        .limit(1);

      if (!row) {
        // Key not seeded yet — just return the URL
        res.json({ url: newUrl });
        return;
      }

      const parsed = JSON.parse(row.value);

      // Array content (royal_standard, journey_steps)
      if (Array.isArray(parsed) && parsed[index]) {
        parsed[index].image = newUrl;
        await db
          .update(siteContentTable)
          .set({ value: JSON.stringify(parsed) })
          .where(eq(siteContentTable.key, key));
      }
      // Object content with backgroundImage (event_cta, products_hero)
      else if (typeof parsed === "object" && parsed !== null && "backgroundImage" in parsed) {
        parsed.backgroundImage = newUrl;
        await db
          .update(siteContentTable)
          .set({ value: JSON.stringify(parsed) })
          .where(eq(siteContentTable.key, key));
      }

      res.json({ url: newUrl });
    } catch (err) {
      console.error("Content image upload error:", err);
      res.status(500).json({ error: "Failed to update content image" });
    }
  }
);

export default router;
