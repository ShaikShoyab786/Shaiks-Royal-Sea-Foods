import {
  RequestUploadUrlBody,
  RequestUploadUrlResponse,
} from "@workspace/api-zod";
import { Router } from "express";
import { requireAuth, requireRole } from "../middlewares/auth";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import type { Readable } from "node:stream";

const router = Router();
const objectStorage = new ObjectStorageService();
const supportedMediaTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
]);

export function createStorageRouter(
  objectStorage: MediaStorageService = new ObjectStorageService(),
) {
  const router = Router();

  router.post(
    "/storage/uploads/request-url",
    requireAuth,
    requireRole("admin"),
    async (req, res): Promise<void> => {
      const parsed = RequestUploadUrlBody.safeParse(req.body);
      if (!parsed.success || !supportedMediaTypes.has(parsed.data?.contentType ?? "")) {
        res.status(400).json({ error: "Invalid media upload details" });
      return;
    }
      try {
        const uploadURL = await objectStorage.getObjectEntityUploadURL();
        const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
        res.json(RequestUploadUrlResponse.parse({
          uploadURL,
          objectPath,
          metadata: parsed.data,
        }));
      } catch (error) {
        req.log.error({ err: error }, "Error requesting App Storage upload URL");
        res.status(503).json({ error: "Persistent media storage is unavailable" });
      }
    },
  );

  router.get("/storage/objects/uploads/:objectId", async (req, res): Promise<void> => {
    const id = String(req.params.objectId);
    if (!/^[0-9a-f-]{36}$/.test(id)) {
      res.status(404).end();
      return;
    }
    try {
      const file = await objectStorage.getObjectEntityFile(`/objects/uploads/${id}`);
      const [metadata] = await file.getMetadata();
      if (!supportedMediaTypes.has(String(metadata.contentType ?? ""))) {
        res.status(404).end();
        return;
      }
      res.setHeader("Content-Type", String(metadata.contentType));
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      if (metadata.size) res.setHeader("Content-Length", String(metadata.size));
      file.createReadStream().on("error", () => res.status(500).end()).pipe(res);
    } catch (error) {
      if (error instanceof ObjectNotFoundError) {
        res.status(404).end();
        return;
      }
      req.log.error({ err: error }, "Error serving App Storage media");
      res.status(500).json({ error: "Failed to serve stored media" });
    }
  });

  return router;
}

router.post(
  "/storage/uploads/request-url",
  requireAuth,
  requireRole("admin"),
  async (req, res): Promise<void> => {
    const parsed = RequestUploadUrlBody.safeParse(req.body);
    if (!parsed.success || !supportedMediaTypes.has(parsed.data?.contentType ?? "")) {
      res.status(400).json({ error: "Invalid media upload details" });
      return;
    }
    try {
      const uploadURL = await objectStorage.getObjectEntityUploadURL();
      const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
      res.json(RequestUploadUrlResponse.parse({
        uploadURL,
        objectPath,
        metadata: parsed.data,
      }));
    } catch (error) {
      req.log.error({ err: error }, "Error requesting App Storage upload URL");
      res.status(503).json({ error: "Persistent media storage is unavailable" });
    }
  },
);

router.get("/storage/objects/uploads/:objectId", async (req, res): Promise<void> => {
  const id = String(req.params.objectId);
  if (!/^[0-9a-f-]{36}$/.test(id)) {
    res.status(404).end();
    return;
  }
  try {
    const file = await objectStorage.getObjectEntityFile(`/objects/uploads/${id}`);
    const [metadata] = await file.getMetadata();
    if (!supportedMediaTypes.has(String(metadata.contentType ?? ""))) {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", String(metadata.contentType));
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    if (metadata.size) res.setHeader("Content-Length", String(metadata.size));
    file.createReadStream().on("error", () => res.status(500).end()).pipe(res);
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).end();
      return;
    }
    req.log.error({ err: error }, "Error serving App Storage media");
    res.status(500).json({ error: "Failed to serve stored media" });
  }
});

export default router;

interface StoredMediaFile {
  getMetadata(): Promise<[{
    contentType?: string;
    size?: string | number;
  }, unknown?]>;
  createReadStream(): Readable;
}

export interface MediaStorageService {
  getObjectEntityUploadURL(): Promise<string>;
  normalizeObjectEntityPath(rawPath: string): string;
  getObjectEntityFile(objectPath: string): Promise<StoredMediaFile>;
  deleteObjectEntityFile(objectPath: string): Promise<void>;
}
