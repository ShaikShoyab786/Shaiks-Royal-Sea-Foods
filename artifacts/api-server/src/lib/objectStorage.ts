import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

const UUID_PATTERN = /^[0-9a-f-]{36}$/;
const DEFAULT_UPLOAD_TTL_MS = 15 * 60 * 1000;
const SUPABASE_TIMEOUT_MS = 30_000;

let ensuredSupabaseBucketKey: string | null = null;

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || "shaiks-royal-seafoods-secret";
}

export function getMediaStorageDir(): string {
  const configured = process.env.MEDIA_STORAGE_DIR?.trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), "uploads", "media");
}

interface SupabaseStorageConfig {
  url: string;
  serviceRoleKey: string;
  bucket: string;
}

function getSupabaseStorageConfig(): SupabaseStorageConfig | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) return null;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || "media";
  return { url, serviceRoleKey, bucket };
}

function computeSignature(objectId: string, contentType: string, exp: number): string {
  return createHmac("sha256", getSigningSecret())
    .update(`${objectId}:${contentType}:${exp}`)
    .digest("hex");
}

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
  }
}

export interface StoredLocalMediaFile {
  getMetadata(): Promise<[{ contentType?: string; size?: number }]>;
  createReadStream(): Readable;
}

export class ObjectStorageService {
  private readonly baseDir?: string;

  constructor(baseDir?: string) {
    this.baseDir = baseDir;
  }

  private getSupabaseConfig(): SupabaseStorageConfig | null {
    if (this.baseDir) return null;
    return getSupabaseStorageConfig();
  }

  private getDir(): string {
    return this.baseDir ? path.resolve(this.baseDir) : getMediaStorageDir();
  }

  private getFilePaths(objectId: string): { binPath: string; metaPath: string } {
    if (!UUID_PATTERN.test(objectId)) {
      throw new ObjectNotFoundError();
    }
    const dir = this.getDir();
    return {
      binPath: path.join(dir, `${objectId}.bin`),
      metaPath: path.join(dir, `${objectId}.meta.json`),
    };
  }

  private async ensureSupabaseBucket(cfg: SupabaseStorageConfig): Promise<void> {
    const cacheKey = `${cfg.url}|${cfg.bucket}`;
    if (ensuredSupabaseBucketKey === cacheKey) return;

    const response = await fetch(`${cfg.url}/storage/v1/bucket`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${cfg.serviceRoleKey}`,
        apikey: cfg.serviceRoleKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        id: cfg.bucket,
        name: cfg.bucket,
        public: false,
      }),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });

    if (response.ok || response.status === 409) {
      ensuredSupabaseBucketKey = cacheKey;
      return;
    }

    const bodyText = await response.text().catch(() => "");
    if (response.status === 400 && /already exists|duplicate/i.test(bodyText)) {
      ensuredSupabaseBucketKey = cacheKey;
      return;
    }

    throw new Error(`Failed to ensure Supabase Storage bucket (${response.status}): ${bodyText}`);
  }

  async getObjectEntityUploadURL(options?: { contentType?: string }): Promise<string> {
    const objectId = randomUUID();
    const contentType = options?.contentType ?? "";
    const exp = Date.now() + DEFAULT_UPLOAD_TTL_MS;
    const sig = computeSignature(objectId, contentType, exp);
    const token = Buffer.from(
      JSON.stringify({ objectId, contentType, exp, sig }),
      "utf8",
    ).toString("base64url");
    return `/api/storage/uploads/direct/${objectId}?token=${encodeURIComponent(token)}`;
  }

  verifyDirectUploadToken(objectId: string, token: string, contentType: string): boolean {
    if (!UUID_PATTERN.test(objectId) || !token) return false;
    try {
      const parsed = JSON.parse(
        Buffer.from(token, "base64url").toString("utf8"),
      ) as { objectId?: string; contentType?: string; exp?: number; sig?: string };

      if (
        parsed.objectId !== objectId ||
        typeof parsed.exp !== "number" ||
        Date.now() > parsed.exp ||
        typeof parsed.sig !== "string"
      ) {
        return false;
      }

      if (parsed.contentType && parsed.contentType !== contentType) {
        return false;
      }

      const expected = computeSignature(objectId, parsed.contentType ?? "", parsed.exp);
      const expectedBuf = Buffer.from(expected, "hex");
      const actualBuf = Buffer.from(parsed.sig, "hex");
      return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
    } catch {
      return false;
    }
  }

  normalizeObjectEntityPath(rawPath: string): string {
    const directMatch = /\/api\/storage\/uploads\/direct\/([0-9a-f-]{36})(?:[?#].*)?$/i.exec(rawPath);
    if (directMatch) {
      return `/objects/uploads/${directMatch[1].toLowerCase()}`;
    }
    const objectMatch = /^\/objects\/uploads\/([0-9a-f-]{36})$/i.exec(rawPath);
    if (objectMatch) {
      return `/objects/uploads/${objectMatch[1].toLowerCase()}`;
    }
    return rawPath;
  }

  async saveDirectUpload(objectId: string, contentType: string, data: Buffer): Promise<void> {
    if (!UUID_PATTERN.test(objectId)) {
      throw new ObjectNotFoundError();
    }

    const supabase = this.getSupabaseConfig();
    if (supabase) {
      await this.ensureSupabaseBucket(supabase);
      const uploadUrl = `${supabase.url}/storage/v1/object/${encodeURIComponent(supabase.bucket)}/uploads/${objectId}`;
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${supabase.serviceRoleKey}`,
          apikey: supabase.serviceRoleKey,
          "content-type": contentType,
          "x-upsert": "true",
        },
        body: new Uint8Array(data),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      });
      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        throw new Error(`Supabase Storage upload failed (${response.status}): ${errText}`);
      }
      return;
    }

    const { binPath, metaPath } = this.getFilePaths(objectId);
    await mkdir(this.getDir(), { recursive: true });
    await writeFile(binPath, data);
    await writeFile(
      metaPath,
      JSON.stringify({ contentType, size: data.length }),
      "utf8",
    );
  }

  async getObjectEntityFile(objectPath: string): Promise<StoredLocalMediaFile> {
    const match = /^\/objects\/uploads\/([0-9a-f-]{36})$/.exec(objectPath);
    if (!match) throw new ObjectNotFoundError();
    const objectId = match[1];

    const supabase = this.getSupabaseConfig();
    if (supabase) {
      const downloadUrl = `${supabase.url}/storage/v1/object/authenticated/${encodeURIComponent(supabase.bucket)}/uploads/${objectId}`;
      const response = await fetch(downloadUrl, {
        method: "GET",
        headers: {
          authorization: `Bearer ${supabase.serviceRoleKey}`,
          apikey: supabase.serviceRoleKey,
        },
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      });

      if (response.status === 404 || response.status === 400) {
        throw new ObjectNotFoundError();
      }
      if (!response.ok || !response.body) {
        throw new Error(`Supabase Storage download failed (${response.status})`);
      }

      const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim();
      const rawLength = response.headers.get("content-length");
      const size = rawLength ? Number(rawLength) : undefined;
      const bodyStream = response.body;

      return {
        async getMetadata() {
          return [{ contentType, size: Number.isFinite(size) ? size : undefined }];
        },
        createReadStream() {
          return Readable.fromWeb(bodyStream as Parameters<typeof Readable.fromWeb>[0]);
        },
      };
    }

    const { binPath, metaPath } = this.getFilePaths(objectId);

    try {
      await access(binPath);
    } catch {
      throw new ObjectNotFoundError();
    }

    let contentType: string | undefined;
    let size: number | undefined;
    try {
      const meta = JSON.parse(await readFile(metaPath, "utf8")) as {
        contentType?: string;
        size?: number;
      };
      contentType = meta.contentType;
      size = meta.size;
    } catch {
      const fileStat = await stat(binPath);
      size = fileStat.size;
    }

    return {
      async getMetadata() {
        return [{ contentType, size }];
      },
      createReadStream() {
        return createReadStream(binPath);
      },
    };
  }

  async deleteObjectEntityFile(objectPath: string): Promise<void> {
    const match = /^\/objects\/uploads\/([0-9a-f-]{36})$/.exec(objectPath);
    if (!match) throw new Error("Invalid media storage object path");
    const objectId = match[1];

    const supabase = this.getSupabaseConfig();
    if (supabase) {
      const deleteUrl = `${supabase.url}/storage/v1/object/${encodeURIComponent(supabase.bucket)}`;
      const response = await fetch(deleteUrl, {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${supabase.serviceRoleKey}`,
          apikey: supabase.serviceRoleKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({ prefixes: [`uploads/${objectId}`] }),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      });
      if (!response.ok && response.status !== 404) {
        const errText = await response.text().catch(() => "");
        throw new Error(`Supabase Storage delete failed (${response.status}): ${errText}`);
      }
      return;
    }

    const { binPath, metaPath } = this.getFilePaths(objectId);
    await Promise.all([
      rm(binPath, { force: true }),
      rm(metaPath, { force: true }),
    ]);
  }
}
