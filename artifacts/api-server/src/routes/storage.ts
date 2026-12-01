import {
  RequestUploadUrlBody,
  RequestUploadUrlResponse,
} from "@workspace/api-zod";
import express, { Router } from "express";
import { requireAuth, requireRole } from "../middlewares/auth";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import type { Readable } from "node:stream";

const supportedMediaTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
]);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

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
        const uploadURL = await objectStorage.getObjectEntityUploadURL({
          contentType: parsed.data.contentType,
        });
        const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
        res.json(RequestUploadUrlResponse.parse({
          uploadURL,
          objectPath,
          metadata: parsed.data,
        }));
      } catch (error) {
        req.log.error({ err: error }, "Error requesting media storage upload URL");
        res.status(503).json({ error: "Persistent media storage is unavailable" });
      }
    },
  );

  router.put(
    "/storage/uploads/direct/:objectId",
    express.raw({ type: "*/*", limit: MAX_UPLOAD_BYTES }),
    async (req, res): Promise<void> => {
      const id = String(req.params.objectId);
      if (!/^[0-9a-f-]{36}$/.test(id)) {
        res.status(400).json({ error: "Invalid upload object ID" });
        return;
      }

      const contentType = String(req.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
      if (!supportedMediaTypes.has(contentType)) {
        res.status(400).json({ error: "Unsupported media content type" });
        return;
      }

      const token = typeof req.query.token === "string" ? req.query.token : "";
      if (
        !objectStorage.verifyDirectUploadToken ||
        !objectStorage.saveDirectUpload ||
        !objectStorage.verifyDirectUploadToken(id, token, contentType)
      ) {
        res.status(403).json({ error: "Invalid or expired upload URL" });
        return;
      }

      const payload = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!payload.length || payload.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: "Invalid upload payload size" });
        return;
      }

      try {
        await objectStorage.saveDirectUpload(id, contentType, payload);
        res.status(200).json({ ok: true, objectPath: `/objects/uploads/${id}` });
      } catch (error) {
        req.log.error({ err: error }, "Error writing uploaded media file");
        res.status(500).json({ error: "Failed to store uploaded media" });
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
      req.log.error({ err: error }, "Error serving stored media");
      res.status(500).json({ error: "Failed to serve stored media" });
    }
  });

  return router;
}

export default createStorageRouter();

interface StoredMediaFile {
  getMetadata(): Promise<[{
    contentType?: string;
    size?: string | number;
  }, unknown?]>;
  createReadStream(): Readable;
}

export interface MediaStorageService {
  getObjectEntityUploadURL(options?: { contentType?: string }): Promise<string>;
  normalizeObjectEntityPath(rawPath: string): string;
  getObjectEntityFile(objectPath: string): Promise<StoredMediaFile>;
  deleteObjectEntityFile(objectPath: string): Promise<void>;
  verifyDirectUploadToken?(objectId: string, token: string, contentType: string): boolean;
  saveDirectUpload?(objectId: string, contentType: string, data: Buffer): Promise<void>;
}
