import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";

const UUID_PATTERN = /^[0-9a-f-]{36}$/;
const DEFAULT_UPLOAD_TTL_MS = 15 * 60 * 1000;

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || "shaiks-royal-seafoods-secret";
}

export function getMediaStorageDir(): string {
  const configured = process.env.MEDIA_STORAGE_DIR?.trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), "uploads", "media");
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
    const { binPath, metaPath } = this.getFilePaths(match[1]);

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
    const { binPath, metaPath } = this.getFilePaths(match[1]);
    await Promise.all([
      rm(binPath, { force: true }),
      rm(metaPath, { force: true }),
    ]);
  }
}
