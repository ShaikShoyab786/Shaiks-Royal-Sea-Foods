import { randomUUID } from "node:crypto";
import { File, Storage } from "@google-cloud/storage";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

export const objectStorageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
  }
}

export class ObjectStorageService {
  private getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || "";
    if (!dir) throw new Error("App Storage private object directory is not configured");
    return dir;
  }

  async getObjectEntityUploadURL(): Promise<string> {
    const { bucketName, objectName } = parseObjectPath(
      `${this.getPrivateObjectDir()}/uploads/${randomUUID()}`,
    );
    const response = await fetch(`${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bucket_name: bucketName,
        object_name: objectName,
        method: "PUT",
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`Failed to request App Storage upload URL (${response.status})`);
    }
    const result = await response.json() as { signed_url?: string };
    if (!result.signed_url) throw new Error("App Storage returned no upload URL");
    return result.signed_url;
  }

  normalizeObjectEntityPath(rawPath: string): string {
    if (!rawPath.startsWith("https://storage.googleapis.com/")) return rawPath;
    const path = new URL(rawPath).pathname;
    const dir = this.getPrivateObjectDir().replace(/\/+$/, "");
    if (!path.startsWith(`${dir}/`)) return path;
    return `/objects/${path.slice(dir.length + 1)}`;
  }

  async getObjectEntityFile(objectPath: string): Promise<File> {
    const match = /^\/objects\/uploads\/([0-9a-f-]{36})$/.exec(objectPath);
    if (!match) throw new ObjectNotFoundError();
    const { bucketName, objectName } = parseObjectPath(
      `${this.getPrivateObjectDir()}/uploads/${match[1]}`,
    );
    const file = objectStorageClient.bucket(bucketName).file(objectName);
    const [exists] = await file.exists();
    if (!exists) throw new ObjectNotFoundError();
    return file;
  }

  async deleteObjectEntityFile(objectPath: string): Promise<void> {
    const match = /^\/objects\/uploads\/([0-9a-f-]{36})$/.exec(objectPath);
    if (!match) throw new Error("Invalid App Storage object path");

    const { bucketName, objectName } = parseObjectPath(
      `${this.getPrivateObjectDir()}/uploads/${match[1]}`,
    );
    const response = await fetch(`${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bucket_name: bucketName,
        object_name: objectName,
        method: "DELETE",
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`Failed to request App Storage deletion URL (${response.status})`);
    }
    const result = await response.json() as { signed_url?: string };
    if (!result.signed_url) throw new Error("App Storage returned no deletion URL");

    const deletion = await fetch(result.signed_url, {
      method: "DELETE",
      signal: AbortSignal.timeout(30_000),
    });
    if (!deletion.ok && deletion.status !== 404) {
      throw new Error(`Failed to delete App Storage object (${deletion.status})`);
    }
  }
}

function parseObjectPath(path: string): { bucketName: string; objectName: string } {
  const parts = path.replace(/^\/+/, "").split("/");
  if (parts.length < 2 || !parts[0] || !parts.slice(1).join("/")) {
    throw new Error("Invalid App Storage object path");
  }
  return { bucketName: parts[0], objectName: parts.slice(1).join("/") };
}
