import { existsSync } from "node:fs";
import path from "node:path";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import { createRoutes } from "./routes";
import type { MediaStorageService } from "./routes/storage";
import { logger } from "./lib/logger";

function resolveFrontendDistDir(): string | null {
  const candidates = [
    process.env.FRONTEND_DIST_DIR?.trim(),
    path.resolve(process.cwd(), "..", "shaiks-royal-seafoods", "dist", "public"),
    path.resolve(process.cwd(), "artifacts", "shaiks-royal-seafoods", "dist", "public"),
  ].filter((value): value is string => Boolean(value));

  for (const dir of candidates) {
    if (existsSync(path.join(dir, "index.html"))) {
      return dir;
    }
  }
  return null;
}

export function createApp(storage?: MediaStorageService): Express {
  const app: Express = express();
  // Trust the single upstream reverse proxy (Render / local dev proxy) so req.ip
  // reflects the client address without trusting arbitrary forwarded hops.
  app.set("trust proxy", 1);

  app.use(
    pinoHttp({
      logger,
      serializers: {
        req(req) {
          return {
            id: req.id,
            method: req.method,
            url: req.url?.split("?")[0],
          };
        },
        res(res) {
          return {
            statusCode: res.statusCode,
          };
        },
      },
    }),
  );
  app.use(cors());
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true }));

  app.use("/api", createRoutes(storage));

  if (process.env.NODE_ENV !== "test") {
    const frontendDistDir = resolveFrontendDistDir();
    if (frontendDistDir) {
      const indexHtmlPath = path.join(frontendDistDir, "index.html");
      app.use(
        express.static(frontendDistDir, {
          index: false,
          setHeaders(res, filePath) {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            } else if (
              filePath.endsWith("service-worker.js") ||
              filePath.endsWith("manifest.webmanifest")
            ) {
              res.setHeader("Cache-Control", "no-cache");
            }
          },
        }),
      );

      app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(indexHtmlPath);
      });
    }
  }

  return app;
}

export default createApp();
